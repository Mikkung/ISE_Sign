import { cache } from "react";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "./supabase/server";
import { isConfirmedStudentUser } from "./student-registration";
import type { UserRole } from "./types";

const authenticatedPageUser = cache(async () => {
  const supabase = await createSupabaseServerClient();
  if (!supabase) redirect("/login");
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) redirect("/login");
  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("id, role, is_active").eq("id", user.id).maybeSingle();
  if (profileError || !profile || profile.is_active === false) redirect("/unauthorized");
  const role = profile.role as UserRole;
  if (!["student", "staff", "approver", "admin"].includes(role)) redirect("/unauthorized");
  if (role === "student" && !isConfirmedStudentUser({
    email: user.email, emailConfirmedAt: user.email_confirmed_at,
    profile: { role, isActive: profile.is_active }
  })) redirect("/login");
  return { supabase, user, profile: { ...profile, role } };
});

export async function requirePageRole(roles: readonly UserRole[]) {
  const actor = await authenticatedPageUser();
  if (!roles.includes(actor.profile.role)) redirect("/unauthorized");
  return actor;
}
