"use client";

import { PendingButton } from "@/components/ui/pending-button";
import { Check, Hand, Play, RotateCcw, Save, UserRoundCog, X } from "lucide-react";

const icons = { claim: Hand, review_pass: Check, revision: RotateCcw, reject: X, release: RotateCcw, reassign: UserRoundCog, activate: Play, save: Save };
const pendingLabels = {
  claim: "Claiming project…", review_pass: "Approving initial review…", revision: "Requesting revision…",
  reject: "Rejecting project…", release: "Releasing project…", reassign: "Reassigning project…",
  activate: "Starting workflow…", save: "Saving workflow…"
};

export function IntakeSubmitButton({ children, icon, disabled = false, destructive = false }: {
  children: React.ReactNode; icon: keyof typeof icons; disabled?: boolean; destructive?: boolean;
}) {
  const Icon = icons[icon];
  return <PendingButton pendingLabel={pendingLabels[icon]} disabled={disabled}
    className={`inline-flex min-h-9 items-center justify-center gap-2 rounded px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 ${destructive ? "bg-red-700 hover:bg-red-800" : "bg-ise-maroon hover:bg-ise-maroonDark"}`}>
    <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />{children}
  </PendingButton>;
}
