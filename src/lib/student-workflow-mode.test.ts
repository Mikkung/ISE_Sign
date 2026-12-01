import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { StudentWorkflowEditor } from "../components/student-workflow-editor";
import { defaultStudentWorkflow, newStudentWorkflowStep, validateStudentWorkflow, type StudentWorkflowStepInput, type WorkflowProfileOption } from "./student-workflow";
import { buildStudentWorkflowRpcSteps, simulateSignerOnlyWorkflowSave, summarizeStudentWorkflow, type ExistingStudentWorkflowStep } from "./student-workflow-persistence";

const profiles: WorkflowProfileOption[] = [
  { id: "staff-1", displayName: "Staff", position: null, role: "staff", isActive: true },
  { id: "admin-1", displayName: "Admin", position: null, role: "admin", isActive: true },
  { id: "approver-1", displayName: "Approver", position: null, role: "approver", isActive: true }
];
const migration = readFileSync(join(process.cwd(), "supabase/migrations/019_intake_workflow_control.sql"), "utf8");

function resolve(steps: StudentWorkflowStepInput[]) {
  const result = validateStudentWorkflow({ requesterId: "student-1", steps, profiles });
  if (!result.ok) throw new Error(result.message);
  return result.steps;
}

describe("workflow modes and metadata", () => {
  it.each(["sequential", "parallel"] as const)("round-trips optional %s mode without changing role ordering", (mode) => {
    const steps = [
      { ...defaultStudentWorkflow()[1], id: "faculty-step", mode },
      { ...defaultStudentWorkflow()[0], id: "staff-step", mode }
    ];
    const payload = buildStudentWorkflowRpcSteps(steps, resolve(steps));
    expect(payload.map((step) => step.mode)).toEqual([mode, mode]);
    expect(payload.map((step) => step.role)).toEqual(["approver", "staff"]);
    expect(payload.map((step) => step.id)).toEqual(["faculty-step", "staff-step"]);
  });

  it("leaves omitted mode optional for legacy callers", () => {
    const steps = defaultStudentWorkflow();
    expect(resolve(steps)[0]).not.toHaveProperty("mode");
    expect(buildStudentWorkflowRpcSteps(steps, resolve(steps))[0]).not.toHaveProperty("mode");
  });

  it("retains submitted mode when a pre-existing resolver omits it", () => {
    const steps = [{ ...newStudentWorkflowStep(), mode: "sequential" as const }];
    const [resolved] = resolve(steps);
    delete resolved.mode;
    expect(buildStudentWorkflowRpcSteps(steps, [resolved])[0].mode).toBe("sequential");
  });

  it.each(["serial", "", null, 2])("rejects unsupported mode %s", (mode) => {
    const step = { ...newStudentWorkflowStep(), mode } as unknown as StudentWorkflowStepInput;
    expect(validateStudentWorkflow({ requesterId: "student-1", steps: [step], profiles })).toEqual({
      ok: false, message: "Step 1 has an invalid mode."
    });
  });

  it("preserves step and assignment IDs during metadata edits and summarizes all persisted metadata", () => {
    const existing: ExistingStudentWorkflowStep = {
      id: "step-1", name: "Old name", step_order: 1, mode: "sequential",
      assignee_role: "admin", assignment_mode: "specific_users", completion_rule: "any",
      minimum_approvals: null, certification_required: true, due_at: null,
      workflow_assignments: [{ id: "assignment-1", approver_id: "admin-1" }]
    };
    const steps: StudentWorkflowStepInput[] = [{
      id: existing.id, name: "Final review", role: "admin", selectionMode: "specific_users",
      approverIds: ["admin-1"], completionRule: "minimum", minimumApprovals: 1,
      requiresSignature: true, dueAt: "2027-01-01"
    }];
    const saved = simulateSignerOnlyWorkflowSave([existing], buildStudentWorkflowRpcSteps(steps, resolve(steps)));
    expect(saved[0].id).toBe(existing.id);
    expect(saved[0].workflow_assignments).toEqual(existing.workflow_assignments);
    expect(summarizeStudentWorkflow(saved)).toEqual([{
      id: "step-1", name: "Final review", order: 1, mode: "sequential", role: "admin",
      assignmentMode: "specific_users", completionRule: "minimum", minimumApprovals: 1,
      requiresSignature: true, dueAt: "2027-01-01", approverIds: ["admin-1"]
    }]);
  });

  it("keeps valid modes and metadata in the shared SQL save and audit snapshots", () => {
    expect(migration).toContain("step_mode not in ('sequential', 'parallel')");
    expect(migration).toContain("mode = coalesce(input.step_mode::public.step_mode, step.mode)");
    for (const key of ["mode", "completionRule", "minimumApprovals", "dueAt", "requiresSignature", "assignmentMode", "role"]) {
      expect(migration.match(new RegExp(`'${key}', step\\.`, "g"))).toHaveLength(2);
    }
    expect(migration).not.toMatch(/(?:update|delete\s+from)\s+public\.(?:workflow_change_log|audit_logs)\b/i);
  });
});

