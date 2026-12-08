import { isIntakeOfficer } from "./intake";
import { requiredRouteRoles } from "./route-access";
import type { UserRole } from "./types";

export type WorkspaceLink = {
  href: string;
  label: string;
  icon?: "overview" | "approvals" | "reports" | "calendar";
};

export type WorkspaceGroup = {
  id: "projects" | "administration";
  label: string;
  links: WorkspaceLink[];
};

export type WorkspaceItem = WorkspaceLink | WorkspaceGroup;

export function workspaceNavigation(role: UserRole, isActive: boolean | null, testDataEnabled: boolean, planningEnabled = false): WorkspaceItem[] {
  const visible = (href: string) => requiredRouteRoles(href)?.includes(role) ?? true;
  const projects: WorkspaceLink[] = [{ href: "/projects", label: role === "student" ? "My Projects" : "All Projects" }];

  if (isIntakeOfficer(role, isActive)) projects.push({ href: "/admin/intake", label: "Incoming Requests" });
  if (visible("/staff/review")) projects.push({ href: "/staff/review", label: "Staff Review" });

  const items: WorkspaceItem[] = [
    { href: "/dashboard", label: "Overview", icon: "overview" },
    { id: "projects", label: "Projects", links: projects }
  ];
  if (visible("/approvals")) items.push({ href: "/approvals", label: "Approvals", icon: "approvals" });
  if (planningEnabled && isActive !== false && visible("/planning")) items.push({ href: "/planning", label: "Planning & Calendar", icon: "calendar" });
  if (visible("/admin/reports")) items.push({ href: "/admin/reports", label: "Reports", icon: "reports" });
  if (visible("/admin/users")) {
    const links: WorkspaceLink[] = [
      { href: "/admin/users", label: "User Management" },
      { href: "/admin/reminder-rules", label: "Reminder Rules" }
    ];
    if (testDataEnabled) links.push({ href: "/admin/test-data", label: "Test Data" });
    items.push({ id: "administration", label: "Administration", links });
  }
  return items;
}

export function isWorkspaceRouteActive(pathname: string | null, href: string) {
  return pathname === href || Boolean(pathname?.startsWith(href + "/"));
}

export function isWorkspaceGroupActive(pathname: string | null, group: WorkspaceGroup) {
  return group.links.some(({ href }) => isWorkspaceRouteActive(pathname, href)) ||
    (group.id === "administration" && ["/admin/project-types", "/admin/workflow-templates", "/admin/audit-logs"]
      .some(href => isWorkspaceRouteActive(pathname, href)));
}
