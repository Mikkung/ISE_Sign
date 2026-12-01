import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project, UserRole } from "./types";

const mocked = vi.hoisted(() => {
  const state = { userId: "requester", role: "student" as UserRole, active: true, project: null as Project | null };
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: state.userId } } }) },
    from: () => {
      const query = Object.assign(Promise.resolve({ data: [], error: null }), {
        select: () => query, eq: () => query,
        maybeSingle: async () => ({ data: { role: state.role, is_active: state.active }, error: null })
      });
      return query;
    },
    rpc: async (name: string) => ({ data: name === "staff_can_manage_project", error: null })
  };
  return { state, client };
});

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => mocked.client }));
vi.mock("@/lib/data", () => ({ getProject: async () => mocked.state.project, listProjectAdvisors: async () => [] }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`Redirect: ${url}`); },
  notFound: () => { throw new Error("Not found"); }
}));
vi.mock("@/lib/page-auth", () => ({ requirePageRole: async () => ({
  profile: { role: mocked.state.role, is_active: mocked.state.active }
}) }));
vi.mock("@/app/actions/projects", () => ({
  addSharedCommentAction: vi.fn(), cancelProjectAction: vi.fn(), closeProjectAction: vi.fn(), submitProjectAction: vi.fn(),
  updateClosureDeadlineAction: vi.fn(), updateOpeningDeadlineAction: vi.fn(), uploadActivitySummaryReportAction: vi.fn(),
  uploadCompletedDocumentAction: vi.fn(), updateProjectAction: vi.fn(), uploadDocumentVersionAction: vi.fn(),
  staffReviewAction: vi.fn()
}));

import ProjectDetailPage from "../app/projects/[projectId]/page";
import EditProjectPage from "../app/projects/[projectId]/edit/page";
import ProjectDocumentsPage from "../app/projects/[projectId]/documents/page";
import StaffReviewDetailPage from "../app/staff/review/[projectId]/page";

function project(): Project {
  return {
    id: "project", code: "ISE-TEST", title: "Intake Project", abstract: "Project abstract", status: "draft",
    intakeModel: "officer_v1", initialReviewStatus: "not_started", projectType: "First Meet", academicProgram: "ISE",
    student: { id: "old-student-id", displayName: "Requester", email: "student@example.test", role: "student" },
    verifiedRequester: { authUserId: "requester", name: "Requester", email: "student@example.test", verifiedAt: "2026-12-01T00:00:00Z" },
    assignedStaff: { id: "case-owner", displayName: "Intake Officer", email: "officer@example.test", role: "admin" },
    members: [], documents: [], comments: [], workflow: [], lastActivityAt: "2026-12-01T00:00:00Z", nextAction: "Review"
  };
}
const args = () => ({ params: Promise.resolve({ projectId: "project" }), searchParams: Promise.resolve({}) });
beforeEach(() => { Object.assign(mocked.state, { userId: "requester", role: "student", active: true, project: project() }); });

describe("requester intake pages", () => {
  it("shows case owner, review and progress with read-only workflow navigation", async () => {
    const html = renderToStaticMarkup(await ProjectDetailPage(args()));
    expect(html).toContain("Intake Officer");
    expect(html).toContain("Initial review");
    expect(html).toContain('aria-label="Intake progress"');
    expect(html).toContain("View Approval Workflow");
    expect(html).not.toContain("Edit Approval Workflow");
    expect(html).toContain("Submit project");
    expect(html).toContain("Edit Project");
  });

  it("hides submit, edit and upload controls after intake submission", async () => {
    mocked.state.project!.status = "staff_review";
    mocked.state.project!.initialReviewStatus = "in_review";
    const detail = renderToStaticMarkup(await ProjectDetailPage(args()));
    const documents = renderToStaticMarkup(await ProjectDocumentsPage(args()));
    expect(detail).not.toContain("Submit project");
    expect(detail).not.toContain(">Edit Project<");
    expect(documents).not.toContain("Upload version");
    expect(documents).not.toContain("Submit project");
    expect(documents).toContain("Project Documents");
    expect(documents).toContain("requested revision before workflow activation");
  });

  it("re-enables own pre-activation revision uploads but not post-activation revisions", async () => {
    mocked.state.project!.status = "revision_required";
    expect(renderToStaticMarkup(await ProjectDocumentsPage(args()))).toContain("Upload version");
    mocked.state.project!.workflowActivatedAt = "2026-12-01T00:00:00Z";
    expect(renderToStaticMarkup(await ProjectDocumentsPage(args()))).not.toContain("Upload version");
    const edit = renderToStaticMarkup(await EditProjectPage(args()));
    expect(edit).toContain("Project editing is locked");
    expect(edit).not.toContain("Changes can be made again if an approver requests a revision.");
  });

  it("forwards the verified requester identity and permits only their eligible edit form", async () => {
    expect(renderToStaticMarkup(await EditProjectPage(args()))).toContain('name="title"');
    mocked.state.role = "admin";
    mocked.state.userId = "case-owner";
    await expect(EditProjectPage(args())).rejects.toThrow("Redirect: /unauthorized");
    const detail = renderToStaticMarkup(await ProjectDetailPage(args()));
    expect(detail).not.toContain("Submit project");
    expect(detail).not.toContain(">Edit Project<");
    expect(detail).toContain("Open Intake Case");
    expect(renderToStaticMarkup(await ProjectDocumentsPage(args()))).not.toContain("Upload version");
  });

  it("retains legacy requester workflow configuration", async () => {
    mocked.state.project!.intakeModel = "legacy";
    expect(renderToStaticMarkup(await ProjectDetailPage(args()))).toContain("Edit Approval Workflow");
  });
});

describe("old staff review intake routing", () => {
  it("redirects active admins to the dedicated intake case", async () => {
    mocked.state.role = "admin";
    await expect(StaffReviewDetailPage(args())).rejects.toThrow("Redirect: /admin/intake/project");
  });

  it.each(["staff", "approver", "student"] as const)("never renders legacy review controls to intake %s", async (role) => {
    mocked.state.role = role;
    await expect(StaffReviewDetailPage(args())).rejects.toThrow("Redirect: /unauthorized");
  });

  it("denies disabled admins and preserves the legacy staff review form", async () => {
    mocked.state.role = "admin"; mocked.state.active = false;
    await expect(StaffReviewDetailPage(args())).rejects.toThrow("Redirect: /unauthorized");
    mocked.state.role = "staff"; mocked.state.active = true; mocked.state.project!.intakeModel = "legacy";
    expect(renderToStaticMarkup(await StaffReviewDetailPage(args()))).toContain("Approve Active Step");
  });
});
