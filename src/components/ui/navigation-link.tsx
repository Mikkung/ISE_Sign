"use client";

import Link, { useLinkStatus } from "next/link";
import type { ComponentProps } from "react";

function LinkProgress() {
  const { pending } = useLinkStatus();
  return pending ? <span className="ise-route-progress" role="status" aria-label="Loading page" /> : null;
}

export default function NavigationLink({ children, ...props }: ComponentProps<typeof Link>) {
  return <Link {...props}>{children}<LinkProgress /></Link>;
}
