import type { ReactNode } from "react";

const tones = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-800",
  error: "border-red-200 bg-red-50 text-red-700",
  warning: "border-amber-200 bg-amber-50 text-amber-900"
};

export function FeedbackNotice({ tone, children }: { tone: keyof typeof tones; children: ReactNode }) {
  return (
    <div role={tone === "success" ? "status" : "alert"} className={`rounded border p-3 text-sm ${tones[tone]}`}>
      {children}
    </div>
  );
}
