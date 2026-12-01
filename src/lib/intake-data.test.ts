import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getIntakeProject, listIntakeTemplates, loadIntakeWorkspace, mapProject } from "./data";
import { parseIntakeFilters } from "./intake";

function fakeClient(error: { code: string; message: string } | null = null) {
  const requests: { method: string; args: unknown[] }[][] = [];
  const client = { from: vi.fn((table: string) => {
    const calls: { method: string; args: unknown[] }[] = [{ method: "from", args: [table] }]; requests.push(calls);
    let head = false;
    const result = () => ({ data: head ? null : [], count: 26, error });
    const query: Record<string, unknown> = {};
    for (const method of ["select", "eq", "neq", "is", "not", "in", "gte", "lt", "or", "order", "range"]) {
      query[method] = (...args: unknown[]) => { calls.push({ method, args }); if (method === "select") head = (args[1] as { head?: boolean } | undefined)?.head ?? false; return query; };
    }
    query.maybeSingle = async () => result();
    query.then = (resolve: (value: unknown) => void) => Promise.resolve(result()).then(resolve);
    return query;
  }) };
  return { client: client as unknown as SupabaseClient, from: client.from, requests };
}
describe("intake user-client query contracts, not live RLS", () => {
  it("selects and maps template certification flags without dropping true or false", async () => {
    const select = vi.fn();
    const query = { select, eq: () => query, order: async () => ({ error: null, data: [{ id: "template", name: "Template", active: true, project_type: null,
      workflow_template_steps: [true, false].map((required, index) => ({ name: `Step ${index}`, mode: "sequential", completion_rule: "any", minimum_approvals: null, step_order: index + 1, certification_required: required })) }] }) };
    select.mockReturnValue(query);
    const templates = await listIntakeTemplates({ from: () => query } as unknown as SupabaseClient);
    expect(select.mock.calls[0][0]).toContain("certification_required");
    expect(templates[0].steps.map((step) => step.certificationRequired)).toEqual([true, false]);
  });
  it("counts every filtered tab and paginates at the database boundary", async () => {
    const fake = fakeClient();
    const result = await loadIntakeWorkspace(fake.client, parseIntakeFilters({ tab: "all", q: "name),status.eq.completed", requester: "mail@example.invalid", type: "Travel", from: "2026-12-01", to: "2026-12-31", page: "2" }), "actor");
    expect(result).toMatchObject({ page: 2, pages: 2, total: 26, items: [] });
    expect(fake.requests).toHaveLength(8);
    for (const calls of fake.requests) {
      expect(calls).toContainEqual({ method: "eq", args: ["intake_model", "officer_v1"] });
      expect(calls).toContainEqual({ method: "neq", args: ["status", "draft"] });
      expect(calls).toContainEqual({ method: "gte", args: ["submitted_at", "2026-12-01T00:00:00+07:00"] });
      expect(calls).toContainEqual({ method: "lt", args: ["submitted_at", "2027-01-01T00:00:00+07:00"] });
      expect(String(calls.find((call) => call.method === "or")?.args[0])).not.toContain("status.eq.completed");
    }
    expect(fake.requests[7]).toContainEqual({ method: "range", args: [25, 49] });
    expect(fake.requests[0]).toContainEqual({ method: "is", args: ["assigned_staff_id", null] });
    expect(fake.requests[1]).toContainEqual({ method: "eq", args: ["assigned_staff_id", "actor"] });
  });
  it("fails unavailable schema explicitly without retry, service-role access or invented counts", async () => {
    const fake = fakeClient({ code: "42703", message: "intake_model does not exist" });
    await expect(loadIntakeWorkspace(fake.client, parseIntakeFilters({}), "actor")).rejects.toThrow("unavailable in this environment");
    expect(fake.from).toHaveBeenCalledTimes(1);
    await expect(getIntakeProject(fake.client, "case")).rejects.toThrow("unavailable in this environment");
    expect(fake.requests[1][1].args[0]).toContain("initial_review_status");
  });
  it("maps flat snake-case intake metadata and preserves assigned staff as the case owner", () => {
    const row = { id: "case", title: "Project", status: "staff_approved", intake_model: "officer_v1", initial_review_status: "passed",
      case_claimed_at: "claimed", initial_review_at: "reviewed", initial_review_by: "reviewer", initial_review_comment: "Comment",
      reviewed_document_version_id: "version", workflow_activated_at: null, intake_revision: 2,
      assigned_staff: { id: "owner", role: "admin", display_name: "Owner" }, student: { id: "requester" }, project_type: null };
    const mapped = mapProject(row as unknown as Parameters<typeof mapProject>[0]);
    expect(mapped).toMatchObject({ intakeModel: "officer_v1", initialReviewStatus: "passed", caseClaimedAt: "claimed",
      initialReviewedAt: "reviewed", initialReviewedBy: "reviewer", initialReviewComment: "Comment", reviewedDocumentVersionId: "version", intakeRevision: 2, assignedStaff: { id: "owner" } });
    expect(mapped.workflowActivatedAt).toBeUndefined();
    expect(mapProject({ ...row, intake_model: undefined } as unknown as Parameters<typeof mapProject>[0]).intakeModel).toBeUndefined();
  });
});
