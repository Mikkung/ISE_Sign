import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { z } from "zod";
import Link from "@/components/ui/navigation-link";
import { FeedbackNotice } from "@/components/ui/feedback-notice";
import { PendingButton } from "@/components/ui/pending-button";
import { requirePageRole } from "@/lib/page-auth";
import { hasPlanningAccess } from "@/lib/planning-access";
import { bangkokDisplay, bangkokInput, missingSubmissions, nextPlanningYear, planningRules, planningWindowState,
  type PlanningProgress, type PlanningRecipient, type PlanningRule, type PlanningUnit, type PlanningWindow } from "@/lib/planning";
import { projectTypeCategories } from "@/lib/project-request-validation";
import { changePlanningWindow, copyPlanningWindow, savePlanningEditor, savePlanningGroup, savePlanningTemplate, savePlanningWindow } from "./actions";
import { UnitsEditor } from "./units-editor";

type Client = Awaited<ReturnType<typeof requirePageRole>>["supabase"];
type Template = { id: string; title: string; description: string; category: string | null };
type Group = { id: string; name: string; emails: string[] };
const pageSize = 15;
type Recipient = PlanningRecipient & { unit_id: string };
type Rule = { kind: PlanningRule; offset_days: number };
const box = "space-y-4 rounded-lg border border-slate-200 bg-white p-4 sm:p-5";
const link = "font-medium text-ise-maroon underline underline-offset-4";
const formStyle = "space-y-4 [&_label]:block [&_label]:text-sm [&_input:not([type=checkbox])]:block [&_input:not([type=checkbox])]:w-full [&_input:not([type=checkbox])]:rounded [&_input:not([type=checkbox])]:border [&_input:not([type=checkbox])]:p-2 [&_select]:block [&_select]:w-full [&_select]:rounded [&_select]:border [&_select]:p-2 [&_textarea]:block [&_textarea]:w-full [&_textarea]:rounded [&_textarea]:border [&_textarea]:p-2";

function Button({ children, action }: { children: ReactNode; action?: string }) {
  return <PendingButton name={action ? "action" : undefined} value={action} pendingLabel="Saving…" className="rounded bg-ise-maroon px-4 py-2 text-sm font-semibold text-white">{children}</PendingButton>;
}

function Dates({ window, next = false }: { window?: PlanningWindow; next?: boolean }) {
  const year = bangkokInput(new Date().toISOString()).slice(0, 4);
  const choose = (value: string) => next ? nextPlanningYear(value) : value;
  return <div className="grid gap-3 sm:grid-cols-2">
    <label>Period starts<input name="periodStart" type="date" required defaultValue={choose(window?.period_start ?? year + "-01-01")} /></label>
    <label>Period ends<input name="periodEnd" type="date" required defaultValue={choose(window?.period_end ?? year + "-12-31")} /></label>
    <label>Submissions open (Bangkok)<input name="opensAt" type="datetime-local" required defaultValue={window ? choose(bangkokInput(window.opens_at)) : undefined} /></label>
    <label>Submissions close (Bangkok)<input name="closesAt" type="datetime-local" required defaultValue={window ? choose(bangkokInput(window.closes_at)) : undefined} /></label>
  </div>;
}

function DraftForm({ templates, groups, window, units = [], recipients = [], rules = [] }: {
  templates: Template[]; groups: Group[]; window?: PlanningWindow; units?: PlanningUnit[]; recipients?: Recipient[]; rules?: Rule[];
}) {
  return <form action={savePlanningWindow} className={formStyle}>
    <input type="hidden" name="windowId" value={window?.id ?? ""} />
    <label>Project template<select name="template" required defaultValue={window?.template_id ?? ""}>
      <option value="">Choose a template</option>{templates.map(template => <option key={template.id} value={template.id}>{template.title}</option>)}
    </select></label>
    <label>Year basis<select name="periodKind" defaultValue={window?.period_kind ?? "calendar"}><option value="calendar">Calendar year</option><option value="academic">Academic year</option></select></label>
    <Dates window={window} />
    <label><input type="checkbox" name="strict" defaultChecked={window?.strict_deadline} /> Enforce a strict deadline</label>
    <label><input type="checkbox" name="email" defaultChecked={window?.email_enabled} /> Also send link-free email reminders</label>
    <UnitsEditor groups={groups} initial={units.map(unit => {
      const roster = recipients.filter(item => item.unit_id === unit.id);
      return { ...unit, expected: unit.expected_count, group: "", submitters: roster.filter(item => item.can_submit).map(item => item.email).join("\n"),
        notify: roster.filter(item => !item.can_submit).map(item => item.email).join("\n") };
    })} />
    <fieldset className="grid gap-3 sm:grid-cols-2">
      <legend className="font-semibold">Reminder rules</legend>
      <p className="text-sm text-slate-600 sm:col-span-2">Leave a rule blank to disable it. Use 0 for the event day. Staff preparation and closing count backwards. Opening, missing and extensions count forwards.</p>
      {(Object.entries(planningRules) as [PlanningRule, string][]).map(([id, label]) => <label key={id}>{label} (days)
        <input type="number" name={id} min={0} max={90} defaultValue={rules.find(rule => rule.kind === id)?.offset_days} />
      </label>)}
    </fieldset>
    <Button>Save draft</Button>
  </form>;
}

