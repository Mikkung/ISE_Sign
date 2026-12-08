import { describe, expect, it } from "vitest";
import { bangkokInput, missingSubmissions, nextPlanningYear, planningEmails, planningWindowState, type PlanningWindow } from "./planning";
import { workspaceNavigation } from "./workspace-navigation";
import { isPublicPath } from "./route-access";

const window: PlanningWindow = {
  id: "window", title: "Synthetic", description: "", category: null, template_id: "template", owner_id: "owner",
  period_kind: "academic", period_start: "2027-08-01", period_end: "2028-07-31",
  opens_at: "2027-12-31T17:00:00Z", closes_at: "2028-01-01T17:00:00Z",
  strict_deadline: false, email_enabled: false, status: "published", deadline_revision: 0
};
const organization = { id: "unit", window_id: window.id, label: "Committee", kind: "organization" as const, expected_count: 2 };
const progress = { unit_id: organization.id, submitted: 1, late: 0, drafts: 7 };

describe("annual planning", () => {
  it("uses Bangkok midnight and an exclusive close", () => {
    expect(bangkokInput(window.opens_at)).toBe("2028-01-01T00:00");
    expect(planningWindowState(window, Date.parse(window.opens_at) - 1)).toBe("upcoming");
    expect(planningWindowState(window, Date.parse(window.opens_at))).toBe("open");
    expect(planningWindowState(window, Date.parse(window.closes_at))).toBe("closed");
  });
  it("keeps draft projects separate and supports an open target", () => {
    const close = Date.parse(window.closes_at);
    expect(missingSubmissions(window, organization, progress, close - 1)).toBe(0);
    expect(missingSubmissions(window, organization, progress, close)).toBe(1);
    expect(missingSubmissions(window, { ...organization, kind: "open", expected_count: null }, progress, close)).toBe(0);
  });
  it("clamps next-year leap dates and preserves the time", () => {
    expect(nextPlanningYear("2028-02-29T09:30")).toBe("2029-02-28T09:30");
    expect(nextPlanningYear("2027-08-01")).toBe("2028-08-01");
  });
  it("normalizes addresses with mixed separators and casing", () => {
    expect(planningEmails(" A@example.invalid; a@example.invalid,\n B@example.invalid")).toEqual(["a@example.invalid", "b@example.invalid"]);
  });
  it("exposes navigation only with planning access and never as a public page", () => {
    const has = (items: ReturnType<typeof workspaceNavigation>) => items.some(item => "href" in item && item.href === "/planning");
    expect(has(workspaceNavigation("staff", true, false, true))).toBe(true);
    expect(has(workspaceNavigation("staff", true, false))).toBe(false);
    expect(has(workspaceNavigation("staff", false, false, true))).toBe(false);
    expect(has(workspaceNavigation("approver", true, false, true))).toBe(false);
    expect(isPublicPath("/planning")).toBe(false);
  });
});
