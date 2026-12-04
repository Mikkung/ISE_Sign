import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import { writeFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { createClient } from "@supabase/supabase-js";
import { browserLaunchOptions } from "../browser-launch-options.mjs";

export async function runWorkflow({ api, origin, key }) {
assert.equal(api, "http://127.0.0.1:57321");
assert.equal(origin, "http://127.0.0.1:3070");
const admin = createClient(api, key, { auth: { persistSession: false, autoRefreshToken: false } });
const { chromium } = createRequire(new URL("../../.uat/tools/package.json", import.meta.url))("playwright");
const tag = randomUUID().slice(0, 8);
const student = `uat-${tag}@example.invalid`;
const officer = `officer-${tag}@example.invalid`;
const approver = `approver-${tag}@example.invalid`;
const password = `Loopback-only-Aa1-${randomUUID()}`;
const title = `ISE local UAT ${tag}`;
const evidence = { target: origin, checks: [] };
let stage = "fixture setup";
let projectId;
let browser;
const ok = ({ data, error }) => { if (error) throw Error(`${error.code ?? error.status ?? "local"}: ${error.message}`); return data; };
async function eventually(check, timeout = 25000) {
  for (const end = Date.now() + timeout; Date.now() < end;) {
    const result = await check();
    if (result) return result;
    await wait(450);
  }
  throw Error(`Timed out: ${stage}`);
}
async function project(status) {
  return eventually(async () => {
    const query = admin.from("projects").select("id,status,intake_model,assigned_staff_id,initial_review_status,workflow_activated_at");
    const row = ok(await (projectId ? query.eq("id", projectId) : query.eq("title", title)).maybeSingle());
    return row?.status === status ? row : null;
  });
}
const passed = (name) => { evidence.checks.push(name); console.log(`PASS ${name}`); };
async function user(email, role) {
  const { user: actor } = ok(await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: `Local UAT ${role} ${tag}` } }));
  ok(await admin.from("profiles").update({ role, is_active: true }).eq("id", actor.id).select("id").single());
  return actor.id;
}
async function tab() {
  const context = await browser.newContext({ acceptDownloads: true });
  await context.route("**/*", (route) => {
    const host = new URL(route.request().url()).origin;
    return [origin, api, "http://localhost:57321"].includes(host) ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  return page;
}
const open = (page, path) => page.goto(origin + path, { waitUntil: "domcontentloaded", timeout: 45000 });
async function hydrate(page, locator) {
  await locator.waitFor();
  await page.waitForFunction((el) => Object.keys(el).some((key) => key.startsWith("__reactProps$")), await locator.elementHandle());
}
async function passwordLogin(page, email, next) {
  await open(page, `/login?next=${encodeURIComponent(next)}`);
  const form = page.locator("form").filter({ has: page.locator('[name="password"]') });
  await form.locator('[name="email"]').fill(email);
  await form.locator('[name="password"]').fill(password);
  await form.getByRole("button", { name: "Sign In", exact: true }).click();
  await page.waitForURL((url) => url.pathname === next, { timeout: 45000, waitUntil: "commit" });
}
async function pdf(text) {
  const document = await PDFDocument.create(); document.addPage().drawText(text);
  return { name: `${text}.pdf`, mimeType: "application/pdf", buffer: Buffer.from(await document.save()) };
}
const pathOf = (page) => new URL(page.url()).pathname;
const sha = (data) => createHash("sha256").update(data).digest("hex");

try {
  const officerId = await user(officer, "admin");
  const approverId = await user(approver, "approver");
  const advisor = ok(await admin.from("ise_project_advisors").select("id").eq("active", true).limit(1).single());
  const original = await pdf("UAT original");
  const revision = await pdf("UAT revision");
  browser = await chromium.launch(browserLaunchOptions());
  const requester = await tab(), staff = await tab(), signer = await tab();

  stage = "student OTP through Mailpit and real login";
  await open(requester, "/login?next=%2Fprojects%2Fnew");
  await requester.locator('[name="email"]').first().fill(student);
  await requester.getByRole("button", { name: "Send Verification Code" }).click();
  await requester.locator('[name="token"]').waitFor();
  const token = await eventually(async () => {
    const mailbox = "http://127.0.0.1:57324";
    const inbox = await (await fetch(`${mailbox}/api/v1/messages`)).json();
    const message = inbox.messages?.find((item) => item.To?.some((target) => target.Address === student));
    if (!message) return null;
    const details = await (await fetch(`${mailbox}/api/v1/message/${message.ID}`)).json();
    return `${details.Text ?? ""} ${details.HTML ?? ""}`.match(/verification code is\s+(\d{6})\b/i)?.[1] ?? null;
  });
  await requester.locator('[name="token"]').fill(token);
  await requester.getByRole("button", { name: "Verify and Sign In" }).click();
  await requester.waitForURL((url) => url.pathname === "/projects/new");
  passed(stage);

  stage = "student creates and submits PDF";
  await requester.locator('[name="title"]').fill(title);
  await requester.locator('[name="abstract"]').fill("Synthetic authenticated UAT activity.");
  await requester.locator('[name="academicProgram"]').selectOption("ISE");
  await requester.locator('[name="advisorId"]').selectOption(advisor.id);
  await requester.locator('[name="startDate"]').fill("2090-10-01");
  await requester.locator('[name="endDate"]').fill("2090-10-02");
  await requester.locator('input[type="file"]').setInputFiles(original);
  await requester.getByRole("button", { name: "Submit Project", exact: true }).click();
  const submitted = await project("submitted");
  projectId = submitted.id;
  assert.equal(submitted.intake_model, "officer_v1");
  assert.equal(submitted.assigned_staff_id, null);
  passed(stage);

  stage = "admin password login, private PDF preview and claim";
  const detail = `/admin/intake/${projectId}`;
  await passwordLogin(staff, officer, detail);
  const href = await staff.getByRole("link", { name: "Open Document" }).getAttribute("href");
  const view = await staff.request.get(origin + href);
  assert.equal(view.status(), 200);
  assert.equal(sha(await view.body()), sha(original.buffer));
  await staff.getByRole("button", { name: "Claim Case" }).click();
  assert.equal((await project("staff_review")).assigned_staff_id, officerId);
  passed(stage);

  stage = "request revision and student resubmits revised PDF";
  await open(staff, detail);
  const revisionForm = staff.locator("form").filter({ has: staff.locator('[name="action"][value="revision"]') });
  await revisionForm.locator('[name="reason"]').fill("Please attach the revised supporting PDF.");
  await revisionForm.getByRole("button", { name: "Request Revision" }).click();
  await project("revision_required");
  await open(requester, `/projects/${projectId}/documents`);
  const document = ok(await admin.from("project_documents").select("id,document_type").eq("project_id", projectId).single());
  await requester.locator('[name="documentType"]').fill(document.document_type);
  await requester.locator('[name="file"]').setInputFiles(revision);
  await requester.getByRole("button", { name: "Upload version" }).click();
  await eventually(async () => {
    const versions = ok(await admin.from("project_document_versions").select("sha256_hash,active").eq("document_id", document.id));
    return versions.some((item) => item.active && item.sha256_hash === sha(revision.buffer)) && versions.some((item) => !item.active && item.sha256_hash === sha(original.buffer));
  });
  await open(requester, `/projects/${projectId}/documents`);
  await requester.getByRole("button", { name: "Submit project", exact: true }).click();
  assert.equal((await project("staff_review")).assigned_staff_id, officerId);
  passed(stage);

  stage = "assigned admin passes initial review";
  await open(staff, detail);
  await staff.getByRole("button", { name: "Pass Initial Review" }).click();
  assert.equal((await project("staff_approved")).initial_review_status, "passed");
  passed(stage);

  stage = "configure, save and activate assigned signature workflow";
  const workflowPath = `/projects/${projectId}/workflow`;
  await open(staff, workflowPath);
  const stepName = staff.getByLabel("First step name");
  await hydrate(staff, stepName);
  await stepName.fill("UAT approval");
  await staff.locator("label").filter({ hasText: "First step role" }).locator("select").selectOption("approver");
  await staff.getByRole("button", { name: "Load Configuration" }).click();
  await staff.locator("label").filter({ has: staff.locator("span").getByText("Signature Required", { exact: true }) }).locator("select").selectOption("true");
  await staff.getByRole("button", { name: "Save Workflow" }).click();
  await eventually(async () => ok(await admin.from("workflow_steps").select("id").eq("project_id", projectId).maybeSingle()));
  await open(staff, workflowPath);
  await staff.getByLabel("Activate the saved workflow").check();
  await staff.getByRole("button", { name: /Activate Workflow/i }).click();
  assert((await project("approval_pending")).workflow_activated_at);
  passed(stage);

  stage = "assigned approver opens PDF and signs";
  const step = ok(await admin.from("workflow_steps").select("id").eq("project_id", projectId).single());
  const assignment = ok(await admin.from("workflow_assignments").select("id").eq("workflow_step_id", step.id).eq("approver_id", approverId).single());
  await passwordLogin(signer, approver, `/approvals/${assignment.id}`);
  const signingView = await signer.getByRole("link", { name: "View/Download" }).getAttribute("href");
  const signedSource = await signer.request.get(origin + signingView);
  assert.equal(signedSource.status(), 200);
  assert.equal(sha(await signedSource.body()), sha(revision.buffer));
  const type = signer.getByRole("button", { name: "Type", exact: true });
  await hydrate(signer, type);
  await type.click();
  await signer.getByLabel("Typed signature name").fill("Local UAT Approver");
  await signer.getByRole("button", { name: "Add Signature Page" }).click();
  await signer.locator('[name="visualSignatureConsent"]').check();
  await signer.getByRole("button", { name: /Approve, Sign, and Certify/i }).click();
  await project("completed");
  const signed = ok(await admin.from("project_document_versions").select("id,signing_source_version_id,signing_assignment_id,active").eq("document_id", document.id).eq("active", true).single());
  assert.equal(signed.signing_assignment_id, assignment.id);
  assert(signed.signing_source_version_id);
  const opened = ok(await admin.from("workflow_assignments").select("first_opened_at,last_opened_at,status").eq("id", assignment.id).single());
  assert(opened.first_opened_at && opened.last_opened_at);
  assert.equal(opened.status, "approved");
  passed(stage);

  stage = "certificate matches signed document version";
  const certificate = await eventually(async () => ok(await admin.from("certificates").select("document_version_id").eq("project_id", projectId).maybeSingle()));
  assert.equal(certificate.document_version_id, signed.id);
  const certificatePage = await open(requester, `/projects/${projectId}/certificate`);
  assert.equal(certificatePage.status(), 200);
  assert.equal(pathOf(requester), `/projects/${projectId}/certificate`);
  passed(stage);

  stage = "requester uploads report and closes after simulated activity date";
  // Advance only this synthetic project's activity calendar in the local fixture.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
  ok(await admin.from("projects").update({ start_date: today, end_date: today }).eq("id", projectId).select("id").single());
  await open(requester, `/projects/${projectId}`);
  const report = await pdf("UAT activity report");
  const reportForm = requester.locator("form").filter({ has: requester.getByRole("button", { name: "Upload Report" }) });
  await reportForm.locator('[name="file"]').setInputFiles(report);
  await reportForm.getByRole("button", { name: "Upload Report" }).click();
  await eventually(async () => ok(await admin.from("project_documents").select("id").eq("project_id", projectId).eq("document_type", "Activity Summary Report").maybeSingle()));
  await open(requester, `/projects/${projectId}`);
  const activity = requester.locator('[name="activityConfirmed"]');
  await hydrate(requester, activity);
  await activity.check();
  await requester.locator('[name="financeConfirmed"]').check();
  await requester.getByRole("button", { name: "Close Project", exact: true }).click();
  const closure = await eventually(async () => ok(await admin.from("project_closures").select("summary_document_sha256_hash").eq("project_id", projectId).maybeSingle()));
  assert.equal(closure.summary_document_sha256_hash, sha(report.buffer));
  passed(stage);
} catch (error) {
  evidence.failure = { stage, kind: error.name };
  throw Error(`Failed UAT stage: ${stage} (${error.name}); see local .uat/result.json`);
} finally {
  if (browser) await browser.close();
  await writeFile(".uat/result.json", JSON.stringify(evidence, null, 2) + "\n");
}
}
