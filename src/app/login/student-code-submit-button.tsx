"use client";

import { PendingButton } from "@/components/ui/pending-button";

export function StudentCodeSubmitButton({ resend = false }: { resend?: boolean }) {
  return <PendingButton pendingLabel="Sending verification code…" className="w-full rounded bg-ise-maroon px-4 py-2 text-sm font-semibold text-white transition hover:bg-ise-maroonDark disabled:cursor-not-allowed disabled:bg-ise-maroon disabled:opacity-60">{resend ? "Resend code" : "Send Verification Code"}</PendingButton>;
}
