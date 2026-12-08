// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "./types";
import type { SupabaseClient } from "@supabase/supabase-js";

const state = vi.hoisted(() => ({ pending: false }));
vi.mock("react-dom", async (original) => ({ ...await original<typeof import("react-dom")>(), useFormStatus: () => ({ pending: state.pending }) }));
vi.mock("../components/intake-pdf-preview", () => ({ IntakePdfPreview: ({ endpoint }: { endpoint: string }) => createElement("div", { "data-preview-url": endpoint }) }));
vi.mock("@/app/actions/intake", () => ({ transitionIntakeProjectAction: vi.fn(), saveIntakeWorkflowAction: vi.fn(), activateIntakeWorkflowAction: vi.fn() }));
vi.mock("@/lib/data", () => ({ intakePageSize: 25, listIntakeProfiles: vi.fn(async () => []), listIntakeTemplates: vi.fn(async () => []) }));
import { IntakeWorkspace } from "../components/intake-workspace";
import { IntakeCaseActions } from "../components/intake-case-actions";
import { IntakeDocuments } from "../components/intake-documents";
import { IntakeWorkflowEditor } from "../components/intake-workflow-editor";
import { IntakeProjectWorkflow } from "../components/intake-project-workflow";
import { IntakeUnavailable } from "../components/intake-unavailable";
import { parseIntakeFilters } from "./intake";

const requesterId = "11111111-1111-4111-8111-111111111111";
const officerId = "22222222-2222-4222-8222-222222222222";
const base = { id: "33333333-3333-4333-8333-333333333333", title: "Community activity", status: "staff_review", intakeModel: "officer_v1",
  initialReviewStatus: "in_review", assignedStaff: { id: officerId, displayName: "Owner" }, student: { id: requesterId }, workflow: [], documents: [] } as unknown as Project;
beforeEach(() => { state.pending = false; vi.clearAllMocks(); });
afterEach(cleanup);
describe("intake UI with mocks only, not deployed authorization", () => {
  it("renders seven counted tabs, real empty state, filters and bounded pagination", () => {
    const filters = parseIntakeFilters({ q: "community", requester: "name", tab: "all", page: "2" });
    render(createElement(IntakeWorkspace, { filters, items: [], counts: { incoming: 3, my: 4, all: 26, revision: 1, awaiting: 1, approval: 2, history: 3 }, total: 26, page: 2, pages: 2, officers: [] }));
    expect(screen.getByText("No matching cases.")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Intake views" }).querySelectorAll("a")).toHaveLength(7);
    expect(screen.getByLabelText("Project title or code").getAttribute("value")).toBe("community");
    expect(screen.getByRole("link", { name: "Previous page" }).getAttribute("href")).toContain("q=community");
    expect(screen.queryByRole("link", { name: "Next page" })).toBeNull();
  });
  it("shows other-admin ownership controls but not owner-only review decisions", () => {
    render(createElement(IntakeCaseActions, { project: base, actorId: "other-admin", officers: [{ id: "other-admin", displayName: "Other" }], reviewedVersionId: "version" }));
    expect(screen.queryByRole("button", { name: "Pass Initial Review" })).toBeNull();
    expect(screen.getByRole("button", { name: "Release to Incoming" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reassign Case" })).toBeTruthy();
  });
  it("disables review decisions without evidence and all form controls while pending", () => {
    const { unmount } = render(createElement(IntakeCaseActions, { project: base, actorId: officerId, officers: [] }));
    expect((screen.getByRole("button", { name: "Pass Initial Review" }) as HTMLButtonElement).disabled).toBe(true);
    unmount(); state.pending = true;
    const { container } = render(createElement(IntakeCaseActions, { project: base, actorId: officerId, officers: [], reviewedVersionId: "version" }));
    expect([...container.querySelectorAll("fieldset")].every((field) => field.disabled)).toBe(true);
    expect([...container.querySelectorAll("button")].every((button) => button.disabled)).toBe(true);
  });
  it("previews documents through the secured endpoint before claim, never a public storage URL", () => {
    const document = { documentType: "Attachment", versions: [{ id: "latest", active: true, fileSize: 100, uploadedAt: "2026-12-01", mimeType: "application/pdf", originalFileName: "proposal.pdf", versionNumber: 1, sha256Hash: "abc" }] };
    const { container } = render(createElement(IntakeDocuments, { documents: [document] as Project["documents"] }));
    expect(container.querySelector("[data-preview-url]")?.getAttribute("data-preview-url")).toBe("/api/documents/latest/download?preview=1");
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByRole("link", { name: "Open Document" }).getAttribute("href")).toBe("/api/documents/latest/download");
    expect(container.innerHTML).not.toContain("storage/v1/object/public");
  });
  it("requires explicit template roles, loads only on the client and hides legacy restore", () => {
    const saveAction = vi.fn();
    render(createElement(IntakeWorkflowEditor, { projectId: base.id, requesterId, initialSteps: [], profiles: [], saveAction, activateAction: vi.fn(),
      templates: [{ id: "template", name: "Review template", active: true, projectTypeName: null,
        steps: [{ name: "Project decision", mode: "sequential", completionRule: "any", minimumApprovals: null, certificationRequired: true }] }] }));
    fireEvent.change(screen.getByLabelText("Initial configuration"), { target: { value: "template" } });
    fireEvent.click(screen.getByRole("button", { name: "Load Configuration" }));
    expect(screen.getByRole("alert").textContent).toContain("Choose a role");
    fireEvent.change(screen.getByLabelText("Role for Project decision"), { target: { value: "admin" } });
    fireEvent.click(screen.getByRole("button", { name: "Load Configuration" }));
    expect(screen.getByDisplayValue("Project decision")).toBeTruthy();
    expect((screen.getByLabelText("Signature Required") as HTMLSelectElement).value).toBe("true");
    expect(screen.queryByRole("button", { name: "Restore Default Workflow" })).toBeNull();
    expect((screen.getByRole("button", { name: "Activate Workflow" }) as HTMLButtonElement).disabled).toBe(true);
    expect(saveAction).not.toHaveBeenCalled();
  });
  it.each(["student", "admin"] as const)("renders read-only progress for a non-owner %s", async (role) => {
    const client = { from: vi.fn(() => { throw new Error("Read-only view must not load a builder"); }) };
    const component = await IntakeProjectWorkflow({ project: { ...base, status: "staff_approved", initialReviewStatus: "passed" }, actorId: role === "student" ? requesterId : "another-admin", role, isActive: true, supabase: client as unknown as SupabaseClient });
    render(component);
    expect(screen.getByText("No approval workflow configured.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Activate Workflow" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Load Configuration" })).toBeNull();
    expect(client.from).not.toHaveBeenCalled();
  });
  it("renders an explicit environment error instead of synthetic cases", () => {
    render(createElement(IntakeUnavailable));
    expect(screen.getByRole("alert").textContent).toContain("unavailable in this environment");
    expect(screen.queryByText("No matching cases.")).toBeNull();
  });
});
