import Link from "next/link";
import { requestPasswordResetAction } from "@/app/actions/auth";
import { ResetSubmitButton } from "./reset-submit-button";

const resetErrors: Record<string, string> = {
  invalid_email: "Enter a valid email address.",
  rate_limited: "Too many password reset requests. Please wait a few minutes before trying again.",
  unavailable: "We could not send the password reset request. Please try again later or contact the system administrator."
};

export default async function ForgotPasswordPage({
  searchParams
}: {
  searchParams: Promise<{ resetSent?: string; resetError?: string }>;
}) {
  const { resetSent, resetError } = await searchParams;

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <section className="w-full max-w-md rounded border border-slate-200 bg-white p-6 shadow-panel">
        <p className="text-sm font-semibold text-ise-maroon">ISE Project Approval</p>
        <h1 className="mt-2 text-2xl font-semibold text-slate-950">Reset your password</h1>
        <p className="mt-2 text-sm text-slate-600">Password recovery is for staff, approvers, and admins. Students sign in with an email verification code.</p>
        {resetError ? (
          <p role="alert" className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {Object.hasOwn(resetErrors, resetError) ? resetErrors[resetError] : resetErrors.unavailable}
          </p>
        ) : resetSent === "1" ? (
          <p className="mt-4 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
            If an eligible account exists for this email, check your inbox and junk folder for a password reset link.
          </p>
        ) : null}
        <form action={requestPasswordResetAction} className="mt-5 space-y-4">
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Email</span>
            <input
              name="email"
              type="email"
              autoComplete="email"
              required
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2"
            />
          </label>
          <ResetSubmitButton />
        </form>
        <Link href="/login" className="mt-5 inline-flex text-sm font-semibold text-ise-maroon hover:underline">
          Back to Sign in
        </Link>
      </section>
    </main>
  );
}
