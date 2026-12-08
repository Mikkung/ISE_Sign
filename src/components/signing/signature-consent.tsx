"use client";

import type { ReactNode } from "react";
import { PendingButton } from "@/components/ui/pending-button";

interface SignatureConsentProps {
  disabled: boolean;
  documentVersion: number;
  documentHash: string;
}

export function SignatureSubmitButton({ disabled, documentVersion, documentHash }: SignatureConsentProps) {

  return (
    <PendingButton pendingLabel="Signing and generating certificate…"
      type="submit"
      name="decision"
      value="approved"
      disabled={disabled}
      className="rounded bg-ise-maroon px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
      aria-describedby="signature-submit-context"
    >
      Approve, Sign, and Certify
      <span id="signature-submit-context" className="sr-only">
        This certifies document version {documentVersion} with SHA-256 hash {documentHash}.
      </span>
    </PendingButton>
  );
}

export function SecondaryDecisionButton({
  name,
  value,
  children,
  className
}: {
  name: string;
  value: string;
  children: ReactNode;
  className: string;
}) {

  return (
    <PendingButton pendingLabel={value === "rejected" ? "Rejecting project…" : "Requesting revision…"} name={name} value={value} className={`${className} disabled:cursor-not-allowed disabled:opacity-60`}>
      {children}
    </PendingButton>
  );
}
