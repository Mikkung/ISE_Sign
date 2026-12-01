import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  profile: { role: "admin", display_name: "Test User", is_active: true } as { role: string; display_name: string; is_active: boolean } | null,
  lookupError: null as { code: string } | null,
  upsert: vi.fn(), signOut: vi.fn()
}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ auth: {
  verifyOtp: async () => ({ data: { user: { id: "test-user", email: "user@example.invalid" } }, error: null }),
  signOut: state.signOut
} }) }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ from: () => {
  const query = { select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: state.profile, error: state.lookupError }), upsert: state.upsert };
  return query;
} }) }));
vi.mock("@/lib/student-directory", () => ({ findActiveStudentByEmail: async () => null }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`Redirect:${path}`); } }));

import { verifyStudentLoginCodeAction } from "../app/actions/auth";

beforeEach(() => {
  vi.clearAllMocks();
  state.profile = { role: "admin", display_name: "Test User", is_active: true };
  state.lookupError = null;
  state.upsert.mockResolvedValue({ error: null });
});
function form() {
  const data = new FormData();
  data.set("email", "user@example.invalid");
  data.set("token", "123456");
  return data;
}
describe("OTP authorization fields", () => {
  it("fails closed on a profile lookup error without upserting defaults", async () => {
    state.profile = null;
    state.lookupError = { code: "08006" };
    await expect(verifyStudentLoginCodeAction(form())).rejects.toThrow("Redirect:/login?");
    expect(state.upsert).not.toHaveBeenCalled();
    expect(state.signOut).toHaveBeenCalledTimes(1);
  });
  it("does not reactivate a disabled account", async () => {
    state.profile!.is_active = false;
    await expect(verifyStudentLoginCodeAction(form())).rejects.toThrow("Redirect:/login?");
    expect(state.upsert).not.toHaveBeenCalled();
    expect(state.signOut).toHaveBeenCalledTimes(1);
  });
  it.each([true, false])("never overwrites role or activation fields when a profile exists: %s", async (exists) => {
    if (!exists) state.profile = null;
    await expect(verifyStudentLoginCodeAction(form())).rejects.toThrow("Redirect:/dashboard");
    expect(state.upsert).toHaveBeenCalledExactlyOnceWith({
      id: "test-user", email: "user@example.invalid", display_name: exists ? "Test User" : "user"
    }, { onConflict: "id" });
    expect(state.signOut).not.toHaveBeenCalled();
  });
});
