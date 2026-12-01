import type { ProjectTypeCount } from "@/lib/dashboard-analytics";

const swatches = [
  "bg-ise-maroon",
  "bg-emerald-600",
  "bg-amber-500",
  "bg-sky-600",
  "bg-violet-600",
  "bg-slate-500"
];

export function ProjectTypeLegend({ data }: { data: ProjectTypeCount[] }) {
  return (
    <section className="rounded border border-slate-200 bg-white p-4 shadow-panel">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold text-slate-950">Project Types</h3>
        <span className="text-sm font-medium text-slate-500">{data.reduce((sum, item) => sum + item.count, 0)} total</span>
      </div>
      {data.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">No project type data is available for the selected filters.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {data.map((item, index) => (
            <li key={item.label} className="flex items-center justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2 text-slate-700">
                <span className={`h-3 w-3 shrink-0 rounded-full ${swatches[index % swatches.length]}`} />
                <span className="truncate">{item.label}</span>
              </span>
              <span className="font-semibold text-slate-950">{item.count}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
