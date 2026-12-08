import Link from "@/components/ui/navigation-link";
import { ArrowLeft, ArrowRight, Filter, Search } from "lucide-react";
import { intakeHref, intakeStatuses, intakeTabs, intakeTabLabels, type IntakeFilters, type IntakeTab } from "@/lib/intake";
import { intakePageSize, type IntakeListItem } from "@/lib/data";
import { projectStatusLabels } from "@/lib/constants";
import { StatusBadge } from "./ui/status-badge";

export function IntakeWorkspace({ filters, items, counts, total, pages, page, officers }: {
  filters: IntakeFilters; items: IntakeListItem[]; counts: Record<IntakeTab, number>; total: number;
  pages: number; page: number; officers: { id: string; displayName: string }[];
}) {
  const input = "mt-1 w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-2 text-sm";
  const date = (value: string | null) => value ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", dateStyle: "medium" }).format(new Date(value)) : "-";
  return <div className="space-y-4">
    <h2 className="text-2xl font-semibold text-slate-950">Project Intake</h2>
    <dl className="flex flex-wrap gap-x-8 gap-y-2 border-y border-slate-200 py-3 text-sm">
      {(["incoming", "my", "awaiting", "approval"] as IntakeTab[]).map((tab) => <div key={tab} className="flex items-baseline gap-2">
        <dt className="text-slate-600">{intakeTabLabels[tab]}</dt><dd className="text-lg font-semibold tabular-nums text-ise-maroon">{counts[tab]}</dd>
      </div>)}
    </dl>
    <nav aria-label="Intake views" className="flex flex-wrap gap-x-5 gap-y-2 border-b border-slate-200">
      {intakeTabs.map((tab) => <Link key={tab} href={intakeHref(filters, { tab, page: 1 })} aria-current={filters.tab === tab ? "page" : undefined}
        className={`border-b-2 pb-2 text-sm font-semibold ${filters.tab === tab ? "border-ise-maroon text-ise-maroon" : "border-transparent text-slate-600 hover:text-ise-maroon"}`}>
        {intakeTabLabels[tab]} <span className="ml-1 text-xs tabular-nums">{counts[tab]}</span>
      </Link>)}
    </nav>
    <form action="/admin/intake" method="get" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <input type="hidden" name="tab" value={filters.tab} />
      <label className="min-w-0 text-xs font-semibold text-slate-600">Project title or code<input name="q" defaultValue={filters.q} maxLength={120} className={input} /></label>
      <label className="min-w-0 text-xs font-semibold text-slate-600">Requester name, email or ID<input name="requester" defaultValue={filters.requester} maxLength={120} className={input} /></label>
      <label className="min-w-0 text-xs font-semibold text-slate-600">Project type<input name="type" defaultValue={filters.type} maxLength={120} className={input} /></label>
      <label className="min-w-0 text-xs font-semibold text-slate-600">Case owner<select name="owner" defaultValue={filters.owner} className={input}>
        <option value="">All owners</option><option value="unassigned">Unassigned</option>
        {officers.map((officer) => <option key={officer.id} value={officer.id}>{officer.displayName}</option>)}
      </select></label>
      <label className="min-w-0 text-xs font-semibold text-slate-600">Submitted from (Bangkok)<input type="date" name="from" defaultValue={filters.from} className={input} /></label>
      <label className="min-w-0 text-xs font-semibold text-slate-600">Submitted through (Bangkok)<input type="date" name="to" defaultValue={filters.to} min={filters.from || undefined} className={input} /></label>
      <label className="min-w-0 text-xs font-semibold text-slate-600">Status<select name="status" defaultValue={filters.status} className={input}>
        <option value="">All statuses</option>{intakeStatuses.map((status) => <option key={status} value={status}>{projectStatusLabels[status]}</option>)}
      </select></label>
      <div className="flex items-end gap-3">
        <button className="inline-flex min-h-9 items-center gap-2 rounded bg-ise-maroon px-3 py-2 text-sm font-semibold text-white"><Search aria-hidden="true" className="h-4 w-4" />Search</button>
        <Link href={`/admin/intake?tab=${filters.tab}`} className="inline-flex items-center gap-1 py-2 text-sm font-semibold text-slate-600"><Filter aria-hidden="true" className="h-4 w-4" />Reset</Link>
      </div>
    </form>
    <div className="overflow-x-auto border-y border-slate-200 bg-white">
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>
          {["Project", "Requester", "Type", "Submitted", "Case Owner", "Status"].map((label) => <th key={label} scope="col" className="px-3 py-2 font-semibold">{label}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-slate-100">{items.map((item) => <tr key={item.id} className="align-top hover:bg-slate-50">
          <td className="max-w-72 px-3 py-3"><Link href={`/admin/intake/${item.id}`} className="break-words font-semibold text-ise-maroon hover:underline">{item.title}</Link><p className="mt-1 text-xs text-slate-500">{item.code}</p></td>
          <td className="max-w-56 break-words px-3 py-3">{item.requester}<p className="text-xs text-slate-500">{item.requesterEmail}</p></td>
          <td className="max-w-40 break-words px-3 py-3">{item.type}</td><td className="whitespace-nowrap px-3 py-3 text-xs">{date(item.submittedAt)}</td>
          <td className="max-w-48 break-words px-3 py-3">{item.ownerName ?? (item.ownerId ? "Assigned officer" : "Unassigned")}</td>
          <td className="px-3 py-3"><StatusBadge status={item.status} /></td>
        </tr>)}{!items.length && <tr><td colSpan={6} className="py-10 text-center text-slate-500">No matching cases.</td></tr>}</tbody>
      </table>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
      <p>{total ? `${(page - 1) * intakePageSize + 1}-${Math.min(page * intakePageSize, total)} of ${total}` : "0 cases"}</p>
      <nav aria-label="Intake pagination" className="flex items-center gap-3">
        {page > 1 ? <Link title="Previous page" aria-label="Previous page" href={intakeHref(filters, { page: page - 1 })} className="rounded border p-2"><ArrowLeft className="h-4 w-4" /></Link> : <span aria-disabled="true" aria-label="Previous page" className="rounded border p-2 opacity-30"><ArrowLeft className="h-4 w-4" /></span>}
        <span className="tabular-nums">Page {page} of {pages}</span>
        {page < pages ? <Link title="Next page" aria-label="Next page" href={intakeHref(filters, { page: page + 1 })} className="rounded border p-2"><ArrowRight className="h-4 w-4" /></Link> : <span aria-disabled="true" aria-label="Next page" className="rounded border p-2 opacity-30"><ArrowRight className="h-4 w-4" /></span>}
      </nav>
    </div>
  </div>;
}
