import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";
import { intakeTabs, intakeDateEnd, intakeSearchText, intakeOperationError, type IntakeFilters, type IntakeTab } from "./intake";
import type {
  CommentVisibility,
  CompletionRule,
  Project,
  ProjectAdvisor,
  ProjectComment,
  ProjectDocument,
  ProjectDocumentVersion,
  ProjectStatus,
  ReminderPolicy,
  StepMode,
  UserRole,
  WorkflowAssignmentMode,
  WorkflowAssigneeRole,
  WorkflowApprover,
  WorkflowStep,
  WorkflowStepStatus
} from "@/lib/types";

export interface ProjectTypeRecord {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
}

export type ProjectAdvisorRecord = ProjectAdvisor;

export interface AuditLogRecord {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
  actor: string;
  metadata: Record<string, unknown>;
}

export interface NotificationRecord {
  id: string;
  type: string;
  channel: string;
  subject: string;
  body: string;
  status: string;
  createdAt: string;
  sentAt: string | null;
  projectTitle: string | null;
}

export interface WorkflowTemplateRecord {
  id: string;
  name: string;
  projectTypeName: string | null;
  active: boolean;
  steps: Array<{
    name: string;
    mode: StepMode;
    completionRule: CompletionRule;
    minimumApprovals: number | null;
    certificationRequired: boolean;
  }>;
}

export interface ApprovalAssignmentDetail {
  project: Project;
  step: WorkflowStep;
  assignment: WorkflowApprover;
  actionable: boolean;
  blockingStep?: WorkflowStep;
}

type UnitRow = { name: string | null } | null;
type ProfileRow = {
  id?: string;
  display_name?: string | null;
  displayName?: string | null;
  email?: string | null;
  role?: UserRole | null;
  unit?: UnitRow;
  unit_name?: string | null;
  position?: string | null;
} | null;
type DocumentVersionRow = {
  id: string;
  document_id: string;
  version_number: number;
  original_file_name: string;
  mime_type: string;
  file_size: number;
  sha256_hash: string;
  active: boolean;
  revision_note: string | null;
  uploaded_at: string;
  uploaded_by_profile: ProfileRow;
};
type DocumentRow = {
  id: string;
  document_type: string;
  project_document_versions?: DocumentVersionRow[] | null;
};
type CommentRow = {
  id: string;
  visibility: CommentVisibility;
  body: string;
  author: ProfileRow;
  created_at: string;
  workflow_step_id: string | null;
  resolved: boolean;
  edited: boolean;
};
type AssignmentRow = {
  id: string;
  profile: ProfileRow;
  status: WorkflowApprover["status"];
  assigned_at: string | null;
  first_opened_at: string | null;
  last_opened_at: string | null;
  due_at: string | null;
  completed_at: string | null;
  reminder_count: number | null;
  escalation_level: number | null;
};
type StepRow = {
  id: string;
  name: string;
  step_order: number;
  mode: StepMode;
  status: WorkflowStepStatus;
  completion_rule: CompletionRule;
  minimum_approvals: number | null;
  assignee_role?: WorkflowAssigneeRole | null;
  assignment_mode?: WorkflowAssignmentMode | null;
  certification_required: boolean;
  comments_required: boolean;
  revision_allowed: boolean;
  due_at: string | null;
  workflow_assignments?: AssignmentRow[] | null;
};
type ProjectRow = {
  id: string;
  code: string;
  title: string;
  abstract: string | null;
  status: ProjectStatus;
  intake_model?: Project["intakeModel"];
  initial_review_status?: Project["initialReviewStatus"];
  case_claimed_at?: string | null;
  initial_review_at?: string | null;
  initial_review_by?: string | null;
  initial_review_comment?: string | null;
  reviewed_document_version_id?: string | null;
  workflow_activated_at?: string | null;
  intake_revision?: number;
  academic_program: string | null;
  advisor_id?: string | null;
  closure_deadline?: string | null;
  travel_requirement?: import("./project-deadlines").TravelRequirement;
  opening_deadline?: string | null;
  project_closures?: {
    activity_confirmed: boolean;
    finance_confirmed: boolean;
    summary_document_version_id: string;
    closed_by: string;
    closed_at: string;
  } | null;
  project_type_category: string | null;
  project_type_custom: string | null;
  start_date: string | null;
  end_date: string | null;
  requester_student_id: string | null;
  requester_email: string | null;
  requester_first_name: string | null;
  requester_last_name: string | null;
  requester_name: string | null;
  requester_type: "student" | "staff" | "faculty" | "external" | "other" | null;
  requester_organization: string | null;
  requester_verified_at: string | null;
  requester_auth_user_id: string | null;
  due_at: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  updated_at: string;
  advisor?: {
    id: string;
    display_name: string | null;
    primary_email: string | null;
    alternate_emails: string[] | null;
    active: boolean | null;
  } | null;
  project_type: { name: string | null } | null;
  student: ProfileRow;
  assigned_staff: ProfileRow;
  project_documents?: DocumentRow[] | null;
  project_comments?: CommentRow[] | null;
  workflow_steps?: StepRow[] | null;
};
type NotificationLogRow = {
  id: string;
  type: string;
  channel: string;
  subject: string;
  body: string;
  status: string;
  created_at: string;
  sent_at: string | null;
  project: { title: string | null } | null;
};
type AuditRow = {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  actor: { display_name: string | null; email: string | null } | null;
};
type WorkflowTemplateRow = {
  id: string;
  name: string;
  active: boolean;
  project_type: { name: string | null } | null;
  workflow_template_steps?: Array<{
    name: string;
    mode: StepMode;
    completion_rule: CompletionRule;
    minimum_approvals: number | null;
    certification_required: boolean;
    step_order: number;
  }> | null;
};

