"use client";

import NavigationLink from "@/components/ui/navigation-link";
import { FeedbackNotice } from "@/components/ui/feedback-notice";

export default function AppError() {
  return (
    <section className="mx-auto max-w-xl space-y-4 px-4 py-6">
      <h2 className="text-xl font-semibold text-slate-950">The page could not finish loading</h2>
      <FeedbackNotice tone="warning">
        If you just submitted an action, its outcome is unknown. Check the current project or account before trying again.
      </FeedbackNotice>
      <NavigationLink href="/dashboard" className="text-sm font-semibold text-ise-maroon underline">Go to Dashboard</NavigationLink>
    </section>
  );
}
