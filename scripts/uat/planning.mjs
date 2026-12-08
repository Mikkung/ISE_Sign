import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";
import { browserLaunchOptions } from "../browser-launch-options.mjs";
import { checkLoopback } from "./bind-loopback.mjs";

await checkLoopback();
const env = { PATH: process.env.PATH, NEXT_TELEMETRY_DISABLED: "1", SUPABASE_TELEMETRY_DISABLED: "1" };
const api = "http://127.0.0.1:57321";
const origin = "http://127.0.0.1:3088";
const settings = JSON.parse(execFileSync(process.execPath, ["../../node_modules/supabase/dist/supabase.js", "status", "-o", "json"], {
  cwd: ".uat/stack", env, stdio: ["ignore", "pipe", "pipe"]
}));
assert.equal(new URL(settings.API_URL).origin.replace("localhost", "127.0.0.1"), api);
const client = key => createClient(api, key, { auth: { persistSession: false, autoRefreshToken: false } });
const service = client(settings.SERVICE_ROLE_KEY);
const secret = randomUUID();
const tag = randomUUID().slice(0, 8);
const { chromium } = createRequire(new URL("../../.uat/tools/package.json", import.meta.url))("playwright");
const password = randomUUID();
const title = "Synthetic annual camp " + tag;
const windowIds = [];
const ok = result => { assert(!result.error, result.error?.message); return result.data; };
const local = timestamp => new Date(timestamp + 7 * 3600_000).toISOString().slice(0, 16);
const now = Date.now();
const open = local(now - 3600_000);
const close = local(now + 3600_000);
const year = Number(open.slice(0, 4));
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3088"], {
  stdio: "ignore",
  env: { ...env, NEXT_PUBLIC_SUPABASE_URL: api, NEXT_PUBLIC_SUPABASE_ANON_KEY: settings.ANON_KEY,
    NEXT_PUBLIC_SITE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: settings.SERVICE_ROLE_KEY, SCHEDULER_SECRET: secret }
});
function setWindowTimes(windowId, closesAt, opensAt) {
  execFileSync("docker", ["exec", "-i", "supabase_db_ise-portable-uat", "psql", "-X", "-U", "postgres", "-v", "ON_ERROR_STOP=1",
    "-v", `window_id=${windowId}`, "-v", `closes_at=${closesAt}`, "-v", `opens_at=${opensAt ?? ""}`], {
    env, stdio: ["pipe", "ignore", "pipe"],
    input: "update public.planning_windows set closes_at=:'closes_at'::timestamptz, opens_at=coalesce(nullif(:'opens_at','')::timestamptz,opens_at) where id=:'window_id'::uuid;"
  });
}
let stage = "startup";
let browser;
let fixtureAdmin;

async function eventually(check) {
  for (let attempt = 0; attempt < 65; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(250);
  }
  throw Error("Timed out");
}

async function seed(role, name) {
  const email = name + "-" + tag + "@example.invalid";
  const { user } = ok(await service.auth.admin.createUser({ email, password, email_confirm: true }));
  ok(await service.from("profiles").update({ role, is_active: true }).eq("id", user.id));
  const session = client(settings.ANON_KEY);
  ok(await session.auth.signInWithPassword({ email, password }));
  return { email, user, session };
}

async function tab(width) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  await context.route("**/*", route => [origin, api, "http://localhost:57321"].includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return page;
}

