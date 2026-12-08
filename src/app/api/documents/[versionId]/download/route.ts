import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type DocumentVersionDownloadRow = {
  id: string;
  mime_type: string;
  storage_bucket: string;
  storage_path: string;
  document: { project_id: string } | null;
};

export async function GET(request: Request, { params }: { params: Promise<{ versionId: string }> }) {
  const { versionId } = await params;
  const preview = new URL(request.url).searchParams.get("preview") === "1";
  const supabase = await createSupabaseServerClient({ requireAuthMethod: true });

  if (!supabase) {
    return NextResponse.json({ error: "Supabase is not configured." }, { status: 503 });
  }

  const { data: versionRow, error } = await supabase
    .from("project_document_versions")
    .select("id, mime_type, storage_bucket, storage_path, document:project_documents!project_document_versions_document_id_fkey(project_id)")
    .eq("id", versionId)
    .maybeSingle();
  const version = versionRow as DocumentVersionDownloadRow | null;

  if (error) {
    return NextResponse.json({ error: "Could not load the document version." }, { status: 500 });
  }

  if (!version) {
    return NextResponse.json({ error: "Document version not found." }, { status: 404 });
  }

  const projectId = version.document?.project_id;

  if (!projectId) {
    return NextResponse.json({ error: "Document project not found." }, { status: 404 });
  }
  const { data: allowed, error: authError } = await supabase.rpc("user_can_access_project", {
    p_project_id: projectId
  });

  if (authError || allowed !== true) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (preview && version.mime_type !== "application/pdf") {
    return NextResponse.json({ error: "PDF preview is unavailable for this file." }, { status: 415 });
  }
  const { data: signedUrl, error: signedUrlError } = await supabase.storage
    .from(version.storage_bucket)
    .createSignedUrl(version.storage_path, 60);

  if (signedUrlError || !signedUrl) {
    return NextResponse.json({ error: "Could not create signed URL." }, { status: 500 });
  }

  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
  if (!preview) return NextResponse.redirect(signedUrl.signedUrl, { headers });
  const document = await fetch(signedUrl.signedUrl, { cache: "no-store", signal: request.signal }).catch(() => null);
  if (!document?.ok || !document.body) {
    return NextResponse.json({ error: "Preview could not be loaded. Open the document or retry." }, { status: 502, headers });
  }
  return new Response(document.body, { headers: {
    ...headers, "Content-Type": "application/pdf", "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff"
  } });
}
