import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { studentSessionProof } from "../lib/auth-method";
import { proxy } from "../proxy";

const state = vi.hoisted(() => ({
  signedIn: false, role: "student", active: true, confirmed: true,
  missingProfile: false, refresh: false, signedOut: false, method: ""
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: {
    cookies: { setAll(cookies: Array<{ name: string; value: string; options: Record<string, unknown> }>): void }
  }) => ({
    auth: {
      getSession: async () => ({ data: { session: state.signedIn ? { access_token: accessToken() } : null } }),
      getUser: async () => {
        if (state.refresh) options.cookies.setAll([{ name: "session", value: "refreshed", options: { httpOnly: true, path: "/" } }]);
        return { data: { user: state.signedIn ? {
          id: "test-user", email: "test@example.invalid", email_confirmed_at: state.confirmed ? "2026-01-01" : null
        } : null }, error: null };
      },
      signOut: async () => {
        state.signedOut = true;
        options.cookies.setAll([{ name: "session", value: "", options: { maxAge: 0, path: "/" } }]);
      }
    },
    from: () => {
      const query = {
        select: () => query, eq: () => query,
        maybeSingle: async () => ({ data: state.missingProfile ? null : { role: state.role, is_active: state.active }, error: null })
      };
      return query;
    }
  })
}));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-proof-key");
  Object.assign(state, { signedIn: false, role: "student", active: true, confirmed: true, missingProfile: false, refresh: false, signedOut: false, method: "" });
});
afterEach(() => vi.unstubAllEnvs());
function accessToken() {
  const payload = { sub: "test-user", session_id: "session-1", amr: [{ method: state.method || (state.role === "student" ? "otp" : "password") }] };
  return `test.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.test`;
}

const request = (path: string, proof = true) => new NextRequest(`http://localhost:3001${path}`, {
  headers: proof && state.role === "student" ? { cookie: `ise-student-session=${studentSessionProof(accessToken(), "test-user")}` } : undefined
});

describe("server route protection", () => {
  it("does not redirect a Server Action POST carrying an old callback query", async () => {
    const response = await proxy(new NextRequest("http://localhost:3001/login?code=old-code", { method: "POST" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("preserves session cookie updates on an unauthenticated API response", async () => {
    state.refresh = true;
    const response = await proxy(request("/api/documents/version/download"));
    expect(response.status).toBe(401);
    expect(response.cookies.get("session")?.value).toBe("refreshed");
  });
  it.each(["/", "/login"])("forwards a PKCE code at %s to the callback before login redirects", async (path) => {
    Object.assign(state, { signedIn: true, role: "admin" });
    const response = await proxy(request(`${path}?code=test-code&next=/update-password`));
    const target = new URL(response.headers.get("location")!);
    expect(target.pathname).toBe("/auth/callback");
    expect(target.searchParams.get("code")).toBe("test-code");
    expect(target.searchParams.get("next")).toBe("/update-password");
  });
  it.each(["/admin/users", "/admin/audit-logs", "/staff/review", "/approvals", "/projects/new", "/notifications"])("redirects signed-out users from %s", async (path) => {
    const response = await proxy(request(path));
    expect(response.status).toBe(307);
    const target = new URL(response.headers.get("location")!);
    expect(target.pathname).toBe("/login");
    expect(target.searchParams.get("next")).toBe(path);
  });
  it("returns an authentication error for private API calls", async () => {
    const response = await proxy(request("/api/documents/version/download"));
    expect(response.status).toBe(401);
  });
  it.each(["/login", "/forgot-password", "/auth/callback", "/unauthorized", "/api/reminders/run"])("keeps %s public", async (path) => {
    expect((await proxy(request(path))).status).toBe(200);
  });
  it.each(["student", "staff", "approver"])("denies admin pages to %s", async (role) => {
    Object.assign(state, { signedIn: true, role });
    const response = await proxy(request("/admin/users"));
    expect(new URL(response.headers.get("location")!).pathname).toBe("/unauthorized");
  });
  it("keeps admin access and staff review access available to their intended roles", async () => {
    Object.assign(state, { signedIn: true, role: "admin" });
    expect((await proxy(request("/admin/users"))).status).toBe(200);
    state.role = "staff";
    expect((await proxy(request("/staff/review"))).status).toBe(200);
    state.role = "approver";
    expect((await proxy(request("/approvals/assignment"))).status).toBe(200);
    expect(new URL((await proxy(request("/staff/review"))).headers.get("location")!).pathname).toBe("/unauthorized");
  });
  it("preserves ownership-based project routes for approver requesters", async () => {
    Object.assign(state, { signedIn: true, role: "approver" });
    expect((await proxy(request("/projects/project/workflow"))).status).toBe(200);
  });
  it("blocks inactive and missing profiles without looping on unauthorized", async () => {
    Object.assign(state, { signedIn: true, role: "admin", active: false });
    expect(new URL((await proxy(request("/admin/users"))).headers.get("location")!).pathname).toBe("/unauthorized");
    expect((await proxy(request("/unauthorized"))).status).toBe(200);
    Object.assign(state, { active: true, missingProfile: true });
    expect(new URL((await proxy(request("/approvals"))).headers.get("location")!).pathname).toBe("/unauthorized");
  });
  it("forwards refreshed cookies to the page and browser, including redirects", async () => {
    Object.assign(state, { signedIn: true, role: "approver", refresh: true });
    const allowed = await proxy(request("/approvals"));
    expect(allowed.cookies.get("session")?.value).toBe("refreshed");
    expect(allowed.headers.get("x-middleware-request-cookie")).toContain("session=refreshed");
    const denied = await proxy(request("/admin/users"));
    expect(denied.cookies.get("session")?.value).toBe("refreshed");
    expect(denied.cookies.get("session")?.httpOnly).toBe(true);
  });
  it("clears an unconfirmed student session so login can render without a redirect loop", async () => {
    Object.assign(state, { signedIn: true, role: "student", confirmed: false, refresh: true });
    const response = await proxy(request("/login"));
    expect(response.status).toBe(200);
    expect(state.signedOut).toBe(true);
    expect(response.cookies.get("session")?.value).toBe("");
  });
  it.each([
    ["student", "password"], ["student", "otp"], ["admin", "otp"], ["staff", "otp"], ["approver", "otp"]
  ])("denies mismatched or unproven sessions for %s using %s", async (role, method) => {
    Object.assign(state, { signedIn: true, role, method });
    const response = await proxy(request("/projects/new?tab=staff", false));
    expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
    expect(state.signedOut).toBe(false);
  });
  it("fails closed on protected routes when Supabase is unconfigured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect((await proxy(request("/admin/users"))).status).toBe(503);
    expect((await proxy(request("/login"))).status).toBe(200);
  });
});
