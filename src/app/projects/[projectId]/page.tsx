import { FeedbackNotice } from "@/components/ui/feedback-notice";
import { DocumentFileInput } from "@/components/ui/document-file-input";
import { PendingButton } from "@/components/ui/pending-button";
import Link from "@/components/ui/navigation-link";
import { notFound } from "next/navigation";
import {
  addSharedCommentAction,
  cancelProjectAction,
  submitProjectAction,
  updateClosureDeadlineAction,
  updateOpeningDeadlineAction,
  uploadActivitySummaryReportAction,
  uploadCompletedDocumentAction
} from "@/app/actions/projects";
import { IntakeNextAction } from "@/components/intake-next-action";
import { ApprovalStatusCard } from "@/components/approval-status-card";
import { ProjectCancelDialog } from "@/components/project-cancel-dialog";
import { StatusBadge } from "@/components/ui/status-badge";
import { WorkflowTimeline } from "@/components/workflow-timeline";
import { ProjectClosureForm } from "@/components/project-closure-form";
import { closureConfirmationLabels, getOpeningDeadline, getProjectClosureError, travelRequirementLabels } from "@/lib/project-deadlines";
import { getActivitySummaryReport, getCompletedDocument } from "@/lib/completed-documents";
import { getProject } from "@/lib/data";
import { getProjectEditabilityForUser } from "@/lib/project-editability.server";
import { cancellableProjectStatuses } from "@/lib/project-cancellation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { UserRole } from "@/lib/types";