describe("officer editor defaults", () => {
  function render(officerManaged: boolean, showRestoreDefault?: boolean) {
    return renderToStaticMarkup(createElement(StudentWorkflowEditor, {
      action: () => {}, initialSteps: [], profiles, locked: false, officerManaged, showRestoreDefault
    }));
  }

  it("starts officer-managed configuration with one generic step and no mandatory default sequence", () => {
    const html = render(true);
    expect(html).toContain('value="Approval Step"');
    expect(html).not.toContain('value="Staff Review"');
    expect(html).not.toContain('value="Faculty Approval"');
    expect(html).not.toContain("Restore Default Workflow");
    expect((html.match(/<h3 class="font-semibold text-slate-950">Step /g) ?? []).length).toBe(1);
  });

  it("keeps legacy defaults and permits an explicit restore-button override", () => {
    expect(render(false)).toContain('value="Staff Review"');
    expect(render(false)).toContain('value="Faculty Approval"');
    expect(render(false)).toContain("Restore Default Workflow");
    expect(render(true, true)).toContain("Restore Default Workflow");
    expect(render(false, false)).not.toContain("Restore Default Workflow");
  });

  it("preserves a loaded mode in form metadata even when its control is hidden", () => {
    const html = renderToStaticMarkup(createElement(StudentWorkflowEditor, {
      action: () => {}, initialSteps: [{ ...newStudentWorkflowStep(), id: "stable-step", mode: "sequential" }],
      profiles, locked: false, officerManaged: true
    }));
    expect(html).toContain("&quot;mode&quot;:&quot;sequential&quot;");
    expect(html).toContain("&quot;id&quot;:&quot;stable-step&quot;");
    expect(html).not.toContain("Step mode");
  });
});

describe("intake workflow SQL contracts", () => {
  it("shares a private save engine between separate legacy and intake wrappers", () => {
    expect(migration.match(/return public\._save_project_workflow\(p_project_id, p_steps, p_intent\)/g)).toHaveLength(2);
    expect(migration).toContain("revoke all on function public._save_project_workflow(uuid, jsonb, text) from public, anon, authenticated");
    expect(migration).toContain("Use the intake case-owner workflow controls for this project.");
    expect(migration).toContain("v_project.status::text <> 'staff_approved'");
    expect(migration).toContain("v_project.initial_review_status <> 'passed'");
    expect(migration).not.toContain("set search_path = public");
    expect(migration).toContain("and (not v_is_intake or not exists (");
  });

  it("locks activation, checks the trusted exact snapshot, and gates notifications to the first step", () => {
    const activation = migration.slice(migration.indexOf("create or replace function public.activate_intake_workflow"));
    expect(activation).toContain("where id = p_project_id for update");
    expect(activation).toContain("public.is_intake_case_owner(p_project_id)");
    expect(activation).toContain("v_project.intake_review_snapshot is distinct from public.intake_project_snapshot(p_project_id)");
    expect(activation).toContain("profile.role is distinct from step.assignee_role");
    expect(activation).toContain("profile.is_active is not true");
    expect(activation.indexOf("if v_project.workflow_activated_at is not null")).toBeLessThan(activation.indexOf("insert into public.notification_logs"));
    expect(activation).toContain("step.id = v_first_step_id");
    expect(activation).toContain("assignment.id::text || ':initial_notification:in_app'");
    expect(activation).toContain("on conflict (dedupe_key) where dedupe_key is not null do nothing");
    expect(activation).toContain("'oldStatus', v_project.status, 'newStatus', 'approval_pending'");
    expect(activation).not.toContain("'email'");
  });
});
