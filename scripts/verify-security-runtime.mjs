import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { PDFDocument } from "pdf-lib";
import { browserLaunchOptions } from "./browser-launch-options.mjs";

process.loadEnvFile(".env.local");
const { assertWriteTestAuthorization } = await import("./runtime-test-safety.mjs");
assertWriteTestAuthorization();
const baseUrl = process.env.SECURITY_CHECK_URL ?? "http://127.0.0.1:3001";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const actors = [];
const uploads = [];
let checks = 0;
let stage = "setup";
let browser;
const checked = ({ data, error }) => { if (error) throw error; return data; };
const cookieHeader = (actor) => Array.from(actor?.jar ?? [], ([name, value]) => `${name}=${value}`).join("; ");

async function actor(role) {
  const email = `ise-security-${randomUUID()}@example.invalid`;
  const password = `${randomUUID()}-aA1!`;
  const { user } = checked(await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: `Security verification ${role}` } }));
  const item = { id: user.id, role, jar: new Map() };
  actors.push(item);
  checked(await admin.from("profiles").update({ role, is_active: true }).eq("id", user.id));
  item.client = createServerClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => Array.from(item.jar, ([name, value]) => ({ name, value })),
      setAll: (cookies) => cookies.forEach(({ name, value }) => item.jar.set(name, value))
    }
  });
  checked(await item.client.auth.signInWithPassword({ email, password }));
  return item;
}