async function staffLogin(page, actor) {
  await page.goto(origin + "/login?tab=staff");
  await page.locator("[name=email]").fill(actor.email);
  await page.locator("[name=password]").fill(password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await page.waitForURL(origin + "/staff/review");
}

async function studentLogin(page, actor) {
  await page.goto(origin + "/login");
  await page.locator("[name=email]").first().fill(actor.email);
  await page.getByRole("button", { name: "Send Verification Code" }).click();
  await page.locator("[name=token]").waitFor();
  const mailbox = "http://127.0.0.1:57324/api/v1";
  const code = await eventually(async () => {
    const inbox = await fetch(mailbox + "/messages").then(result => result.json());
    const entry = inbox.messages?.find(item => item.To?.some(recipient => recipient.Address === actor.email));
    if (!entry) return null;
    const message = await fetch(mailbox + "/message/" + entry.ID).then(result => result.json());
    return (message.Text + " " + message.HTML).match(/verification code is\s+(\d{6})/i)?.[1];
  });
  await page.locator("[name=token]").fill(code);
  await page.getByRole("button", { name: "Verify and Sign In" }).click();
  await page.waitForURL(origin + "/dashboard");
}

async function draft(owner, template, options) {
  const id = ok(await owner.session.rpc("planning_save_draft", { p_id: null, p_template: template, p_draft: {
    periodKind: "academic", periodStart: (year - 1) + "-08-01", periodEnd: (year + 1) + "-07-31",
    opensAt: open, closesAt: close, strict: true, ...options
  } }));
  windowIds.push(id);
  return id;
}
async function change(owner, id, action, extra = {}) {
  return owner.session.rpc("planning_change_window", { p_id: id, p_action: action, ...extra });
}

try {
  await eventually(async () => (await fetch(origin + "/login").catch(() => null))?.ok);
  const launch = browserLaunchOptions();
  browser = await chromium.launch({ ...launch, args: ["--no-sandbox"] });

  stage = "Admin grant, staff password login, template and window management";
  const admin = await seed("admin", "admin");
  fixtureAdmin = admin;
  const staff = await seed("staff", "planner");
  const ungranted = await seed("staff", "ungranted");
  const student = await seed("student", "student");
  const teammate = await seed("student", "teammate");
  const outsider = await seed("student", "outsider");
  assert((await ungranted.session.rpc("planning_save_template", { p_id: null, p_title: title, p_description: "", p_category: null })).error);
  assert((await staff.session.rpc("planning_save_editor", { p_email: ungranted.email, p_grant: true })).error);
  ok(await admin.session.rpc("planning_save_editor", { p_email: staff.email, p_grant: true }));
  const desk = await tab(1440);
  await staffLogin(desk, staff);
  await desk.locator("aside").getByRole("link", { name: "Planning & Calendar" }).click();
  await desk.waitForURL(origin + "/planning");
  await desk.getByText("Project templates", { exact: true }).click();
  await desk.getByLabel("Template title").fill(title);
  await desk.getByLabel("Project category").selectOption("First Meet");
  await desk.getByRole("button", { name: "Save template" }).click();
  await desk.getByRole("status").filter({ hasText: "Planning changes saved" }).waitFor();
  const template = ok(await staff.session.from("planning_templates").select("id").eq("title", title).single()).id;
  const group = ok(await staff.session.rpc("planning_save_group", { p_name: "Committee audience " + tag, p_emails: [teammate.email] }));
  await desk.reload();
  await desk.getByText("New submission window", { exact: true }).click();
  await desk.locator("select[name=template]").selectOption(template);
  await desk.getByLabel("Year basis").selectOption("academic");
  await desk.getByLabel("Period starts").fill((year - 1) + "-08-01");
  await desk.getByLabel("Period ends").fill((year + 1) + "-07-31");
  await desk.getByLabel("Submissions open (Bangkok)").fill(open);
  await desk.getByLabel("Submissions close (Bangkok)").fill(close);
  await desk.getByLabel("Name", { exact: true }).fill("Committee");
  await desk.locator("select[name=kind]").selectOption("organization");
  await desk.getByLabel("Authorized submitter emails").fill(student.email);
  await desk.getByLabel("Notification group").selectOption(group);
  await desk.getByText("1 authorized to submit · 2 notification recipients").waitFor();
  await desk.getByLabel("Opening announcement (days)").fill("0");
  await desk.getByRole("button", { name: "Save draft" }).click();
  await desk.waitForURL(url => url.searchParams.has("window"));
  const windowId = new URL(desk.url()).searchParams.get("window");
  windowIds.push(windowId);
  assert.equal(ok(await student.session.from("planning_windows").select("id").eq("id", windowId)).length, 0);
  await desk.getByRole("button", { name: "Publish window" }).click();
  await desk.getByText("open · Soft deadline · academic year", { exact: true }).first().waitFor();
  assert.equal(ok(await outsider.session.from("planning_windows").select("id").eq("id", windowId)).length, 0);
  const unit = ok(await student.session.from("planning_units").select("id,expected_count").eq("window_id", windowId).single());
  assert.equal(unit.expected_count, 1);
  assert.equal(ok(await student.session.from("planning_recipients").select("email").eq("unit_id", unit.id)).length, 1);
  assert.equal(ok(await teammate.session.rpc("planning_can_submit", { p_unit: unit.id })), false);
  assert((await student.session.from("planning_windows").update({ strict_deadline: true }).eq("id", windowId)).error);
  await desk.getByRole("link", { name: "Annual timeline" }).click();
  await desk.waitForURL(url => url.searchParams.get("view") === "timeline");
  assert(await desk.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.PLANNING_SCREENSHOTS) await desk.screenshot({ path: resolve(process.env.PLANNING_SCREENSHOTS, "planning-desktop.png"), fullPage: true });
  const denied = await tab(1280);
  await staffLogin(denied, ungranted);
  assert.equal(await denied.locator("aside").getByRole("link", { name: "Planning & Calendar" }).count(), 0);
  await denied.goto(origin + "/planning");
  await denied.waitForURL(origin + "/unauthorized");
  console.log("PASS planning grants, unauthorized Staff, role isolation, draft/publish and desktop timeline");

  stage = "Student OTP, mobile drawer and linked officer drafts";
  const mobile = await tab(375);
  await studentLogin(mobile, student);
  await mobile.getByRole("button", { name: "Open workspace navigation" }).click();
  const drawer = mobile.getByRole("dialog", { name: "ISE Workspace" });
  await drawer.getByRole("link", { name: "Planning & Calendar" }).click();
  await mobile.waitForURL(origin + "/planning");
  await mobile.getByRole("heading", { name: title }).waitFor();
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.PLANNING_SCREENSHOTS) await mobile.screenshot({ path: resolve(process.env.PLANNING_SCREENSHOTS, "planning-mobile.png"), fullPage: true });
  const advisor = ok(await service.from("ise_project_advisors").select("id").eq("active", true).limit(1).single());
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const attachment = { name: "synthetic.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) };
  async function createProject(suffix, linked = true, windowTitle = title) {
    await mobile.goto(origin + (linked ? "/planning" : "/projects/new"));
    if (linked) {
      await mobile.locator("article").filter({ has: mobile.getByRole("heading", { name: windowTitle, exact: true }) }).getByRole("link", { name: "Create Project", exact: true }).click();
      await mobile.getByText(/Planning submission for/).waitFor();
    }
    const projectTitle = title + " " + suffix;
    await mobile.locator("[name=title]").fill(projectTitle);
    await mobile.locator("[name=advisorId]").selectOption(advisor.id);
    await mobile.locator("[name=startDate]").fill("2090-10-01");
    await mobile.locator("[name=endDate]").fill("2090-10-02");
    await mobile.locator('input[type="file"]').setInputFiles(attachment);
    await mobile.getByRole("button", { name: "Save Draft" }).click();
    await mobile.waitForURL(url => /^\/projects\/[\da-f-]{36}/.test(url.pathname));
    return ok(await service.from("projects").select("id,planning_unit_id,intake_model").eq("title", projectTitle).single());
  }
  const first = await createProject("one");
  const second = await createProject("two");
  const adHoc = await createProject("ad hoc", false);
  assert.equal(first.planning_unit_id, unit.id);
  assert.equal(first.intake_model, "officer_v1");
  assert.equal(adHoc.planning_unit_id, null);
  const progress = async () => ok(await staff.session.rpc("planning_progress", { p_window: windowId }))[0];
  assert.equal((await progress()).drafts, 2);
  assert.equal((await progress()).submitted, 0);
  console.log("PASS Student OTP, mobile navigation, PDF drafts and ad hoc creation");

  stage = "concurrent claims, soft deadlines, concurrent submissions and suppression";
  const claims = (await Promise.all([service.rpc("planning_claim_delivery", { p_limit: 8 }), service.rpc("planning_claim_delivery", { p_limit: 8 })])).flatMap(ok);
  assert.equal(new Set(claims.map(row => row.id)).size, claims.length);
  const deliveries = ok(await staff.session.from("planning_deliveries").select("id,status").eq("window_id", windowId));
  assert.equal(deliveries.length, 2);
  assert(deliveries.every(row => row.status === "claimed"));
  assert.equal(ok(await service.rpc("planning_delivery_eligible", { p_id: deliveries[0].id })).length, 1);
  const submit = projectId => student.session.rpc("intake_project_transition", { p_project_id: projectId, p_action: "submit", p_expected_status: "draft" });
  setWindowTimes(windowId, new Date(now - 60000).toISOString());
  const outcome = await Promise.all([submit(first.id), submit(first.id), submit(second.id)]);
  assert.equal(outcome.filter(result => !result.error).length, 2, outcome.map(result => result.error?.message ?? "ok").join(" | "));
  assert.equal((await progress()).submitted, 2);
  assert.equal((await progress()).late, 2);
  ok(await change(staff, windowId, "extend", { p_close: local(now + 7200_000), p_reason: "Synthetic soft extension" }));
  assert.equal(ok(await service.rpc("planning_delivery_eligible", { p_id: deliveries[0].id })).length, 0);
  assert.equal(ok(await teammate.session.from("projects").select("id").eq("id", first.id)).length, 0);
  console.log("PASS concurrent officer submissions, soft late recording, private projects, concurrent reminder claims");

  stage = "strict deadline, extensions, recurrence and open target";
  const strictTemplate = ok(await staff.session.rpc("planning_save_template", { p_id: null, p_title: title + " strict", p_description: "", p_category: null }));
  const strictWindow = await draft(staff, strictTemplate, { opensAt: local(now + 300_000), units: [
    { label: "Individual", kind: "individual", expected: 1, submitters: [student.email] },
    { label: "Open", kind: "open", expected: null, submitters: [teammate.email] }
  ], rules: { opening: 0, extension: 0 } });
  const expectedOpen = new Date(local(now + 300_000) + ":00+07:00").toISOString();
  const stored = ok(await staff.session.from("planning_windows").select("opens_at").eq("id", strictWindow).single());
  assert.equal(new Date(stored.opens_at).toISOString(), expectedOpen);
  ok(await change(staff, strictWindow, "publish"));
  const openUnit = ok(await staff.session.from("planning_units").select("expected_count").eq("window_id", strictWindow).eq("kind", "open").single());
  assert.equal(openUnit.expected_count, null);
  const strictProject = await createProject("strict", true, title + " strict");
  assert.match((await submit(strictProject.id)).error.message, /outside its submission period/);
  setWindowTimes(strictWindow, new Date(now - 120_000).toISOString(), new Date(now - 3600_000).toISOString());
  assert.match((await submit(strictProject.id)).error.message, /outside its submission period/);
  assert((await change(ungranted, strictWindow, "extend", { p_close: close, p_reason: "Recovery of synthetic deadline" })).error);
  ok(await change(staff, strictWindow, "extend", { p_close: close, p_reason: "Synthetic extension" }));
  const history = ok(await staff.session.from("planning_extensions").select("reason, actor_id").eq("window_id", strictWindow).single());
  assert.deepEqual(history, { reason: "Synthetic extension", actor_id: staff.user.id });
  ok(await submit(strictProject.id));
  const recurrence = ok(await staff.session.rpc("planning_next_year", { p_id: strictWindow, p_start: (year + 1) + "-08-01", p_end: (year + 2) + "-07-31",
    p_open: (year + 1) + "-12-31T23:55", p_close: (year + 2) + "-01-01T00:05" }));
  windowIds.push(recurrence);
  assert.equal(ok(await staff.session.from("planning_windows").select("status").eq("id", recurrence).single()).status, "draft");
  assert.equal(ok(await student.session.from("planning_windows").select("id").eq("id", recurrence)).length, 0);
  console.log("PASS Bangkok timestamp storage, strict opening/closing, audited extension, individual/open targets and private cross-year copy");

  stage = "authenticated scheduler and deduplication";
  const scheduler = origin + "/api/planning-reminders/run";
  assert.equal((await fetch(scheduler, { method: "POST" })).status, 401);
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(scheduler, { method: "POST", headers: { authorization: "Bearer " + secret } });
    assert.equal(response.status, 200);
  }
  const notices = ok(await service.from("notification_logs").select("dedupe_key").eq("planning_window_id", strictWindow));
  assert(notices.length >= 1);
  assert.equal(new Set(notices.map(row => row.dedupe_key)).size, notices.length);
  console.log("PASS protected scheduler endpoint, in-app dispatch and deduplication");

  stage = "officer revisions and rejected submission counts";
  const officer = (projectId, action, extra = {}) => admin.session.rpc("intake_project_transition", {
    p_project_id: projectId, p_action: action, ...extra
  });
  const latestAttachment = async projectId => {
    const attachment = ok(await service.from("project_documents").select("id").eq("project_id", projectId).single());
    return ok(await service.from("project_document_versions").select("id").eq("document_id", attachment.id).eq("active", true).single()).id;
  };
  ok(await officer(strictProject.id, "claim"));
  ok(await officer(strictProject.id, "revision", {
    p_reviewed_version_id: await latestAttachment(strictProject.id), p_reason: "Synthetic revision after closing"
  }));
  setWindowTimes(strictWindow, new Date(now - 120_000).toISOString());
  ok(await student.session.rpc("intake_project_transition", {
    p_project_id: strictProject.id, p_action: "submit", p_expected_status: "revision_required"
  }));
  const strictProgress = ok(await staff.session.rpc("planning_progress", { p_window: strictWindow }));
  const strictUnits = ok(await staff.session.from("planning_units").select("id,kind").eq("window_id", strictWindow));
  const individualId = strictUnits.find(row => row.kind === "individual").id;
  assert.equal(strictProgress.find(row => row.unit_id === individualId).submitted, 1);
  ok(await officer(second.id, "claim"));
  ok(await officer(second.id, "reject", {
    p_reviewed_version_id: await latestAttachment(second.id), p_reason: "Synthetic application rejected"
  }));
  assert.equal((await progress()).submitted, 1);
  console.log("PASS existing officer claim and revision after strict close, reject removes one completed submission");
} catch (error) {
  console.error("Planning verification failed at " + stage + ": " + error.message);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (fixtureAdmin) await Promise.all(windowIds.map(id => change(fixtureAdmin, id, "archive")));
  app.kill();
}
