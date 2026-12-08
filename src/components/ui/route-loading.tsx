export function RouteLoading({ label = "Loading page" }: { label?: string }) {
  return (
    <section role="status" aria-label={label} className="mx-auto max-w-7xl space-y-4 px-4 py-6">
      <span aria-hidden="true" className="ise-route-progress" />
      <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
        <div className="h-7 w-44 max-w-full rounded bg-slate-200" />
        <div className="grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map(index => <div key={index} className="h-16 rounded border border-slate-200 bg-slate-100" />)}
        </div>
        <div className="h-32 rounded border border-slate-200 bg-slate-100" />
      </div>
    </section>
  );
}
