"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getIntakeProject, listIntakeProfiles } from "@/lib/data";
import { canConfigureIntakeWorkflow, canTransitionIntake, intakeOperationError, intakeTransitionSchema,
  intakeUnavailableMessage, isIntakeOfficer, latestIntakeReviewVersion, parseIntakeWorkflowPayload } from "@/lib/intake";
import { validateStudentWorkflow } from "@/lib/student-workflow";
import { buildStudentWorkflowRpcSteps } from "@/lib/student-workflow-persistence";

async function requireOfficer() {
  const supabase = await createSupabaseServerClient({ requireAuthMethod: true });
  if (!supabase) throw new Error(intakeUnavailableMessage);
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect("/login");
  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("id, role, is_active").eq("id", user.id).maybeSingle();
  if (profileError || !profile || !isIntakeOfficer(profile.role, profile.is_active)) redirect("/unauthorized");
  return { supabase, user };
}
function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The intake operation failed. Refresh and try again.";
}
function refreshCase(projectId: string) {
  revalidatePath("/admin/intake");
  revalidatePath(`/admin/intake/${projectId}`);
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/workflow`);
}
function resultUrl(projectId: string, workflow: boolean, key: "message" | "error", message: string) {
  return `${workflow ? `/projects/${projectId}/workflow` : `/admin/intake/${projectId}`}?${new URLSearchParams({ [key]: message })}`;
}

export async function transitionIntakeProjectAction(projectId: string, formData: FormData): Promise<void> {
  z.string().uuid().parse(projectId);
  const { supabase, user } = await requireOfficer();
  let failure: string | undefined;
  let passedReview = false;
  try {
    const parsed = intakeTransitionSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Check the case action.");
    const input = parsed.data;
    const project = await getIntakeProject(supabase, projectId);
    if (!project || !canTransitionIntake(project, user.id, input.action)) throw new Error("This case is not eligible for that action. Refresh and check its owner and status.");
    if (project.status !== input.expectedStatus) throw new Error("This case changed. Refresh before trying again.");
    if (["review_pass", "revision", "reject"].includes(input.action)) {
      const version = latestIntakeReviewVersion(project.documents);
      if (!version || version.id !== input.reviewedVersionId) throw new Error("The submitted documents changed. Refresh and review the current version.");
    }
    if (input.action === "reassign") {
      const { data: target, error } = await supabase.from("profiles").select("id, role, is_active")
        .eq("id", input.caseOwnerId).maybeSingle();
      if (error) throw new Error(intakeOperationError(error));
      if (!target || !isIntakeOfficer(target.role, target.is_active) || target.id === project.assignedStaff?.id ||
        target.id === (project.verifiedRequester?.authUserId ?? project.student.id)) throw new Error("Choose a different active intake officer, not the requester.");
    }
    const { error } = await supabase.rpc("intake_project_transition", {
      p_project_id: projectId, p_action: input.action, p_reason: input.reason || null,
      p_case_owner_id: input.action === "reassign" ? input.caseOwnerId : null,
      p_reviewed_version_id: ["review_pass", "revision", "reject"].includes(input.action) ? input.reviewedVersionId : null,
      p_expected_status: input.expectedStatus
    });
    if (error) throw new Error(intakeOperationError(error));
    passedReview = input.action === "review_pass";
  } catch (error) { failure = errorMessage(error); }
  if (failure) redirect(resultUrl(projectId, false, "error", failure));
  refreshCase(projectId);
  redirect(resultUrl(projectId, passedReview, "message", passedReview ? "Initial review passed. Configure and save the workflow to continue." : "Case updated."));
}

export async function saveIntakeWorkflowAction(projectId: string, formData: FormData): Promise<void> {
  z.string().uuid().parse(projectId);
  const { supabase, user } = await requireOfficer();
  let failure: string | undefined;
  try {
    const project = await getIntakeProject(supabase, projectId);
    if (!project || !canConfigureIntakeWorkflow(project, user.id)) throw new Error("Only the assigned officer can configure this case after initial review passes and before activation.");
    if (formData.get("intent") && formData.get("intent") !== "save") throw new Error("Choose and save an explicit officer workflow configuration.");
    const steps = parseIntakeWorkflowPayload(formData.get("workflowJson"));
    const profiles = await listIntakeProfiles(supabase);
    const validation = validateStudentWorkflow({ requesterId: project.verifiedRequester?.authUserId ?? project.student.id, steps, profiles });
    if (!validation.ok) throw new Error(validation.message);
    const { error } = await supabase.rpc("save_intake_workflow", {
      p_project_id: projectId, p_steps: buildStudentWorkflowRpcSteps(steps, validation.steps), p_intent: "save"
    });
    if (error) throw new Error(intakeOperationError(error));
    // Draft persistence never triggers application notifications or activation.
  } catch (error) { failure = errorMessage(error); }
  if (failure) redirect(resultUrl(projectId, true, "error", failure));
  refreshCase(projectId);
  redirect(resultUrl(projectId, true, "message", "Workflow draft saved."));
}

export async function activateIntakeWorkflowAction(projectId: string): Promise<void> {
  z.string().uuid().parse(projectId);
  const { supabase, user } = await requireOfficer();
  let failure: string | undefined;
  try {
    const project = await getIntakeProject(supabase, projectId);
    if (!project || !canConfigureIntakeWorkflow(project, user.id)) throw new Error("Only the assigned officer can activate a case with a passed initial review and no active workflow.");
    if (!project.workflow.length) throw new Error("Save a complete workflow draft before activation.");
    const { error } = await supabase.rpc("activate_intake_workflow", { p_project_id: projectId });
    if (error) throw new Error(intakeOperationError(error));
  } catch (error) { failure = errorMessage(error); }
  if (failure) redirect(resultUrl(projectId, true, "error", failure));
  refreshCase(projectId);
  redirect(resultUrl(projectId, true, "message", "Workflow activated."));
}