const projectSelect = `
  *,
  id,
  code,
  title,
  abstract,
  status,
  academic_program,
  advisor_id,
  closure_deadline,
  travel_requirement,
  opening_deadline,
  project_closures(activity_confirmed, finance_confirmed, summary_document_version_id, closed_by, closed_at),
  project_type_category,
  project_type_custom,
  start_date,
  end_date,
  requester_student_id,
  requester_email,
  requester_first_name,
  requester_last_name,
  requester_name,
  requester_type,
  requester_organization,
  requester_verified_at,
  requester_auth_user_id,
  due_at,
  submitted_at,
  completed_at,
  updated_at,
  advisor:ise_project_advisors!projects_advisor_id_fkey(
    id,
    display_name,
    primary_email,
    alternate_emails,
    active
  ),
  project_type:project_types(name),
  student:profiles!projects_student_id_fkey(
    id,
    display_name,
    email,
    role,
    position,
    unit:organizational_units(name)
  ),
  assigned_staff:profiles!projects_assigned_staff_id_fkey(
    id,
    display_name,
    email,
    role,
    position,
    unit:organizational_units(name)
  ),
  project_documents(
    id,
    document_type,
    project_document_versions(
      id,
      document_id,
      version_number,
      original_file_name,
      mime_type,
      file_size,
      sha256_hash,
      active,
      revision_note,
      uploaded_at,
      uploaded_by_profile:profiles!project_document_versions_uploaded_by_fkey(
        id,
        display_name,
        email,
        role,
        position,
        unit:organizational_units(name)
      )
    )
  ),
  project_comments(
    id,
    visibility,
    body,
    created_at,
    workflow_step_id,
    resolved,
    edited,
    author:profiles!project_comments_author_id_fkey(
      id,
      display_name,
      email,
      role,
      position,
      unit:organizational_units(name)
    )
  ),
  workflow_steps(
    id,
    name,
    step_order,
    mode,
    status,
    completion_rule,
    minimum_approvals,
    assignee_role,
    assignment_mode,
    certification_required,
    comments_required,
    revision_allowed,
    due_at,
    workflow_assignments(
      id,
      status,
      assigned_at,
      first_opened_at,
      last_opened_at,
      due_at,
      completed_at,
      reminder_count,
      escalation_level,
      profile:profiles!workflow_assignments_approver_id_fkey(
        id,
        display_name,
        email,
        role,
        position,
        unit:organizational_units(name)
      )
    )
  )
`;
const legacyRequesterProjectSelect = projectSelect.replace(
  "  requester_name,\n  requester_type,\n  requester_organization,\n",
  ""
);
const legacyProjectSelect = legacyRequesterProjectSelect.replace(
  "  advisor_id,\n  closure_deadline,\n",
  ""
).replace(
  "  advisor:ise_project_advisors!projects_advisor_id_fkey(\n    id,\n    display_name,\n    primary_email,\n    alternate_emails,\n    active\n  ),\n",
  ""
);

export const auditLogSelect = "id, action, entity_type, entity_id, metadata, created_at, actor:profiles!audit_logs_actor_id_fkey(display_name, email)";

const safeProjectAuditMetadataKeys = new Set([
  "activityConfirmed",
  "financeConfirmed",
  "closedAt",
  "openingDeadline",
  "closureDeadline",
  "projectId",
  "assignmentId",
  "workflowStepId",
  "stepId",
  "pageNumber",
  "sourceDocumentVersionId",
  "signedDocumentVersionId",
  "documentVersionId",
  "documentHash",
  "sourceHash",
  "signedHash",
  "priorStatus",
  "cancellationReason",
  "cancelledByRole",
  "affectedWorkflowStepCount",
  "affectedAssignmentCount"
]);

