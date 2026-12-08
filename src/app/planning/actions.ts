"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { planningEmails, planningRules } from "@/lib/planning";
import { requirePlanningEditor } from "@/lib/planning-access";
import { requirePageRole } from "@/lib/page-auth";

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
const value = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

function respond(error?: string, windowId?: string) {
  revalidatePath("/planning");
  const query = new URLSearchParams(error ? { error } : { message: "Planning changes saved." });
  if (windowId) query.set("window", windowId);
  redirect(`/planning?${query}`);
}

export async function savePlanningTemplate(form: FormData) {
  const { supabase } = await requirePlanningEditor();
  const id = value(form, "templateId");
  if (id && !uuid.safeParse(id).success) respond("Template unavailable.");
  const { error } = await supabase.rpc("planning_save_template", {
    p_id: id || null, p_title: value(form, "title"),
    p_description: value(form, "description"), p_category: value(form, "category") || null
  });
  respond(error ? "Could not save the template. Check the title, category, and description." : undefined);
}

export async function savePlanningGroup(form: FormData) {
  const { supabase } = await requirePlanningEditor();
  const { error } = await supabase.rpc("planning_save_group", {
    p_name: value(form, "name"), p_emails: planningEmails(value(form, "emails"))
  });
  respond(error ? "Could not save the group. Use active student addresses and a group name." : undefined);
}

export async function savePlanningEditor(form: FormData) {
  const { supabase } = await requirePageRole(["admin"]);
  const { error } = await supabase.rpc("planning_save_editor", {
    p_email: value(form, "email"), p_grant: value(form, "action") === "grant"
  });
  respond(error ? "Could not change the planning grant. Check the staff account." : undefined);
}

export async function savePlanningWindow(form: FormData) {
  const { supabase } = await requirePlanningEditor();
  const id = value(form, "windowId");
  const template = value(form, "template");
  const units = form.getAll("label").map((label, index) => ({
    label: String(label),
    kind: String(form.getAll("kind")[index]),
    expected: form.getAll("kind")[index] === "open" ? null : Number(form.getAll("expected")[index]),
    submitters: planningEmails(String(form.getAll("submitters")[index] ?? "")),
    notify: planningEmails(String(form.getAll("notify")[index] ?? "")),
    groupId: String(form.getAll("group")[index] ?? "")
  }));
  const draft = {
    periodKind: value(form, "periodKind"),
    periodStart: value(form, "periodStart"), periodEnd: value(form, "periodEnd"),
    opensAt: value(form, "opensAt"), closesAt: value(form, "closesAt"),
    strict: form.has("strict"), email: form.has("email"),
    units,
    rules: Object.fromEntries(Object.keys(planningRules).flatMap(rule => {
      const offset = value(form, rule);
      return offset === "" ? [] : [[rule, Number(offset)]];
    }))
  };
  if (!uuid.safeParse(template).success || (id && !uuid.safeParse(id).success) ||
    !date.safeParse(draft.periodStart).success || !date.safeParse(draft.periodEnd).success ||
    !localTime.safeParse(draft.opensAt).success || !localTime.safeParse(draft.closesAt).success) {
    respond("Select a template and enter valid Bangkok dates.", id);
  }
  const { data, error } = await supabase.rpc("planning_save_draft", { p_id: id || null, p_template: template, p_draft: draft });
  respond(error ? "Could not save the draft. Check the dates, unique unit names, counts, and student addresses." : undefined, error ? id : data);
}

export async function changePlanningWindow(form: FormData) {
  const { supabase } = await requirePlanningEditor();
  const id = value(form, "windowId");
  const action = value(form, "action");
  const close = value(form, "close");
  if (!uuid.safeParse(id).success || !["publish", "archive", "extend"].includes(action) ||
    (action === "extend" && !localTime.safeParse(close).success)) respond("Choose a valid window action.");
  const { error } = await supabase.rpc("planning_change_window", {
    p_id: id, p_action: action, p_close: close || null, p_reason: value(form, "reason") || null
  });
  respond(error ? "Could not change the window. Check its status, dates, audience, or extension reason." : undefined, id);
}

export async function copyPlanningWindow(form: FormData) {
  const { supabase } = await requirePlanningEditor();
  const id = value(form, "windowId");
  const start = value(form, "periodStart"), end = value(form, "periodEnd");
  const open = value(form, "opensAt"), close = value(form, "closesAt");
  if (!uuid.safeParse(id).success || !date.safeParse(start).success || !date.safeParse(end).success ||
    !localTime.safeParse(open).success || !localTime.safeParse(close).success) respond("Confirm the next year's dates.", id);
  const { data, error } = await supabase.rpc("planning_next_year", {
    p_id: id, p_start: start, p_end: end, p_open: open, p_close: close
  });
  respond(error ? "Could not copy the window. Check the dates and whether a draft already exists." : undefined, error ? id : data);
}
