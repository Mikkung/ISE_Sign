import Link from "@/components/ui/navigation-link";
import { PendingButton } from "@/components/ui/pending-button";
import { redirect } from "next/navigation";
import { loginAction, sendStudentLoginCodeAction, verifyStudentLoginCodeAction } from "@/app/actions/auth";
import { PasswordInput } from "./password-input";
import { StudentCodeSubmitButton } from "./student-code-submit-button";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { redirectPathForRole } from "@/lib/student-registration";
import { safeInternalPath } from "@/lib/site-url";
import { FeedbackNotice } from "@/components/ui/feedback-notice";

const inputClass = "mt-1 w-full rounded border border-slate-300 px-3 py-2";
const submitClass = "w-full rounded bg-ise-maroon px-4 py-2 text-sm font-semibold text-white hover:bg-ise-maroonDark";
const textLinkClass = "inline-flex text-sm font-semibold text-ise-maroon hover:underline";

type LoginSearch = {
  tab?: string;
  error?: string;
  studentError?: string;
  studentEmail?: string;
  staffEmail?: string;
  codeSent?: string;
  next?: string;
  passwordUpdated?: string;
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<LoginSearch> }) {
  const { tab, error, studentError, studentEmail, staffEmail, codeSent, next, passwordUpdated } = await searchParams;
  const safeNext = safeInternalPath(next);
  const mode = tab === "staff" || (tab !== "student" &&
    (error || passwordUpdated === "1" || /^\/(admin|staff|approvals)(?:\/|\?|$)/.test(safeNext))) ? "staff" : "student";
  const sent = codeSent === "1" && Boolean(studentEmail);
  const supabase = await createSupabaseServerClient({ requireAuthMethod: true });
  const { data: { user } } = supabase ? await supabase.auth.getUser() : { data: { user: null } };

  if (user && supabase) {
    const { data: profile } = await supabase.from("profiles").select("role, is_active").eq("id", user.id).maybeSingle();
    if (!profile || profile.is_active === false) redirect("/unauthorized");
    redirect(safeNext || redirectPathForRole(profile.role));
  }

  function loginHref(target: "student" | "staff", preserve = true) {
    const params = new URLSearchParams({ tab: target });
    if (safeNext) params.set("next", safeNext);
    if (preserve) {
      for (const [key, value] of Object.entries({ error, studentError, studentEmail, staffEmail, codeSent, passwordUpdated })) {
        if (value) params.set(key, value);
      }
    }
    return `/login?${params}`;
  }

  const returnField = safeNext ? <input type="hidden" name="next" value={safeNext} /> : null;
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
      <section className="w-full max-w-md space-y-5 rounded border border-slate-200 bg-white p-5 shadow-panel sm:p-7">
        <div>
          <p className="text-sm font-semibold text-ise-maroon">ISE Project Approval</p>
          <h1 className="mt-2 text-2xl font-semibold text-slate-950">Sign In</h1>
        </div>
        <nav aria-label="Sign-in method" className="grid grid-cols-2 gap-1 rounded border border-slate-200 bg-slate-50 p-1">
          {([["student", "Student / Requester"], ["staff", "Staff / Faculty"]] as const).map(([value, label]) => (
            <Link key={value} href={loginHref(value)} aria-current={mode === value ? "page" : undefined}
              className={`flex items-center justify-center rounded px-2 py-2 text-center text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ise-maroon ${mode === value ? "bg-ise-maroon text-white" : "text-slate-700 hover:bg-white hover:text-ise-maroon"}`}>
              {label}
            </Link>
          ))}
        </nav>

        {mode === "student" ? (
          <section aria-label="Student and requester sign in" className="space-y-4">
            <p className="text-sm text-slate-600">Sign in using a one-time verification code. No password required.</p>
            {studentError && <FeedbackNotice tone="error">{studentError}</FeedbackNotice>}
            {sent && !studentError && (
              <FeedbackNotice tone="success">If this email can sign in, check your inbox and junk folder for a six-digit code.</FeedbackNotice>
            )}
            {sent ? (
              <>
                <p className="break-words text-sm text-slate-600">Email <span className="font-semibold text-slate-900">{studentEmail}</span></p>
                <form action={verifyStudentLoginCodeAction} className="space-y-4">
                  <input type="hidden" name="email" value={studentEmail} />
                  {returnField}
                  <label className="block">
                    <span className="text-sm font-medium text-slate-700">Verification code</span>
                    <input name="token" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required className={inputClass} />
                  </label>
                  <PendingButton pendingLabel="Verifying code…" className={submitClass}>Verify and Sign In</PendingButton>
                </form>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Link href={loginHref("student", false)} className={textLinkClass}>Change email</Link>
                  <form action={sendStudentLoginCodeAction}>
                    <input type="hidden" name="email" value={studentEmail} />
                    {returnField}
                    <StudentCodeSubmitButton resend />
                  </form>
                </div>
              </>
            ) : (
              <form action={sendStudentLoginCodeAction} className="space-y-4">
                {returnField}
                <label className="block">
                  <span className="text-sm font-medium text-slate-700">Email address</span>
                  <input name="email" type="email" autoComplete="email" defaultValue={studentEmail} required className={inputClass} />
                </label>
                <StudentCodeSubmitButton />
              </form>
            )}
          </section>
        ) : (
          <section aria-label="Staff and faculty sign in" className="space-y-4">
            <p className="text-sm text-slate-600">Sign in with the email and password for your registered staff, faculty, approver, or administrator account.</p>
            {passwordUpdated === "1" && <FeedbackNotice tone="success">Password updated successfully. Sign in with your new password.</FeedbackNotice>}
            {error && <FeedbackNotice tone="error">{error}</FeedbackNotice>}
            <form action={loginAction} className="space-y-4">
              {returnField}
              <label className="block">
                <span className="text-sm font-medium text-slate-700">Email address</span>
                <input name="email" type="email" autoComplete="username" defaultValue={staffEmail} required className={inputClass} />
              </label>
              <PasswordInput />
              <PendingButton pendingLabel="Signing in…" className={submitClass}>Sign In</PendingButton>
            </form>
            <Link href="/forgot-password" className={textLinkClass}>Forgot password?</Link>
          </section>
        )}
      </section>
    </main>
  );
}
