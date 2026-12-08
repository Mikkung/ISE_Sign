import Link from "@/components/ui/navigation-link";
import { ArrowLeft } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Project, UserRole } from "@/lib/types";
import type { StudentWorkflowStepInput } from "@/lib/student-workflow";
import { canConfigureIntakeWorkflow, isIntakeOfficer } from "@/lib/intake";
import { listIntakeProfiles, listIntakeTemplates } from "@/lib/data";
import { saveIntakeWorkflowAction, activateIntakeWorkflowAction } from "@/app/actions/intake";
import { IntakeWorkflowEditor } from "./intake-workflow-editor";
import { WorkflowTimeline } from "./workflow-timeline";
import { IntakeUnavailable } from "./intake-unavailable";
import { StatusBadge } from "./ui/status-badge";

export async function IntakeProjectWorkflow({ project, actorId, role, isActive, supabase, error, message }: {
  project: Project; actorId: string; role: UserRole; isActive: boolean; supabase: SupabaseClient; error?: string; message?: string;
}) {
  const editable = isIntakeOfficer(role, isActive) && canConfigureIntakeWorkflow(project, actorId);
  let editorData: { profiles: Awaited<ReturnType<typeof listIntakeProfiles>>; templates: Awaited<ReturnType<typeof listIntakeTemplates>> } | null = null;
  if (editable) {
    try {
      const profiles = await listIntakeProfiles(supabase);
      const templates = await listIntakeTemplates(supabase);
      editorData = { profiles, templates };
    } catch (failure) { return <IntakeUnavailable message={failure instanceof Error ? failure.message : undefined} />; }
  }
  const steps: StudentWorkflowStepInput[] = project.workflow.map((step) => ({
    id: step.id, name: step.name, mode: step.mode, role: step.assigneeRole, selectionMode: step.assignmentMode,
    approverIds: step.assignmentMode === "any_active_role" ? [] : step.approvers.map((item) => item.profile.id),
    completionRule: step.completionRule, minimumApprovals: step.minimumApprovals,
    requiresSignature: step.certificationRequired, dueAt: step.dueAt ? step.dueAt.slice(0, 10) : null
  }));
  const savedSequence = project.workflow.length > 0 ? <section className="space-y-3">
    <h3 className="font-semibold">Saved Approval Sequence</h3><WorkflowTimeline steps={project.workflow} />
  </section> : <p className="text-sm text-slate-500">No approval workflow configured.</p>;
  return <div className="space-y-4">
    <Link href={isIntakeOfficer(role, isActive) ? `/admin/intake/${project.id}` : `/projects/${project.id}`} className="inline-flex items-center gap-2 text-sm font-semibold text-ise-maroon"><ArrowLeft className="h-4 w-4" />{isIntakeOfficer(role, isActive) ? "Back to Intake Case" : "Back to Project Details"}</Link>
    {isIntakeOfficer(role, isActive) && <Link href={`/projects/${project.id}`} className="ml-4 text-sm font-semibold text-ise-maroon">Project Details</Link>}
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-2xl font-semibold">{editable ? "Workflow Configuration" : "Approval Workflow"}</h2><StatusBadge status={project.status} /></div>
    <p className="break-words font-medium">{project.title}</p>
    {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {message && <p role="status" className="rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    <dl className="flex flex-wrap gap-x-8 gap-y-3 border-y border-slate-200 py-3 text-sm">
      <div><dt className="text-xs text-slate-500">Case owner</dt><dd>{project.assignedStaff?.displayName ?? "Unassigned"}</dd></div>
      <div><dt className="text-xs text-slate-500">Initial review</dt><dd>{project.initialReviewStatus?.replaceAll("_", " ") ?? "Not started"}</dd></div>
      <div><dt className="text-xs text-slate-500">Workflow</dt><dd>{project.workflowActivatedAt ? "Active" : project.workflow.length ? "Draft" : "Not configured"}</dd></div>
    </dl>
    {editorData ? <IntakeWorkflowEditor key={JSON.stringify(steps)} savedSequence={savedSequence} projectId={project.id} requesterId={project.verifiedRequester?.authUserId ?? project.student.id}
      initialSteps={steps} profiles={editorData.profiles} templates={editorData.templates} saveAction={saveIntakeWorkflowAction.bind(null, project.id)}
      activateAction={activateIntakeWorkflowAction.bind(null, project.id)} /> : savedSequence}
  </div>;
}
