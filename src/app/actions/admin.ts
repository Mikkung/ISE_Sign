"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  allowedTestProjectIds,
  testDataToolsEnabled
} from "@/lib/test-data-cleanup";
import { cleanTestProjects, TestCleanupError } from "@/lib/test-data-storage";
import { testDataCleanupConfirmation } from "@/lib/test-data-cleanup-shared";

const projectTypeSchema = z.object({
  name: z.string().min(2),
  description: z.string().optional()
});

const reminderRuleSchema = z.object({
  unopenedAfterDays: z.coerce.number().int().min(0),
  noActionAfterDays: z.coerce.number().int().min(0),
  staffNoticeAfterDays: z.coerce.number().int().min(0),
  escalationAfterDays: z.coerce.number().int().min(0),
  repeatEscalationEveryDays: z.coerce.number().int().positive(),
  dueSoonBeforeDays: z.coerce.number().int().min(0)
});

async function requireAdmin() {
  const supabase = await createSupabaseServerClient({ requireAuthMethod: true });

  if (!supabase) {
    throw new Error("Supabase environment variables are required.");
  }

  const {
    data: { user }
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Authentication is required.");
  }

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", user.id)
    .single();

  if (error || profile?.role !== "admin" || profile.is_active === false) {
    throw new Error("Admin role is required.");
  }

  return { supabase, user };
}

function adminTestDataUrl(params: Record<string, string>) {
  const search = new URLSearchParams(params);
  return `/admin/test-data?${search.toString()}`;
}

export async function createProjectTypeAction(formData: FormData) {
  const payload = projectTypeSchema.parse(Object.fromEntries(formData));
  const { supabase, user } = await requireAdmin();

  const { error } = await supabase.from("project_types").insert({
    name: payload.name,
    description: payload.description,
    created_by: user.id
  });

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/admin/project-types");
}

export async function updateDefaultReminderRuleAction(formData: FormData) {
  const payload = reminderRuleSchema.parse(Object.fromEntries(formData));
  const { supabase, user } = await requireAdmin();

  const { error } = await supabase
    .from("reminder_rules")
    .update({
      unopened_after_days: payload.unopenedAfterDays,
      no_action_after_days: payload.noActionAfterDays,
      staff_notice_after_days: payload.staffNoticeAfterDays,
      escalation_after_days: payload.escalationAfterDays,
      repeat_escalation_every_days: payload.repeatEscalationEveryDays,
      due_soon_before_days: payload.dueSoonBeforeDays,
      created_by: user.id
    })
    .eq("is_default", true);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/admin/reminder-rules");
}

export async function deleteSelectedTestProjectsAction(formData: FormData) {
  if (!testDataToolsEnabled()) {
    redirect("/unauthorized");
  }

  const { user } = await requireAdmin();
  const confirmation = String(formData.get("confirmation") ?? "");
  const selectedProjectIds = [...new Set(formData.getAll("projectIds").map((value) => String(value)))];
  const projectIds = z.array(z.string().uuid()).max(100).safeParse(selectedProjectIds);

  if (!projectIds.success || projectIds.data.length === 0) {
    redirect(adminTestDataUrl({ error: "Select at least one project." }));
  }

  if (confirmation !== testDataCleanupConfirmation) {
    redirect(adminTestDataUrl({ error: "Type DELETE TEST PROJECTS to confirm deletion." }));
  }

  const admin = createSupabaseAdminClient();

  if (!admin) {
    redirect(adminTestDataUrl({ error: "Server-side cleanup access is not configured." }));
  }

  const allowed = allowedTestProjectIds();
  if (projectIds.data.some(id => !allowed.has(id.toLowerCase()))) {
    redirect(adminTestDataUrl({ error: "Every selected project must be explicitly approved for test cleanup." }));
  }

  let summary;
  try {
    summary = await cleanTestProjects(admin, user.id, projectIds.data);
  } catch (failure) {
    const error = failure instanceof TestCleanupError ? failure : new TestCleanupError("unexpected");
    console.error("Test project cleanup failed", {
      stage: error.stage, selectedProjects: projectIds.data.length, remainingObjects: error.remaining,
      confirmedRemoved: error.removed, alreadyMissing: error.missing, storageFailures: error.storageFailures
    });
    redirect(adminTestDataUrl({ error: error.userMessage }));
  }
  revalidatePath("/admin/test-data");
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/admin/reports");
  redirect(adminTestDataUrl({ message: `${summary.deleted} test project(s) deleted. Storage objects verified removed: ${summary.removed}. Already absent: ${summary.missing}.` }));
}
