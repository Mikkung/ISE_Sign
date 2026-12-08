import { FeedbackNotice } from "@/components/ui/feedback-notice";
import Link from "@/components/ui/navigation-link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { requirePageRole } from "@/lib/page-auth";
import { getIntakeProject, listIntakeHistory, listIntakeProfiles } from "@/lib/data";
import { isIntakeOfficer, isOfficerManagedProject, latestIntakeReviewVersion } from "@/lib/intake";
import { IntakeUnavailable } from "@/components/intake-unavailable";
import { IntakeCaseActions } from "@/components/intake-case-actions";
import { IntakeNextAction } from "@/components/intake-next-action";
import { IntakeDocuments } from "@/components/intake-documents";
import { StatusBadge } from "@/components/ui/status-badge";

export default async function IntakeCasePage({ params, searchParams }: {
  params: Promise<{ projectId: string }>; searchParams: Promise<{ error?: string; message?: string }>;
}) {
  const { supabase, user, profile } = await requirePageRole(["admin"]);
  if (!isIntakeOfficer(profile.role, profile.is_active)) redirect("/unauthorized");
  const { projectId } = await params;
  if (!z.string().uuid().safeParse(projectId).success) notFound();
  const { error, message } = await searchParams;
  let project, profiles, history;
  try {
    project = await getIntakeProject(supabase, projectId);
    profiles = await listIntakeProfiles(supabase);
    history = await listIntakeHistory(supabase, projectId);
  } catch (failure) { return <IntakeUnavailable message={failure instanceof Error ? failure.message : undefined} />; }
  if (!project || !isOfficerManagedProject(project)) notFound();
  const reviewedVersion = latestIntakeReviewVersion(project.documents);
  const timestamp = (value?: string) => value ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "-";
  return <div className="space-y-4">
    <Link href="/admin/intake" className="inline-flex items-center gap-2 text-sm font-semibold text-ise-maroon"><ArrowLeft className="h-4 w-4" />Project Intake</Link>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><p className="text-sm text-slate-500">{project.code}</p><h2 className="break-words text-2xl font-semibold text-slate-950">{project.title}</h2></div>
      <StatusBadge status={project.status} />
    </div>
    {error && <FeedbackNotice tone="error">{error}</FeedbackNotice>}
    {message && <FeedbackNotice tone="success">{message}</FeedbackNotice>}
    <IntakeNextAction project={project} actorId={user.id} officer onCase />
    <dl className="grid gap-x-6 gap-y-3 border-y border-slate-200 py-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
      {[
        ["Requester", project.verifiedRequester?.name ?? project.student.displayName], ["Requester email", project.verifiedRequester?.email ?? project.student.email],
        ["Project type", project.projectType], ["Program", project.academicProgram], ["Advisor", project.advisor?.displayName ?? "-"],
        ["Activity dates", `${project.startDate ?? "-"} to ${project.endDate ?? "-"}`], ["Case owner", project.assignedStaff?.displayName ?? "Unassigned"],
        ["Submitted (Bangkok)", timestamp(project.submittedAt)], ["Claimed (Bangkok)", timestamp(project.caseClaimedAt)],
        ["Initial review", project.initialReviewStatus?.replaceAll("_", " ") ?? "-"], ["Reviewed (Bangkok)", timestamp(project.initialReviewedAt)],
        ["Reviewed by", profiles.find((person) => person.id === project.initialReviewedBy)?.displayName ?? "-"],
        ["Workflow activated (Bangkok)", timestamp(project.workflowActivatedAt)], ["Intake revision", String(project.intakeRevision ?? 0)]
      ].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs font-semibold text-slate-500">{label}</dt><dd className="mt-1 break-words">{value}</dd></div>)}
    </dl>
    {project.abstract && <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{project.abstract}</p>}
    {project.initialReviewComment && <p className="whitespace-pre-wrap break-words border-l-2 border-ise-maroon pl-3 text-sm">{project.initialReviewComment}</p>}
    <div className="flex flex-wrap gap-4 text-sm font-semibold text-ise-maroon">
      <Link href={`/projects/${project.id}`}>Project Details</Link><Link href={`/projects/${project.id}/workflow`} className="inline-flex items-center gap-1">Workflow Configuration<ArrowRight className="h-4 w-4" /></Link>
    </div>
    <div id="supporting-documents" className="scroll-mt-20"><IntakeDocuments documents={project.documents} /></div>
    <IntakeCaseActions project={project} actorId={user.id} officers={profiles.filter((person) => isIntakeOfficer(person.role, person.isActive))} reviewedVersionId={reviewedVersion?.id} />
    <section className="border-t border-slate-200 pt-4"><h3 className="mb-3 text-lg font-semibold">Intake History</h3>
      {!history.length ? <p className="text-sm text-slate-500">No intake events recorded.</p> : <ol className="divide-y divide-slate-100">
        {history.map((event) => <li key={event.id} className="py-3 text-sm"><p className="font-semibold">{event.action.replace("intake.", "").replaceAll("_", " ")}</p>
          <p className="text-xs text-slate-500">{event.actor} | {timestamp(event.createdAt)} Bangkok</p>{event.reason && <p className="mt-1 whitespace-pre-wrap break-words">{event.reason}</p>}</li>)}
      </ol>}
    </section>
  </div>;
}
