"use server";

import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { findActiveStudentByEmail } from "@/lib/student-directory";
import {
  clearRecoveryState, getRecoveryRequest, grantRecoverySession, hasRecoverySession,
  recoveryConfigured, recoveryOtpSettings, rememberRecoveryRequest
} from "@/lib/password-recovery";
import {
  authProofCookieOptions, hasStudentRequestProof, isPasswordRole,
  studentRequestCookie, studentRequestProof, studentSessionCookie, studentSessionProof
} from "@/lib/auth-method";
import { getPasswordRecoveryRedirect, safeInternalPath } from "@/lib/site-url";
import {
  redirectPathForRole,
  validateRequesterEmail
} from "@/lib/student-registration";
import type { UserRole } from "@/lib/types";

const studentLoginGenericError = "We could not send a verification code for this email.";
const studentOtpError = "The verification code is invalid or expired.";
const studentOtpRateLimitMessage =
  "A verification code was recently requested. Use the latest code in your inbox or wait 60 seconds before requesting another one.";

function studentLoginUrl(params: Record<string, string>) {
  const search = new URLSearchParams(params);
  return `/login?${search.toString()}`;
}

function safeNextPath(value: FormDataEntryValue | string | null) {
  return safeInternalPath(typeof value === "string" ? value : null);
}

function passwordRecoveryUrl(params: Record<string, string>) {
  const search = new URLSearchParams(params);
  return `/forgot-password?${search.toString()}`;
}

function updatePasswordUrl(params: Record<string, string>) {
  const search = new URLSearchParams(params);
  return `/update-password?${search.toString()}`;
}

export async function loginAction(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const next = safeNextPath(formData.get("next"));
  const fail = (error: string) => redirect(`/login?${new URLSearchParams({
    tab: "staff", error, ...(email ? { staffEmail: email } : {}), ...(next ? { next } : {})
  })}`);
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return fail("Sign-in is unavailable.");
  }

  if (!email || !password) {
    return fail("Email and password are required.");
  }

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data.user) {
    return fail("Invalid email or password.");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", data.user.id)
    .maybeSingle();
  const role = profile?.role as UserRole | undefined;

  if (!profile || !role || profile.is_active === false) {
    await supabase.auth.signOut({ scope: "local" });
    redirect("/unauthorized");
  }

  if (role === "student") {
    await supabase.auth.signOut({ scope: "local" });
    redirect(
      studentLoginUrl({
        studentEmail: email,
        studentError: "Requesters sign in with an email verification code.",
        ...(next ? { next } : {})
      })
    );
  }

  if (!isPasswordRole(role)) {
    await supabase.auth.signOut({ scope: "local" });
    redirect("/unauthorized");
  }
  await clearRecoveryState();
  redirect(next || redirectPathForRole(role));
}

export async function logoutAction() {
  await clearRecoveryState();
  const store = await cookies();
  store.delete(studentSessionCookie);
  store.delete(studentRequestCookie);
  const supabase = await createSupabaseServerClient();

  if (supabase) {
    await supabase.auth.signOut();
  }

  redirect("/login");
}

export async function requestPasswordResetAction(formData: FormData) {
  const emailResult = validateRequesterEmail(formData.get("email"));

  if (!emailResult.ok) {
    redirect(passwordRecoveryUrl({ resetError: "invalid_email" }));
  }

  const supabase = await createSupabaseServerClient();

  if (!supabase || !recoveryConfigured()) {
    redirect(passwordRecoveryUrl({ resetError: "unavailable" }));
  }

  let resetError: { status?: number; code?: string } | null = null;
  try {
    const requestHeaders = await headers();
    const redirectTo = getPasswordRecoveryRedirect(requestHeaders.get("origin"));
    const { error } = await supabase.auth.resetPasswordForEmail(emailResult.email, { redirectTo });
    resetError = error;
  } catch {
    resetError = { code: "recovery_request_failed" };
  }

  if (resetError) {
    console.error("Password recovery email request failed", {
      status: resetError.status,
      code: resetError.code
    });
    const rateLimited = resetError.status === 429 || resetError.code === "over_email_send_rate_limit";
    redirect(passwordRecoveryUrl({ resetError: rateLimited ? "rate_limited" : "unavailable" }));
  }

  if (!await rememberRecoveryRequest(emailResult.email)) {
    redirect(passwordRecoveryUrl({ resetError: "unavailable" }));
  }
  redirect(passwordRecoveryUrl({ resetSent: "1" }));
}

