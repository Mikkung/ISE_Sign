import { redirect } from "next/navigation";
import { requirePageRole } from "@/lib/page-auth";
import { loadIntakeWorkspace, listIntakeProfiles } from "@/lib/data";
import { isIntakeOfficer, parseIntakeFilters } from "@/lib/intake";
import { IntakeWorkspace } from "@/components/intake-workspace";
import { IntakeUnavailable } from "@/components/intake-unavailable";

export default async function ProjectIntakePage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { supabase, user, profile } = await requirePageRole(["admin"]);
  if (!isIntakeOfficer(profile.role, profile.is_active)) redirect("/unauthorized");
  const filters = parseIntakeFilters(await searchParams);
  let workspace, profiles;
  try {
    workspace = await loadIntakeWorkspace(supabase, filters, user.id);
    profiles = await listIntakeProfiles(supabase);
  } catch (error) {
    return <IntakeUnavailable message={error instanceof Error ? error.message : undefined} />;
  }
  const officers = profiles.filter((option) => option.role === "admin" || option.id === filters.owner || workspace.items.some((item) => item.ownerId === option.id));
  return <IntakeWorkspace filters={filters} {...workspace} officers={officers} />;
}
