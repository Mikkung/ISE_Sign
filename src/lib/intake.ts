import { z } from "zod";
import type { Project, UserRole, WorkflowAssigneeRole } from "./types";
import type { WorkflowTemplateRecord } from "./data";
import type { StudentWorkflowStepInput } from "./student-workflow";

export function isIntakeOfficer(role: UserRole | string | null | undefined, isActive: boolean | null | undefined): boolean {
  return role === "admin" && isActive === true;
}

export function isOfficerManagedProject(project: { intakeModel?: string | null }): boolean {
  return project.intakeModel === "officer_v1";
}

export const intakeTabs = ["incoming", "my", "all", "revision", "awaiting", "approval", "history"] as const;
export type IntakeTab = typeof intakeTabs[number];
export const intakeTabLabels: Record<IntakeTab, string> = {
  incoming: "Incoming", my: "My Cases", all: "All Cases", revision: "Revision",
  awaiting: "Awaiting Workflow", approval: "In Approval", history: "History"
};
export const intakeStatuses = ["submitted", "staff_review", "revision_required", "staff_approved", "approval_pending", "partially_approved", "approved", "completed", "rejected", "cancelled"] as const;
const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
export interface IntakeFilters {
  tab: IntakeTab; q: string; requester: string; type: string; from: string; to: string;
  owner: string; status: string; page: number;
}
export function parseIntakeFilters(params: Record<string, string | string[] | undefined>): IntakeFilters {
  const text = (key: string) => typeof params[key] === "string" ? (params[key] as string).trim().slice(0, 120) : "";
  const tab = z.enum(intakeTabs).safeParse(text("tab"));
  const page = Number(text("page"));
  return {
    tab: tab.success ? tab.data : "incoming", q: text("q"), requester: text("requester"), type: text("type"),
    from: date.safeParse(text("from")).success ? text("from") : "",
    to: date.safeParse(text("to")).success ? text("to") : "",
    owner: text("owner") === "unassigned" || uuid.safeParse(text("owner")).success ? text("owner") : "",
    status: z.enum(intakeStatuses).safeParse(text("status")).success ? text("status") : "",
    page: Number.isSafeInteger(page) && page > 0 ? Math.min(page, 100000) : 1
  };
}
export function intakeHref(filters: IntakeFilters, patch: Partial<IntakeFilters> = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, ...patch })) {
    if (value !== "" && !(key === "page" && value === 1)) params.set(key, String(value));
  }
  return `/admin/intake?${params}`;
}