const auditActionLabels: Record<string, string> = {
  "project.created": "Project created",
  "project.submitted": "Project submitted",
  "project.closed": "Project closed",
  "project.opening_deadline_updated": "Opening deadline updated",
  "project.closure_deadline_updated": "Closeout deadline updated",
  "project.cancelled_by_student": "Project cancelled by Student",
  "project.cancelled_by_admin": "Project cancelled by Administrator",
  "project.document_uploaded": "Document uploaded",
  "document.uploaded": "Document uploaded",
  "staff_review.start_review": "Staff Review started",
  "staff_review.complete": "Staff approved",
  "staff_review.revision": "Revision requested",
  "staff_review.reject": "Project rejected",
  "approval.approved": "Approval recorded",
  "approval.rejected": "Project rejected",
  "approval.revision_requested": "Revision requested",
  "approval.signed_and_approved": "Approval signed and approved",
  "signature.created": "Signature created",
  "signature.asset_saved": "Signature asset saved",
  "signature.placement_confirmed": "Signature placement confirmed",
  "document.signed_version_created": "Signed document version created",
  "workflow.activated": "Approval workflow started",
  "workflow.step_added": "Workflow step added",
  "workflow.default_created": "Default approval workflow created",
  "workflow.cancelled_due_to_project_cancellation": "Workflow cancelled due to project cancellation",
  "assignment.cancelled_due_to_project_cancellation": "Assignments cancelled due to project cancellation",
  "workflow.created_by_student": "Workflow created by Student",
  "workflow.updated_by_student": "Workflow updated by Student",
  "workflow.restored_to_default": "Workflow restored to default",
  "certificate.generated": "Certificate generated"
};

function readableAuditAction(action: string, metadata: Record<string, unknown>) {
  if (action === "approval.signed_and_approved") {
    const stepName = typeof metadata.stepName === "string" ? metadata.stepName : "";
    if (stepName.toLowerCase().includes("staff")) {
      return "Staff approval signed";
    }
    if (stepName.toLowerCase().includes("faculty")) {
      return "Faculty approval signed";
    }
  }

  if (action === "approval.approved") {
    const stepName = typeof metadata.stepName === "string" ? metadata.stepName : "";
    if (stepName.toLowerCase().includes("staff")) return "Staff approved";
    if (stepName.toLowerCase().includes("faculty")) return "Faculty approved";
  }

  return auditActionLabels[action] ?? action.replaceAll("_", " ").replaceAll(".", " ");
}

function sanitizeProjectAuditMetadata(metadata: Record<string, unknown> | null) {
  const safe: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(metadata ?? {})) {
    if (safeProjectAuditMetadataKeys.has(key) && typeof value !== "object") {
      safe[key] = value;
    }
  }

  return safe;
}

function isMissingProjectSelectColumn(error: { code?: string; message?: string }) {
  const message = error.message ?? "";

  return (
    error.code === "PGRST204" &&
    message.includes("schema cache") &&
    (
      message.includes("requester_name") ||
      message.includes("requester_type") ||
      message.includes("requester_organization") ||
      message.includes("advisor_id") ||
      message.includes("closure_deadline") ||
      message.includes("ise_project_advisors") ||
      message.includes("projects_advisor_id_fkey")
    )
  );
}

async function getCurrentUserRole(supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>) {
  const {
    data: { user }
  } = await supabase.auth.getUser();

  if (!user) {
    return { userId: null, role: null as UserRole | null };
  }

  const { data } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  return { userId: user.id, role: (data?.role ?? null) as UserRole | null };
}

async function canAccessProject(supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>, projectId: string) {
  const { data, error } = await supabase.rpc("user_can_access_project", { p_project_id: projectId });
  return !error && data === true;
}

function emptyProfile(): import("@/lib/types").Profile {
  return {
    id: "unknown",
    displayName: "Unknown user",
    email: "",
    role: "student" as UserRole,
    unitName: undefined,
    position: undefined
  };
}

function mapProfile(row: ProfileRow) {
  if (!row) {
    return emptyProfile();
  }

  return {
    id: row.id ?? "unknown",
    displayName: row.display_name ?? row.displayName ?? row.email ?? "Unknown user",
    email: row.email ?? "",
    role: (row.role ?? "student") as UserRole,
    unitName: row.unit?.name ?? row.unit_name ?? undefined,
    position: row.position ?? undefined
  };
}

