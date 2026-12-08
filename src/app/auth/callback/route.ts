import { NextResponse } from "next/server";
import { getLegacyRecoveryRequest, grantRecoverySession } from "@/lib/password-recovery";
import { safeInternalPath } from "@/lib/site-url";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isConfirmedStudentUser, redirectPathForRole } from "@/lib/student-registration";
import type { UserRole } from "@/lib/types";

function redirectTo(path: string) {
  // Keep the browser on the origin that received the PKCE session cookie.
  return new NextResponse(null, { status: 307, headers: { Location: path } });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = safeInternalPath(url.searchParams.get("next")) || "/dashboard";
  const recovery = next === "/update-password";
  const failure = "/login?error=This%20sign-in%20link%20could%20not%20be%20verified.";
  const resetFailure = (reason: string) => redirectTo(`/forgot-password?resetError=${reason}`);
  const supabase = await createSupabaseServerClient();

  if (!supabase) return recovery ? resetFailure("unavailable") : redirectTo(failure);
  if (!code) return recovery ? resetFailure("link_unusable") : redirectTo(failure);

  const requestProof = await getLegacyRecoveryRequest();
  if (recovery && !requestProof) return resetFailure("browser_session");

  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    if (!recovery) return redirectTo(failure);
    if (error.name === "AuthPKCECodeVerifierMissingError" || error.code === "bad_code_verifier") {
      return resetFailure("browser_session");
    }
    if (error.code === "flow_state_expired") return resetFailure("link_expired");
    if (error.code === "otp_expired" || error.code === "flow_state_not_found" || error.code === "invalid_grant") {
      return resetFailure("link_unusable");
    }
    return resetFailure("link_unverified");
  }

  // A redirect path alone does not prove a recovery exchange.
  const isRecovery = data && "redirectType" in data && data.redirectType === "recovery";
  if (recovery || isRecovery) {
    if (!isRecovery || !requestProof || !data.session ||
        await grantRecoverySession(supabase, data.session.access_token, requestProof.email) !== "granted") {
      await supabase.auth.signOut({ scope: "local" });
      return resetFailure("browser_session");
    }
    return redirectTo("/update-password");
  }

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return redirectTo("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", user.id)
    .maybeSingle();
  const role = profile?.role as UserRole | undefined;

  if (!profile || !role || profile.is_active === false) {
    await supabase.auth.signOut();
    return redirectTo("/unauthorized");
  }

  if (
    role === "student" &&
    !isConfirmedStudentUser({
      email: user.email,
      emailConfirmedAt: user.email_confirmed_at,
      profile: { role, isActive: profile?.is_active }
    })
  ) {
    await supabase.auth.signOut();
    return redirectTo(`/login?studentEmail=${encodeURIComponent(user.email ?? "")}&studentError=${encodeURIComponent(
      "Requesters sign in with an email verification code."
    )}`);
  }

  return redirectTo(next || redirectPathForRole(role));
}