export async function verifyRecoveryCodeAction(formData: FormData) {
  const email = validateRequesterEmail(formData.get("email"));
  const token = String(formData.get("token") ?? "").trim();
  const settings = recoveryOtpSettings();
  const request = await getRecoveryRequest();
  if (!request) redirect(passwordRecoveryUrl({ resetError: "code_expired" }));
  if (!email.ok || email.email !== request.email || !settings || token.length !== settings.length || !/^\d+$/.test(token)) {
    redirect(passwordRecoveryUrl({ resetError: "code_invalid" }));
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase || !recoveryConfigured()) redirect(passwordRecoveryUrl({ resetError: "unavailable" }));
  const { data, error } = await supabase.auth.verifyOtp({ email: email.email, token, type: "recovery" });
  if (error) {
    const reason = error.status === 429 ? "verify_limited"
      : error.code === "otp_expired" ? "code_unusable"
      : error.status && error.status >= 500 ? "unavailable" : "code_invalid";
    redirect(passwordRecoveryUrl({ resetError: reason }));
  }

  const outcome = data.session ? await grantRecoverySession(supabase, data.session.access_token, email.email) : "denied";
  if (outcome !== "granted") {
    if (data.session) await supabase.auth.signOut({ scope: "local" });
    await clearRecoveryState();
    (await cookies()).delete(studentSessionCookie);
    redirect(passwordRecoveryUrl({ resetError: outcome === "student" ? "student_otp" : "code_invalid" }));
  }
  redirect("/update-password");
}