function mapDocumentVersion(row: DocumentVersionRow): ProjectDocumentVersion {
  return {
    id: row.id,
    documentId: row.document_id,
    versionNumber: row.version_number,
    originalFileName: row.original_file_name,
    mimeType: row.mime_type,
    fileSize: row.file_size,
    sha256Hash: row.sha256_hash,
    active: row.active,
    revisionNote: row.revision_note ?? undefined,
    uploadedAt: row.uploaded_at,
    uploadedBy: mapProfile(row.uploaded_by_profile)
  };
}

function mapDocument(row: DocumentRow): ProjectDocument {
  const versions = [...(row.project_document_versions ?? [])]
    .map(mapDocumentVersion)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const latestVersion = versions.find((version) => version.active) ?? versions[0];

  return {
    id: row.id,
    documentType: row.document_type,
    latestVersion,
    versions
  };
}

function mapComment(row: CommentRow): ProjectComment {
  return {
    id: row.id,
    visibility: row.visibility as CommentVisibility,
    body: row.body,
    author: mapProfile(row.author),
    createdAt: row.created_at,
    workflowStepId: row.workflow_step_id ?? undefined,
    resolved: row.resolved,
    edited: row.edited
  };
}

function mapAssignment(row: AssignmentRow): WorkflowApprover {
  return {
    id: row.id,
    profile: mapProfile(row.profile),
    status: row.status,
    assignedAt: row.assigned_at ?? undefined,
    firstOpenedAt: row.first_opened_at ?? undefined,
    lastOpenedAt: row.last_opened_at ?? undefined,
    dueAt: row.due_at ?? undefined,
    completedAt: row.completed_at ?? undefined,
    reminderCount: row.reminder_count ?? 0,
    escalationLevel: row.escalation_level ?? 0
  };
}

function mapStep(row: StepRow): WorkflowStep {
  const fallbackRole: WorkflowAssigneeRole = row.certification_required ? "approver" : "staff";

  return {
    id: row.id,
    name: row.name,
    order: row.step_order,
    assigneeRole: row.assignee_role ?? fallbackRole,
    assignmentMode: row.assignment_mode ?? "specific_users",
    mode: row.mode as StepMode,
    status: row.status as WorkflowStepStatus,
    completionRule: row.completion_rule as CompletionRule,
    minimumApprovals: row.minimum_approvals,
    certificationRequired: row.certification_required,
    commentsRequired: row.comments_required,
    revisionAllowed: row.revision_allowed,
    dueAt: row.due_at ?? undefined,
    approvers: [...(row.workflow_assignments ?? [])].map(mapAssignment)
  };
}

function mapProjectAdvisor(row: ProjectRow["advisor"]): ProjectAdvisor | undefined {
  if (!row) {
    return undefined;
  }

  return {
    id: row.id,
    displayName: row.display_name ?? row.primary_email ?? "Project advisor",
    primaryEmail: row.primary_email ?? "",
    alternateEmails: row.alternate_emails ?? [],
    active: row.active !== false
  };
}

