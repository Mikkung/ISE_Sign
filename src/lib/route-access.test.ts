import { describe, expect, it } from "vitest";
import { isPublicPath, requiredRouteRoles } from "./route-access";

describe("route authorization policy", () => {
  it("requires admin for every admin page", () => {
    for (const path of ["/admin", "/admin/users", "/admin/audit-logs", "/admin/test-data"]) {
      expect(requiredRouteRoles(path)).toEqual(["admin"]);
      expect(isPublicPath(path)).toBe(false);
    }
  });
  it("limits staff review and approval pages to their intended roles", () => {
    expect(requiredRouteRoles("/staff/review/project")).toEqual(["staff", "admin"]);
    expect(requiredRouteRoles("/approvals/assignment")).toEqual(["approver", "staff", "admin"]);
  });
  it("leaves project ownership checks to project pages for every requester role", () => {
    expect(requiredRouteRoles("/projects/project/workflow")).toBeNull();
    expect(isPublicPath("/projects/project/workflow")).toBe(false);
    expect(isPublicPath("/projects/new")).toBe(false);
    expect(isPublicPath("/notifications")).toBe(false);
  });
  it("allows authentication and recovery routes without prefix lookalikes", () => {
    for (const path of ["/", "/login", "/forgot-password", "/update-password", "/auth/callback", "/unauthorized", "/api/reminders/run"]) {
      expect(isPublicPath(path)).toBe(true);
    }
    for (const path of ["/login-admin", "/unauthorized-data", "/api/reminders/run-other", "/api/documents/file/download"]) {
      expect(isPublicPath(path)).toBe(false);
    }
  });
});
