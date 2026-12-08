"use client";

import { LoaderCircle } from "lucide-react";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

export function PendingContent({ pending, label, children }: { pending: boolean; label: string; children: ReactNode }) {
  return pending ? (
    <span className="inline-flex items-center gap-2" role="status">
      <LoaderCircle aria-hidden="true" className="h-4 w-4 shrink-0 motion-safe:animate-spin" />
      {label}
    </span>
  ) : children;
}

export function SlowOperationNotice({ state = "current project or account" }: { state?: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 8000);
    return () => window.clearTimeout(timer);
  }, []);

  return slow ? (
    <p role="status" className="mt-2 text-sm text-slate-600">
      Still working. If the connection is interrupted, check the {state} before trying again.
    </p>
  ) : null;
}

export function PendingButton({
  children, pendingLabel, disabled, className = "", ...props
}: ComponentProps<"button"> & { pendingLabel: string }) {
  const { pending, data } = useFormStatus();
  const active = pending && (!props.name || data?.get(props.name) === props.value);
  return (
    <>
      <button {...props} type="submit" disabled={disabled || pending} aria-busy={active} aria-label={active ? pendingLabel : props["aria-label"]}
        className={`${className} disabled:cursor-not-allowed disabled:opacity-60`}>
        <PendingContent pending={active} label={pendingLabel}>{children}</PendingContent>
      </button>
      {active && <SlowOperationNotice />}
    </>
  );
}
