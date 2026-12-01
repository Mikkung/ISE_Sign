"use client";

import { useFormStatus } from "react-dom";

export function ResetSubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending}
      className="w-full rounded bg-ise-maroon px-4 py-2 text-sm font-semibold text-white hover:bg-ise-maroonDark disabled:cursor-not-allowed disabled:bg-slate-300">
      {pending ? "Sending..." : "Send reset link"}
    </button>
  );
}
