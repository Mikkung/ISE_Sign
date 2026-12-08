import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allowsAuthMethod, hasStudentRequestProof, studentRequestProof, studentSessionProof } from "./auth-method";

const jwt = (method: string, sessionId = "first", sub = "actor") =>
  `test.${Buffer.from(JSON.stringify({ sub, session_id: sessionId, amr: [{ method }] })).toString("base64url")}.test`;

beforeEach(() => vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-signing-key"));
afterEach(() => vi.unstubAllEnvs());

describe("role-based authentication method", () => {
  it("requires the exact Student OTP session issued through the app", () => {
    const proof = studentSessionProof(jwt("otp"), "actor");
    expect(proof).toBeTruthy();
    expect(allowsAuthMethod("student", jwt("otp"), "actor", proof ?? undefined)).toBe(true);
    expect(allowsAuthMethod("student", jwt("otp", "second"), "actor", proof ?? undefined)).toBe(false);
    expect(allowsAuthMethod("student", jwt("otp", "first", "other"), "other", proof ?? undefined)).toBe(false);
    expect(allowsAuthMethod("student", jwt("otp"), "actor")).toBe(false);
    expect(allowsAuthMethod("student", jwt("password"), "actor", proof ?? undefined)).toBe(false);
  });

  it.each(["staff", "approver", "admin"] as const)("requires password for %s", role => {
    expect(allowsAuthMethod(role, jwt("password"), "actor")).toBe(true);
    expect(allowsAuthMethod(role, jwt("otp"), "actor")).toBe(false);
    expect(allowsAuthMethod(role, jwt("password"), "other")).toBe(false);
  });

  it("requires a current OTP request bound to the submitted address", () => {
    const proof = studentRequestProof("student@example.invalid", Date.now() + 60_000);
    expect(hasStudentRequestProof("student@example.invalid", proof ?? undefined)).toBe(true);
    expect(hasStudentRequestProof("other@example.invalid", proof ?? undefined)).toBe(false);
    const expired = studentRequestProof("student@example.invalid", Date.now() - 1);
    expect(hasStudentRequestProof("student@example.invalid", expired ?? undefined)).toBe(false);
  });
});
