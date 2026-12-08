import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";
import { checkLoopback } from "./bind-loopback.mjs";

await checkLoopback();
const api = "http://127.0.0.1:57321";
const storageContainer = "supabase_storage_ise-portable-uat";
const key = name => execFileSync("docker", ["exec", storageContainer, "printenv", name], {
  encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]
}).trim();
const service = createClient(api, key("SERVICE_KEY"), { auth: { persistSession: false } });
const studentClient = createClient(api, key("ANON_KEY"), { auth: { persistSession: false } });
const ok = result => { assert(!result.error, result.error?.message); return result.data; };
const storage = service.storage.from("project-documents");
const pdf = await PDFDocument.create();
pdf.addPage().drawText("Isolated cleanup fixture");
const bytes = Buffer.from(await pdf.save());
const hash = createHash("sha256").update(bytes).digest("hex");

async function user(role) {
  const password = randomUUID();
  const email = `cleanup-${role}-${randomUUID()}@example.invalid`;
  const { user: { id } } = ok(await service.auth.admin.createUser({ email, password, email_confirm: true }));
  ok(await service.from("profiles").update({ role, is_active: true }).eq("id", id));
  return { id, email, password };
}
const actor = await user("admin");
const outsider = await user("student");
ok(await studentClient.auth.signInWithPassword(outsider));
const stage = (actorId, projects) => service.rpc("stage_test_project_cleanup", { p_actor: actorId, p_project_ids: projects });
const list = async projects => ok(await service.rpc("test_project_cleanup_objects", { p_project_ids: projects }));
const finish = (projects) => service.rpc("finish_test_project_cleanup", { p_actor: actor.id, p_project_ids: projects });
const exists = async id => Boolean(ok(await service.from("projects").select("id").eq("id", id).maybeSingle()));

async function fixture(count, planningUnit) {
  const project = randomUUID();
  const advisor = ok(await service.from("ise_project_advisors").select("id").eq("active", true).limit(1).single()).id;
  const client = planningUnit ? studentClient : service;
  ok(await client.from("projects").insert({ id: project, title: "Synthetic cleanup fixture",
    status: "draft", academic_program: "ISE", project_type_category: "First Meet", advisor_id: advisor,
    student_id: outsider.id, requester_id: outsider.id, start_date: "2090-10-01", end_date: "2090-10-02",
    ...(planningUnit ? { planning_unit_id: planningUnit } : {}) }));
  const paths = [];
  for (let index = 0; index < count; index++) {
    const document = randomUUID();
    const path = `${project}/${document}/v1-fixture.pdf`;
    ok(await service.from("project_documents").insert({ id: document, project_id: project, document_type: "Synthetic PDF " + index }));
    ok(await storage.upload(path, bytes, { contentType: "application/pdf" }));
    ok(await service.from("project_document_versions").insert({ document_id: document, version_number: 1,
      original_file_name: "fixture.pdf", storage_path: path, sha256_hash: hash, file_size: bytes.length, mime_type: "application/pdf",
      uploaded_by: outsider.id, active: true }));
    paths.push(path);
  }
  return { project, paths };
}

const selected = await fixture(2);
const unrelated = await fixture(1);
const ids = [selected.project];
assert((await studentClient.rpc("stage_test_project_cleanup", { p_actor: actor.id, p_project_ids: ids })).error);
assert((await studentClient.rpc("admin_delete_test_projects", { p_project_ids: ids })).error);
assert((await stage(outsider.id, ids)).error);
assert((await storage.remove(selected.paths)).error);
assert(await exists(selected.project));
ok(await stage(actor.id, ids));
assert.equal((await list(ids)).filter(object => object.present).length, 2);
assert((await finish(ids)).error);
ok(await storage.remove([selected.paths[0]]));
assert((await finish(ids)).error);
assert(await exists(selected.project));
assert.equal((await list(ids)).filter(object => object.present).length, 1);
assert((await storage.remove(unrelated.paths)).error);
ok(await stage(actor.id, ids));
ok(await storage.remove([selected.paths[1]]));
assert.equal((await list(ids)).every(object => !object.present), true);
assert.equal(ok(await finish(ids)).deletedCount, 1);
assert.equal(await exists(selected.project), false);
assert.equal(ok(await finish(ids)).deletedCount, 0);
assert(await exists(unrelated.project));
assert(ok(await storage.info(unrelated.paths[0])));
console.log("PASS scoped Storage trigger, authorization, partial removal, missing objects, retry, and unrelated project protection");

const adminClient = createClient(api, key("ANON_KEY"), { auth: { persistSession: false } });
ok(await adminClient.auth.signInWithPassword(actor));
const time = offset => new Date(Date.now() + 7 * 3600_000 + offset).toISOString().slice(0, 16);
const year = Number(time(0).slice(0, 4));
const template = ok(await adminClient.rpc("planning_save_template", {
  p_id: null, p_title: "Synthetic cleanup planning fixture", p_description: "", p_category: null
}));
const windowId = ok(await adminClient.rpc("planning_save_draft", { p_id: null, p_template: template, p_draft: {
  periodKind: "academic", periodStart: (year - 1) + "-08-01", periodEnd: (year + 1) + "-07-31",
  opensAt: time(-3600_000), closesAt: time(3600_000), units: [
    { label: "Individual fixture", kind: "individual", expected: 1, submitters: [outsider.email] }
  ]
} }));
ok(await adminClient.rpc("planning_change_window", { p_id: windowId, p_action: "publish" }));
const unit = ok(await studentClient.from("planning_units").select("id").eq("window_id", windowId).single());
const planned = await fixture(1, unit.id);
ok(await stage(actor.id, [planned.project]));
ok(await storage.remove(planned.paths));
assert.equal(ok(await finish([planned.project])).deletedCount, 1);
assert.equal(await exists(planned.project), false);
assert(ok(await adminClient.from("planning_windows").select("id").eq("id", windowId).single()));
ok(await adminClient.rpc("planning_change_window", { p_id: windowId, p_action: "archive" }));
console.log("PASS planned project cleanup preserves the planning window and responsibility");