function WindowHeading({ window }: { window: PlanningWindow }) {
  return <><h2 className="text-lg font-semibold">{window.title}</h2>
    <p className="text-sm text-slate-600 capitalize">{planningWindowState(window)} · {window.strict_deadline ? "Strict" : "Soft"} deadline · {window.period_kind} year</p>
    <p className="text-sm">{bangkokDisplay(window.opens_at)} to {bangkokDisplay(window.closes_at)} (Bangkok)</p>
    {window.deadline_revision > 0 && <p className="text-sm font-medium">Deadline extended</p>}</>;
}

async function StudentCalendar({ supabase, userId, windows }: { supabase: Client; userId: string; windows: PlanningWindow[] }) {
  if (!windows.length) return <div className={box}>No submission windows in this view. You can still <Link href="/projects/new" className={link}>create an ad hoc project</Link>.</div>;
  const { data, error } = await supabase.from("planning_units").select("*").in("window_id", windows.map(window => window.id));
  if (error) return <FeedbackNotice tone="error">Unable to load submission responsibilities. Try again.</FeedbackNotice>;
  const units: PlanningUnit[] = data ?? [];
  const [{ data: recipients, error: recipientError }, { data: projects, error: projectError }] = units.length ? await Promise.all([
    supabase.from("planning_recipients").select("unit_id, can_submit").in("unit_id", units.map(unit => unit.id)),
    supabase.from("projects").select("id,title,status,planning_unit_id,planning_submitted_at,planning_late").eq("requester_id", userId).in("planning_unit_id", units.map(unit => unit.id))
  ]) : [{ data: [], error: null }, { data: [], error: null }];
  if (recipientError || projectError) return <FeedbackNotice tone="error">Unable to load linked project status. Try again.</FeedbackNotice>;
  const progress = await Promise.all(windows.map(window => supabase.rpc("planning_progress", { p_window: window.id })));
  return <div className="grid gap-4 xl:grid-cols-2">{windows.map((window, index) => <article key={window.id} className={box}>
    <WindowHeading window={window} />
    {window.description && <p className="whitespace-pre-wrap text-sm">{window.description}</p>}
    {units.filter(unit => unit.window_id === window.id).map(unit => {
      const canSubmit = recipients?.some(item => item.unit_id === unit.id && item.can_submit);
      const unitProgress: PlanningProgress | undefined = progress[index].data?.find((row: PlanningProgress) => row.unit_id === unit.id);
      const state = planningWindowState(window);
      return <section key={unit.id} className="space-y-2 border-t pt-3">
        <h3 className="font-medium">{unit.label}</h3>
        <p className="text-sm">{unit.expected_count === null ? "Open submissions" : progress[index].error ? "Submission totals unavailable" :
          `${unitProgress?.submitted ?? 0} of ${unit.expected_count} expected submissions · ${missingSubmissions(window, unit, unitProgress)} missing`}</p>
        {projects?.filter(project => project.planning_unit_id === unit.id).map(project => <p key={project.id} className="break-words text-sm">
          <Link className={link} href={`/projects/${project.id}`}>{project.title}</Link> · {project.status.replaceAll("_", " ")}{project.planning_late && " · submitted late"}
        </p>)}
        {canSubmit && (!window.strict_deadline || state !== "closed") && <Link className={link} href={`/projects/new?planningUnit=${unit.id}`}>Create Project</Link>}
        {!canSubmit && <p className="text-sm text-slate-600">You receive updates for this responsibility.</p>}
      </section>;
    })}
  </article>)}</div>;
}