async function route(path, item, expected, target) {
  const response = await fetch(`${baseUrl}${path}`, { headers: { Cookie: cookieHeader(item) }, redirect: "manual", signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, expected, `${item?.role ?? "anonymous"} ${path}`);
  if (target) assert.equal(new URL(response.headers.get("location"), baseUrl).pathname, target);
  await response.arrayBuffer();
  checks++;
}

const manifest = JSON.parse(await readFile(new URL("../.next/server/server-reference-manifest.json", import.meta.url), "utf8"));
async function action(name, args, item) {
  const entry = Object.entries(manifest.node).find(([, info]) => info.exportedName === name);
  assert.ok(entry, `Missing built Server Action ${name}`);
  const response = await fetch(`${baseUrl}/projects/new`, {
    method: "POST", headers: {
      "Next-Action": entry[0], Accept: "text/x-component", "Content-Type": "text/plain;charset=UTF-8",
      Origin: baseUrl, Cookie: cookieHeader(item)
    }, body: JSON.stringify([args]), redirect: "manual", signal: AbortSignal.timeout(60000)
  });
  assert.equal(response.status, 200, `Server Action ${name} failed`);
  const text = await response.text();
  // These actions return a plain JSON result in a Flight model row.
  for (const line of text.split("\n")) {
    const value = line.slice(line.indexOf(":") + 1);
    if (!value.startsWith("{")) continue;
    try {
      const result = JSON.parse(value);
      if (typeof result.ok === "boolean") { checks++; return result; }
    } catch { /* Ignore non-model Flight rows. */ }
  }
  throw new Error(`No result for ${name}`);
}

try {
  stage = "anonymous routes";
  for (const path of ["/admin/users", "/admin/audit-logs", "/staff/review", "/approvals", "/projects/new", "/notifications"]) {
    await route(path, null, 307, "/login");
  }
  await route("/api/documents/00000000-0000-4000-8000-000000000000/download", null, 401);
  await route("/unauthorized", null, 200);

  stage = "four-role route matrix";
  for (const role of ["student", "staff", "approver", "admin"]) {
    const item = await actor(role);
    await route("/admin/users", item, role === "admin" ? 200 : 307, role === "admin" ? null : "/unauthorized");
    await route("/staff/review", item, ["staff", "admin"].includes(role) ? 200 : 307, ["staff", "admin"].includes(role) ? null : "/unauthorized");
    await route("/approvals", item, role === "student" ? 307 : 200, role === "student" ? "/unauthorized" : null);
    await route("/projects/new", item, 200);
  }
  const adminActor = actors.find((item) => item.role === "admin");
  checked(await admin.from("profiles").update({ is_active: false }).eq("id", adminActor.id));
  await route("/admin/users", adminActor, 307, "/unauthorized");
  await route("/unauthorized", adminActor, 200);
  checked(await admin.from("profiles").update({ is_active: true }).eq("id", adminActor.id));

  stage = "authenticated direct upload";
  const owner = actors.find((item) => item.role === "staff");
  const other = await actor("staff");
  const advisors = checked(await admin.from("ise_project_advisors").select("id").eq("active", true).limit(1));
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Security verification upload");
  const bytes = Buffer.from(await pdf.save());
  const payload = {
    title: `[Security test] ${randomUUID()}`, abstract: "Temporary security verification", academicProgram: "ISE",
    advisorId: advisors[0].id, travelRequirement: "non_immigration", projectTypeCategory: "CSR Trip",
    startDate: "2099-10-01", endDate: "2099-10-02", intent: "draft",
    files: [{ clientFileId: "security-file", name: "security-check.pdf", type: "application/pdf", size: bytes.byteLength }]
  };
  const prepared = await action("prepareProjectUploadAction", payload, owner);
  assert.equal(prepared.ok, true);
  assert.ok(prepared.uploadAuthorization);
  uploads.push(...prepared.files.map((file) => file.storagePath));
  for (const file of prepared.files) checked(await owner.client.storage.from("project-documents")
    .uploadToSignedUrl(file.storagePath, file.token, bytes, { contentType: file.type, upsert: false }));
  const cleanup = { projectId: prepared.projectId, storagePaths: uploads.slice(), uploadAuthorization: prepared.uploadAuthorization };
  assert.equal((await action("cleanupPreparedProjectUploadAction", cleanup, other)).ok, false);
  assert.equal((await action("cleanupPreparedProjectUploadAction", { ...cleanup, storagePaths: [`${prepared.projectId}/unauthorized.pdf`] }, owner)).ok, false);
  const finalize = { ...payload, projectId: prepared.projectId, uploadAuthorization: prepared.uploadAuthorization, files: prepared.files };
  assert.equal((await action("finalizeProjectUploadAction", finalize, other)).ok, false);
  assert.equal((await action("finalizeProjectUploadAction", { ...finalize, files: [{ ...prepared.files[0], size: 1 }] }, owner)).ok, false);
  assert.equal((await action("finalizeProjectUploadAction", finalize, owner)).ok, true);
  const project = checked(await admin.from("projects").select("requester_id, status").eq("id", prepared.projectId).single());
  assert.equal(project.requester_id, owner.id);
  assert.equal(project.status, "draft");
  const version = checked(await admin.from("project_document_versions").select("sha256_hash, file_size")
    .eq("storage_path", prepared.files[0].storagePath).single());
  assert.equal(version.sha256_hash, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(version.file_size, bytes.byteLength);
  assert.equal((await action("cleanupPreparedProjectUploadAction", cleanup, owner)).ok, false);
  assert.equal((await action("finalizeProjectUploadAction", finalize, owner)).ok, false);
  assert.ok(checked(await admin.storage.from("project-documents").download(prepared.files[0].storagePath)));

  stage = "pending-upload cleanup";
  const pending = await action("prepareProjectUploadAction", payload, owner);
  assert.equal(pending.ok, true);
  for (const file of pending.files) {
    uploads.push(file.storagePath);
    checked(await owner.client.storage.from("project-documents").uploadToSignedUrl(file.storagePath, file.token, bytes, { contentType: file.type }));
  }
  assert.equal((await action("cleanupPreparedProjectUploadAction", {
    projectId: pending.projectId, storagePaths: pending.files.map((file) => file.storagePath), uploadAuthorization: pending.uploadAuthorization
  }, owner)).ok, true);
  assert.ok((await admin.storage.from("project-documents").download(pending.files[0].storagePath)).error);

  if (process.argv.includes("--browser")) {
    stage = "browser project creation";
    const { chromium } = createRequire(join(tmpdir(), "ise-browser-check", "package.json"))("playwright");
    browser = await chromium.launch(browserLaunchOptions());
    const context = await browser.newContext();
    await context.addCookies(Array.from(owner.jar, ([name, value]) => ({ name, value, url: baseUrl })));
    const page = await context.newPage();
    await page.goto(`${baseUrl}/projects/new`);
    await page.locator('[name="title"]').fill(`[Security test] Browser ${randomUUID()}`);
    await page.locator('[name="abstract"]').fill("Temporary browser security verification");
    await page.locator('[name="startDate"]').fill("2099-10-01");
    await page.locator('[name="endDate"]').fill("2099-10-02");
    await page.locator('[name="attachments"]').setInputFiles({ name: "security-check.pdf", mimeType: "application/pdf", buffer: bytes });
    await page.getByRole("button", { name: "Save Draft", exact: true }).click();
    await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/, { timeout: 60000 });
    const id = new URL(page.url()).pathname.split("/").pop();
    const saved = checked(await admin.from("projects").select("requester_id, status").eq("id", id).single());
    assert.equal(saved.requester_id, owner.id);
    assert.equal(saved.status, "draft");
    checks++;
  }
  console.log(`Passed ${checks} live route, role, upload authorization, SHA-256, replay, and cleanup checks.`);
} catch (error) {
  console.error("Security runtime verification failed", { stage, code: error.code, message: error.message });
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  try {
    for (const item of actors) {
      const projects = checked(await admin.from("projects").select("id").eq("requester_id", item.id));
      for (const project of projects) {
        const docs = checked(await admin.from("project_documents").select("id").eq("project_id", project.id));
        for (const doc of docs) {
          const versions = checked(await admin.from("project_document_versions").select("storage_path").eq("document_id", doc.id));
          uploads.push(...versions.map((version) => version.storage_path));
          checked(await admin.from("project_document_versions").delete().eq("document_id", doc.id));
        }
        checked(await admin.from("project_documents").delete().eq("project_id", project.id));
        checked(await admin.from("projects").delete().eq("id", project.id).eq("requester_id", item.id));
      }
      // Immutable audit records retain their actor; disable these synthetic accounts instead of deleting history.
      const audit = await admin.from("audit_logs").select("id", { count: "exact", head: true }).eq("actor_id", item.id);
      if (audit.error) throw audit.error;
      if (audit.count) {
        checked(await admin.from("profiles").update({ is_active: false, display_name: "Archived security verification" }).eq("id", item.id));
        checked(await admin.auth.admin.updateUserById(item.id, { ban_duration: "876000h", password: `${randomUUID()}-aA1!` }));
        console.log("Retained one disabled synthetic audit actor; immutable audit history preserved.");
      } else checked(await admin.auth.admin.deleteUser(item.id));
    }
    if (uploads.length) checked(await admin.storage.from("project-documents").remove([...new Set(uploads)]));
    console.log("Temporary projects and uploaded files removed; no immutable audit rows were changed.");
  } catch (error) {
    console.error("Security fixture cleanup failed", { code: error.code, message: error.message });
    process.exitCode = 1;
  }
}
