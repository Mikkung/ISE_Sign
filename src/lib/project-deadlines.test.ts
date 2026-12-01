import { describe, expect, it } from "vitest";
import { bangkokDate, getClosureDeadline, getDefaultProjectStartDate, getOpeningDeadline, getProjectClosureError, getProjectOpeningError } from "./project-deadlines";

describe("project deadlines", () => {
  it("uses Bangkok calendar days", () => {
    expect(bangkokDate(new Date("2026-10-13T18:00:00Z"))).toBe("2026-10-14");
  });
  it("requires two or four calendar months, clamping month ends", () => {
    expect(getOpeningDeadline("2027-01-31", "non_immigration")).toBe("2026-11-30");
    expect(getOpeningDeadline("2026-06-30", "international_or_visa")).toBe("2026-02-28");
    expect(getOpeningDeadline("2028-06-30", "international_or_visa")).toBe("2028-02-29");
  });
  it("allows the deadline itself and rejects the next day for students", () => {
    const input = { role: "student", startDate: "2026-12-14", travelRequirement: "non_immigration" as const };
    expect(getProjectOpeningError({ ...input, today: "2026-10-14" })).toBeNull();
    expect(getProjectOpeningError({ ...input, today: "2026-10-15" })).toContain("2026-10-14");
    expect(getProjectOpeningError({ ...input, role: "staff", today: "2026-10-15" })).toBeNull();
    expect(getProjectOpeningError({ ...input, openingDeadline: "2026-10-01", today: "2026-10-14" })).not.toBeNull();
  });
  it("uses July 31 for June activities and one month for all other months", () => {
    expect(getClosureDeadline("2026-06-01")).toBe("2026-07-31");
    expect(getClosureDeadline("2026-06-30")).toBe("2026-07-31");
    expect(getClosureDeadline("2026-05-31")).toBe("2026-06-30");
    expect(getClosureDeadline("2026-07-15")).toBe("2026-08-15");
    expect(getClosureDeadline("2026-12-31")).toBe("2027-01-31");
    expect(getClosureDeadline("2028-01-31")).toBe("2028-02-29");
  });
  const ready = { approvalCompleted: true, endDate: "2026-06-01", deadline: "2026-07-31", hasReport: true, activityConfirmed: true, financeConfirmed: true, today: "2026-07-31" };
  it("provides a valid default start date even when months have different lengths", () => {
    for (const today of ["2026-07-31", "2026-12-31", "2028-01-31"]) {
      for (const travel of ["non_immigration", "international_or_visa"] as const) {
        expect(getOpeningDeadline(getDefaultProjectStartDate(travel, today), travel) >= today).toBe(true);
      }
    }
  });
  it("allows closure only with approval, report, both confirmations and valid dates", () => {
    expect(getProjectClosureError(ready)).toBeNull();
    expect(getProjectClosureError({ ...ready, approvalCompleted: false })).toContain("approval");
    expect(getProjectClosureError({ ...ready, today: "2026-05-31" })).toContain("activity must end");
    expect(getProjectClosureError({ ...ready, today: "2026-08-01" })).toContain("deadline");
    expect(getProjectClosureError({ ...ready, hasReport: false })).toContain("summary report");
    expect(getProjectClosureError({ ...ready, activityConfirmed: false })).toContain("both");
    expect(getProjectClosureError({ ...ready, financeConfirmed: false })).toContain("both");
  });
});
