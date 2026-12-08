import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProjectsPage from "@/app/projects/page";
import DashboardPage from "@/app/dashboard/page";
import { AppShell } from "@/components/app-shell";
import { getAuthenticatedRequesterIdentity } from "@/lib/student-directory";

vi.mock("@/lib/student-directory", () => ({
  getAuthenticatedRequesterIdentity: vi.fn()
}));

vi.mock("@/lib/data", () => ({
  listProjectsFiltered: async () => [],
  listProjectTypes: async () => []
}));

vi.mock("@/lib/dashboard-analytics", () => ({
  getDashboardAnalytics: async () => ({
    periodLabel: "This month",
    kpis: []
  })
}));

vi.mock("@/components/dashboard/dashboard-filters", () => ({ DashboardFilters: () => null }));
vi.mock("@/components/dashboard/bottleneck-card", () => ({ BottleneckCard: () => null }));
vi.mock("@/components/dashboard/project-request-trend-chart", () => ({ ProjectRequestTrendChart: () => null }));
vi.mock("@/components/dashboard/project-type-legend", () => ({ ProjectTypeLegend: () => null }));
vi.mock("@/components/dashboard/stage-volume-chart", () => ({ StageVolumeChart: () => null }));
vi.mock("@/components/dashboard/stage-duration-chart", () => ({ StageDurationChart: () => null }));
vi.mock("@/components/dashboard/longest-waiting-table", () => ({ LongestWaitingTable: () => null }));
vi.mock("@/components/dashboard/approver-response-table", () => ({ ApproverResponseTable: () => null }));
vi.mock("@/app/actions/auth", () => ({ logoutAction: async () => {} }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getSession: async () => ({ data: { session: { access_token: `test.${Buffer.from(JSON.stringify({
        sub: "test-user", session_id: "test-session", amr: [{ method: "password" }]
      })).toString("base64url")}.test` } } }),
      getUser: async () => ({ data: { user: { id: "test-user" } } })
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { role: "staff", is_active: true } })
        })
      })
    })
  })
}));

const renderProjects = async (filters: { q?: string } = {}) =>
  renderToStaticMarkup(await ProjectsPage({ searchParams: Promise.resolve(filters) }));

const renderDashboard = async () =>
  renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({}) }));

describe("contextual project creation", () => {
  beforeEach(() => {
    vi.mocked(getAuthenticatedRequesterIdentity).mockResolvedValue({
      authUserId: "student",
      email: "student@example.invalid",
      displayName: "Test Student",
      firstName: "Test",
      lastName: "Student",
      role: "student",
      requesterType: "student",
      directoryId: null,
      studentId: null,
      organization: null
    });
  });

  it("offers one Create Project link and an empty state on Projects", async () => {
    const html = await renderProjects();
    expect(html.match(/href="\/projects\/new"/g)).toHaveLength(1);
    expect(html).toContain("Create Project");
    expect(html).toContain("No projects yet");
    expect(html).not.toContain("<table");
  });

  it("distinguishes filtered results and offers a reset", async () => {
    const html = await renderProjects({ q: "missing" });
    expect(html).toContain("No projects match your filters");
    expect(html).toContain('href="/projects"');
    expect(html).toContain("Clear filters");
  });

  it("offers one Create Project link on Dashboard", async () => {
    const html = await renderDashboard();
    expect(html.match(/href="\/projects\/new"/g)).toHaveLength(1);
    expect(html).toContain("Create Project");
  });

  it("hides contextual creation when requester identity is unavailable", async () => {
    vi.mocked(getAuthenticatedRequesterIdentity).mockResolvedValue(null);
    expect(await renderProjects()).not.toContain('href="/projects/new"');
    expect(await renderDashboard()).not.toContain('href="/projects/new"');
  });

  it("provides a mobile workspace without a global create link", async () => {
    const html = renderToStaticMarkup(await AppShell({ children: createElement("p", null, "Notifications") }));
    expect(html).not.toContain('href="/projects/new"');
    expect(html).toContain('aria-label="Open workspace navigation"');
    expect(html).toContain('aria-label="Notifications"');
    expect(html).toContain('aria-label="Account menu"');
  });
});
