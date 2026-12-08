import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  configured: true,
  exchange: vi.fn(),
  getUser: vi.fn(),
  profile: vi.fn(),
  signOut: vi.fn(),
  proof: vi.fn(),
  grant: vi.fn()
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => state.configured ? {
    auth: { exchangeCodeForSession: state.exchange, getUser: state.getUser, signOut: state.signOut },
    from: () => {
      const query = { select: () => query, eq: () => query, maybeSingle: state.profile };
      return query;
    }
  } : null
}));

vi.mock("@/lib/password-recovery", () => ({
  getLegacyRecoveryRequest: state.proof,
  grantRecoverySession: state.grant
}));

import { GET } from "../app/auth/callback/route";

const callback = (query = "code=test-code") => GET(new Request(`http://localhost:3001/auth/callback?${query}`));
const location = (response: Response) => response.headers.get("location")!;
const destination = (response: Response) => new URL(location(response), "http://localhost:3001").pathname;

beforeEach(() => {
  vi.clearAllMocks();
  state.configured = true;
  state.proof.mockResolvedValue({ email: "admin@example.invalid" });
  state.grant.mockResolvedValue("granted");
  state.exchange.mockResolvedValue({ data: { redirectType: null }, error: null });
  state.getUser.mockResolvedValue({ data: { user: { id: "test-user", email: "admin@example.invalid" } } });
  state.profile.mockResolvedValue({ data: { role: "admin", is_active: true } });
});

describe("authentication callback destinations", () => {
  it.each(["", "&next=/dashboard", "&next=/projects/new", "&next=https://external.example"])(
    "always shows the password form for PKCE recovery, including when next is missing or replaced: %s",
    async (query) => {
      state.exchange.mockResolvedValue({ data: { redirectType: "recovery", session: { access_token: "synthetic-token" } }, error: null });
      expect(destination(await callback(`code=test-code${query}`))).toBe("/update-password");
      expect(state.exchange).toHaveBeenCalledExactlyOnceWith("test-code");
    }
  );

  it("does not grant recovery from an ordinary exchange with a recovery destination", async () => {
    expect(location(await callback("code=test-code&next=/update-password"))).toBe("/forgot-password?resetError=browser_session");
    expect(state.grant).not.toHaveBeenCalled();
  });

  it("rejects a legacy link without the bound browser request before exchange", async () => {
    state.proof.mockResolvedValue(null);
    expect(location(await callback("code=test-code&next=/update-password"))).toBe("/forgot-password?resetError=browser_session");
    expect(state.exchange).not.toHaveBeenCalled();
  });

  it("preserves ordinary login callbacks and their internal destination", async () => {
    expect(destination(await callback("code=test-code&next=/projects/new"))).toBe("/projects/new");
    expect(destination(await callback())).toBe("/dashboard");
  });

  it("does not use an external next destination", async () => {
    const response = await callback("code=test-code&next=https://external.example");
    expect(location(response)).toBe("/dashboard");
    expect(destination(response)).toBe("/dashboard");
  });

  it.each([
    [{ code: "invalid_grant" }, "link_unusable"],
    [{ code: "otp_expired" }, "link_unusable"],
    [{ code: "flow_state_expired" }, "link_expired"],
    [{ name: "AuthPKCECodeVerifierMissingError" }, "browser_session"],
    [{ code: "bad_code_verifier" }, "browser_session"],
    [{ code: "unexpected_failure" }, "link_unverified"]
  ])("reports the recovery failure without relying on an existing session: %o", async (error, reason) => {
    state.exchange.mockResolvedValue({ data: { redirectType: null }, error });
    expect(location(await callback("code=test-code&next=/update-password"))).toBe(`/forgot-password?resetError=${reason}`);
    expect(state.getUser).not.toHaveBeenCalled();
  });

  it("uses a relative recovery redirect to preserve the browser's cookie origin", async () => {
    state.exchange.mockResolvedValue({ data: { redirectType: "recovery", session: { access_token: "synthetic-token" } }, error: null });
    expect(location(await callback("code=test-code&next=/update-password"))).toBe("/update-password");
  });

  it("does not show the form without a verified user", async () => {
    state.exchange.mockResolvedValue({ data: { redirectType: "recovery", session: { access_token: "synthetic-token" } }, error: null });
    state.grant.mockResolvedValue("denied");
    expect(location(await callback())).toBe("/forgot-password?resetError=browser_session");
  });

  it("rejects a missing code or missing Supabase connection", async () => {
    expect(location(await callback("next=/update-password"))).toBe("/forgot-password?resetError=link_unusable");
    expect(state.exchange).not.toHaveBeenCalled();
    state.configured = false;
    expect(destination(await callback())).toBe("/login");
  });
});
