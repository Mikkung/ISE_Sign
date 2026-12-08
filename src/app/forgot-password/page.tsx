import Link from "@/components/ui/navigation-link";
import { requestPasswordResetAction, verifyRecoveryCodeAction } from "@/app/actions/auth";
import { PendingButton } from "@/components/ui/pending-button";
import { getRecoveryRequest, recoveryOtpSettings } from "@/lib/password-recovery";
import { ResetSubmitButton } from "./reset-submit-button";

const resetErrors: Record<string, string> = {
  student_otp: "No password required. Student accounts use email verification codes to sign in.",
  code_invalid: "That code could not be verified. Check the email address and enter the latest recovery code.",
  code_expired: "Your recovery request has expired or is no longer active in this browser. Request a new code.",
  code_unusable: "That code is invalid, expired, or already used. Check for a newer code or request a new one.",
  verify_limited: "Too many verification attempts. Wait before trying again.",
  invalid_email: "Enter a valid email address.",
  rate_limited: "Too many password reset requests. Please wait a few minutes before trying again.",
  link_unusable: "This password reset link may have already been used or has expired. If you changed your password, sign in with the new one.",
  link_expired: "This password reset link has expired. Request a new link below.",
  link_unverified: "This password reset link could not be verified. Request a new link below.",
  browser_session: "The browser could not verify this reset request. Use the latest link in the browser where you requested it, or request a new link below.",
  unavailable: "We could not send the password reset request. Please try again later or contact the system administrator."
};

export default async function ForgotPasswordPage({
  searchParams
}: {
  searchParams: Promise<{ resetSent?: string; resetError?: string }>;
}) {
  const [{ resetSent, resetError }, request] = await Promise.all([searchParams, getRecoveryRequest()]);
  const settings = recoveryOtpSettings();

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <section className="w-full max-w-md rounded border border-slate-200 bg-white p-6 shadow-panel">
        <p className="text-sm font-semibold text-ise-maroon">ISE Project Approval</p>
        <h1 className="mt-2 text-2xl font-semibold text-slate-950">Reset your password</h1>
        <p className="mt-2 text-sm text-slate-600">Password recovery is for password-enabled accounts. Students sign in with an email verification code.</p>
        {resetError ? (
          <p role="alert" className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {Object.hasOwn(resetErrors, resetError) ? resetErrors[resetError] : resetErrors.unavailable}
          </p>
        ) : resetSent === "1" ? (
          <p role="status" className="mt-4 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
            If an eligible account exists for this email, check your inbox and junk folder. Enter the latest recovery code below. If the email contains a reset link, open it in this browser.
          </p>
        ) : null}
        {resetError === "student_otp" ? (
          <Link href="/login?tab=student" className="mt-5 inline-flex rounded bg-ise-maroon px-4 py-2 text-sm font-semibold text-white hover:bg-ise-maroonDark">
            Continue to Student Sign In
          </Link>
        ) : (
          <>
            <form action={requestPasswordResetAction} className="mt-5 space-y-4">
              <label className="block">
                <span className="text-sm font-medium text-slate-700">Email</span>
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  defaultValue={request?.email}
                  required
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
                />
              </label>
              <ResetSubmitButton />
            </form>
            {request && settings && (
              <form action={verifyRecoveryCodeAction} className="mt-5 space-y-4 border-t border-slate-200 pt-5">
                <input type="hidden" name="email" value={request.email} />
                <label className="block">
                  <span className="text-sm font-medium text-slate-700">Recovery code</span>
                  <input
                    name="token"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern={`[0-9]{${settings.length}}`}
                    maxLength={settings.length}
                    minLength={settings.length}
                    required
                    className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
                  />
                </label>
                <PendingButton pendingLabel="Verifying recovery code…" className="w-full rounded bg-ise-maroon px-4 py-2 text-sm font-semibold text-white hover:bg-ise-maroonDark">
                  Verify recovery code
                </PendingButton>
              </form>
            )}
          <Link href="/login?tab=student" className="mt-5 inline-flex text-sm font-semibold text-ise-maroon hover:underline">
            Continue to Student Sign In
          </Link>
        </>
        )}
      </section>
    </main>
  );
}
