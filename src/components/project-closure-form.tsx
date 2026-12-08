"use client";

import { useState } from "react";
import { PendingButton } from "@/components/ui/pending-button";
import { closeProjectAction } from "@/app/actions/projects";
import { closureConfirmationLabels } from "@/lib/project-deadlines";

function CloseButton({ ready }: { ready: boolean }) {
  return <PendingButton pendingLabel="Closing project…" type="submit" disabled={!ready}
    className="rounded bg-ise-maroon px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300">
    Close Project
  </PendingButton>;
}

export function ProjectClosureForm({ projectId, blockedReason }: { projectId: string; blockedReason?: string | null }) {
  const [activity, setActivity] = useState(false);
  const [finance, setFinance] = useState(false);
  return <form action={closeProjectAction.bind(null, projectId)} className="mt-4 space-y-4">
    <fieldset disabled={Boolean(blockedReason)} className="space-y-3 disabled:opacity-60">
      <label className="flex items-start gap-3 text-sm text-slate-800">
        <input name="activityConfirmed" type="checkbox" required checked={activity} onChange={(event) => setActivity(event.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-ise-maroon" />
        <span>{closureConfirmationLabels.activity}</span>
      </label>
      <label className="flex items-start gap-3 text-sm text-slate-800">
        <input name="financeConfirmed" type="checkbox" required checked={finance} onChange={(event) => setFinance(event.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-ise-maroon" />
        <span>{closureConfirmationLabels.finance}</span>
      </label>
    </fieldset>
    {blockedReason ? <p className="text-sm text-amber-800">{blockedReason}</p> : null}
    <CloseButton ready={activity && finance && !blockedReason} />
  </form>;
}
