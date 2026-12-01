# ISE Sign Stabilization and Authentication Investigation

Date: 1 December 2026, Asia/Bangkok.

The stabilization branch captures the existing application and focused security fixes without deploying, merging into main, applying migrations, sending recovery emails, or modifying production records. Authentication email delivery remains unresolved. A reproducible source baseline is not a complete security or UAT sign-off.

## Git Baseline

- Branch: `release/ise-sign-stabilization`.
- Starting local and remote main: `fdc96fb76922354937392de7cbe590ffc226d21d`.
- Hygiene commit: `ef0248bc97920d2b2fea59e27928c1b71ea5a33f`.
- Reviewed application baseline: `8250675f12ee4468888a1c1fee45ccd53db0791c`.
- Windows checkout test portability: `c6580e7d91cbf8ddbf5f5ed4a8624cbd3593ff74`.
- The evidence/documentation commit is the final branch tip; obtain its exact hash with `git rev-parse HEAD` or the completion report.
- Main is not merged or rewritten. Push and clean-checkout outcomes are recorded in the verification section after completion.

The first commit removes 2,181 previously tracked npm-cache files and three OneDrive conflict copies from the index only. All local files remain on disk. The application commit contains both deletion of root `middleware.ts` and addition of `src/proxy.ts`.

## Included and Excluded Files

Included: the existing modified application source, security helpers, role guards, upload authorization, auth recovery code, tests, configuration/lockfile, existing advisor/deadline work, migrations 016/017, isolated SQL test, verification tools and reviewed documentation. No new business feature was introduced in this stabilization pass.

The detailed path manifest is [stabilization-release-manifest-2026-12-01.json](stabilization-release-manifest-2026-12-01.json).

Excluded from release tracking, retained locally:

- `.npm-cache/**` and `presentation-build/**`.
- `.codex/presentation-build/**` and `docs/ISE_Sign_System_Presentation.pptx`.
- `package-DESKTOP-LS4UT3U.json`, `package-lock-DESKTOP-LS4UT3U.json`, `eslint.config-DESKTOP-LS4UT3U.mjs`.
- `.env`, `.env.*` except the placeholder `.env.example`, `supabase/.temp/**`, `.next`, `node_modules` and build/test caches.

The historical 27 November HTML report is included as dated evidence, not a current release guarantee.

## Verification

| Check | Result |
| --- | --- |
| Working-tree typecheck | Passed |
| Working-tree lint | Passed |
| Automated tests | 279 passed across 29 files |
| Initial dependency audit | One newly published critical cross-spawn advisory |
| Dependency fix | Compatible cross-spawn update to 7.1.2; no framework force-upgrade |
| Post-fix dependency audit | Passed, zero reported vulnerabilities |
| Pre-stage secret scan | 2,335 existing tracked files inspected; no findings |
| Release worktree and staged scans | No findings in scanned files |
| Clean checkout install and checks | npm ci, typecheck, lint and 279 tests passed |
| Clean checkout production build | Passed without local secrets |
| Isolated PostgreSQL checks | 29 passed; no live database credentials used |

The custom secret scanner checks configured sensitive values and common private-key, GitHub token, Supabase secret, AWS key and JWT formats. It does not certify full-history scanning or exhaustive secret detection. Findings contain paths/rule names, never matched values. The npm cache was scanned before untracking it.

The clean checkout is isolated at `C:/Users/admin/AppData/Local/Temp/ise-sign-m1-20261201`. It has no `.env.local`, reused `node_modules`, tracked npm cache or presentation artifacts. Node.js is 24.11.1. Clean-install checks must use the committed lockfile, not a copy of the original dependency directory.

The first clean run exposed two source-string tests that assumed LF while Windows checked out CRLF. Normalizing only their input text fixed portability without changing SQL, assertions or security rules. The clean rerun passed all 279 tests. npm ci emitted non-blocking deprecation/install-script-policy warnings; no script-trust approval was changed. A build without Supabase configuration proves compilation, not configured production authentication or email delivery.

No live-writing approval, security or password-recovery script was executed in this pass. These scripts now require both `--allow-test-writes` and `ISE_WRITE_TEST_HOST` matching an explicitly selected disposable UAT project. Unit tests exercise the guard without network access. The earlier 37 live security checks and email/password fixtures in the 27 November report are historical results, not new checks against production.

## Database and Migration Status

The [local migration manifest](stabilization-migration-manifest-2026-12-01.json) records all 17 local filenames and SHA-256 hashes normalized to LF. Migrations 001-015 match the starting commit; 016/017 were existing untracked user work and are now version-controlled without editing their SQL.

