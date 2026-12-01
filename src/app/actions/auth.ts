"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { findActiveStudentByEmail } from "@/lib/student-directory";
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
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    redirect("/login?error=Supabase%20is%20not%20configured");
  }

  if (!email || !password) {
    redirect("/login?error=Email%20and%20password%20are%20required");
  }

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data.user) {
    if (error?.message.toLowerCase().includes("confirm")) {
      redirect(`/verify-email?email=${encodeURIComponent(email)}`);
    }

    redirect("/login?error=Invalid%20email%20or%20password");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", data.user.id)
    .maybeSingle();
  const role = profile?.role as UserRole | undefined;

  if (!profile || !role || profile.is_active === false) {
    await supabase.auth.signOut();
    redirect("/unauthorized");
  }

  if (role === "student") {
    await supabase.auth.signOut();
    redirect(
      studentLoginUrl({
        studentEmail: email,
        studentError: "Requesters sign in with an email verification code."
      })
    );
  }

  redirect(next || redirectPathForRole(role));
}

export async function logoutAction() {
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

  if (!supabase) {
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

  redirect(passwordRecoveryUrl({ resetSent: "1" }));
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

  if (!supabase) {
    redirect(updatePasswordUrl({ error: "This password reset link is invalid or has expired." }));
  }

  const {
    data: { user },
    error: userError
  } = await supabase.auth.getUser();

  if (userError || !user) {
    redirect(updatePasswordUrl({ error: "This password reset link is invalid or has expired." }));
  }

  const { error } = await supabase.auth.updateUser({ password });

  if (error) {
    if (error.code === "same_password") {
      redirect(updatePasswordUrl({ error: "Choose a new password that is different from your current password." }));
    }
    console.error("Password update failed", {
      status: error.status,
      code: error.code,
      message: error.message
    });
    redirect(updatePasswordUrl({ error: "Password could not be updated. Request a new reset link and try again." }));
  }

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

  const supabase = await createSupabaseServerClient();

  if (!supabase) {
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
      code: error.code,
      message: error.message
    });
    redirect(studentLoginUrl({ studentEmail: emailResult.email, studentError: studentLoginGenericError, ...(next ? { next } : {}) }));
  }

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
    await supabase.auth.signOut();
    redirect(studentLoginUrl({ studentEmail: emailResult.email, codeSent: "1", studentError: studentOtpError, ...(next ? { next } : {}) }));
  }

  const admin = createSupabaseAdminClient();

  if (!admin) {
    await supabase.auth.signOut();
    redirect(studentLoginUrl({ studentEmail: emailResult.email, codeSent: "1", studentError: "Requester sign-in is not configured.", ...(next ? { next } : {}) }));
  }

  const { data: existingProfile, error: profileLookupError } = await admin
    .from("profiles")
    .select("role, display_name, is_active")
    .eq("id", data.user.id)
    .maybeSingle();
  if (profileLookupError || existingProfile?.is_active === false) {
    await supabase.auth.signOut();
    redirect(studentLoginUrl({ studentEmail: emailResult.email, codeSent: "1", studentError: studentOtpError, ...(next ? { next } : {}) }));
  }
  const displayName = student
    ? `${student.firstName} ${student.lastName}`.trim()
    : String(existingProfile?.display_name ?? data.user.user_metadata?.display_name ?? emailResult.email.split("@")[0]);
  const role = (existingProfile?.role as UserRole | undefined) ?? "student";
  const { error: profileError } = await admin.from("profiles").upsert(
    {
      id: data.user.id,
      email: emailResult.email,
      display_name: displayName
    },
    { onConflict: "id" }
  );

  if (profileError) {
    await supabase.auth.signOut();
    redirect(studentLoginUrl({ studentEmail: emailResult.email, codeSent: "1", studentError: studentOtpError, ...(next ? { next } : {}) }));
  }

  redirect(next || redirectPathForRole(role));
}
