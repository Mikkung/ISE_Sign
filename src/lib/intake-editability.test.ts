import { describe, expect, it, vi } from "vitest";
import { getProjectEditability, getStudentWorkflowEditability, type ProjectEditabilityInput } from "./project-editability";
import { getProjectEditabilityForUser, getStudentWorkflowEditabilityForUser } from "./project-editability.server";
import type { ProjectStatus, UserRole } from "./types";

const base: ProjectEditabilityInput = {
  role: "student", userId: "requester", studentId: "requester", isActive: true,
  status: "draft", intakeModel: "officer_v1", workflowActivatedAt: null, validApprovalActionCount: 0
};

describe("officer intake editability", () => {
  it.each(["draft", "revision_required"] as ProjectStatus[])("allows only the active requester's pre-activation %s", (status) => {
    expect(getProjectEditability({ ...base, status }).allowed).toBe(true);
    expect(getProjectEditability({ ...base, status, isActive: false })).toMatchObject({ allowed: false, reason: "inactive_profile" });
    expect(getProjectEditability({ ...base, status, userId: "another" })).toMatchObject({ allowed: false, reason: "not_owner" });
    expect(getProjectEditability({ ...base, status, workflowActivatedAt: "2026-12-01T00:00:00Z" })).toMatchObject({ allowed: false, reason: "approval_started" });
    expect(getProjectEditability({ ...base, status, validApprovalActionCount: 1 }).allowed).toBe(false);
  });

  it.each(["submitted", "staff_review", "staff_approved", "approval_pending", "partially_approved", "approved"] as ProjectStatus[])("locks requester metadata and document editing in %s", (status) => {
    expect(getProjectEditability({ ...base, status })).toMatchObject({ allowed: false, reason: "intake_in_review" });
  });

  it.each(["admin", "staff", "approver"] as UserRole[])("does not let %s impersonate the intake requester", (role) => {
    for (const status of ["draft", "submitted", "staff_review", "revision_required"] as ProjectStatus[]) {
      expect(getProjectEditability({ ...base, role, userId: "officer", status, staffCanManage: true })).toMatchObject({ allowed: false, reason: "not_authorized" });
    }
  });

  it.each(["student", "admin", "staff", "approver"] as UserRole[])("never exposes the legacy workflow editor to intake %s", (role) => {
    expect(getStudentWorkflowEditability({ ...base, role })).toMatchObject({ allowed: false, reason: "officer_managed" });
    expect(getStudentWorkflowEditability({ ...base, role, status: "revision_required" }).allowed).toBe(false);
  });

  it.each(["completed", "cancelled", "rejected"] as const)("retains the specific %s reason", (status) => {
    expect(getProjectEditability({ ...base, status })).toMatchObject({ allowed: false, reason: status });
  });

  it("preserves the legacy owner, admin, staff and revision rules when the model is omitted or legacy", () => {
    for (const intakeModel of [undefined, null, "legacy"] as const) {
      expect(getProjectEditability({ ...base, intakeModel, status: "submitted" }).allowed).toBe(true);
      expect(getProjectEditability({ ...base, intakeModel, role: "admin", userId: "admin" }).allowed).toBe(true);
      expect(getProjectEditability({ ...base, intakeModel, role: "staff", userId: "staff", status: "staff_review", staffCanManage: true }).allowed).toBe(true);
      expect(getProjectEditability({ ...base, intakeModel, status: "revision_required", validApprovalActionCount: 1 }).allowed).toBe(true);
      expect(getStudentWorkflowEditability({ ...base, intakeModel }).allowed).toBe(true);
    }
  });
});

describe("server editability field forwarding", () => {
  function client() {
    return {
      from: vi.fn(() => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) })),
      rpc: vi.fn(async () => ({ data: true, error: null }))
    };
  }
  const input = { ...base, projectId: "project" };

  it("forwards intakeModel and prevents admin/staff impersonation", async () => {
    for (const role of ["admin", "staff"] as const) {
      await expect(getProjectEditabilityForUser(client(), { ...input, role, userId: "officer" })).resolves.toMatchObject({ allowed: false, reason: "not_authorized" });
    }
  });

  it("forwards workflowActivatedAt for requester revisions without approval actions", async () => {
    await expect(getProjectEditabilityForUser(client(), {
      ...input, status: "revision_required", workflowActivatedAt: "2026-12-01T00:00:00Z"
    })).resolves.toMatchObject({ allowed: false, reason: "approval_started" });
  });

  it("forwards the intake model through the legacy workflow helper", async () => {
    await expect(getStudentWorkflowEditabilityForUser(client(), input)).resolves.toMatchObject({ allowed: false, reason: "officer_managed" });
  });
});