| Scope | Evidence and limitation |
| --- | --- |
| Local 001-015 | Unchanged from the base commit |
| Local 016/017 | Preserved and committed; not executed in this pass |
| Remote migration history | `supabase migration list --linked` failed with 403 insufficient privileges while initializing the login role |
| Remote API schema | Expected requester/advisor/deadline/closure/version fields present |
| RPC discovery | Seven expected RPC paths present, including workflow save, cancel, test cleanup, close and deadline functions |
| Deployed RPC bodies, triggers, FK and policy definitions | Unavailable through authorized APIs; not certified by API path discovery |
| Storage | `project-documents` exists, private, 52,428,800-byte limit |

The [sanitized read-only snapshot](stabilization-supabase-readonly-2026-12-01.json) was taken at 13:32:52 Bangkok time. Auth health and public settings returned 200; email auth is enabled. Service-role access is not evidence that authenticated-user RLS behaves correctly.

There is no verified missing field in the inspected subset. Exact local-versus-remote migration equivalence remains blocked. Do not infer that 016/017 are pending or reapply any migration from this limitation. The owner can run [stabilization-readonly-inspection.sql](stabilization-readonly-inspection.sql), which uses a read-only transaction, to supply the missing history, function, constraint, trigger and policy evidence.

## Security Changes Completed

1. Preserved the paired middleware-to-proxy change and server-side page/action checks; inactive profiles are rejected.
2. Fixed same-origin redirect validation for backslash/control-character normalization and reused it on login. This closes a confirmed open-redirect path in the local callback/login implementation.
3. Made OTP profile mapping fail closed on lookup errors or inactive accounts. Identity upserts no longer include role or activation fields, preventing accidental authorization-field overwrite/reactivation.
4. Restricted recovery callback forwarding at root/login to GET, preventing a 307 from forwarding a Server Action POST into a GET-only handler.
5. Preserved Supabase cookie updates on private API 401 responses.
6. Added action-level approval-role checks before opening or deciding an assignment, including when a Server Action is invoked through a public path. A demoted student cannot use stale assignment authority through these actions.
7. Retained signed upload authorization, exact path/user/project checks, replay/ownership rejection and cleanup protections already present in the working tree. Concurrent finalize/cleanup remains a separate database coordination concern below.
8. Fixed the critical cross-spawn advisory [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m).

No protections, RLS rules, append-only triggers or constraints were removed to pass tests.

## Authentication Investigation

### ISS01 Email Delivery

The inspected admin profile exists and is active, with a matching Auth user. The latest recovery timestamp remains **27 November 2026 at 13:05:56 Bangkok time**, not a new December test. No recovery request was sent during this pass.

The application distinguishes invalid input, rate limit and provider/network errors from a no-error result. Its inbox notice is conditional. Neither that notice nor the recovery timestamp proves SMTP delivery or mailbox receipt.

Built-in Auth provider versus custom SMTP is **unknown**. The public Auth settings endpoint exposes email enablement, not the SMTP provider or credentials. No Management access token or direct database credentials are configured for this inspection; linked CLI database access returned 403. No Auth-log trace, rejection, suppression, bounce, rate-limit or mailbox-delivery evidence was available to correlate with that request.

Application notification SMTP is configured locally, but it is separate from Supabase Auth email configuration. It cannot establish which system sent, rejected or suppressed recovery mail. No SMTP configuration, credentials, provider or email template was changed.

### ISS02 Recovery Destination

The reported original destination was `http://localhost:3001/dashboard`. The callback previously relied only on `next=/update-password`; it now also recognizes recovery intent retained by the installed Supabase Auth PKCE implementation. A code arriving at root/login is forwarded to the callback on GET. Tests cover missing/replaced next values, invalid codes and safe redirect destinations.

The configured canonical local site is a loopback address whose configured port does not match 3001. The recovery helper already uses the actual request origin for local loopback requests; production retains its configured canonical origin. Remote Site URL, Redirect URLs and the actual recovery email template still require owner inspection. A rejected redirect or a template dropping the callback is a hypothesis, not an established cause of the original URL chain.

The actual new-email click-to-reset flow remains unverified. PKCE should be initiated and completed in the same browser and hostname. Do not circulate full recovery links or copy links from automated test profiles into a user's browser.

Auth warnings `invalid_credentials` and `same_password` concern sign-in/password update, not proof of a failed recovery send. Historical negative tests against disposable users can also produce those warnings; correlate actor and time.

## Remaining Blockers and Proposed Fixes

