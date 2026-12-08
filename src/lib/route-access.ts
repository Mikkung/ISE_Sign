import type { UserRole } from "./types";

const publicPaths = [
  "/login", "/forgot-password", "/update-password", "/register/student",
  "/verify-email", "/auth/callback", "/unauthorized", "/api/reminders/run", "/api/planning-reminders/run"
];

function within(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isPublicPath(pathname: string): boolean {
  return pathname === "/" || publicPaths.some((prefix) => within(pathname, prefix));
}

export function requiredRouteRoles(pathname: string): readonly UserRole[] | null {
  if (within(pathname, "/admin")) return ["admin"];
  if (within(pathname, "/staff")) return ["staff", "admin"];
  if (within(pathname, "/planning")) return ["student", "staff", "admin"];
  if (within(pathname, "/approvals")) return ["approver", "staff", "admin"];
  return null;
}
