import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "./types";

const mocked = vi.hoisted(() => {
  const state = { role: "admin", active: true, authenticated: true, profileError: false, project: null as Project | null,
    rpcError: null as { code: string; message: string } | null, targetActive: true };
  const actorId = "11111111-1111-4111-8111-111111111111";
  const requesterId = "22222222-2222-4222-8222-222222222222";
  const targetId = "33333333-3333-4333-8333-333333333333";
  const rpc = vi.fn(async () => ({ data: {}, error: state.rpcError }));
  const client = { auth: { getUser: async () => ({ data: { user: state.authenticated ? { id: actorId } : null }, error: null }) },
    from: vi.fn(() => {
      let selectedId = actorId;
      const query = { select: () => query, eq: (_key: string, value: string) => { selectedId = value; return query; },
        maybeSingle: async () => ({ data: selectedId === actorId ? { id: actorId, role: state.role, is_active: state.active } : { id: targetId, role: "admin", is_active: state.targetActive }, error: state.profileError ? { code: "denied" } : null }) };
      return query;
    }), rpc };
  return { state, actorId, requesterId, targetId, rpc, client };
});
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => mocked.client }));
vi.mock("@/lib/data", () => ({ getIntakeProject: async () => mocked.state.project,
  listIntakeProfiles: async () => [mocked.actorId, mocked.requesterId, mocked.targetId].map((id) => ({ id, displayName: id, role: "admin", isActive: true, position: null })) }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`Redirect: ${url}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { activateIntakeWorkflowAction, saveIntakeWorkflowAction, transitionIntakeProjectAction } from "../app/actions/intake";

const projectId = "44444444-4444-4444-8444-444444444444";
const versionId = "55555555-5555-4555-8555-555555555555";
function project() { return { id: projectId, status: "staff_review", intakeModel: "officer_v1", initialReviewStatus: "in_review",
  assignedStaff: { id: mocked.actorId }, student: { id: mocked.requesterId }, workflow: [],
  documents: [{ documentType: "Attachment", versions: [{ id: versionId, active: true, fileSize: 10, uploadedAt: "2026-12-01T00:00:00Z" }] }] } as unknown as Project; }
function form(action = "review_pass", extra: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ action, expectedStatus: mocked.state.project?.status ?? "staff_review", reviewedVersionId: versionId, reason: "A reviewed reason", ...extra })) data.set(key, value);
  return data;
}
function draft() { mocked.state.project = { ...project(), status: "staff_approved", initialReviewStatus: "passed" }; }
function workflow() { const data = new FormData(); data.set("workflowJson", JSON.stringify([{ name: "Officer decision", role: "admin", mode: "sequential", selectionMode: "any_active_role", approverIds: [], completionRule: "any", minimumApprovals: null, requiresSignature: false, dueAt: null }])); return data; }
beforeEach(() => { vi.clearAllMocks(); Object.assign(mocked.state, { role: "admin", active: true, authenticated: true, profileError: false, project: project(), rpcError: null, targetActive: true }); });
describe("intake actions with mocked user client (not deployed RLS)", () => {
  it.each(["student", "staff", "approver"])("rejects %s actors before RPC", async (role) => {
    mocked.state.role = role;
    await expect(transitionIntakeProjectAction(projectId, form())).rejects.toThrow("/unauthorized");
    expect(mocked.rpc).not.toHaveBeenCalled();
  });
  it("rejects disabled, unverified and failed-profile actors", async () => {
    mocked.state.active = false;
    await expect(activateIntakeWorkflowAction(projectId)).rejects.toThrow("/unauthorized");
    mocked.state.active = true; mocked.state.authenticated = false;
    await expect(saveIntakeWorkflowAction(projectId, workflow())).rejects.toThrow("/login");
    mocked.state.authenticated = true; mocked.state.profileError = true;
    await expect(transitionIntakeProjectAction(projectId, form())).rejects.toThrow("/unauthorized");
    expect(mocked.rpc).not.toHaveBeenCalled();
  });
  it("uses only the authenticated actor and exact viewed status/version RPC parameters", async () => {
    await expect(transitionIntakeProjectAction(projectId, form("review_pass", { actorId: mocked.targetId }))).rejects.toThrow("message=");
    expect(mocked.rpc).toHaveBeenCalledExactlyOnceWith("intake_project_transition", { p_project_id: projectId, p_action: "review_pass", p_reason: "A reviewed reason", p_case_owner_id: null, p_reviewed_version_id: versionId, p_expected_status: "staff_review" });
  });
  it("rejects other-owner review, stale status and stale evidence without RPC", async () => {
    mocked.state.project!.assignedStaff!.id = mocked.targetId;
    await expect(transitionIntakeProjectAction(projectId, form())).rejects.toThrow("error=");
    mocked.state.project = project();
    await expect(transitionIntakeProjectAction(projectId, form("review_pass", { expectedStatus: "submitted" }))).rejects.toThrow("changed");
    await expect(transitionIntakeProjectAction(projectId, form("review_pass", { reviewedVersionId: mocked.targetId }))).rejects.toThrow("changed");
    expect(mocked.rpc).not.toHaveBeenCalled();
  });
  it("requires meaningful reasons and active reassignment targets", async () => {
    await expect(transitionIntakeProjectAction(projectId, form("revision", { reason: "x" }))).rejects.toThrow("5+characters");
    mocked.state.targetActive = false;
    await expect(transitionIntakeProjectAction(projectId, form("reassign", { caseOwnerId: mocked.targetId }))).rejects.toThrow("active+intake+officer");
    expect(mocked.rpc).not.toHaveBeenCalled();
  });
  it("allows another active admin to release without impersonating the owner", async () => {
    mocked.state.project!.assignedStaff!.id = mocked.targetId;
    await expect(transitionIntakeProjectAction(projectId, form("release"))).rejects.toThrow("message=");
    expect(mocked.rpc).toHaveBeenCalledWith("intake_project_transition", expect.objectContaining({ p_action: "release", p_reviewed_version_id: null }));
  });
  it("validates pools against the requester, allows the officer and only saves a draft", async () => {
    draft();
    await expect(saveIntakeWorkflowAction(projectId, workflow())).rejects.toThrow("Workflow+draft+saved");
    expect(mocked.rpc).toHaveBeenCalledExactlyOnceWith("save_intake_workflow", { p_project_id: projectId, p_intent: "save", p_steps: [expect.objectContaining({ role: "admin", mode: "sequential", approverIds: [mocked.actorId, mocked.targetId] })] });
  });
  it("blocks default reset, malformed workflow, pre-review save and active reconfiguration", async () => {
    await expect(saveIntakeWorkflowAction(projectId, workflow())).rejects.toThrow("error=");
    draft(); const restore = workflow(); restore.set("intent", "restore_default");
    await expect(saveIntakeWorkflowAction(projectId, restore)).rejects.toThrow("explicit");
    const malformed = new FormData(); malformed.set("workflowJson", "[null]");
    await expect(saveIntakeWorkflowAction(projectId, malformed)).rejects.toThrow("Check");
    mocked.state.project!.workflowActivatedAt = "now";
    await expect(saveIntakeWorkflowAction(projectId, workflow())).rejects.toThrow("error=");
    expect(mocked.rpc).not.toHaveBeenCalled();
  });
  it("activates only a saved, owner-controlled passed workflow", async () => {
    draft();
    await expect(activateIntakeWorkflowAction(projectId)).rejects.toThrow("Save+a+complete");
    mocked.state.project!.workflow = [{}] as Project["workflow"];
    await expect(activateIntakeWorkflowAction(projectId)).rejects.toThrow("message=");
    expect(mocked.rpc).toHaveBeenCalledExactlyOnceWith("activate_intake_workflow", { p_project_id: projectId });
  });
  it("reports unavailable RPCs without synthetic success", async () => {
    mocked.state.rpcError = { code: "PGRST202", message: "RPC not found" };
    await expect(transitionIntakeProjectAction(projectId, form())).rejects.toThrow("unavailable+in+this+environment");
  });
});
