import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  configured: true,
  exchange: vi.fn(),
  getUser: vi.fn(),
  profile: vi.fn(),
  signOut: vi.fn()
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

import { GET } from "../app/auth/callback/route";

const callback = (query = "code=test-code") => GET(new Request(`http://localhost:3001/auth/callback?${query}`));
const destination = (response: Response) => new URL(response.headers.get("location")!).pathname;

beforeEach(() => {
  vi.clearAllMocks();
  state.configured = true;
  state.exchange.mockResolvedValue({ data: { redirectType: null }, error: null });
  state.getUser.mockResolvedValue({ data: { user: { id: "test-user", email: "admin@example.invalid" } } });
  state.profile.mockResolvedValue({ data: { role: "admin", is_active: true } });
});

describe("authentication callback destinations", () => {
  it.each(["", "&next=/dashboard", "&next=/projects/new", "&next=https://external.example"])(
    "always shows the password form for PKCE recovery, including when next is missing or replaced: %s",
    async (query) => {
      state.exchange.mockResolvedValue({ data: { redirectType: "recovery" }, error: null });
      expect(destination(await callback(`code=test-code${query}`))).toBe("/update-password");
      expect(state.exchange).toHaveBeenCalledExactlyOnceWith("test-code");
    }
  );

  it("keeps explicit password recovery callbacks compatible", async () => {
    expect(destination(await callback("code=test-code&next=/update-password"))).toBe("/update-password");
  });

  it("preserves ordinary login callbacks and their internal destination", async () => {
    expect(destination(await callback("code=test-code&next=/projects/new"))).toBe("/projects/new");
    expect(destination(await callback())).toBe("/dashboard");
  });

  it("does not use an external next destination", async () => {
    const response = await callback("code=test-code&next=https://external.example");
    expect(new URL(response.headers.get("location")!).origin).toBe("http://localhost:3001");
    expect(destination(response)).toBe("/dashboard");
  });

  it("rejects an expired or already-consumed recovery code", async () => {
    state.exchange.mockResolvedValue({ data: { redirectType: null }, error: { code: "invalid_grant" } });
    expect(destination(await callback("code=expired&next=/update-password"))).toBe("/login");
    expect(state.getUser).not.toHaveBeenCalled();
  });

  it("does not show the form without a verified user", async () => {
    state.exchange.mockResolvedValue({ data: { redirectType: "recovery" }, error: null });
    state.getUser.mockResolvedValue({ data: { user: null } });
    expect(destination(await callback())).toBe("/login");
  });

  it("rejects a missing code or missing Supabase connection", async () => {
    expect(destination(await callback("next=/update-password"))).toBe("/login");
    expect(state.exchange).not.toHaveBeenCalled();
    state.configured = false;
    expect(destination(await callback())).toBe("/login");
  });
});
