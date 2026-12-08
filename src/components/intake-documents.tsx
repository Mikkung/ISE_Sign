"use client";

import { useState } from "react";
import { ExternalLink, FileText } from "lucide-react";
import type { Project } from "@/lib/types";
import { IntakePdfPreview } from "./intake-pdf-preview";
import { latestIntakeReviewVersion } from "@/lib/intake";

export function IntakeDocuments({ documents }: { documents: Project["documents"] }) {
  const versions = documents.flatMap((document) => document.versions.map((version) => ({ ...version, documentType: document.documentType })));
  const [selectedId, setSelectedId] = useState(latestIntakeReviewVersion(documents)?.id ?? versions[0]?.id ?? "");
  const selected = versions.find((version) => version.id === selectedId);
  const endpoint = selected ? `/api/documents/${encodeURIComponent(selected.id)}/download` : "";
  return <section className="space-y-3 border-t border-slate-200 pt-4">
    <h3 className="flex items-center gap-2 text-lg font-semibold"><FileText className="h-5 w-5" aria-hidden="true" />Documents</h3>
    {!versions.length ? <p className="text-sm text-slate-500">No document versions available.</p> : <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 text-sm font-medium">Document version
          <select aria-label="Document version" value={selectedId} onChange={(event) => setSelectedId(event.target.value)} className="mt-1 w-full rounded border border-slate-300 p-2">
            {versions.map((version) => <option key={version.id} value={version.id}>{version.originalFileName} | {version.documentType} | v{version.versionNumber}{version.active ? " (active)" : " (previous)"}</option>)}
          </select></label>
        <a href={endpoint} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-2 text-sm font-semibold text-ise-maroon">
          <ExternalLink className="h-4 w-4" aria-hidden="true" />Open Document
        </a>
      </div>
      {selected?.active === false && <p className="text-sm text-amber-800">This is a previous version. Return to the current submitted version before recording a review decision.</p>}
      {selected && <p className="break-all text-xs text-slate-500">SHA-256: {selected.sha256Hash}</p>}
      {selected?.mimeType === "application/pdf" && <IntakePdfPreview key={selected.id} endpoint={endpoint + "?preview=1"} fileName={selected.originalFileName} />}
      {selected?.mimeType.startsWith("image/") &&
        <iframe key={selected.id} src={endpoint} title={`Preview ${selected.originalFileName}`} sandbox="allow-same-origin" referrerPolicy="no-referrer" className="h-[32rem] w-full rounded border border-slate-200 bg-white" />}
    </>}
  </section>;
}