// PostgREST logical syntax is not user input; also make text searches literal.
export function intakeSearchText(value: string): string {
  return value.replace(/[%_(),."'\\*]/g, " ").replace(/\s+/g, " ").trim();
}
export function intakeDateEnd(value: string): string {
  const next = new Date(`${value}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return `${next.toISOString().slice(0, 10)}T00:00:00+07:00`;
}

export const intakeTransitionSchema = z.object({
  action: z.enum(["claim", "review_pass", "revision", "reject", "release", "reassign"]),
  reason: z.string().trim().max(2000).default(""),
  expectedStatus: z.enum(intakeStatuses),
  caseOwnerId: z.union([uuid, z.literal("")]).default(""),
  reviewedVersionId: z.union([uuid, z.literal("")]).default("")
}).superRefine((value, context) => {
  if (["revision", "reject", "release", "reassign"].includes(value.action) && value.reason.length < 5) {
    context.addIssue({ code: "custom", path: ["reason"], message: "Enter a reason of at least 5 characters." });
  }
  if (value.action === "reassign" && !value.caseOwnerId) {
    context.addIssue({ code: "custom", path: ["caseOwnerId"], message: "Choose an active intake officer." });
  }
});
export type IntakeTransition = z.infer<typeof intakeTransitionSchema>;
type CaseState = Pick<Project, "intakeModel" | "status" | "initialReviewStatus" | "workflowActivatedAt" | "assignedStaff" | "student" | "verifiedRequester">;
export function canConfigureIntakeWorkflow(project: CaseState, actorId: string): boolean {
  return isOfficerManagedProject(project) && project.assignedStaff?.id === actorId &&
    project.status === "staff_approved" && project.initialReviewStatus === "passed" && !project.workflowActivatedAt;
}
export function canTransitionIntake(project: CaseState, actorId: string, action: IntakeTransition["action"]): boolean {
  if (!isOfficerManagedProject(project)) return false;
  const owner = project.assignedStaff?.id;
  if (action === "claim") return project.status === "submitted" && !owner && !project.workflowActivatedAt &&
    (project.verifiedRequester?.authUserId ?? project.student.id) !== actorId;
  if (action === "release") return Boolean(owner) && !project.workflowActivatedAt &&
    ["submitted", "staff_review", "staff_approved"].includes(project.status);
  if (action === "reassign") return Boolean(owner) && project.status !== "cancelled";
  return owner === actorId && project.status === "staff_review" && project.initialReviewStatus === "in_review" && !project.workflowActivatedAt;
}
export function latestIntakeReviewVersion(documents: Project["documents"]) {
  return documents.filter((document) => !["Completed Document", "Activity Summary Report"].includes(document.documentType))
    .flatMap((document) => document.versions.filter((version) => version.active && version.fileSize > 0))
    .sort((a, b) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt) || a.id.localeCompare(b.id))[0];
}

// The shared legacy parser is private to actions/projects; preserve its JSON-array
// contract here, with structural validation before the shared workflow validator.
export function parseIntakeWorkflowPayload(value: FormDataEntryValue | null): StudentWorkflowStepInput[] {
  const step = z.object({
    id: uuid.optional(), name: z.string().trim().min(1).max(200), role: z.enum(["staff", "approver", "admin"]),
    mode: z.enum(["sequential", "parallel"]).optional(), selectionMode: z.enum(["any_active_role", "specific_users"]),
    approverIds: z.array(uuid).max(500), completionRule: z.enum(["all", "any", "minimum"]),
    minimumApprovals: z.number().int().positive().nullable(), requiresSignature: z.boolean(),
    dueAt: z.union([date, z.string().datetime({ offset: true })]).nullable()
  });
  try { return z.array(step).min(1).max(100).parse(JSON.parse(String(value ?? "[]"))); }
  catch { throw new Error("Check the workflow steps, roles, approvers and dates before saving."); }
}
export function intakeTemplateSteps(template: WorkflowTemplateRecord, roles: string[]): StudentWorkflowStepInput[] {
  if (!template.active || !template.steps.length) throw new Error("Choose an active, non-empty template.");
  return template.steps.map((step, index) => {
    if (!["staff", "approver", "admin"].includes(roles[index])) throw new Error("Choose a role for every template step.");
    if (typeof step.certificationRequired !== "boolean") throw new Error("Template certification requirements are unavailable. Reload the template.");
    return { name: step.name, mode: step.mode, role: roles[index] as WorkflowAssigneeRole,
      selectionMode: "any_active_role", approverIds: [], completionRule: step.completionRule,
      minimumApprovals: step.minimumApprovals, requiresSignature: step.certificationRequired, dueAt: null };
  });
}

export const intakeUnavailableMessage = "Project Intake is unavailable in this environment. Required intake schema or RPCs are missing or inaccessible. Ask the project owner to review the approved migration and access requirements.";
export function isIntakeSchemaError(error: { code?: string; message?: string } | null | undefined) {
  return Boolean(error && ["42703", "42883", "42P01", "PGRST200", "PGRST202", "PGRST204", "PGRST205"].includes(error.code ?? ""));
}
export function intakeOperationError(error: { code?: string; message?: string }): string {
  if (isIntakeSchemaError(error)) return intakeUnavailableMessage;
  if (error.code === "P0001" && error.message && error.message.length <= 300) return error.message;
  return "The intake operation could not be completed. Refresh the case and try again, or contact the project owner.";
}