export function mapProject(row: ProjectRow): Project {
  const documents = [...(row.project_documents ?? [])]
    .map(mapDocument)
    .filter((document) => Boolean(document.latestVersion));
  const workflow = [...(row.workflow_steps ?? [])]
    .map(mapStep)
    .sort((a, b) => a.order - b.order);
  const activeStep = workflow.find((step) => step.status === "in_progress");
  const activeAssignee = activeStep?.approvers.find((approver) =>
    ["waiting", "opened"].includes(approver.status)
  );
  const requesterName = (row.requester_name
    ?? [row.requester_first_name, row.requester_last_name].filter(Boolean).join(" ").trim())
    || row.student?.display_name
    || row.requester_email
    || "Requester";

  return {
    id: row.id,
    code: row.code,
    title: row.title,
    abstract: row.abstract ?? "",
    status: row.status as ProjectStatus,
    intakeModel: row.intake_model,
    initialReviewStatus: row.initial_review_status,
    caseClaimedAt: row.case_claimed_at ?? undefined,
    initialReviewedAt: row.initial_review_at ?? undefined,
    initialReviewedBy: row.initial_review_by ?? undefined,
    initialReviewComment: row.initial_review_comment ?? undefined,
    reviewedDocumentVersionId: row.reviewed_document_version_id ?? undefined,
    workflowActivatedAt: row.workflow_activated_at ?? undefined,
    intakeRevision: row.intake_revision,
    projectType: row.project_type_category === "Other"
      ? row.project_type_custom ?? "Other"
      : row.project_type_category ?? row.project_type?.name ?? "Project",
    projectTypeCategory: row.project_type_category ?? undefined,
    projectTypeCustom: row.project_type_custom ?? undefined,
    academicProgram: row.academic_program ?? "-",
    advisor: mapProjectAdvisor(row.advisor),
    startDate: row.start_date ?? undefined,
    endDate: row.end_date ?? undefined,
    closureDeadline: row.closure_deadline ?? undefined,
    travelRequirement: row.travel_requirement ?? "non_immigration",
    openingDeadline: row.opening_deadline ?? undefined,
    closure: row.project_closures ? {
      activityConfirmed: row.project_closures.activity_confirmed,
      financeConfirmed: row.project_closures.finance_confirmed,
      summaryDocumentVersionId: row.project_closures.summary_document_version_id,
      closedBy: row.project_closures.closed_by,
      closedAt: row.project_closures.closed_at
    } : undefined,
    verifiedRequester:
      row.requester_email &&
      row.requester_verified_at &&
      row.requester_auth_user_id
        ? {
            studentId: row.requester_student_id ?? undefined,
            email: row.requester_email,
            firstName: row.requester_first_name ?? undefined,
            lastName: row.requester_last_name ?? undefined,
            name: requesterName,
            type: row.requester_type ?? undefined,
            organization: row.requester_organization ?? undefined,
            verifiedAt: row.requester_verified_at,
            authUserId: row.requester_auth_user_id
          }
        : undefined,
    student: mapProfile(row.student),
    members: [],
    assignedStaff: row.assigned_staff ? mapProfile(row.assigned_staff) : undefined,
    currentStep: activeStep?.name ?? row.status,
    currentResponsible: activeAssignee?.profile.displayName ?? row.assigned_staff?.display_name ?? "-",
    dueAt: row.due_at ?? activeStep?.dueAt ?? undefined,
    submittedAt: row.submitted_at ?? undefined,
    completedAt: row.completed_at ?? undefined,
    lastActivityAt: row.updated_at,
    nextAction: activeStep ? `Waiting for ${activeStep.name}` : nextActionForStatus(row.status),
    documents,
    comments: [...(row.project_comments ?? [])]
      .map(mapComment)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    workflow
  };
}

function nextActionForStatus(status: ProjectStatus): string {
  switch (status) {
    case "draft":
      return "Upload documents and submit";
    case "submitted":
    case "staff_review":
      return "Staff review";
    case "revision_required":
      return "Requester revision";
    case "staff_approved":
    case "approval_pending":
    case "partially_approved":
      return "Approval workflow";
    case "completed":
      return "Certificate available";
    case "rejected":
      return "Rejected";
    default:
      return "Open details";
  }
}

export async function listProjects(): Promise<Project[]> {
  return listProjectsFiltered();
}

export async function listProjectsFiltered(filters: {
  status?: string;
  projectTypeId?: string;
  q?: string;
} = {}): Promise<Project[]> {
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return [];
  }

  let query = supabase
    .from("projects")
    .select(projectSelect)
    .order("updated_at", { ascending: false })
    .limit(100);

  if (filters.status && filters.status !== "all") {
    query = query.eq("status", filters.status);
  }

  if (filters.projectTypeId && filters.projectTypeId !== "all") {
    query = query.eq("project_type_id", filters.projectTypeId);
  }

  if (filters.q?.trim()) {
    query = query.ilike("title", `%${filters.q.trim()}%`);
  }

  let { data, error } = await query;

  if (error && isMissingProjectSelectColumn(error)) {
    let fallbackQuery = supabase
      .from("projects")
      .select(legacyProjectSelect)
      .order("updated_at", { ascending: false })
      .limit(100);

    if (filters.status && filters.status !== "all") {
      fallbackQuery = fallbackQuery.eq("status", filters.status);
    }

    if (filters.projectTypeId && filters.projectTypeId !== "all") {
      fallbackQuery = fallbackQuery.eq("project_type_id", filters.projectTypeId);
    }

    if (filters.q?.trim()) {
      fallbackQuery = fallbackQuery.ilike("title", `%${filters.q.trim()}%`);
    }

    const fallback = await fallbackQuery;
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as unknown as ProjectRow[]).map(mapProject);
}

export async function getProject(projectId: string): Promise<Project | null> {
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return null;
  }

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(projectId);
  const query = supabase.from("projects").select(projectSelect);
  let { data, error } = isUuid
    ? await query.eq("id", projectId).maybeSingle()
    : await query.eq("code", projectId).maybeSingle();

  if (error && isMissingProjectSelectColumn(error)) {
    const fallbackQuery = supabase.from("projects").select(legacyProjectSelect);
    const fallback = isUuid
      ? await fallbackQuery.eq("id", projectId).maybeSingle()
      : await fallbackQuery.eq("code", projectId).maybeSingle();
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    throw new Error(error.message);
  }

  return data ? mapProject(data as unknown as ProjectRow) : null;
}

