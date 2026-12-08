"use client";

import { useFormStatus } from "react-dom";
import { transitionIntakeProjectAction } from "@/app/actions/intake";
import { canTransitionIntake, type IntakeTransition } from "@/lib/intake";
import type { Project } from "@/lib/types";
import { IntakeSubmitButton } from "./intake-submit-button";

const labels = { claim: "Claim Case", review_pass: "Pass Initial Review", revision: "Request Revision", reject: "Reject Project", release: "Release to Incoming", reassign: "Reassign Case" };
type Officer = { id: string; displayName: string };
function ActionFields({ action, owners, reviewedVersionId }: { action: IntakeTransition["action"]; owners: Officer[]; reviewedVersionId?: string }) {
  const { pending } = useFormStatus();
  const reasonRequired = ["revision", "reject", "release", "reassign"].includes(action);
  return <fieldset disabled={pending} className="flex min-w-0 flex-wrap items-end gap-3 disabled:opacity-60">
    {action === "reassign" && <label className="min-w-48 flex-1 text-sm font-medium">New case owner
      <select name="caseOwnerId" required defaultValue="" className="mt-1 w-full rounded border border-slate-300 px-2 py-2">
        <option value="">Select active officer</option>{owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.displayName}</option>)}
      </select></label>}
    {action !== "claim" && <label className="min-w-48 flex-1 text-sm font-medium">{reasonRequired ? "Reason" : "Review comment (optional)"}
      <textarea name="reason" rows={2} required={reasonRequired} minLength={reasonRequired ? 5 : undefined} maxLength={2000}
        className="mt-1 w-full rounded border border-slate-300 px-2 py-2 font-normal" /></label>}
    <IntakeSubmitButton icon={action} destructive={action === "reject"} disabled={
      (["review_pass", "revision", "reject"].includes(action) && !reviewedVersionId) || (action === "reassign" && !owners.length)
    }>{labels[action]}</IntakeSubmitButton>
  </fieldset>;
}
export function IntakeCaseActions({ project, actorId, officers, reviewedVersionId }: {
  project: Project; actorId: string; officers: Officer[]; reviewedVersionId?: string;
}) {
  const available = (Object.keys(labels) as IntakeTransition["action"][]).filter((action) => canTransitionIntake(project, actorId, action));
  const owners = officers.filter((officer) => officer.id !== project.assignedStaff?.id && officer.id !== (project.verifiedRequester?.authUserId ?? project.student.id));
  if (!available.length) return null;
  return <section id="case-actions" className="scroll-mt-20 space-y-3 border-t border-slate-200 pt-4">
    <h3 className="text-lg font-semibold text-slate-950">Case Actions</h3>
    {available.map((action) => <form key={action} action={transitionIntakeProjectAction.bind(null, project.id)} className="border-b border-slate-100 pb-3">
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="expectedStatus" value={project.status} />
      <input type="hidden" name="reviewedVersionId" value={reviewedVersionId ?? ""} />
      <ActionFields action={action} owners={owners} reviewedVersionId={reviewedVersionId} />
    </form>)}
  </section>;
}
