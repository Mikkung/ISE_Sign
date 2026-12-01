import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => {
  const ids = { actor: "11111111-1111-4111-8111-111111111111", requester: "22222222-2222-4222-8222-222222222222",
    assignment: "33333333-3333-4333-8333-333333333333", project: "44444444-4444-4444-8444-444444444444",
    document: "55555555-5555-4555-8555-555555555555", source: "66666666-6666-4666-8666-666666666666", signed: "77777777-7777-4777-8777-777777777777" };
  const state = { failure: "assignment", evidence: "recorded", certificate: "error", failed: false, committed: false,
    completed: false, activeSigned: false, certificateReads: 0, sourceHash: "" };
  const calls: Array<{ client: string; table: string; op: string; value?: unknown; filters: Record<string, unknown> }> = [];
  const remove = vi.fn(async () => ({ error: null }));
  const upload = vi.fn(async () => ({ error: null }));
  const rpc = vi.fn(async (_name: string, args: { p_restore_source?: boolean }) => {
    state.activeSigned = !args.p_restore_source; return { data: {}, error: null };
  });
  function query(client: string, table: string) {
    let op = "select", value: unknown;
    const filters: Record<string, unknown> = {};
    const result = () => {
      calls.push({ client, table, op, value, filters: { ...filters } });
      const ok = (data: unknown = null) => ({ data, error: null });
      const fail = (code = "XX000") => { state.failed = true; return { data: null, error: { code, message: "Injected follow-up failure" } }; };
      if (table === "profiles") return ok({ id: ids.actor, role: "approver", is_active: true, display_name: "Actual signer", position: null });
      if (table === "projects") {
        if (op === "update") { state.completed = true; return ok(); }
        return ok({ id: ids.project, intake_model: "officer_v1", status: "approval_pending", student_id: ids.requester,
          requester_id: ids.requester, completed_at: state.completed ? "2026-12-01T08:00:00Z" : null });
      }
      if (table === "workflow_assignments") {
        if (op === "update") return state.failure === "assignment" ? fail() : ok();
        return ok({ id: ids.assignment, approver_id: ids.actor, status: "waiting", workflow_step_id: "step",
          step: { id: "step", project_id: ids.project, name: "Faculty approval", status: "in_progress", assignee_role: "approver",
            certification_required: true, revision_allowed: true, project: { code: "FIXTURE", title: "Fixture", status: "approval_pending" } } });
      }
      if (table === "project_documents") return ok([{ id: ids.document }]);
      if (table === "project_document_versions") {
        if (op === "insert") return ok({ id: ids.signed });
        if (op !== "select") throw new Error("Unexpected document metadata cleanup");
        if (value === "version_number") return ok([{ version_number: 1 }]);
        return ok({ id: state.activeSigned ? ids.signed : ids.source, document_id: ids.document, version_number: 1,
          sha256_hash: state.sourceHash, storage_bucket: "project-documents", storage_path: "fixture/source.pdf",
          original_file_name: "fixture.pdf", mime_type: "application/pdf", file_size: 3 });
      }
      if (table === "approval_actions") {
        if (op === "insert") { state.committed = true; return ok({ id: "committed-approval" }); }
        if (client === "service" && state.failed) return state.evidence === "error" ? fail("42501") : ok({ id: "committed-approval" });
        return ok();
      }
      if (table === "workflow_steps") return op === "select" ? ok([{ id: "step", step_order: 1, name: "Faculty approval", status: "in_progress",
        completion_rule: "all", minimum_approvals: null, workflow_assignments: [{ id: ids.assignment, status: "approved" }] }]) : ok();
      if (table === "certificates") {
        if (op === "select") { state.certificateReads++; return ok(state.certificate === "existing" || (state.certificate === "duplicate-existing" && state.certificateReads > 1) ? { id: "certificate" } : null); }
        if (op !== "insert") throw new Error("Immutable certificate must not be updated or upserted");
        if (state.certificate.startsWith("duplicate")) return fail("23505");
        return fail();
      }
      if (table === "approval_signature_stamps") return op === "select" ? ok([]) : state.failure === "stamp" ? fail() : ok();
      return ok();
    };
    const q = {
      select: (selection: string) => { if (op === "select") value = selection; return q; },
      eq: (key: string, filter: unknown) => { filters[key] = filter; return q; }, in: () => q, order: () => q, limit: () => q,
      insert: (data: unknown) => { op = "insert"; value = data; return q; },
      update: (data: unknown) => { op = "update"; value = data; return q; },
      upsert: (data: unknown) => { op = "upsert"; value = data; return q; },
      delete: () => { op = "delete"; return q; },
      maybeSingle: async () => result(), single: async () => result(),
      then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve().then(result).then(resolve, reject)
    };
    return q;
  }
  const storage = { from: () => ({ upload, remove, download: async () => ({ data: new Blob(["pdf"]), error: null }) }) };
  const client = { auth: { getUser: async () => ({ data: { user: { id: ids.actor, app_metadata: { provider: "fixture" } } }, error: null }) }, from: (table: string) => query("user", table), storage, rpc };
  const service = { from: (table: string) => query("service", table), storage, rpc };
  return { ids, state, calls, remove, upload, rpc, client, service };
});

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => mock.client }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => mock.state.failed && mock.state.evidence === "unavailable" ? null : mock.service }));
vi.mock("@/lib/signatures", () => ({ signatureStoragePath: () => "fixture/signature.png", parseVisualApprovalForm: () => ({ ok: true,
  sourceDocumentVersionId: mock.ids.source, method: "drawn", signature: { mimeType: "image/png", bytes: Buffer.from("png") },
  saveSignature: false, placementPreset: "automatic", placement: null }) }));