const intakeColumns = "intake_model, initial_review_status, case_claimed_at, initial_review_at, initial_review_by, initial_review_comment, reviewed_document_version_id, workflow_activated_at, intake_revision";

// Explicit columns deliberately fail on environments without the intake migrations.
// Only the caller's cookie-bound client is used; there is no service-role fallback.
export async function getIntakeProject(supabase: SupabaseClient, projectId: string): Promise<Project | null> {
  const { data, error } = await supabase.from("projects").select(`${projectSelect}, ${intakeColumns}`).eq("id", projectId).maybeSingle();
  if (error) throw new Error(intakeOperationError(error));
  return data ? mapProject(data as unknown as ProjectRow) : null;
}

export async function listIntakeProfiles(supabase: SupabaseClient) {
  const { data, error } = await supabase.from("profiles").select("id, display_name, email, role, position, is_active").order("display_name");
  if (error) throw new Error(intakeOperationError(error));
  return (data ?? []).map((row) => ({ id: String(row.id), displayName: String(row.display_name ?? row.email ?? "User"),
    position: row.position as string | null, role: row.role as UserRole, isActive: row.is_active === true }));
}

export async function listIntakeTemplates(supabase: SupabaseClient): Promise<WorkflowTemplateRecord[]> {
  const { data, error } = await supabase.from("workflow_templates")
    .select("id, name, active, project_type:project_types(name), workflow_template_steps(name, mode, completion_rule, minimum_approvals, certification_required, step_order)")
    .eq("active", true).order("name");
  if (error) throw new Error(intakeOperationError(error));
  return ((data ?? []) as unknown as WorkflowTemplateRow[]).map((row) => ({ id: row.id, name: row.name,
    active: row.active, projectTypeName: row.project_type?.name ?? null,
    steps: [...(row.workflow_template_steps ?? [])].sort((a, b) => a.step_order - b.step_order)
      .map((step) => ({ name: step.name, mode: step.mode, completionRule: step.completion_rule, minimumApprovals: step.minimum_approvals,
        certificationRequired: step.certification_required })) }));
}

export interface IntakeListItem {
  id: string; code: string; title: string; status: ProjectStatus; type: string; requester: string;
  requesterEmail: string; ownerId: string | null; ownerName: string | null; submittedAt: string | null;
  updatedAt: string; initialReviewStatus: string; workflowActivatedAt: string | null;
}
export const intakePageSize = 25;
const intakeListSelect = "id, code, title, status, project_type_category, project_type_custom, requester_name, requester_email, assigned_staff_id, submitted_at, updated_at, initial_review_status, workflow_activated_at, owner:profiles!projects_assigned_staff_id_fkey(display_name)";

