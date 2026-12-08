"use client";

import { PendingButton } from "@/components/ui/pending-button";

export function ResetSubmitButton() {
  return <PendingButton pendingLabel="Requesting recovery code…" className="w-full rounded bg-ise-maroon px-4 py-2 text-sm font-semibold text-white hover:bg-ise-maroonDark disabled:cursor-not-allowed disabled:bg-slate-300">Send recovery code</PendingButton>;
}
