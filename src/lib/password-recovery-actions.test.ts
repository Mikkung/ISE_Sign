import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  configured: true,
  reset: vi.fn(),
  getUser: vi.fn(),
  authorizedRecovery: vi.fn(),
  requestProof: vi.fn(),
  grantRecovery: vi.fn(),
  verifyOtp: vi.fn(),
  clearRecovery: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
  origin: "http://127.0.0.1:3001"
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => mocked.configured ? { auth: {
    resetPasswordForEmail: mocked.reset,
    getUser: mocked.getUser,
    verifyOtp: mocked.verifyOtp,
    updateUser: mocked.updateUser,
    signOut: mocked.signOut
  } } : null
}));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: vi.fn() }));
vi.mock("@/lib/student-directory", () => ({ findActiveStudentByEmail: vi.fn() }));
vi.mock("@/lib/password-recovery", () => ({
  recoveryConfigured: () => true,
  recoveryOtpSettings: () => ({ length: 6, expiry: 3600 }),
  rememberRecoveryRequest: async () => true,
  getRecoveryRequest: mocked.requestProof,
  grantRecoverySession: mocked.grantRecovery,
  hasRecoverySession: mocked.authorizedRecovery,
  clearRecoveryState: mocked.clearRecovery
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: mocked.origin }),
  cookies: async () => ({ delete: vi.fn() })
}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`Redirect:${url}`); } }));

import ForgotPasswordPage from "../app/forgot-password/page";
import LoginPage from "../app/login/page";
import { requestPasswordResetAction, updatePasswordAction, verifyRecoveryCodeAction } from "../app/actions/auth";

