import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearRecoveryState, getLegacyRecoveryRequest, grantRecoverySession,
  hasRecoverySession, recoveryOtpSettings, rememberRecoveryRequest
} from "./password-recovery";

const store = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => ({ value: store.get(name) }),
    set: (name: string, value: string) => store.set(name, value),
    delete: (name: string) => store.delete(name)
  })
}));

const token = (sub: string, session_id: string) =>
  `test.${Buffer.from(JSON.stringify({ sub, session_id })).toString("base64url")}.test`;

function actor(userId = "owner", sessionId = "recovery-session", role = "staff") {
  const access_token = token(userId, sessionId);
  const getUser = vi.fn(async () => ({
    data: { user: { id: userId, email: "owner@example.invalid" } },
    error: null
  }));
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { role, is_active: true } }) };
  const supabase = {
    auth: { getUser, getSession: async () => ({ data: { session: { access_token } } }) },
    from: () => query
  } as unknown as SupabaseClient;
  return { supabase, access_token, getUser };
}

beforeEach(() => {
  store.clear();
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-signing-key");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.supabase.co");
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("recovery authorization", () => {
  it("requires a signed, live grant for the exact verified account and session", async () => {
    const first = actor();
    expect(await hasRecoverySession(first.supabase)).toBe(false);
    expect(first.getUser).not.toHaveBeenCalled();

    expect(await grantRecoverySession(first.supabase, first.access_token, "owner@example.invalid")).toBe("granted");
    expect(first.getUser).toHaveBeenCalledWith(first.access_token);
    expect(await hasRecoverySession(first.supabase)).toBe(true);
    expect(await hasRecoverySession(actor("owner", "normal-login").supabase)).toBe(false);
    expect(await hasRecoverySession(actor("different-account").supabase)).toBe(false);
    expect(await hasRecoverySession(actor("owner", "recovery-session", "student").supabase)).toBe(false);

    await clearRecoveryState();
    expect(await hasRecoverySession(first.supabase)).toBe(false);
  });

  it("rejects a tampered grant and expires a valid grant", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T00:00:00Z"));
    const first = actor();
    await grantRecoverySession(first.supabase, first.access_token, "owner@example.invalid");
    const signed = store.get("ise-recovery-session")!;
    store.set("ise-recovery-session", signed.replace(/^[^.]+/, "forged"));
    expect(await hasRecoverySession(first.supabase)).toBe(false);
    store.set("ise-recovery-session", signed);
    vi.advanceTimersByTime(900_000);
    expect(await hasRecoverySession(first.supabase)).toBe(false);
  });

  it("binds the legacy request proof to the exact PKCE verifier cookie", async () => {
    const name = "sb-fixture-auth-token-code-verifier";
    store.set(name, "original");
    expect(await rememberRecoveryRequest("owner@example.invalid")).toBe(true);
    expect(await getLegacyRecoveryRequest()).toMatchObject({ email: "owner@example.invalid" });
    store.set(name, "unrelated");
    expect(await getLegacyRecoveryRequest()).toBeNull();
  });

  it("uses the configured OTP limits and rejects invalid settings", () => {
    vi.stubEnv("SUPABASE_AUTH_EMAIL_OTP_LENGTH", "8");
    vi.stubEnv("SUPABASE_AUTH_EMAIL_OTP_EXPIRY", "120");
    expect(recoveryOtpSettings()).toEqual({ length: 8, expiry: 120 });
    vi.stubEnv("SUPABASE_AUTH_EMAIL_OTP_LENGTH", "4");
    expect(recoveryOtpSettings()).toBeNull();
  });
});
