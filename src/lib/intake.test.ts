import { describe, expect, it } from "vitest";
import { canConfigureIntakeWorkflow, canTransitionIntake, intakeDateEnd, intakeHref, intakeOperationError,
  intakeSearchText, intakeTemplateSteps, intakeTransitionSchema, isIntakeOfficer, isOfficerManagedProject,
  latestIntakeReviewVersion, parseIntakeFilters, parseIntakeWorkflowPayload } from "./intake";
import type { Project, ProjectDocumentVersion } from "./types";

const state = { intakeModel: "officer_v1" as const, status: "staff_review" as const, initialReviewStatus: "in_review" as const,
  assignedStaff: { id: "officer" }, student: { id: "requester" } } as Project;
const id = "11111111-1111-4111-8111-111111111111";
describe("intake capability and transitions (local contract, not deployed RLS)", () => {
  it("permits only explicitly active admins and never infers a model", () => {
    for (const role of ["student", "staff", "approver", null, undefined]) expect(isIntakeOfficer(role, true)).toBe(false);
    for (const active of [false, null, undefined]) expect(isIntakeOfficer("admin", active)).toBe(false);
    expect(isIntakeOfficer("admin", true)).toBe(true);
    expect(isOfficerManagedProject({})).toBe(false);
    expect(isOfficerManagedProject({ intakeModel: "legacy" })).toBe(false);
  });
  it("claims only an unassigned, inactive submitted case, never the requester's own", () => {
    const incoming = { ...state, assignedStaff: undefined, status: "submitted" as const };
    expect(canTransitionIntake(incoming, "officer", "claim")).toBe(true);
    expect(canTransitionIntake(incoming, "requester", "claim")).toBe(false);
    expect(canTransitionIntake({ ...incoming, workflowActivatedAt: "now" }, "officer", "claim")).toBe(false);
    expect(canTransitionIntake(state, "other", "claim")).toBe(false);
  });
  it.each(["review_pass", "revision", "reject"] as const)("restricts %s to the current case owner in initial review", (action) => {
    expect(canTransitionIntake(state, "officer", action)).toBe(true);
    expect(canTransitionIntake(state, "other", action)).toBe(false);
    expect(canTransitionIntake({ ...state, workflowActivatedAt: "now" }, "officer", action)).toBe(false);
    expect(canTransitionIntake({ ...state, initialReviewStatus: "passed" }, "officer", action)).toBe(false);
  });
  it("permits administrative transfer but not release during revision or after activation", () => {
    expect(canTransitionIntake(state, "other", "release")).toBe(true);
    expect(canTransitionIntake({ ...state, status: "revision_required" }, "other", "release")).toBe(false);
    expect(canTransitionIntake({ ...state, workflowActivatedAt: "now" }, "other", "release")).toBe(false);
    expect(canTransitionIntake({ ...state, workflowActivatedAt: "now" }, "other", "reassign")).toBe(true);
    expect(canTransitionIntake({ ...state, status: "cancelled" }, "other", "reassign")).toBe(false);
  });
  it("requires passed review, owner and no activation for workflow controls", () => {
    const passed = { ...state, status: "staff_approved" as const, initialReviewStatus: "passed" as const };
    expect(canConfigureIntakeWorkflow(passed, "officer")).toBe(true);
    expect(canConfigureIntakeWorkflow(passed, "other")).toBe(false);
    expect(canConfigureIntakeWorkflow({ ...passed, intakeModel: "legacy" }, "officer")).toBe(false);
    expect(canConfigureIntakeWorkflow({ ...passed, workflowActivatedAt: "now" }, "officer")).toBe(false);
  });
  it.each(["revision", "reject", "release", "reassign"])("requires a meaningful reason for %s", (action) => {
    expect(intakeTransitionSchema.safeParse({ action, expectedStatus: "staff_review", reason: "    x", caseOwnerId: id }).success).toBe(false);
    expect(intakeTransitionSchema.safeParse({ action, expectedStatus: "staff_review", reason: "A meaningful reason", caseOwnerId: id }).success).toBe(true);
  });
});
describe("review evidence selection", () => {
  function document(type: string, versions: Partial<ProjectDocumentVersion>[]) {
    return { documentType: type, versions: versions.map((value) => ({ active: true, fileSize: 10, uploadedAt: "2026-12-01T00:00:00Z", ...value })) } as Project["documents"][number];
  }
  it("selects active positive-size supporting evidence by timestamp desc then ID asc", () => {
    const selected = latestIntakeReviewVersion([
      document("Attachment", [{ id: "b" }, { id: "a" }, { id: "inactive", active: false, uploadedAt: "2099-01-01" }, { id: "empty", fileSize: 0 }]),
      document("Completed Document", [{ id: "signed", uploadedAt: "2099-01-01" }]),
      document("Activity Summary Report", [{ id: "summary", uploadedAt: "2099-01-01" }])
    ]);
    expect(selected?.id).toBe("a");
    expect(latestIntakeReviewVersion([document("Attachment", [{ id: "older", uploadedAt: "2026-12-01T08:00:00+07:00" }, { id: "newer", uploadedAt: "2026-12-01T02:00:00Z" }])])?.id).toBe("newer");
    expect(latestIntakeReviewVersion([])).toBeUndefined();
  });
});
describe("filters, templates and environment errors", () => {
  it("normalizes unsupported filters and impossible dates, clamps pages and preserves URLs", () => {
    const filters = parseIntakeFilters({ tab: "invalid", owner: "or()", page: "-3", from: "2026-02-30", to: "2026-12-01", q: "A&B" });
    expect(filters).toMatchObject({ tab: "incoming", owner: "", page: 1, from: "", to: "2026-12-01" });
    expect(intakeHref(filters, { tab: "my", page: 2 })).toContain("q=A%26B");
    expect(intakeDateEnd("2026-12-31")).toBe("2027-01-01T00:00:00+07:00");
    expect(intakeSearchText('a%),status.eq.completed,("*')).toBe("a status eq completed");
  });
  it.each([true, false])("requires explicit roles and preserves template certification=%s", (certificationRequired) => {
    const template = { id, name: "Template", active: true, projectTypeName: null,
      steps: [{ name: "Review", mode: "sequential" as const, completionRule: "minimum" as const, minimumApprovals: 2, certificationRequired }] };
    expect(() => intakeTemplateSteps(template, [])).toThrow("Choose a role");
    expect(intakeTemplateSteps(template, ["approver"])[0]).toMatchObject({ role: "approver", mode: "sequential", completionRule: "minimum", minimumApprovals: 2, requiresSignature: certificationRequired });
  });
  it("rejects malformed workflow shapes before the shared validator", () => {
    for (const value of ["invalid", "{}", "[null]", '[{"name":"x"}]', "[]"]) expect(() => parseIntakeWorkflowPayload(value)).toThrow("Check the workflow");
  });
  it("refuses a template with missing certification metadata instead of downgrading it", () => {
    const template = { id, name: "Incomplete", active: true, projectTypeName: null,
      steps: [{ name: "Review", mode: "sequential" as const, completionRule: "any" as const, minimumApprovals: null }] };
    expect(() => intakeTemplateSteps(template as Parameters<typeof intakeTemplateSteps>[0], ["admin"])).toThrow("certification requirements are unavailable");
  });
  it("reports missing schema explicitly and does not leak unexpected database errors", () => {
    expect(intakeOperationError({ code: "PGRST204", message: "internal column detail" })).toContain("unavailable in this environment");
    expect(intakeOperationError({ code: "XX000", message: "internal secret detail" })).not.toContain("internal");
    expect(intakeOperationError({ code: "P0001", message: "This case changed." })).toBe("This case changed.");
  });
});