| Priority | Finding | Proposed next action |
| --- | --- | --- |
| High | Recovery delivery root cause unknown | Obtain Auth/provider/mailbox evidence before selecting a fix; do not change SMTP speculatively |
| High | Remote migration history and deployed policies/functions not inspected | Owner supplies read-only inspection output or properly scoped access; compare before any new migration |
| High | Local 017 allows a draft with a user-supplied non-null submitted_at to skip its initial-submission cutoff branch | Validate/stamp first submission at the database boundary in a future reviewed migration; test direct API writes on isolated UAT |
| High | Summary report replacement inserts active=true before deactivating the old version, conflicting with the existing one-active-version index | Implement transactional version replacement with rollback semantics and a second-upload regression test; retain the constraint |
| High | Local document-version UPDATE policy is broader than immutable closure evidence requires | Inspect deployed policies, then protect referenced version path/hash/metadata and retain a trusted closure hash snapshot in a future reviewed migration |
| High | Direct REST approval permissions may retain stale-assignment authority after demotion | App actions are now guarded; inspect and harden database role/activation policies without weakening assignment checks |
| Medium | Cleanup and finalization checks are not one atomic reservation/state transition | Introduce persisted mutually exclusive finalizing/cleanup states after schema review; test concurrency on isolated UAT |
| Medium | Version/completed/summary uploads still accept large files through Server Actions; no TUS path | Complete direct/resumable upload architecture, trusted hash processing and size/load tests before large-file UAT |
| Policy | Generic requester OTP can preserve privileged roles; recovery accepts a verified normal session | Owner confirms OTP/password-only/MFA and recovery eligibility policy before implementation changes |

Database findings above are based on checked-in SQL and application logic, not a successful exploit against the live project. The isolated deadline harness omits some original document constraints/RLS and is not a substitute for a full-schema security test. No migration was edited, created to bypass an unknown remote history, or applied.

## Owner Actions

1. Sign in to the linked Supabase project using an account permitted to read Auth configuration/logs and inspect SQL metadata. The current CLI identity was denied linked database inspection. Do not send keys, passwords or access tokens in chat.
2. In SQL Editor, run `docs/stabilization-readonly-inspection.sql` after replacing `OWNER_EMAIL_HERE` locally. Supply migration versions/names and relevant function/policy/constraint definitions; do not run migration or repair commands.
3. In Logs, select Auth and locate `/recover` around **2026-11-27 06:05:56 UTC** (13:05:56 Bangkok). Capture method/path/status, safe error code, timestamp and request ID if available. Check the log time-range/retention; absence outside retention proves nothing.
4. Open Authentication, Email/SMTP Settings and record whether the built-in service or custom SMTP is selected. Provide only the provider type and sanitized delivery/error evidence. Do not toggle settings, reveal credentials or switch provider yet.
5. Inspect Authentication URL Configuration. Compare Site URL and allowed Redirect URLs with the intended UAT hostname and port, including the `/auth/callback?next=/update-password` flow. Local wildcard allowances must not become broad production wildcard allowances. Record any proposed changes for approval first.
6. Inspect the Reset Password email template and any Send Email hook. Record whether it uses the configured recovery confirmation/callback flow, without copying a live token or recovery URL. Do not replace the template until the current path is understood.
7. Correlate the SMTP provider's delivered/deferred/rejected/bounce/suppression event with the request and obtain the university mail trace/quarantine result. A provider acceptance does not prove inbox delivery.
8. Confirm the privileged-role OTP and recovery eligibility policy, and designate a disposable UAT Supabase project for write/security tests. Do not point live verification at production.
9. After evidence review and explicit authorization, execute one controlled recovery request in the user's own browser on the intended hostname. Record request time and provider trace, then verify that the email reaches Set a new password and that a different password saves and signs out. Avoid repeated requests and automatic retries.

The exact Dashboard labels may vary; use the Email/SMTP, URL Configuration, Templates/Hooks and Auth Logs sections for the linked project. App admin role does not grant Supabase platform administration rights.

## Recommendation

**No-Go for M2 implementation sign-off or declaring a secure UAT baseline complete.** Continue read-only M2 investigation and isolated application tests. Owner access/evidence is required before choosing delivery/configuration fixes, and the high-priority database findings require separate reviewed fixes and isolated tests before data-writing UAT sign-off.

This is not a recommendation to deploy, merge, apply migrations or change the email provider. None of those actions is authorized by the existence of this branch.

## References

- [27 November system report](ISE_Sign_System_Status_Report_2026-11-27.html).
- [Supabase Auth SMTP](https://supabase.com/docs/guides/auth/auth-smtp).
- [Supabase redirect configuration](https://supabase.com/docs/guides/auth/redirect-urls).
- [Supabase undelivered Auth email troubleshooting](https://supabase.com/kb/troubleshooting/not-receiving-auth-emails-from-the-supabase-project-OFSNzw).
- [Next.js Server Action limits](https://nextjs.org/docs/app/api-reference/config/next-config-js/serverActions).
