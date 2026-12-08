export const planningRules = {
  prepare: "Staff preparation",
  opening: "Opening announcement",
  closing: "Before closing",
  missing: "After closing if missing",
  extension: "Deadline extension"
} as const;

export type PlanningRule = keyof typeof planningRules;
export type PlanningWindow = {
  id: string;
  title: string;
  description: string;
  category: string | null;
  template_id: string;
  owner_id: string;
  period_kind: "academic" | "calendar";
  period_start: string;
  period_end: string;
  opens_at: string;
  closes_at: string;
  strict_deadline: boolean;
  email_enabled: boolean;
  status: "draft" | "published" | "archived";
  deadline_revision: number;
};

export type PlanningUnit = {
  id: string;
  window_id: string;
  label: string;
  kind: "individual" | "organization" | "program" | "open";
  expected_count: number | null;
};

export type PlanningRecipient = { email: string; can_submit: boolean };
export type PlanningProgress = { unit_id: string; submitted: number; late: number; drafts: number };

export function bangkokInput(instant: string) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).format(new Date(instant)).replace(" ", "T");
}

export function bangkokDisplay(instant: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short"
  }).format(new Date(instant));
}

export function nextPlanningYear(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const lastDay = new Date(Date.UTC(year + 1, month, 0)).getUTCDate();
  return new Date(Date.UTC(year + 1, month - 1, Math.min(day, lastDay))).toISOString().slice(0, 10) + value.slice(10);
}

export function planningWindowState(window: PlanningWindow, now = Date.now()) {
  if (window.status !== "published") return window.status;
  if (now < Date.parse(window.opens_at)) return "upcoming";
  return now < Date.parse(window.closes_at) ? "open" : "closed";
}

export function missingSubmissions(window: PlanningWindow, unit: PlanningUnit, progress?: PlanningProgress, now = Date.now()) {
  if (unit.expected_count === null || planningWindowState(window, now) !== "closed") return 0;
  return Math.max(0, unit.expected_count - (progress?.submitted ?? 0));
}

export function planningEmails(value: string) {
  return [...new Set(value.split(/[\s,;]+/).map(email => email.trim().toLowerCase()).filter(Boolean))];
}

export function planningProjectError(message: string) {
  return [
    "You are not eligible to link a project to this window.",
    "You are not eligible to submit to this window.",
    "This planning window is outside its submission period."
  ].includes(message) ? message : undefined;
}
