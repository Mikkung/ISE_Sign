import { cookies } from "next/headers";
import { allowsAuthMethod, studentSessionCookie } from "@/lib/auth-method";
import type { ReactNode } from "react";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { UserRole } from "@/lib/types";
import { hasPlanningAccess } from "@/lib/planning-access";
import { workspaceNavigation } from "@/lib/workspace-navigation";
import { MobileWorkspaceNavigation, NotificationsLink, WorkspaceAccountMenu, WorkspaceNavigation } from "./workspace-navigation";

export async function AppShell({ children }: { children: ReactNode }) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <>{children}</>;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return <>{children}</>;

  const { data: { user }, error } = await supabase.auth.getUser(session.access_token);
  if (!user || error) return <>{children}</>;

  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name, email, role, is_active")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile || profile.is_active === false) return <>{children}</>;
  const role = profile.role as UserRole;
  const proof = role === "student" ? (await cookies()).get(studentSessionCookie)?.value : undefined;
  if (!allowsAuthMethod(role, session.access_token, user.id, proof)) return <>{children}</>;
  const items = workspaceNavigation(role, profile.is_active, process.env.ENABLE_TEST_DATA_TOOLS === "true",
    await hasPlanningAccess(supabase, user.id, role));
  const accountName = profile.display_name ?? profile.email ?? user.email ?? "Account";

  return (
    <div className="min-h-screen bg-slate-50">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-64 overflow-y-auto border-r border-slate-200 bg-white lg:block">
        <div className="border-b border-slate-200 px-5 py-5">
          <p className="text-sm font-semibold text-ise-maroon">ISE</p>
          <h1 className="text-lg font-semibold text-slate-950">Project Approval</h1>
        </div>
        <WorkspaceNavigation items={items} />
      </aside>
      <div className="lg:pl-64">
        <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 px-3 py-2 backdrop-blur sm:px-4">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <MobileWorkspaceNavigation items={items} />
              <div className="text-sm font-semibold text-ise-maroon">
                <span className="sm:hidden">ISE</span>
                <span className="hidden sm:inline">ISE Project Approval</span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <NotificationsLink />
              <WorkspaceAccountMenu name={accountName} role={role} />
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
      </div>
    </div>
  );
}