function TemplateForm({ template }: { template?: Template }) {
  return <form action={savePlanningTemplate} className={formStyle}>
    <input type="hidden" name="templateId" value={template?.id ?? ""} />
    <label>Template title<input name="title" required maxLength={160} defaultValue={template?.title} /></label>
    <label>Description<textarea name="description" maxLength={2000} defaultValue={template?.description} /></label>
    <label>Project category<select name="category" defaultValue={template?.category ?? ""}><option value="">None</option>
      {projectTypeCategories.map(category => <option key={category}>{category}</option>)}
    </select></label>
    <Button>Save template</Button>
  </form>;
}

async function WindowDetails({ supabase, window, templates, groups }: { supabase: Client; window: PlanningWindow; templates: Template[]; groups: Group[] }) {
  const [unitResult, ruleResult, extensionResult, progressResult, deliveryResult] = await Promise.all([
    supabase.from("planning_units").select("*").eq("window_id", window.id).order("label"),
    supabase.from("planning_reminder_rules").select("kind,offset_days").eq("window_id", window.id),
    supabase.from("planning_extensions").select("id, old_closes_at, new_closes_at, reason, actor_id, created_at").eq("window_id", window.id).order("revision", { ascending: false }),
    supabase.rpc("planning_progress", { p_window: window.id }),
    supabase.from("planning_deliveries").select("id, kind, channel, status, due_at").eq("window_id", window.id).order("due_at", { ascending: false }).limit(20)
  ]);
  const units: PlanningUnit[] = unitResult.data ?? [];
  const rosterPages = await Promise.all(units.map(unit => supabase.from("planning_recipients")
    .select("unit_id,email,can_submit").eq("unit_id", unit.id).order("email").limit(500)));
  if ([unitResult, ruleResult, extensionResult, progressResult, deliveryResult, ...rosterPages].some(result => result.error)) {
    return <FeedbackNotice tone="error">Unable to load window details. Try again before editing.</FeedbackNotice>;
  }
  const recipients: Recipient[] = rosterPages.flatMap(result => result.data ?? []);
  return <section className={box}>
    <WindowHeading window={window} />
    <h3 className="font-semibold">Submission tracking</h3>
    {units.map(unit => {
      const progress: PlanningProgress | undefined = progressResult.data?.find((row: PlanningProgress) => row.unit_id === unit.id);
      const roster = recipients.filter(item => item.unit_id === unit.id);
      return <details key={unit.id} className="rounded border border-slate-200 p-3 text-sm">
        <summary className="cursor-pointer font-medium">{unit.label} · {progress?.submitted ?? 0} submitted / {unit.expected_count ?? "open target"} · {progress?.drafts ?? 0} drafts · {progress?.late ?? 0} late · {missingSubmissions(window, unit, progress)} missing</summary>
        <ul className="mt-2 space-y-1 break-all">{roster.map(person => <li key={person.email}>{person.email} · {person.can_submit ? "Can submit" : "Notifications only"}</li>)}</ul>
      </details>;
    })}
    {window.status === "draft" && <details className="space-y-3"><summary className="cursor-pointer font-semibold">Edit draft</summary>
      <DraftForm window={window} templates={templates} groups={groups} units={units} recipients={recipients} rules={ruleResult.data ?? []} />
    </details>}
    <form action={changePlanningWindow} className="flex flex-wrap gap-2">
      <input type="hidden" name="windowId" value={window.id} />
      {window.status === "draft" && <Button action="publish">Publish window</Button>}
      {window.status !== "archived" && <Button action="archive">Archive window</Button>}
    </form>
    {window.status === "published" && <details className="space-y-3"><summary className="cursor-pointer font-semibold">Extend deadline</summary>
      <form action={changePlanningWindow} className={formStyle}>
        <input type="hidden" name="windowId" value={window.id} /><input type="hidden" name="action" value="extend" />
        <label>New closing time (Bangkok)<input name="close" type="datetime-local" required defaultValue={bangkokInput(window.closes_at)} /></label>
        <label>Reason<textarea name="reason" required minLength={5} maxLength={1000} /></label>
        <Button>Save extension</Button>
      </form>
    </details>}
    {!!extensionResult.data?.length && <details><summary className="cursor-pointer font-semibold">Extension history</summary>
      <ul className="space-y-2 text-sm">{extensionResult.data.map(item => <li key={item.id}>{bangkokDisplay(item.old_closes_at)} → {bangkokDisplay(item.new_closes_at)} · {item.reason} <span className="block text-slate-600">Recorded {bangkokDisplay(item.created_at)} · Staff ID {item.actor_id}</span></li>)}</ul>
    </details>}
    {!!deliveryResult.data?.length && <details><summary className="cursor-pointer font-semibold">Recent reminder deliveries</summary><ul className="text-sm">
      {deliveryResult.data.map(item => <li key={item.id}>{planningRules[item.kind as PlanningRule]} · {item.channel} · {item.status} · {bangkokDisplay(item.due_at)}</li>)}
    </ul></details>}
    <details className="space-y-3"><summary className="cursor-pointer font-semibold">Copy to next year</summary>
      <form action={copyPlanningWindow} className={formStyle}>
        <p className="text-sm text-slate-600">Review the proposed dates. The copy remains private until published.</p>
        <input type="hidden" name="windowId" value={window.id} /><Dates window={window} next /><Button>Create next year’s draft</Button>
      </form>
    </details>
  </section>;
}