vi.mock("@/lib/pdf-signing", () => ({ getPdfPageCount: async () => 1,
  resolveAutomaticSignaturePlacement: () => ({ placement: { pageNumber: 1, xRatio: 0.1, yRatio: 0.1, widthRatio: 0.2, heightRatio: 0.1 }, appendSignaturePage: false }),
  stampPdfWithSignature: async () => ({ bytes: Buffer.from("signed"), sha256Hash: "a".repeat(64) }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`Redirect: ${decodeURIComponent(url.replaceAll("+", " "))}`); } }));

import { approvalDecisionAction } from "../app/actions/projects";

beforeEach(() => {
  vi.clearAllMocks(); mock.calls.length = 0;
  Object.assign(mock.state, { failure: "assignment", evidence: "recorded", certificate: "error", failed: false, committed: false,
    completed: false, activeSigned: false, certificateReads: 0, sourceHash: createHash("sha256").update("pdf").digest("hex") });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
async function approve() {
  const data = new FormData(); data.set("decision", "approved"); data.set("certify", "on");
  // Caller-controlled actor fields must not scope the trusted evidence read.
  data.set("approverId", mock.ids.requester);
  return approvalDecisionAction(mock.ids.assignment, data);
}
function expectRetainedEvidence() {
  expect(mock.state.committed).toBe(true);
  expect(mock.state.activeSigned).toBe(true);
  expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("set_project_signed_document_active", {
    p_signed_version_id: mock.ids.signed, p_user_id: mock.ids.actor, p_restore_source: false
  });
  expect(mock.remove).not.toHaveBeenCalled();
  expect(mock.calls.filter((call) => call.table === "project_document_versions" && ["update", "delete"].includes(call.op))).toEqual([]);
}
describe("full approval action reconciliation with mocked I/O, not deployed RLS", () => {
  it("does not restore or delete signed evidence when post-insert assignment bookkeeping fails", async () => {
    await expect(approve()).rejects.toThrow("Your approval was recorded, but follow-up processing needs officer reconciliation. Do not submit another decision.");
    expectRetainedEvidence();
    expect(mock.calls).toContainEqual(expect.objectContaining({ client: "service", table: "approval_actions", op: "select",
      filters: { assignment_id: mock.ids.assignment, approver_id: mock.ids.actor } }));
  });
  it.each(["error", "unavailable"])("retains evidence when trusted outcome lookup is %s", async (evidence) => {
    mock.state.evidence = evidence;
    await expect(approve()).rejects.toThrow("The approval outcome could not be confirmed. Document evidence has been retained for officer reconciliation.");
    expectRetainedEvidence();
  });
  it("preserves evidence and reports reconciliation when certificate INSERT fails", async () => {
    mock.state.failure = "certificate";
    await expect(approve()).rejects.toThrow("Your approval was recorded");
    expectRetainedEvidence();
    expect(mock.calls.filter((call) => call.table === "certificates" && call.op === "insert")).toHaveLength(1);
    expect(mock.calls.some((call) => call.table === "certificates" && ["update", "upsert"].includes(call.op))).toBe(false);
  });
  it("does not replace an existing immutable certificate; recorded stamp failure still retains evidence", async () => {
    mock.state.failure = "stamp"; mock.state.certificate = "existing";
    await expect(approve()).rejects.toThrow(/recorded|reconciliation/);
    expectRetainedEvidence();
    expect(mock.calls.filter((call) => call.table === "certificates" && call.op !== "select")).toEqual([]);
  });
  it.each(["duplicate-existing", "duplicate-missing"])("handles certificate 23505 only with confirmed existing evidence: %s", async (certificate) => {
    mock.state.failure = "stamp"; mock.state.certificate = certificate;
    await expect(approve()).rejects.toThrow(/recorded|reconciliation/);
    expectRetainedEvidence();
    expect(mock.state.certificateReads).toBe(2);
    const stamps = mock.calls.filter((call) => call.table === "approval_signature_stamps" && call.op === "insert");
    expect(stamps).toHaveLength(certificate === "duplicate-existing" ? 1 : 0);
  });
});
