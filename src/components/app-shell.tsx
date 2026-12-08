import {
  Bell,
  ClipboardCheck,
  ClipboardList,
  FileClock,
  FileText,
  LayoutDashboard,
  LogOut,
  Settings,
  ShieldCheck,
  Trash2,
  Users
} from "lucide-react";
import Link from "@/components/ui/navigation-link";
import { cookies } from "next/headers";
import { allowsAuthMethod, studentSessionCookie } from "@/lib/auth-method";
import type { ReactNode } from "react";
import { logoutAction } from "@/app/actions/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { UserRole } from "@/lib/types";
import { isIntakeOfficer } from "@/lib/intake";

const navItems: Array<{
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: UserRole[];
  requiresTestDataTools?: boolean;
  requiresIntakeOfficer?: boolean;
}> = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["student", "staff", "approver", "admin"] },
  { href: "/projects", label: "Projects", icon: FileText, roles: ["student", "staff", "approver", "admin"] },
  { href: "/admin/intake", label: "Project Intake", icon: ClipboardList, roles: ["admin"], requiresIntakeOfficer: true },
  { href: "/staff/review", label: "Staff Review", icon: ClipboardCheck, roles: ["staff", "admin"] },
  { href: "/approvals", label: "Approvals", icon: ShieldCheck, roles: ["approver", "staff", "admin"] },
  { href: "/notifications", label: "Notifications", icon: Bell, roles: ["student", "staff", "approver", "admin"] },
  { href: "/admin/users", label: "Users", icon: Users, roles: ["admin"] },
  { href: "/admin/reports", label: "Reports", icon: FileClock, roles: ["admin"] },
  { href: "/admin/test-data", label: "Test Data", icon: Trash2, roles: ["admin"], requiresTestDataTools: true },
  { href: "/admin/reminder-rules", label: "Settings", icon: Settings, roles: ["admin"] }
];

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
  const visibleItems = navItems.filter((item) =>
    item.roles.includes(role) && (!item.requiresTestDataTools || process.env.ENABLE_TEST_DATA_TOOLS === "true") &&
    (!item.requiresIntakeOfficer || isIntakeOfficer(role, profile?.is_active))
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-64 border-r border-slate-200 bg-white lg:block">
        <div className="border-b border-slate-200 px-5 py-5">
          <p className="text-sm font-semibold text-ise-maroon">ISE</p>
          <h1 className="text-lg font-semibold text-slate-950">Project Approval</h1>
          <p className="mt-2 text-xs text-slate-500">{profile?.display_name ?? profile?.email ?? user.email}</p>
          <p className="mt-1 text-xs font-semibold uppercase text-slate-400">{role}</p>
        </div>
        <nav className="space-y-1 p-3">
          {visibleItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className="flex items-center gap-3 rounded px-3 py-2 text-sm font-medium text-slate-700 hover:bg-ise-mist hover:text-ise-maroon"
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
          <form action={logoutAction} className="pt-2">
            <button className="flex w-full items-center gap-3 rounded px-3 py-2 text-sm font-medium text-slate-700 hover:bg-ise-mist hover:text-ise-maroon">
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign Out
            </button>
          </form>
        </nav>
      </aside>
      <div className="lg:pl-64">
        <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-ise-maroon">Internal System</p>
              <p className="text-sm text-slate-500">Track, review, approve, and certify project requests.</p>
            </div>
            {isIntakeOfficer(role, profile?.is_active) && <Link href="/admin/intake" className="inline-flex items-center gap-2 text-sm font-semibold text-ise-maroon lg:hidden"><ClipboardList aria-hidden="true" className="h-4 w-4" />Project Intake</Link>}
          </div>
          <nav aria-label="Project navigation" className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-slate-700 lg:hidden">
            <Link href="/dashboard" className="hover:text-ise-maroon">Dashboard</Link>
            <Link href="/projects" className="hover:text-ise-maroon">Projects</Link>
          </nav>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
      </div>
    </div>
  );
}
