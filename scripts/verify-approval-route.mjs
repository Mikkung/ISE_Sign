import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertWriteTestAuthorization } from "./runtime-test-safety.mjs";
import { browserLaunchOptions } from "./browser-launch-options.mjs";

process.loadEnvFile(".env.local");
assertWriteTestAuthorization();
const baseUrl = process.env.APPROVAL_CHECK_URL ?? "http://localhost:3000";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const cookieJar = new Map();
const client = createServerClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  cookies: {
    getAll: () => Array.from(cookieJar, ([name, value]) => ({ name, value })),
    setAll: (cookies) => cookies.forEach(({ name, value }) => cookieJar.set(name, value))
  }
});
const projectId = randomUUID();
const stepId = randomUUID();
const assignmentId = randomUUID();
const documentId = randomUUID();
const storagePath = `${projectId}/${documentId}/runtime-approval.pdf`;
let userId;
let requesterId;
let projectCreated = false;
let signaturePath;
let browser;
let stage = "setup";

function checked(result) {
  if (result.error) throw result.error;
  return result.data;
}

async function inspect(path, headers = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: {
      Cookie: Array.from(cookieJar, ([name, value]) => `${name}=${value}`).join("; "),
      ...headers
    },
    signal: AbortSignal.timeout(90000)
  });
  const text = await response.text();
  const result = {
    path, origin: baseUrl, status: response.status, contentType: response.headers.get("content-type"),
    hasStreamError: /enqueueModel/.test(text),
    hasCertification: text.includes("Electronic Approval Certification"),
    hasSigningForm: text.includes("signatureDataUrl"),
    hasAssignment: text.includes(assignmentId),
    hasAuthenticatedShell: text.includes("Sign Out"),
    hasTestIdentity: text.includes("Runtime Approval Check")
  };
  console.log(JSON.stringify(result));
  assert.equal(result.hasStreamError, false, "Approval response contains an enqueueModel failure");
  assert.equal(response.status, 200);
  return result;
}