export default async function PlanningPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, user, profile } = await requirePageRole(["admin", "staff", "student"]);
  if (!await hasPlanningAccess(supabase, user.id, profile.role)) redirect("/unauthorized");
  const query = await searchParams;
  const student = profile.role === "student";
  const timeline = query.view === "timeline";
  const history = student && query.view === "history";
  const year = typeof query.year === "string" && /^\d{4}$/.test(query.year) ? query.year : undefined;
  const page = typeof query.page === "string" && /^[1-9]\d{0,5}$/.test(query.page) ? Number(query.page) : 1;
  const pageUrl = (number: number) => `/planning?${new URLSearchParams({
    page: String(number), ...(timeline ? { view: "timeline" } : history ? { view: "history" } : {}), ...(year ? { year } : {})
  })}`;
  const selectedId = typeof query.window === "string" && z.string().uuid().safeParse(query.window).success ? query.window : null;
  let windowQuery = supabase.from("planning_windows").select("*").order("opens_at", { ascending: timeline || (student && !history) }).order("id")
    .range((page - 1) * pageSize, page * pageSize);
  if (student) {
    const now = new Date().toISOString();
    windowQuery = windowQuery.eq("status", "published");
    windowQuery = history ? windowQuery.lte("closes_at", now) : windowQuery.gt("closes_at", now);
  }
  if (year) windowQuery = windowQuery.lte("period_start", year + "-12-31").gte("period_end", year + "-01-01");
  const { data, error } = await windowQuery;
  const windows: PlanningWindow[] = (data ?? []).slice(0, pageSize);
  const pagination = (page > 1 || (data?.length ?? 0) > pageSize) && <nav aria-label="Submission window pages" className="flex flex-wrap gap-4 text-sm">
    {page > 1 && <Link className={link} href={pageUrl(page - 1)}>Previous page</Link>}
    <span>Page {page}</span>
    {(data?.length ?? 0) > pageSize && <Link className={link} href={pageUrl(page + 1)}>Next page</Link>}
  </nav>;
  const header = <header><h1 className="text-2xl font-semibold">Planning &amp; Calendar</h1>
    <p className="text-sm text-slate-600">{student ? "See your submission windows and linked projects. All times are in Bangkok." : "Manage recurring submission windows, responsibilities, and reminders. All times are in Bangkok."}</p></header>;
  if (error) return <div className="space-y-4">{header}<FeedbackNotice tone="error">Unable to load planning windows. Try again.</FeedbackNotice></div>;
  if (student) return <div className="space-y-4">{header}
    <nav aria-label="Student calendar views" className="flex flex-wrap gap-4 text-sm">
      <Link className={link} href="/planning" aria-current={!history ? "page" : undefined}>Open and upcoming</Link>
      <Link className={link} href="/planning?view=history" aria-current={history ? "page" : undefined}>Closed windows</Link>
    </nav>
    <StudentCalendar supabase={supabase} userId={user.id} windows={windows} />{pagination}
  </div>;
  const [templates, groups, selected] = await Promise.all([
    supabase.from("planning_templates").select("*").order("title"),
    supabase.from("planning_groups").select("id,name,emails").order("name"),
    selectedId ? supabase.from("planning_windows").select("*").eq("id", selectedId).maybeSingle() : { data: null, error: null }
  ]);
  return <div className="space-y-5">
    {header}
    {typeof query.error === "string" && <FeedbackNotice tone="error">{query.error}</FeedbackNotice>}
    {query.message && <FeedbackNotice tone="success">Planning changes saved.</FeedbackNotice>}
    {[templates, groups, selected].some(result => result.error) && <FeedbackNotice tone="error">Some planning details could not be loaded.</FeedbackNotice>}
    <div className="grid gap-3 lg:grid-cols-2">
      <details className={box}><summary className="cursor-pointer font-semibold">Project templates</summary>
        <TemplateForm />
        {templates.data?.map(item => <details key={item.id} className="border-t pt-2"><summary className="cursor-pointer">{item.title}</summary><TemplateForm template={item} /></details>)}
      </details>
      <details className={box}><summary className="cursor-pointer font-semibold">Notification groups</summary>
        <p className="text-sm text-slate-600">Saving a group by name replaces its membership. Saved windows retain their recipient snapshots.</p>
        <form action={savePlanningGroup} className={formStyle}>
          <label>Group name<input name="name" required maxLength={100} /></label>
          <label>Student emails<textarea name="emails" required /></label><Button>Save group</Button>
        </form>
        {groups.data?.map(item => <details key={item.id}><summary className="cursor-pointer">{item.name} · {item.emails.length} recipients</summary><p className="break-all text-sm">{item.emails.join(", ")}</p></details>)}
      </details>
      {profile.role === "admin" && <details className={box}><summary className="cursor-pointer font-semibold">Planning editor access</summary>
        <form action={savePlanningEditor} className={formStyle}><label>Staff email<input type="email" name="email" required /></label>
          <div className="flex flex-wrap gap-2"><Button action="grant">Grant access</Button><Button action="revoke">Revoke access</Button></div>
        </form>
      </details>}
      <details className={box}><summary className="cursor-pointer font-semibold">New submission window</summary>
        {templates.data?.length && !groups.error ? <DraftForm templates={templates.data} groups={groups.data ?? []} /> : <p>Create a project template to get started.</p>}
      </details>
    </div>
    {selected.data && !templates.error && !groups.error && <WindowDetails supabase={supabase} window={selected.data} templates={templates.data ?? []} groups={groups.data ?? []} />}
    {selectedId && !selected.data && <FeedbackNotice tone="error">This window is unavailable.</FeedbackNotice>}
    <section className={box}>
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Submission windows</h2>
        <nav aria-label="Calendar views" className="flex gap-4">
          <Link href={`/planning${year ? "?year=" + year : ""}`} aria-current={!timeline ? "page" : undefined} className={link}>List</Link>
          <Link href={`/planning?view=timeline${year ? "&year=" + year : ""}`} aria-current={timeline ? "page" : undefined} className={link}>Annual timeline</Link>
        </nav></div>
      <form className="flex flex-wrap items-end gap-2" method="get">
        {timeline && <input type="hidden" name="view" value="timeline" />}
        <label className="text-sm">Year<input name="year" pattern="[0-9]{4}" inputMode="numeric" defaultValue={year} className="ml-2 w-24 rounded border p-1" /></label>
        <button className={link}>Filter</button>
      </form>
      {!windows.length && <p className="text-sm text-slate-600">No submission windows in this view.</p>}
      <ol className={timeline ? "space-y-3 border-l-2 border-ise-maroon pl-4" : "space-y-3"}>{windows.map(window => <li key={window.id} className="space-y-1 rounded border border-slate-200 p-3">
        {timeline && <p className="text-xs font-medium text-slate-600">{window.period_start} – {window.period_end}</p>}
        <WindowHeading window={window} />
        <Link href={`/planning?window=${window.id}${timeline ? "&view=timeline" : ""}${year ? "&year=" + year : ""}`} className={link}>Manage {window.title}</Link>
      </li>)}</ol>
      {pagination}
    </section>
  </div>;
}