export default async function ProjectDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ error?: string; message?: string }>;
}) {
  const { projectId } = await params;
  const { error, message } = await searchParams;
  const project = await getProject(projectId);

  if (!project) {
    notFound();
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  const { data: profile } = user && supabase
    ? await supabase.from("profiles").select("role, is_active").eq("id", user.id).maybeSingle()
    : { data: null };
  const role = profile?.role as UserRole | undefined;
  const ownerId = project.verifiedRequester?.authUserId ?? project.student.id;
  const isIntake = project.intakeModel === "officer_v1";
  const isActiveOfficer = role === "admin" && profile?.is_active === true;
  const editability = user && profile && role
    ? await getProjectEditabilityForUser(supabase!, {
        projectId: project.id,
        userId: user.id,
        role,
        isActive: profile.is_active !== false,
        studentId: ownerId,
        status: project.status,
        intakeModel: project.intakeModel,
        workflowActivatedAt: project.workflowActivatedAt
      })
    : null;
  const { data: canManageProject } = supabase && user && ["staff", "admin"].includes(role ?? "")
    ? await supabase.rpc("staff_can_manage_project", { p_project_id: project.id })
    : { data: false };
  const { data: canManageDeadlines } = supabase && user && ["staff", "admin"].includes(role ?? "")
    ? await supabase.rpc("can_manage_project_deadlines", { p_project_id: project.id })
    : { data: false };
  const canCancel =
    Boolean(profile?.is_active !== false) &&
    cancellableProjectStatuses.includes(project.status) &&
    (role === "admin" || ownerId === user?.id);
  const completedDocument = getCompletedDocument(project);
  const activitySummaryReport = getActivitySummaryReport(project);
  const canSubmit = ["draft", "revision_required"].includes(project.status) &&
    (!isIntake || (ownerId === user?.id && editability?.allowed === true));
  const intakeStage = project.workflowActivatedAt ? 3 : project.initialReviewStatus === "passed" ? 2 : project.submittedAt ? 1 : 0;
  const canUploadCompletedDocument = project.status === "completed" && !project.closure && profile?.is_active !== false && canManageProject === true;
  const canUploadActivitySummaryReport = project.status === "completed" && !project.closure && profile?.is_active !== false && ownerId === user?.id;
  const closureBlockedReason = getProjectClosureError({
    approvalCompleted: project.status === "completed", endDate: project.endDate, deadline: project.closureDeadline,
    hasReport: Boolean(activitySummaryReport), activityConfirmed: true, financeConfirmed: true
  });

  return (
    <div className="space-y-6">
      <Link href="/projects" className="inline-flex text-sm font-semibold text-ise-maroon hover:underline">
        ← Back to Projects
      </Link>
      {error ? (
        <FeedbackNotice tone="error">{error}</FeedbackNotice>
      ) : null}
      {message ? (
        <FeedbackNotice tone="success">{message}</FeedbackNotice>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-ise-maroon">{project.code}</p>
          <h2 className="mt-1 text-2xl font-semibold text-slate-950">{project.title}</h2>
          <p className="mt-2 max-w-3xl text-sm text-slate-600">{project.abstract}</p>
        </div>
        <StatusBadge status={project.status} />
      </div>
      {isIntake ? (
        <section className="space-y-4 border-y border-slate-200 py-4">
          <h3 className="font-semibold text-slate-950">Project Intake</h3>
          <dl className="grid gap-4 text-sm sm:grid-cols-3">
            <div className="min-w-0">
              <dt className="text-slate-500">Case owner</dt>
              <dd className="break-words font-medium text-slate-900">{project.assignedStaff?.displayName ?? "Unassigned"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Initial review</dt>
              <dd className="font-medium capitalize text-slate-900">{project.initialReviewStatus?.replace(/_/g, " ") ?? "Not started"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Workflow activation</dt>
              <dd className="font-medium text-slate-900">{project.workflowActivatedAt
                ? new Date(project.workflowActivatedAt).toLocaleString("en-GB", { timeZone: "Asia/Bangkok" })
                : project.workflow.length ? "Awaiting activation" : "Not configured"}</dd>
            </div>
          </dl>
          <ol aria-label="Intake progress" className="grid gap-2 text-sm sm:grid-cols-4">
            {["Submission", "Initial review", "Workflow configuration", "Approval"].map((stage, index) => (
              <li key={stage} aria-current={index === intakeStage ? "step" : undefined}
                className={`border-t-2 pt-2 ${index <= intakeStage ? "border-ise-maroon font-medium text-slate-900" : "border-slate-200 text-slate-500"}`}>
                {index + 1}. {stage}
              </li>
            ))}
          </ol>
          {project.initialReviewComment ? <p className="break-words text-sm text-slate-700">{project.initialReviewComment}</p> : null}
        </section>
      ) : null}
      {!isIntake || project.workflowActivatedAt ? <ApprovalStatusCard project={project} viewerRole={role} /> : null}
      {isIntake && user && <IntakeNextAction project={project} actorId={user.id} officer={isActiveOfficer} />}
      {(!isIntake || project.workflow.length > 0) && (
      <section>
        <h3 className="mb-3 text-lg font-semibold text-slate-950">Approval workflow</h3>
        <WorkflowTimeline steps={project.workflow} />
      </section>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded border border-slate-200 bg-white p-4 shadow-panel lg:col-span-2">
          <h3 className="font-semibold text-slate-950">Project information</h3>
          <dl className="mt-4 grid gap-3 text-sm md:grid-cols-2">
            <div>
              <dt className="text-slate-500">Requester</dt>
              <dd className="font-medium text-slate-900">{project.student.displayName}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Type</dt>
              <dd className="font-medium text-slate-900">{project.projectType}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Program</dt>
              <dd className="font-medium text-slate-900">{project.academicProgram}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Project Advisor</dt>
              <dd className="font-medium text-slate-900">
                {project.advisor ? `${project.advisor.displayName} (${project.advisor.primaryEmail})` : "-"}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Start Date</dt>
              <dd className="font-medium text-slate-900">{project.startDate ?? "-"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">End Date</dt>
              <dd className="font-medium text-slate-900">{project.endDate ?? "-"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Closeout Deadline</dt>
              <dd className="font-medium text-slate-900">{project.closureDeadline ?? "-"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Travel / Visa Requirement</dt>
              <dd className="font-medium text-slate-900">{travelRequirementLabels[project.travelRequirement ?? "non_immigration"]}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Opening Deadline</dt>
              <dd className="font-medium text-slate-900">{project.openingDeadline ?? "-"}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Current owner</dt>
              <dd className="font-medium text-slate-900">{project.currentResponsible ?? "-"}</dd>
            </div>
          </dl>
          {canManageDeadlines === true && !project.closure ? (
            <form action={updateOpeningDeadlineAction.bind(null, project.id)} className="mt-5 flex flex-wrap items-end gap-3">
              <label className="block">
                <span className="text-sm font-medium text-slate-700">Edit Opening Deadline</span>
                <input name="openingDeadline" type="date" required defaultValue={project.openingDeadline}
                  max={project.startDate ? getOpeningDeadline(project.startDate, project.travelRequirement ?? "non_immigration") : undefined}
                  className="mt-1 rounded border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <PendingButton pendingLabel="Saving deadline…" type="submit" className="rounded bg-ise-maroon px-3 py-2 text-sm font-semibold text-white">Update Deadline</PendingButton>
            </form>
          ) : null}
          {canManageDeadlines === true && !project.closure ? (
            <form action={updateClosureDeadlineAction.bind(null, project.id)} className="mt-5 flex flex-wrap items-end gap-3 rounded border border-slate-200 bg-slate-50 p-3">
              <label className="block">
                <span className="text-sm font-medium text-slate-700">Edit Closeout Deadline</span>
                <input
                  name="closureDeadline"
                  type="date"
                  required
                  defaultValue={project.closureDeadline ?? project.endDate ?? ""}
                  className="mt-1 rounded border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
              <PendingButton pendingLabel="Saving deadline…" className="rounded bg-ise-maroon px-3 py-2 text-sm font-semibold text-white">Update Deadline</PendingButton>
            </form>
          ) : null}
          {project.verifiedRequester ? (
            <div className="mt-5 rounded border border-emerald-200 bg-emerald-50 p-4 text-sm">
              <h4 className="font-semibold text-emerald-950">Verified Requester Identity</h4>
              <dl className="mt-3 grid gap-3 md:grid-cols-2">
                <div>
                  <dt className="text-emerald-700">Requester Type</dt>
                  <dd className="font-medium capitalize text-emerald-950">{project.verifiedRequester.type ?? "requester"}</dd>
                </div>
                {project.verifiedRequester.studentId ? (
                  <div>
                    <dt className="text-emerald-700">Student ID</dt>
                    <dd className="font-medium text-emerald-950">{project.verifiedRequester.studentId}</dd>
                  </div>
                ) : null}
                <div>
                  <dt className="text-emerald-700">Requester Name</dt>
                  <dd className="font-medium text-emerald-950">{project.verifiedRequester.name}</dd>
                </div>
                <div>
                  <dt className="text-emerald-700">Requester Email</dt>
                  <dd className="font-medium text-emerald-950">{project.verifiedRequester.email}</dd>
                </div>
                <div>
                  <dt className="text-emerald-700">Verified At</dt>
                  <dd className="font-medium text-emerald-950">{new Date(project.verifiedRequester.verifiedAt).toLocaleString()}</dd>
                </div>
              </dl>
            </div>
          ) : null}
        </section>
        <section className="rounded border border-slate-200 bg-white p-4 shadow-panel">
          <h3 className="font-semibold text-slate-950">Actions</h3>
          <div className="mt-4 grid gap-2">
            {editability?.allowed ? (
              <Link href={`/projects/${project.id}/edit`} className="rounded border border-slate-300 px-3 py-2 text-center text-sm font-semibold">
                Edit Project
              </Link>
            ) : editability && !["not_owner", "not_authorized", "inactive_profile"].includes(editability.reason) ? (
              <p className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-center text-sm font-medium text-slate-600">
                {isIntake ? editability.message : `Editing locked - ${editability.reason === "approval_started" ? "approval has started" : project.status.replace(/_/g, " ")}`}
              </p>
            ) : null}
            <Link href={`/projects/${project.id}/documents`} className="rounded border border-slate-300 px-3 py-2 text-center text-sm font-semibold">
              Documents and versions
            </Link>
            <Link href={`/projects/${project.id}/workflow`} className="rounded border border-slate-300 px-3 py-2 text-center text-sm font-semibold">
              {!isIntake && ownerId === user?.id ? "Edit Approval Workflow" : "View Approval Workflow"}
            </Link>
            {isIntake && isActiveOfficer ? (
              <Link href={`/admin/intake/${project.id}`} className="rounded border border-slate-300 px-3 py-2 text-center text-sm font-semibold">
                Open Intake Case
              </Link>
            ) : null}
            <Link href={`/projects/${project.id}/history`} className="rounded border border-slate-300 px-3 py-2 text-center text-sm font-semibold">
              Audit history
            </Link>
            {project.status === "completed" ? (
              <Link href={`/projects/${project.id}/certificate`} className="rounded border border-emerald-300 px-3 py-2 text-center text-sm font-semibold text-emerald-700">
                Final certificate
              </Link>
            ) : null}
            {canSubmit ? (
              <form action={submitProjectAction.bind(null, project.id)}>
                <PendingButton pendingLabel="Submitting project…" className="w-full rounded bg-ise-maroon px-3 py-2 text-sm font-semibold text-white">Submit project</PendingButton>
              </form>
            ) : null}
            {canCancel ? <ProjectCancelDialog action={cancelProjectAction.bind(null, project.id)} /> : null}
          </div>
        </section>
      </div>
      <section className="rounded border border-slate-200 bg-white p-4 shadow-panel">
        <h3 className="font-semibold text-slate-950">Shared comments</h3>
        <form action={addSharedCommentAction.bind(null, project.id)} className="mt-3 flex gap-2">
          <input
            name="body"
            required
            placeholder="Add a shared response"
            className="flex-1 rounded border border-slate-300 px-3 py-2 text-sm"
          />
          <PendingButton pendingLabel="Adding comment…" className="rounded bg-ise-maroon px-3 py-2 text-sm font-semibold text-white">Add</PendingButton>
        </form>
        <div className="mt-4 space-y-3">
          {project.comments.filter((comment) => comment.visibility === "shared").length === 0 ? (
            <p className="text-sm text-slate-500">No shared comments yet.</p>
          ) : (
            project.comments
              .filter((comment) => comment.visibility === "shared")
              .map((comment) => (
                <div key={comment.id} className="rounded border border-slate-200 p-3">
                  <p className="text-sm text-slate-900">{comment.body}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {comment.author.displayName} · {new Date(comment.createdAt).toLocaleString()}
                  </p>
                </div>
              ))
          )}
        </div>
      </section>
      <details open={project.status === "completed"} className="space-y-3 rounded border border-slate-200 bg-slate-50 p-4">
        <summary className="cursor-pointer font-semibold text-slate-950">Final Documents and Closure</summary>
      <section className="rounded border border-slate-200 bg-white p-5 shadow-panel">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="font-semibold text-slate-950">Final Document</h3>
            {project.status === "completed" ? (
              completedDocument ? (
                <p className="mt-1 text-sm text-emerald-700">Available</p>
              ) : (
                <p className="mt-1 text-sm text-amber-700">Pending External Processing</p>
              )
            ) : (
              <p className="mt-1 text-sm text-slate-500">Available after approval completion and external processing.</p>
            )}
          </div>
          {completedDocument ? (
            <div className="flex gap-2">
              <Link
                href={`/api/documents/${completedDocument.latestVersion.id}/download`}
                className="rounded border border-slate-300 px-3 py-2 text-sm font-semibold"
              >
                View
              </Link>
              <Link
                href={`/api/documents/${completedDocument.latestVersion.id}/download`}
                className="rounded bg-ise-maroon px-3 py-2 text-sm font-semibold text-white"
              >
                Download
              </Link>
            </div>
          ) : null}
        </div>
        {completedDocument ? (
          <div className="mt-4 rounded border border-slate-200 bg-slate-50 p-3 text-sm">
            <p className="font-medium text-slate-900">{completedDocument.latestVersion.originalFileName}</p>
            <p className="mt-1 text-slate-500">
              Uploaded: {new Date(completedDocument.latestVersion.uploadedAt).toLocaleString()} · v{completedDocument.latestVersion.versionNumber}
            </p>
          </div>
        ) : project.status === "completed" ? (
          <p className="mt-4 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            The approval process is complete. The final document will be available here after external processing is completed.
          </p>
        ) : null}
        {canUploadCompletedDocument ? (
          <form action={uploadCompletedDocumentAction.bind(null, project.id)} className="mt-4 grid gap-3 md:grid-cols-[1fr_auto]">
            <div>
              <label htmlFor="completed-document-file" className="block text-sm font-medium text-slate-700">
                {completedDocument ? "Upload New Version" : "Upload Completed Document"}
              </label>
              <DocumentFileInput
                id="completed-document-file"
                name="file"
                required
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
              />
              <p className="mt-1 text-xs text-slate-500">
                This document will be provided to the requester as the final completed document.
              </p>
            </div>
            <PendingButton pendingLabel="Uploading and verifying file…" className="self-end rounded bg-ise-maroon px-3 py-2 text-sm font-semibold text-white">
              {completedDocument ? "Upload New Version" : "Upload Completed Document"}
            </PendingButton>
          </form>
        ) : null}
      </section>
      <section className="rounded border border-slate-200 bg-white p-5 shadow-panel">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="font-semibold text-slate-950">Activity Summary Report</h3>
            {project.status === "completed" ? (
              activitySummaryReport ? (
                <p className="mt-1 text-sm text-emerald-700">Available</p>
              ) : (
                <p className="mt-1 text-sm text-slate-500">Requester upload is available after approval completion.</p>
              )
            ) : (
              <p className="mt-1 text-sm text-slate-500">Available after approval completion.</p>
            )}
          </div>
          {activitySummaryReport ? (
            <div className="flex gap-2">
              <Link
                href={`/api/documents/${activitySummaryReport.latestVersion.id}/download`}
                className="rounded border border-slate-300 px-3 py-2 text-sm font-semibold"
              >
                View
              </Link>
              <Link
                href={`/api/documents/${activitySummaryReport.latestVersion.id}/download`}
                className="rounded bg-ise-maroon px-3 py-2 text-sm font-semibold text-white"
              >
                Download
              </Link>
            </div>
          ) : null}
        </div>
        {activitySummaryReport ? (
          <div className="mt-4 rounded border border-slate-200 bg-slate-50 p-3 text-sm">
            <p className="font-medium text-slate-900">{activitySummaryReport.latestVersion.originalFileName}</p>
            <p className="mt-1 text-slate-500">
              Uploaded: {new Date(activitySummaryReport.latestVersion.uploadedAt).toLocaleString()} · v{activitySummaryReport.latestVersion.versionNumber}
            </p>
          </div>
        ) : null}
        {canUploadActivitySummaryReport ? (
          <form action={uploadActivitySummaryReportAction.bind(null, project.id)} className="mt-4 grid gap-3 md:grid-cols-[1fr_auto]">
            <div>
              <label htmlFor="summary-report-file" className="block text-sm font-medium text-slate-700">
                {activitySummaryReport ? "Upload New Summary Report Version" : "Upload Summary Report"}
              </label>
              <DocumentFileInput
                id="summary-report-file"
                name="file"
                required
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
              />
              <p className="mt-1 text-xs text-slate-500">
                Upload one combined report containing expenses, assessment results, photos, and other closeout materials.
              </p>
            </div>
            <PendingButton pendingLabel="Uploading and verifying file…" className="self-end rounded bg-ise-maroon px-3 py-2 text-sm font-semibold text-white">
              {activitySummaryReport ? "Upload New Version" : "Upload Report"}
            </PendingButton>
          </form>
        ) : null}
      </section>
      <section className="rounded border border-slate-200 bg-white p-5 shadow-panel">
        <h3 className="font-semibold text-slate-950">Project Closure</h3>
        <p className="mt-1 text-sm text-slate-600">Closeout deadline: {project.closureDeadline ?? "-"}</p>
        {project.endDate?.slice(5, 7) === "06" ? <p className="mt-1 text-sm text-slate-600">June activities may be closed through July 31.</p> : null}
        {project.closure ? (
          <div className="mt-4 space-y-2 text-sm text-emerald-800">
            <p className="font-semibold">Closed on {new Date(project.closure.closedAt).toLocaleDateString("en-GB", { timeZone: "Asia/Bangkok" })}</p>
            <label className="flex items-start gap-3"><input type="checkbox" checked={project.closure.activityConfirmed} disabled className="mt-1" /><span>{closureConfirmationLabels.activity}</span></label>
            <label className="flex items-start gap-3"><input type="checkbox" checked={project.closure.financeConfirmed} disabled className="mt-1" /><span>{closureConfirmationLabels.finance}</span></label>
          </div>
        ) : ownerId === user?.id && profile?.is_active !== false ? (
          <ProjectClosureForm projectId={project.id} blockedReason={closureBlockedReason} />
        ) : <p className="mt-3 text-sm text-slate-500">Pending requester closure.</p>}
      </section>
      </details>
    </div>
  );
}
