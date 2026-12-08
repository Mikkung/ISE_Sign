import Link from "@/components/ui/navigation-link";
import { canConfigureIntakeWorkflow, canTransitionIntake } from "@/lib/intake";
import type { Project } from "@/lib/types";

export function IntakeNextAction({ project, actorId, officer, onCase = false }: {
  project: Project; actorId: string; officer: boolean; onCase?: boolean;
}) {
  const caseUrl = `/admin/intake/${project.id}`;
  let text: string;
  let destination: { href: string; label: string } | undefined;
  if (["cancelled", "rejected", "completed"].includes(project.status)) {
    text = project.status === "completed" ? "Approval is complete. See Final Documents and Closure for closeout." : "No further review is required.";
  } else if (project.workflowActivatedAt) {
    text = "The workflow is active. Follow the approval sequence and current assignments.";
    destination = { href: `/projects/${project.id}/workflow`, label: "View approval progress" };
  } else if (project.status === "revision_required") {
    text = "The requester needs to address the revision and resubmit the project.";
    if (actorId === (project.verifiedRequester?.authUserId ?? project.student.id)) {
      destination = { href: `/projects/${project.id}/documents`, label: "Open documents and resubmit" };
    }
  } else if (officer && canConfigureIntakeWorkflow(project, actorId)) {
    text = project.workflow.length
      ? "Review the saved approval sequence, then explicitly activate the workflow."
      : "Choose the approvers, order their steps, and save the workflow draft.";
    destination = { href: `/projects/${project.id}/workflow`, label: "Open Workflow Configuration" };
  } else if (officer && canTransitionIntake(project, actorId, "review_pass")) {
    text = "Review the project and the current supporting documents, then pass initial review, request revision, or reject the project.";
    destination = { href: onCase ? "#supporting-documents" : caseUrl, label: "Start Initial Review" };
  } else if (officer && canTransitionIntake(project, actorId, "claim")) {
    text = "An intake officer needs to claim this case before starting initial review.";
    destination = { href: onCase ? "#case-actions" : caseUrl, label: "Go to Claim Case" };
  } else if (project.status === "draft") {
    text = "The requester needs to submit the project and supporting documents.";
  } else if (project.initialReviewStatus === "passed") {
    text = "The assigned intake officer will configure and activate the approval workflow.";
  } else {
    text = project.assignedStaff ? "Initial review is with the assigned intake officer." : "The case is waiting for an intake officer to claim it.";
  }
  return <section className="space-y-2 rounded-lg border border-ise-maroon/30 bg-white p-4" aria-label="Next Required Action">
    <h3 className="font-semibold text-slate-950">Next Required Action</h3>
    <p className="text-sm text-slate-700">{text}</p>
    {destination && <Link href={destination.href} className="inline-block rounded bg-ise-maroon px-3 py-2 text-sm font-semibold text-white">{destination.label}</Link>}
  </section>;
}