export async function loadIntakeWorkspace(supabase: SupabaseClient, filters: IntakeFilters, actorId: string) {
  function query(tab: IntakeTab, head = false) {
    let request = supabase.from("projects").select(intakeListSelect, { count: "exact", head })
      .eq("intake_model", "officer_v1").neq("status", "draft");
    if (tab === "incoming") request = request.eq("status", "submitted").is("assigned_staff_id", null);
    if (tab === "my") request = request.eq("assigned_staff_id", actorId).not("status", "in", "(completed,rejected,cancelled)");
    if (tab === "revision") request = request.eq("status", "revision_required");
    if (tab === "awaiting") request = request.eq("status", "staff_approved").eq("initial_review_status", "passed").is("workflow_activated_at", null);
    if (tab === "approval") request = request.not("workflow_activated_at", "is", null).in("status", ["approval_pending", "partially_approved", "revision_required", "approved"]);
    if (tab === "history") request = request.in("status", ["completed", "rejected", "cancelled"]);
    if (filters.owner === "unassigned") request = request.is("assigned_staff_id", null);
    else if (filters.owner) request = request.eq("assigned_staff_id", filters.owner);
    if (filters.status) request = request.eq("status", filters.status);
    if (filters.from) request = request.gte("submitted_at", `${filters.from}T00:00:00+07:00`);
    if (filters.to) request = request.lt("submitted_at", intakeDateEnd(filters.to));
    const groups: string[] = [];
    const q = intakeSearchText(filters.q), requester = intakeSearchText(filters.requester), type = intakeSearchText(filters.type);
    if (q) groups.push(`or(title.ilike.*${q}*,code.ilike.*${q}*)`);
    if (requester) groups.push(`or(requester_name.ilike.*${requester}*,requester_email.ilike.*${requester}*,requester_student_id.ilike.*${requester}*)`);
    if (type) groups.push(`or(project_type_category.ilike.*${type}*,project_type_custom.ilike.*${type}*)`);
    if (groups.length) request = request.or(`and(${groups.join(",")})`);
    return request;
  }
  const counts = {} as Record<IntakeTab, number>;
  for (const tab of intakeTabs) {
    const { count, error } = await query(tab, true);
    if (error || count === null) throw new Error(error ? intakeOperationError(error) : "Intake counts could not be loaded.");
    counts[tab] = count;
  }
  const total = counts[filters.tab];
  const pages = Math.max(1, Math.ceil(total / intakePageSize));
  const page = Math.min(filters.page, pages);
  const { data, error } = await query(filters.tab).order("submitted_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: true }).range((page - 1) * intakePageSize, page * intakePageSize - 1);
  if (error) throw new Error(intakeOperationError(error));
  type Row = { id: string; code: string; title: string; status: ProjectStatus; project_type_category: string | null;
    project_type_custom: string | null; requester_name: string | null; requester_email: string | null;
    assigned_staff_id: string | null; submitted_at: string | null; updated_at: string; initial_review_status: string;
    workflow_activated_at: string | null; owner: { display_name: string | null } | null };
  const items: IntakeListItem[] = ((data ?? []) as unknown as Row[]).map((row) => ({
    id: row.id, code: row.code, title: row.title, status: row.status,
    type: row.project_type_category === "Other" ? row.project_type_custom ?? "Other" : row.project_type_category ?? "-",
    requester: row.requester_name ?? row.requester_email ?? "Requester", requesterEmail: row.requester_email ?? "",
    ownerId: row.assigned_staff_id, ownerName: row.owner?.display_name ?? null, submittedAt: row.submitted_at,
    updatedAt: row.updated_at, initialReviewStatus: row.initial_review_status, workflowActivatedAt: row.workflow_activated_at
  }));
  return { items, counts, total, pages, page };
}

export async function listIntakeHistory(supabase: SupabaseClient, projectId: string) {
  const { data, error } = await supabase.from("audit_logs").select(auditLogSelect)
    .eq("entity_type", "project").eq("entity_id", projectId).like("action", "intake.%")
    .order("created_at", { ascending: false }).limit(50);
  if (error) throw new Error(intakeOperationError(error));
  return ((data ?? []) as unknown as AuditRow[]).map((row) => ({ id: row.id, action: row.action,
    createdAt: row.created_at, actor: row.actor?.display_name ?? "User", reason: typeof row.metadata?.reason === "string" ? row.metadata.reason : null }));
}

export async function listProjectTypes(): Promise<ProjectTypeRecord[]> {
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase
    .from("project_types")
    .select("id, name, description, active")
    .order("name", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listProjectAdvisors(): Promise<ProjectAdvisorRecord[]> {
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase
    .from("ise_project_advisors")
    .select("id, display_name, primary_email, alternate_emails, active")
    .eq("active", true)
    .order("display_name", { ascending: true });

  if (error) {
    console.error("Project advisor lookup failed", {
      code: error.code,
      message: error.message
    });
    return [];
  }

  return ((data ?? []) as Array<{
    id: string;
    display_name: string | null;
    primary_email: string | null;
    alternate_emails: string[] | null;
    active: boolean | null;
  }>).map((row) => ({
    id: row.id,
    displayName: row.display_name ?? row.primary_email ?? "Project advisor",
    primaryEmail: row.primary_email ?? "",
    alternateEmails: row.alternate_emails ?? [],
    active: row.active !== false
  }));
}

export async function listProfiles() {
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase
    .from("profiles")
    .select("id, display_name, email, role, position, unit:organizational_units(name)")
    .order("display_name", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as unknown as ProfileRow[]).map(mapProfile);
}

export async function listApprovalAssignments(): Promise<ApprovalAssignmentDetail[]> {
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return [];
  }

  const {
    data: { user }
  } = await supabase.auth.getUser();

  if (!user) {
    return [];
  }

  const projects = await listProjects();

  return projects.flatMap((project) =>
    project.workflow.flatMap((step) =>
      step.approvers
        .filter((assignment) =>
          assignment.profile.id === user.id && ["waiting", "opened"].includes(assignment.status)
        )
        .map((assignment) => {
          const blockingStep = project.workflow
            .filter((candidate) => candidate.order < step.order)
            .find((candidate) => !["completed", "approved", "skipped"].includes(candidate.status));

          return {
            project,
            step,
            assignment,
            actionable: step.status === "in_progress",
            blockingStep
          };
        })
    )
  );
}

export async function getApprovalAssignment(assignmentId: string): Promise<ApprovalAssignmentDetail | null> {
  const assignments = await listApprovalAssignments();
  return assignments.find((item) => item.assignment.id === assignmentId) ?? null;
}

export async function listNotifications(): Promise<NotificationRecord[]> {
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return [];
  }

  const {
    data: { user }
  } = await supabase.auth.getUser();

  if (!user) {
    return [];
  }

  const { data, error } = await supabase
    .from("notification_logs")
    .select("id, type, channel, subject, body, status, created_at, sent_at, project:projects(title)")
    .eq("recipient_id", user.id)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as unknown as NotificationLogRow[]).map((row) => ({
    id: row.id,
    type: row.type,
    channel: row.channel,
    subject: row.subject,
    body: row.body,
    status: row.status,
    createdAt: row.created_at,
    sentAt: row.sent_at,
    projectTitle: row.project?.title ?? null
  }));
}