export async function updatePasswordAction(formData: FormData) {
  const password = String(formData.get("password") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");

  if (password.length < 8) {
    redirect(updatePasswordUrl({ error: "Password must be at least 8 characters." }));
  }

  if (password !== confirmPassword) {
    redirect(updatePasswordUrl({ error: "Passwords do not match." }));
  }

  const supabase = await createSupabaseServerClient();

  if (!supabase || !await hasRecoverySession(supabase)) {
    redirect("/update-password");
  }

  const { error } = await supabase.auth.updateUser({ password });

  if (error) {
    if (error.code === "same_password") {
      redirect(updatePasswordUrl({ error: "Choose a new password that is different from your current password." }));
    }
    console.error("Password update failed", {
      status: error.status,
      code: error.code
    });
    redirect(updatePasswordUrl({ error: "Password could not be updated. Request a new reset link and try again." }));
  }

  await clearRecoveryState();
  await supabase.auth.signOut();
  redirect("/login?passwordUpdated=1");
}

export async function sendStudentLoginCodeAction(formData: FormData) {
  const emailResult = validateRequesterEmail(formData.get("email"));
  const next = safeNextPath(formData.get("next"));

  if (!emailResult.ok) {
    redirect(studentLoginUrl({ studentError: emailResult.error, ...(next ? { next } : {}) }));
  }

  const student = await findActiveStudentByEmail(emailResult.email);

  const otpSettings = recoveryOtpSettings();
  const proof = otpSettings && studentRequestProof(emailResult.email, Date.now() + otpSettings.expiry * 1000);
  const supabase = await createSupabaseServerClient();

  if (!supabase || !proof || !otpSettings) {
    redirect(studentLoginUrl({ studentEmail: emailResult.email, studentError: "Supabase is not configured.", ...(next ? { next } : {}) }));
  }

  const displayName = student ? `${student.firstName} ${student.lastName}`.trim() : emailResult.email.split("@")[0];
  const { error } = await supabase.auth.signInWithOtp({
    email: emailResult.email,
    options: {
      shouldCreateUser: true,
      data: {
        display_name: displayName
      }
    }
  });

  if (error) {
    if (error.status === 429) {
      redirect(
        studentLoginUrl({
          studentEmail: emailResult.email,
          codeSent: "1",
          studentError: studentOtpRateLimitMessage,
          ...(next ? { next } : {})
        })
      );
    }

    console.error("Student OTP send failed", {
      status: error.status,
      code: error.code
    });
    redirect(studentLoginUrl({ studentEmail: emailResult.email, studentError: studentLoginGenericError, ...(next ? { next } : {}) }));
  }

  (await cookies()).set(studentRequestCookie, proof, authProofCookieOptions(otpSettings.expiry));
  redirect(studentLoginUrl({ studentEmail: emailResult.email, codeSent: "1", ...(next ? { next } : {}) }));
}

export async function verifyStudentLoginCodeAction(formData: FormData) {
  const emailResult = validateRequesterEmail(formData.get("email"));
  const token = String(formData.get("token") ?? "").trim();
  const next = safeNextPath(formData.get("next"));

  if (!emailResult.ok) {
    redirect(studentLoginUrl({ studentError: emailResult.error, ...(next ? { next } : {}) }));
  }

  if (!/^\d{6}$/.test(token)) {
    redirect(studentLoginUrl({ studentEmail: emailResult.email, codeSent: "1", studentError: studentOtpError, ...(next ? { next } : {}) }));
  }

  const store = await cookies();
  if (!hasStudentRequestProof(emailResult.email, store.get(studentRequestCookie)?.value)) {
    redirect(studentLoginUrl({ studentEmail: emailResult.email, studentError: "Request a new verification code in this browser.", ...(next ? { next } : {}) }));
  }

  const student = await findActiveStudentByEmail(emailResult.email);

  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    redirect(studentLoginUrl({ studentEmail: emailResult.email, codeSent: "1", studentError: "Supabase is not configured.", ...(next ? { next } : {}) }));
  }

  const { data, error } = await supabase.auth.verifyOtp({
    email: emailResult.email,
    token,
    type: "email"
  });

  if (error || !data.user || data.user.email?.toLowerCase() !== emailResult.email) {
    await supabase.auth.signOut({ scope: "local" });
    redirect(studentLoginUrl({ studentEmail: emailResult.email, codeSent: "1", studentError: studentOtpError, ...(next ? { next } : {}) }));
  }

  const admin = createSupabaseAdminClient();

  if (!admin) {
    await supabase.auth.signOut({ scope: "local" });
    redirect(studentLoginUrl({ studentEmail: emailResult.email, codeSent: "1", studentError: "Requester sign-in is not configured.", ...(next ? { next } : {}) }));
  }

  const { data: existingProfile, error: profileLookupError } = await admin
    .from("profiles")
    .select("role, display_name, is_active")
    .eq("id", data.user.id)
    .maybeSingle();
  if (profileLookupError || existingProfile?.is_active === false) {
    await supabase.auth.signOut({ scope: "local" });
    redirect(studentLoginUrl({ studentEmail: emailResult.email, codeSent: "1", studentError: studentOtpError, ...(next ? { next } : {}) }));
  }
  const displayName = student
    ? `${student.firstName} ${student.lastName}`.trim()
    : String(existingProfile?.display_name ?? data.user.user_metadata?.display_name ?? emailResult.email.split("@")[0]);
  if (existingProfile && existingProfile.role !== "student") {
    await supabase.auth.signOut({ scope: "local" });
    store.delete(studentRequestCookie);
    redirect(studentLoginUrl({ studentError: "This account cannot sign in with a verification code. Registered staff and faculty can use Staff / Faculty sign-in.", ...(next ? { next } : {}) }));
  }
  const proof = data.session && studentSessionProof(data.session.access_token, data.user.id);
  if (!proof) {
    await supabase.auth.signOut({ scope: "local" });
    redirect(studentLoginUrl({ studentError: studentOtpError, ...(next ? { next } : {}) }));
  }
  const { error: profileError } = await admin.from("profiles").upsert(
    {
      id: data.user.id,
      email: emailResult.email,
      display_name: displayName
    },
    { onConflict: "id" }
  );

  if (profileError) {
    await supabase.auth.signOut({ scope: "local" });
    redirect(studentLoginUrl({ studentEmail: emailResult.email, codeSent: "1", studentError: studentOtpError, ...(next ? { next } : {}) }));
  }

  await clearRecoveryState();
  store.delete(studentRequestCookie);
  store.set(studentSessionCookie, proof, authProofCookieOptions(400 * 24 * 60 * 60));
  redirect(next || redirectPathForRole("student"));
}