function form(email = "Staff@Example.invalid") {
  const data = new FormData();
  data.set("email", email);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocked.configured = true;
  mocked.authorizedRecovery.mockResolvedValue(true);
  mocked.requestProof.mockResolvedValue({ email: "staff@example.invalid" });
  mocked.grantRecovery.mockResolvedValue("granted");
  mocked.verifyOtp.mockResolvedValue({ data: { session: { access_token: "synthetic-token" } }, error: null });
  mocked.origin = "http://127.0.0.1:3001";
  mocked.reset.mockResolvedValue({ data: {}, error: null });
  mocked.getUser.mockResolvedValue({ data: { user: { id: "test-user" } }, error: null });
  mocked.updateUser.mockResolvedValue({ error: null });
  mocked.signOut.mockResolvedValue({ error: null });
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
  vi.stubEnv("APP_BASE_URL", "http://localhost:3000");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("password recovery updates", () => {
  function passwordForm(password = "test-password-only", confirmation = password) {
    const data = new FormData();
    data.set("password", password);
    data.set("confirmPassword", confirmation);
    return data;
  }

  const errorRedirect = (message: string) => `Redirect:/update-password?${new URLSearchParams({ error: message })}`;

  it("explains a reused password without signing out or asking for another reset email", async () => {
    mocked.updateUser.mockResolvedValue({ error: { status: 422, code: "same_password" } });
    await expect(updatePasswordAction(passwordForm())).rejects.toThrow(errorRedirect(
      "Choose a new password that is different from your current password."
    ));
    expect(mocked.updateUser).toHaveBeenCalledExactlyOnceWith({ password: "test-password-only" });
    expect(mocked.signOut).not.toHaveBeenCalled();
    expect(mocked.reset).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("preserves the generic error for other provider failures", async () => {
    mocked.updateUser.mockResolvedValue({ error: { status: 500, code: "unexpected_failure" } });
    await expect(updatePasswordAction(passwordForm())).rejects.toThrow(errorRedirect(
      "Password could not be updated. Request a new reset link and try again."
    ));
    expect(mocked.signOut).not.toHaveBeenCalled();
  });

  it("signs out after saving a different password and redirects to login", async () => {
    await expect(updatePasswordAction(passwordForm())).rejects.toThrow("Redirect:/login?passwordUpdated=1");
    expect(mocked.updateUser).toHaveBeenCalledTimes(1);
    expect(mocked.signOut).toHaveBeenCalledTimes(1);
    expect(mocked.updateUser.mock.invocationCallOrder[0]).toBeLessThan(mocked.signOut.mock.invocationCallOrder[0]);
  });

  it.each([
    { data: { user: null }, error: null },
    { data: { user: { id: "test-user" } }, error: { code: "session_expired" } }
  ])("does not update a password without a verified user", async (result) => {
    mocked.getUser.mockResolvedValue(result);
    mocked.authorizedRecovery.mockResolvedValue(false);
    await expect(updatePasswordAction(passwordForm())).rejects.toThrow(/^Redirect:\/update-password$/);
    expect(mocked.updateUser).not.toHaveBeenCalled();
  });

  it("does not write again when a stale form is submitted after successful logout", async () => {
    await expect(updatePasswordAction(passwordForm())).rejects.toThrow("Redirect:/login?passwordUpdated=1");
    mocked.authorizedRecovery.mockResolvedValue(false);
    await expect(updatePasswordAction(passwordForm())).rejects.toThrow(/^Redirect:\/update-password$/);
    expect(mocked.updateUser).toHaveBeenCalledTimes(1);
    expect(mocked.signOut).toHaveBeenCalledTimes(1);
  });

  it("rejects mismatched passwords before calling Supabase", async () => {
    await expect(updatePasswordAction(passwordForm("test-password-only", "different-password"))).rejects.toThrow(
      errorRedirect("Passwords do not match.")
    );
    expect(mocked.getUser).not.toHaveBeenCalled();
    expect(mocked.updateUser).not.toHaveBeenCalled();
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("password reset requests", () => {
  it("sends one request with the active local callback and does not require a user or session in the result", async () => {
    await expect(requestPasswordResetAction(form())).rejects.toThrow("Redirect:/forgot-password?resetSent=1");
    expect(mocked.reset).toHaveBeenCalledExactlyOnceWith("staff@example.invalid", {
      redirectTo: "http://127.0.0.1:3001/auth/callback?next=/update-password"
    });
  });
  it("shows validation rather than a success notice for an invalid email", async () => {
    await expect(requestPasswordResetAction(form("invalid"))).rejects.toThrow("resetError=invalid_email");
    expect(mocked.reset).not.toHaveBeenCalled();
  });
  it("does not claim an email was sent when Supabase is unavailable", async () => {
    mocked.configured = false;
    await expect(requestPasswordResetAction(form())).rejects.toThrow("resetError=unavailable");
    expect(mocked.reset).not.toHaveBeenCalled();
  });
  it.each([
    { status: 429, code: "over_email_send_rate_limit" },
    { code: "over_email_send_rate_limit" }
  ])("reports the cooldown for a provider rate limit", async (error) => {
    mocked.reset.mockResolvedValue({ data: null, error });
    await expect(requestPasswordResetAction(form())).rejects.toThrow("resetError=rate_limited");
    expect(mocked.reset).toHaveBeenCalledTimes(1);
  });
  it.each([
    { status: 500, code: "unexpected_failure", message: "SMTP delivery failed" },
    { status: 403, code: "email_address_not_authorized", message: "Email address not authorized" }
  ])("reports a delivery failure without claiming success or exposing account details", async (error) => {
    mocked.reset.mockResolvedValue({ data: null, error });
    await expect(requestPasswordResetAction(form())).rejects.toThrow("Redirect:/forgot-password?resetError=unavailable");
    expect(console.error).toHaveBeenCalledWith("Password recovery email request failed", { status: error.status, code: error.code });
  });
  it("handles a failed network request without swallowing the redirect", async () => {
    mocked.reset.mockRejectedValue(new TypeError("fetch failed"));
    await expect(requestPasswordResetAction(form())).rejects.toThrow("resetError=unavailable");
  });
  it("uses the configured production destination rather than an untrusted origin", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://ise-sign.example");
    mocked.origin = "https://untrusted.example";
    await expect(requestPasswordResetAction(form())).rejects.toThrow("resetSent=1");
    expect(mocked.reset).toHaveBeenCalledWith("staff@example.invalid", {
      redirectTo: "https://ise-sign.example/auth/callback?next=/update-password"
    });
  });
});

describe("email request feedback", () => {
  it("keeps recovery feedback conditional and prefers the request error", async () => {
    const accepted = renderToStaticMarkup(await ForgotPasswordPage({ searchParams: Promise.resolve({ resetSent: "1" }) }));
    expect(accepted).toContain("If an eligible account exists");
    const limited = renderToStaticMarkup(await ForgotPasswordPage({
      searchParams: Promise.resolve({ resetSent: "1", resetError: "rate_limited" })
    }));
    expect(limited).toContain("Too many password reset requests");
    expect(limited).not.toContain("If an eligible account exists");
  });

  it("keeps OTP entry available during cooldown without claiming a new email", async () => {
    mocked.configured = false;
    const html = renderToStaticMarkup(await LoginPage({
      searchParams: Promise.resolve({ codeSent: "1", studentEmail: "student@example.invalid", studentError: "A code was recently requested." })
    }));
    expect(html).toContain("A code was recently requested.");
    expect(html).toContain('name="token"');
    expect(html).not.toContain("check your inbox and junk folder for a six-digit code");
  });
});

describe("native recovery verification", () => {
  function otp(email = "staff@example.invalid", code = "123456") {
    const data = form(email);
    data.set("token", code);
    return data;
  }

  it("verifies a native recovery OTP and binds the resulting session", async () => {
    await expect(verifyRecoveryCodeAction(otp())).rejects.toThrow(/^Redirect:\/update-password$/);
    expect(mocked.verifyOtp).toHaveBeenCalledExactlyOnceWith({
      email: "staff@example.invalid", token: "123456", type: "recovery"
    });
    expect(mocked.grantRecovery).toHaveBeenCalledWith(expect.anything(), "synthetic-token", "staff@example.invalid");
  });

  it("rejects verification for another email without calling Supabase", async () => {
    await expect(verifyRecoveryCodeAction(otp("other@example.invalid"))).rejects.toThrow("resetError=code_invalid");
    expect(mocked.verifyOtp).not.toHaveBeenCalled();
  });

  it("requires a live request and the configured code length", async () => {
    await expect(verifyRecoveryCodeAction(otp(undefined, "123"))).rejects.toThrow("resetError=code_invalid");
    mocked.requestProof.mockResolvedValue(null);
    await expect(verifyRecoveryCodeAction(otp())).rejects.toThrow("resetError=code_expired");
    expect(mocked.verifyOtp).not.toHaveBeenCalled();
  });

  it("ends a verified student's recovery session and gives OTP sign-in guidance", async () => {
    mocked.grantRecovery.mockResolvedValue("student");
    await expect(verifyRecoveryCodeAction(otp())).rejects.toThrow("resetError=student_otp");
    expect(mocked.signOut).toHaveBeenCalledExactlyOnceWith({ scope: "local" });
    expect(mocked.clearRecovery).toHaveBeenCalledTimes(1);
  });

  it("does not grant recovery after Supabase rejects the code", async () => {
    mocked.verifyOtp.mockResolvedValue({ data: {}, error: { code: "otp_expired" } });
    await expect(verifyRecoveryCodeAction(otp())).rejects.toThrow("resetError=code_unusable");
    expect(mocked.grantRecovery).not.toHaveBeenCalled();
  });
});
