import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeedbackNotice } from "@/components/ui/feedback-notice";
import NavigationLink from "@/components/ui/navigation-link";
import { PendingButton } from "@/components/ui/pending-button";
import AppError from "@/app/error";

const state = vi.hoisted(() => ({ pendingLink: false, submitted: null as FormData | null }));

vi.mock("react-dom", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-dom")>(),
  useFormStatus: () => ({ pending: state.submitted !== null, data: state.submitted })
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
  useLinkStatus: () => ({ pending: state.pendingLink })
}));

beforeEach(() => {
  state.pendingLink = false;
  state.submitted = null;
});

describe("navigation and action feedback", () => {
  it("shows navigation progress only while Next reports an active link", () => {
    const render = () => renderToStaticMarkup(createElement(NavigationLink, { href: "/projects" }, "Projects"));
    expect(render()).not.toContain("ise-route-progress");
    state.pendingLink = true;
    expect(render()).toContain('role="status" aria-label="Loading page"');
    state.pendingLink = false;
    expect(render()).not.toContain("ise-route-progress");
  });

  it("blocks both decision buttons while announcing only the submitted decision", () => {
    const approve = () => renderToStaticMarkup(createElement(PendingButton, {
      name: "decision", value: "approved", pendingLabel: "Signing…"
    }, "Approve"));
    const reject = () => renderToStaticMarkup(createElement(PendingButton, {
      name: "decision", value: "rejected", pendingLabel: "Rejecting…"
    }, "Reject"));
    expect(approve()).not.toContain('disabled=""');
    state.submitted = new FormData();
    state.submitted.set("decision", "approved");
    expect(approve()).toContain('disabled=""');
    expect(approve()).toContain('aria-label="Signing…"');
    expect(reject()).toContain('disabled=""');
    expect(reject()).not.toContain("Rejecting…");
    state.submitted = null;
    expect(approve()).not.toContain('disabled=""');
  });

  it("announces confirmation politely and an uncertain outcome as an alert", () => {
    const confirmed = renderToStaticMarkup(FeedbackNotice({ tone: "success", children: "Project submitted." }));
    expect(confirmed).toContain('role="status"');
    const failedRoute = renderToStaticMarkup(createElement(AppError));
    expect(failedRoute).toContain('role="alert"');
    expect(failedRoute).toContain("its outcome is unknown");
    expect(failedRoute).not.toContain("ise-route-progress");
  });
});