try {
  const email = `ise-runtime-${randomUUID()}@example.invalid`;
  const password = `${randomUUID()}-aA1!`;
  const created = checked(await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { display_name: "Runtime Approval Check" }
  }));
  userId = created.user.id;
  checked(await admin.from("profiles").update({ role: "approver", is_active: true }).eq("id", userId));
  checked(await client.auth.signInWithPassword({ email, password }));
  const requesterEmail = `ise-requester-${randomUUID()}@example.invalid`;
  const requesterPassword = `${randomUUID()}-aA1!`;
  requesterId = checked(await admin.auth.admin.createUser({
    email: requesterEmail, password: requesterPassword, email_confirm: true,
    user_metadata: { display_name: "Runtime Requester Check" }
  })).user.id;
  checked(await admin.from("profiles").update({ role: "staff", is_active: true }).eq("id", requesterId));
  const requesterClient = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  checked(await requesterClient.auth.signInWithPassword({ email: requesterEmail, password: requesterPassword }));
  const advisors = checked(await admin.from("ise_project_advisors").select("id").eq("active", true).limit(1));
  assert.ok(advisors[0], "An active advisor is required for the test fixture");
  checked(await requesterClient.from("projects").insert({
    id: projectId, title: "[Runtime check] Approval signing", abstract: "Temporary runtime verification.",
    academic_program: "ISE", advisor_id: advisors[0].id, project_type_category: "Other", project_type_custom: "Runtime check",
    student_id: requesterId, requester_id: requesterId, requester_name: "Runtime Requester Check", requester_type: "staff",
    requester_email: requesterEmail, requester_verified_at: new Date().toISOString(), requester_auth_user_id: requesterId,
    start_date: "2099-10-01", end_date: "2099-10-02", status: "draft"
  }));
  projectCreated = true;
  checked(await requesterClient.from("projects").update({ status: "submitted", submitted_at: new Date().toISOString() }).eq("id", projectId));
  checked(await admin.from("workflow_steps").insert({
    id: stepId, project_id: projectId, name: "Runtime signature review", step_order: 1,
    mode: "sequential", completion_rule: "all", status: "in_progress", assignee_role: "approver",
    assignment_mode: "specific_users", certification_required: true, created_by: userId
  }));
  checked(await admin.from("workflow_assignments").insert({
    id: assignmentId, workflow_step_id: stepId, approver_id: userId, status: "waiting", created_by: userId
  }));
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Temporary approval runtime check");
  await pdf.attach(randomBytes(2_500_000), "runtime-test.bin");
  const bytes = await pdf.save();
  checked(await admin.storage.from("project-documents").upload(storagePath, bytes, { contentType: "application/pdf" }));
  checked(await admin.from("project_documents").insert({ id: documentId, project_id: projectId, document_type: "Attachment" }));
  checked(await admin.from("project_document_versions").insert({
    document_id: documentId, version_number: 1, storage_bucket: "project-documents", storage_path: storagePath,
    original_file_name: "runtime-approval.pdf", mime_type: "application/pdf", file_size: bytes.byteLength,
    sha256_hash: createHash("sha256").update(bytes).digest("hex"), active: true, uploaded_by: userId
  }));
  const signature = await sharp(randomBytes(640 * 220 * 4), { raw: { width: 640, height: 220, channels: 4 } }).png().toBuffer();
  signaturePath = `${userId}/${randomUUID()}.png`;
  checked(await admin.storage.from("user-signatures").upload(signaturePath, signature, { contentType: "image/png" }));
  checked(await admin.from("user_signature_assets").insert({
    user_id: userId, method: "uploaded", storage_bucket: "user-signatures", storage_path: signaturePath,
    mime_type: "image/png", file_size: signature.byteLength, width: 640, height: 220, is_default: true
  }));
  stage = "authenticated approval list";
  const list = await inspect("/approvals");
  assert.equal(list.hasAuthenticatedShell, true, "The app did not recognize the approver session");
  assert.equal(list.hasAssignment, true);
  stage = "approval page HTML";
  const html = await inspect(`/approvals/${assignmentId}`);
  assert.equal(html.hasCertification, true, "Approval certification did not render");
  assert.equal(html.hasSigningForm, true, "PDF signature editor did not render");
  stage = "approval navigation stream";
  const navigationHeaders = {
    RSC: "1", "Next-URL": "/approvals",
    "Next-Router-State-Tree": encodeURIComponent(JSON.stringify(["", { children: ["approvals", { children: ["__PAGE__", {}] }] }, null, null, 1]))
  };
  await inspect(`/approvals/${assignmentId}`, { ...navigationHeaders, "Next-Router-Prefetch": "1" });
  const navigation = await inspect(`/approvals/${assignmentId}`, navigationHeaders);
  assert.equal(navigation.hasCertification, true);
  stage = "opened timestamps";
  const assignment = checked(await admin.from("workflow_assignments")
    .select("status, first_opened_at, last_opened_at").eq("id", assignmentId).single());
  assert.equal(assignment.status, "opened");
  assert.ok(assignment.first_opened_at && assignment.last_opened_at);
  console.log("Authenticated approval HTML, navigation, signing form, and opened timestamps: passed");
  if (process.argv.includes("--browser") || process.env.APPROVAL_BROWSER_CHECK === "1") {
    stage = "browser Review and Sign click";
    const { chromium } = createRequire(join(tmpdir(), "ise-browser-check", "package.json"))("playwright");
    browser = await chromium.launch(browserLaunchOptions());
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies(Array.from(cookieJar, ([name, value]) => ({ name, value, url: baseUrl })));
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
    await page.goto(`${baseUrl}/approvals`);
    await page.getByRole("link").filter({ hasText: "[Runtime check] Approval signing" }).click();
    await page.getByRole("heading", { name: "Electronic Approval Certification" }).waitFor({ timeout: 30000 });
    await page.getByText("Your saved default signature is ready.").waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Electronic Approval Certification" }).waitFor();
    const streamErrors = errors.filter((error) => /enqueueModel/.test(error));
    if (streamErrors.length) console.error("Browser stream errors", streamErrors);
    assert.equal(streamErrors.length, 0, "The browser reported an enqueueModel failure");
    console.log(JSON.stringify({ browserClickPassed: true, reloadPassed: true, browserErrorCount: errors.length }));
  }
} catch (error) {
  console.error("Approval runtime verification failed", { stage, code: error.code, message: error.message });
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (projectCreated) {
    for (const [table, column, id] of [
      ["workflow_assignments", "id", assignmentId], ["workflow_steps", "id", stepId],
      ["project_document_versions", "document_id", documentId], ["project_documents", "id", documentId],
      ["projects", "id", projectId]
    ]) {
      const { error } = await admin.from(table).delete().eq(column, id);
      if (error) { console.error("Fixture cleanup failed", { table, code: error.code }); process.exitCode = 1; }
    }
  }
  const { error: storageError } = await admin.storage.from("project-documents").remove([storagePath]);
  if (storageError) { console.error("Fixture storage cleanup failed"); process.exitCode = 1; }
  if (signaturePath) {
    const { error } = await admin.storage.from("user-signatures").remove([signaturePath]);
    if (error) { console.error("Fixture signature cleanup failed"); process.exitCode = 1; }
  }
  if (userId) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) { console.error("Fixture account cleanup failed", { code: error.code }); process.exitCode = 1; }
  }
  if (requesterId) {
    const { error } = await admin.auth.admin.deleteUser(requesterId);
    if (error) { console.error("Fixture requester cleanup failed", { code: error.code }); process.exitCode = 1; }
  }
  console.log("Temporary approval fixture cleanup completed");
}
