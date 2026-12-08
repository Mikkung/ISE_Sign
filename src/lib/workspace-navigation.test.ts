import { describe, expect, it } from "vitest";
import { isWorkspaceGroupActive, isWorkspaceRouteActive, workspaceNavigation } from "./workspace-navigation";

const paths = (...args: Parameters<typeof workspaceNavigation>) =>
  workspaceNavigation(...args).flatMap(item => "href" in item ? [item.href] : item.links.map(link => link.href));

describe("workspace navigation", () => {
  it.each([
    ["student", ["/dashboard", "/projects"]],
    ["approver", ["/dashboard", "/projects", "/approvals"]],
    ["staff", ["/dashboard", "/projects", "/staff/review", "/approvals"]],
    ["admin", ["/dashboard", "/projects", "/admin/intake", "/staff/review", "/approvals",
      "/admin/reports", "/admin/users", "/admin/reminder-rules"]]
  ] as const)("preserves visible routes for %s without putting header actions in the sidebar", (role, expected) => {
    expect(paths(role, true, false)).toEqual(expected);
  });

  it("keeps the intake-officer and test-data conditions independent", () => {
    expect(paths("admin", null, true)).not.toContain("/admin/intake");
    expect(paths("admin", true, true)).toContain("/admin/test-data");
    expect(paths("staff", true, true)).not.toContain("/admin/test-data");
    expect(paths("approver", true, true)).not.toContain("/admin/intake");
  });

  it("uses role-contextual Projects labels with the same destination", () => {
    expect(workspaceNavigation("student", true, false)[1]).toMatchObject({ links: [{ href: "/projects", label: "My Projects" }] });
    expect(workspaceNavigation("staff", true, false)[1]).toMatchObject({ links: expect.arrayContaining([{ href: "/projects", label: "All Projects" }]) });
  });

  it("matches full segments and expands the group for nested pages", () => {
    const groups = workspaceNavigation("admin", true, false).filter(item => "links" in item);
    expect(isWorkspaceRouteActive("/projects/new", "/projects")).toBe(true);
    expect(isWorkspaceRouteActive("/projects-old", "/projects")).toBe(false);
    expect(isWorkspaceGroupActive("/admin/intake/case-id", groups[0])).toBe(true);
    expect(isWorkspaceGroupActive("/admin/users", groups[1])).toBe(true);
    expect(isWorkspaceGroupActive("/admin/workflow-templates", groups[1])).toBe(true);
    expect(isWorkspaceGroupActive("/admin/reports", groups[1])).toBe(false);
  });
});
