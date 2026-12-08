import { redirect } from "next/navigation";
import { requirePageRole } from "./page-auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { UserRole } from "./types";

export async function hasPlanningAccess(supabase: SupabaseClient, userId: string, role: UserRole) {
  if (role === "student" || role === "admin") return true;
  if (role !== "staff") return false;
  const { data, error } = await supabase.from("planning_editors").select("profile_id").eq("profile_id", userId).maybeSingle();
  return !error && Boolean(data);
}

export async function requirePlanningEditor() {
  const actor = await requirePageRole(["admin", "staff"]);
  if (!await hasPlanningAccess(actor.supabase, actor.user.id, actor.profile.role)) redirect("/unauthorized");
  return actor;
}