export async function listAuditLogs(): Promise<AuditLogRecord[]> {
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase
    .from("audit_logs")
    .select(auditLogSelect)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as unknown as AuditRow[]).map((row) => ({
    id: row.id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
    actor: row.actor?.display_name ?? row.actor?.email ?? "System"
  }));
}

export async function listProjectAuditLogs(projectId: string): Promise<AuditLogRecord[]> {
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return [];
  }

  const allowed = await canAccessProject(supabase, projectId);

  if (!allowed) {
    return [];
  }

  const { role } = await getCurrentUserRole(supabase);
  const auditClient = role === "staff" || role === "admin"
    ? supabase
    : createSupabaseAdminClient();

  if (!auditClient) {
    return [];
  }

  const { data, error } = await auditClient
    .from("audit_logs")
    .select(auditLogSelect)
    .eq("entity_id", projectId)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as unknown as AuditRow[]).map((row) => ({
    id: row.id,
    action: readableAuditAction(row.action, row.metadata ?? {}),
    entityType: row.entity_type,
    entityId: row.entity_id,
    metadata: sanitizeProjectAuditMetadata(row.metadata),
    createdAt: row.created_at,
    actor: row.actor?.display_name ?? row.actor?.email ?? "System"
  }));
}

export async function getReminderPolicy(): Promise<ReminderPolicy> {
  const { defaultReminderPolicy } = await import("@/lib/reminders");
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return defaultReminderPolicy;
  }

  const { data, error } = await supabase
    .from("reminder_rules")
    .select("unopened_after_days, no_action_after_days, staff_notice_after_days, escalation_after_days, repeat_escalation_every_days, due_soon_before_days")
    .eq("is_default", true)
    .maybeSingle();

  if (error || !data) {
    return defaultReminderPolicy;
  }

  return {
    unopenedAfterDays: data.unopened_after_days,
    noActionAfterDays: data.no_action_after_days,
    staffNoticeAfterDays: data.staff_notice_after_days,
    escalationAfterDays: data.escalation_after_days,
    repeatEscalationEveryDays: data.repeat_escalation_every_days,
    dueSoonBeforeDays: data.due_soon_before_days
  };
}

export async function getDefaultReminderRule(): Promise<ReminderPolicy> {
  const { defaultReminderPolicy } = await import("@/lib/reminders");
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return defaultReminderPolicy;
  }

  const { data, error } = await supabase
    .from("reminder_rules")
    .select("unopened_after_days, no_action_after_days, staff_notice_after_days, escalation_after_days, repeat_escalation_every_days, due_soon_before_days")
    .eq("is_default", true)
    .maybeSingle();

  if (error || !data) {
    return defaultReminderPolicy;
  }

  return {
    unopenedAfterDays: data.unopened_after_days,
    noActionAfterDays: data.no_action_after_days,
    staffNoticeAfterDays: data.staff_notice_after_days,
    escalationAfterDays: data.escalation_after_days,
    repeatEscalationEveryDays: data.repeat_escalation_every_days,
    dueSoonBeforeDays: data.due_soon_before_days
  };
}

export async function listWorkflowTemplates(): Promise<WorkflowTemplateRecord[]> {
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return [];
  }

  const { data, error } = await supabase
    .from("workflow_templates")
    .select("id, name, active, project_type:project_types(name), workflow_template_steps(name, mode, completion_rule, minimum_approvals, certification_required, step_order)")
    .order("name", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return ((data ?? []) as unknown as WorkflowTemplateRow[]).map((row) => ({
    id: row.id,
    name: row.name,
    active: row.active,
    projectTypeName: row.project_type?.name ?? null,
    steps: [...(row.workflow_template_steps ?? [])]
      .sort((a, b) => a.step_order - b.step_order)
      .map((step) => ({
        name: step.name,
        mode: step.mode,
        completionRule: step.completion_rule,
        minimumApprovals: step.minimum_approvals,
        certificationRequired: step.certification_required
      }))
  }));
}
