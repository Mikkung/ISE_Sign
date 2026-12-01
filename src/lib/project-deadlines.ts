export const travelRequirements = ["non_immigration", "international_or_visa"] as const;
export type TravelRequirement = (typeof travelRequirements)[number];

export const travelRequirementLabels: Record<TravelRequirement, string> = {
  non_immigration: "No international travel or visa (2 months)",
  international_or_visa: "International travel or visa required (4 months)"
};

export const closureConfirmationLabels = {
  activity: "Complete the project closure within 1 month after the activity ends.",
  finance: "Complete all the receipt with the ISE Financial Department within 1 month after the activity ends."
};

export function bangkokDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(now);
}

export function shiftCalendarMonths(value: string, months: number): string {
  const [year, month, day] = value.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

export function getOpeningDeadline(startDate: string, travel: TravelRequirement): string {
  return shiftCalendarMonths(startDate, travel === "international_or_visa" ? -4 : -2);
}

export function getDefaultProjectStartDate(travel: TravelRequirement, today = bangkokDate()): string {
  const start = shiftCalendarMonths(today, travel === "international_or_visa" ? 4 : 2);
  if (getOpeningDeadline(start, travel) >= today) return start;
  const nextDay = new Date(`${start}T00:00:00Z`);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  return nextDay.toISOString().slice(0, 10);
}

export function getClosureDeadline(endDate: string): string {
  return endDate.slice(5, 7) === "06" ? `${endDate.slice(0, 4)}-07-31` : shiftCalendarMonths(endDate, 1);
}

export function getProjectOpeningError(input: {
  role: string;
  startDate: string;
  travelRequirement: TravelRequirement;
  openingDeadline?: string | null;
  today?: string;
}): string | null {
  if (input.role !== "student") return null;
  const standard = getOpeningDeadline(input.startDate, input.travelRequirement);
  const deadline = input.openingDeadline && input.openingDeadline < standard ? input.openingDeadline : standard;
  return (input.today ?? bangkokDate()) > deadline
    ? `The project opening deadline was ${deadline}. Student projects must be opened at least ${input.travelRequirement === "international_or_visa" ? "4" : "2"} months before the activity starts.`
    : null;
}

export function getProjectClosureError(input: {
  approvalCompleted: boolean;
  endDate?: string;
  deadline?: string;
  hasReport: boolean;
  activityConfirmed: boolean;
  financeConfirmed: boolean;
  today?: string;
}): string | null {
  const today = input.today ?? bangkokDate();
  if (!input.approvalCompleted) return "Project closure is available only after approval is completed.";
  if (!input.endDate || today < input.endDate) return "The activity must end before the project can be closed.";
  if (!input.deadline || today > input.deadline) return "The project closure deadline has passed. Contact the responsible staff or an admin.";
  if (!input.hasReport) return "Upload the activity summary report before closing the project.";
  if (!input.activityConfirmed || !input.financeConfirmed) return "Complete both closure confirmations before closing the project.";
  return null;
}
