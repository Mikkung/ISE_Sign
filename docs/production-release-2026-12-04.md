# ISE Sign Production Release Preparation

4 December 2026, Asia/Bangkok. **No-Go for production cutover until the database and deployment gates below are closed.** Local preparation and Git synchronization are not production sign-off.

## Current Evidence

- Starting branch/HEAD: `feature/staff-managed-project-intake`, `257310f8051f0bb4b2b420a6710fd8e5f2bd2342`, matching the freshly fetched origin branch. There were no later commits or untracked source files at the start of this review.
- The only pre-existing worktree change was generated `next-env.d.ts`: two imports pointing to `.next/dev/types` instead of `.next/types`. It was preserved byte-for-byte across the build and excluded from commits. Consequently a final `M next-env.d.ts` is intentional, not an unpushed release change.
- New verified fix: `35fb7c8060777920f34a06db9794706651dc875c` changes only the `ws` lockfile entry from 8.21.1 to 8.23.1. `package.json`, authentication source and all migration SQL remain unchanged. The dependency is dev-only through jsdom; initial audit found one high advisory, and both full and production-only audits now report zero. See the [upstream advisory](https://github.com/websockets/ws/security/advisories/GHSA-37g9-w4hg-h9qr).
- New handoff files are this plan and the [sanitized December 4 read-only snapshot](release-supabase-readonly-2026-12-04.json). Historical December 1 reports remain historical; they are not overwritten as current evidence.

| Branch at initial remote inspection | Commit | Relationship |
| --- | --- | --- |
| `main` | `fdc96fb76922354937392de7cbe590ffc226d21d` | Baseline production candidate, not proof of Vercel's current production branch |
| `release/ise-sign-stabilization` | `cae16b7dc56679e63f2f710572757abf563f16c3` | 4 commits ahead of main, 0 behind |
| `feature/staff-managed-project-intake` | `257310f8051f0bb4b2b420a6710fd8e5f2bd2342` | 7 ahead of stabilization and 11 ahead of main, 0 behind either |

The security and handoff commits extend only the feature branch. No merge into main or stabilization is part of this work. Source/config/schema differences from main span 92 files when generated cache removals and documentation are excluded; do not mistake the much larger cache-cleanup diff for thousands of application changes.

## Vercel Configuration

GitHub reports a successful **Vercel** status for `257310f`, linked to the `sc-ise / ise-sign` project. This establishes a Vercel integration result for that historical commit, **not** its environment, current production branch, deployment promotion, or current auto-deployment settings.

There is no tracked `vercel.json`, local `.vercel/project.json`, GitHub Actions workflow, process `VERCEL_TOKEN`, or CLI auth file at the inspected standard Windows locations. The Vercel connection is not available to this session; its deployment dashboard was not readable through the available web tool. **Production branch, automatic deployment and automatic production-domain assignment remain unverified.** The owner's later reply allows production for this push, but permission does not establish those settings or waive the DB blockers. No direct deploy, promote, rollback, domain or configuration action is included in Git synchronization.

Owner verification, read-only:

1. Open Vercel team `sc-ise`, project `ise-sign`; verify its connected repository is `Mikkung/ISE_Sign` and inspect Settings -> Git.
2. In Settings -> Environments -> Production -> Branch Tracking, record the exact production branch. Do not assume `main` from the repository default. See [Vercel Git deployment documentation](https://vercel.com/docs/git#production-branch).
3. Inspect Settings -> Build and Deployment -> Ignored Build Step, Git integration status, branch/environment overrides, and automatic production-domain assignment. Record enabled/disabled and the rule, without exposing environment values. No repository override is present; that does not prove automatic deployment is disabled. [Build controls](https://vercel.com/docs/builds/configure-a-build#ignored-build-step), [Git deployment controls](https://vercel.com/docs/project-configuration/git-configuration).
4. Inspect the current Production deployment: environment, source branch, SHA, deployment ID, ready state and assigned production domain. A green GitHub check alone is insufficient.
5. Before the later release window, have the deployment owner hold automatic promotion/build triggers as necessary so pushing or merging cannot race the DB changes. Any setting change is a separate owner action, not performed here. Do not rely on `[skip ci]` to suppress Vercel without a verified project rule.

## Fresh Database Assessment

The December 4 snapshot at **02:07:24 UTC / 09:07:24 Bangkok** shows Auth health/settings and REST schema HTTP 200; private `project-documents` bucket exists with 52,428,800-byte limit. Baseline fields/RPCs inspected are present. All four inspected intake columns and seven proposed intake/upload RPC paths remain absent from the exposed API.

`supabase migration list --linked` still fails initializing the login role with **HTTP 403 insufficient platform privileges**. Exposed API metadata is not complete migration-history, deployed-function, grant, trigger, RLS or Storage-policy verification. The local application's `public.profiles.role = admin` does not grant Supabase platform access. No remote migration or data mutation was attempted.

### Migration Review

| File and order | Dependency and change | Compatibility/release consequence |
| --- | --- | --- |
| `018_student_project_intake.sql` | Verified 001-017 baseline; adds intake columns/index, replaces project-access/management helpers, adds current-role/timestamp guards, intake transition RPC and atomic decision audit | Existing rows/drafts remain legacy; new authenticated student inserts are officer-managed. Inactive/stale-role mutations and premature certificates are intentionally denied. Old app writers cannot safely continue during cutover. |
| `019_intake_workflow_control.sql` | Requires 018 columns/helpers and the 014-derived saver; introduces one private shared saver, legacy wrapper, officer saver and explicit activation | Preserves the original public saver signature, step IDs and legacy behavior. Only new intake configuration requires the assigned active officer; saves do not activate. Internal execute grants are revoked. |
| `020_document_integrity_and_upload_reservations.sql` | Requires prior project/workflow/closure/signature schema, 018 cohort rules, private Storage metadata and table trigger privileges | Adds reservations, trusted registration, atomic signing-pair switching, nullable provenance, immutable registered objects and closure evidence. Existing report snapshots are not backfilled; the new FK is `NOT VALID` for historical rows. Old path formats/active-version replacement and some old cleanup operations are deliberately incompatible. |

Each file has its own `BEGIN`/`COMMIT`; this is not one all-or-nothing transaction across all three. They are **not idempotent replay scripts**. A failure in 019 or 020 can leave earlier files committed. Inspect history and actual definitions before retrying. Do not edit/reapply previously applied migrations, disable safeupdate/RLS/append-only guards, or run migration repair to hide a mismatch.

Fresh isolated verification applied unmodified 001-020 to disposable PostgreSQL 17.12: **17 intake stages / 414 assertions** and **209 document checks** passed, including upgrade preservation and real lock races. All owned test clusters were stopped and removed. This uses a documented SQL Auth/Storage scaffold, not hosted Auth/Storage HTTP or the remote safeupdate/managed-schema permission environment. A real Supabase staging rehearsal remains required.

### Application Before Database

**Unsafe.** Current source queries `projects.intake_model` and other 018 fields, calls `intake_project_transition`, `save_intake_workflow` and `activate_intake_workflow`, and unconditionally uses 020 reservation RPCs in new-project preparation/finalization/cleanup. Replacement uses `register_project_document_version`; intake signing uses `set_project_signed_document_active`.

Without these objects, Project Intake returns unavailable/error states, project creation cannot reserve/finalize, project edits/submission/configuration can fail on missing columns/functions, and replacement/signing can fail. A successful Next build does not execute those authenticated operations. Some read-only pages may still render, which is not compatibility proof.

**Database first while the old app remains writable is also unsafe.** Migration 018 changes new student classification and mutation guards; 020 rejects old `completed-vN`/`summary-report-vN` formats and protects existing objects. Plan a controlled maintenance window, not an assumed zero-downtime mixed-version rollout. Block application write paths, old tabs/Server Actions, direct client writes and all background writers throughout the window; pause reminders/uploads and verify in-flight operations are drained. Use an owner-approved maintenance mechanism, not weakened authorization or a changed Auth configuration.

## Exact Supabase Owner Actions

1. Sign in to the correct Supabase organization/project as an existing platform owner/administrator. Inspect Organization -> Team/Members and project-scoped membership for the CLI account. The 403 indicates platform access is insufficient; do not change application roles or service keys as a substitute. [Platform access control](https://supabase.com/docs/guides/platform/access-control).
2. Safest unblock: the owner runs [intake-readonly-inspection.sql](intake-readonly-inspection.sql) in SQL Editor and returns sanitized results. It reads `supabase_migrations.schema_migrations`, actual function definitions/owners/grants/search paths, RLS/table grants, policies, constraints/indexes, triggers, extensions and bucket metadata inside a read-only transaction. No business RPCs are executed. If it errors, end the transaction and report the failing statement; do not bypass protections.
3. Compare every remote 001-017 entry and actual schema with the local manifest. Identify partial/manual/drifted 018-020 objects too. Missing API paths do not authorize reapplication. Record current Postgres version, safeupdate installation and whether the migration actor can create the required trigger on managed `storage.objects`.
4. If CLI access is preferred, the owner authenticates the CLI under their own authorized account locally, verifies the linked project reference against Dashboard, then runs `npx supabase migration list --linked`. Any new membership/access grant is owner-approved and least-privilege; do not grant organization Owner merely for convenience. Do not paste PATs, connection passwords or full database URLs into chat or Git.
5. If 403 persists, supply the read-only SQL output through the approved channel or provision an authorized direct read-only DB inspection connection locally. Service-role REST access cannot inspect the full PostgreSQL catalogs. No remote migration repair, reset, schema push or password reset is a diagnostic step.
6. Record approvals for the release window, backup/restore rehearsal, Supabase staging tests, writer freeze, migration execution and production smoke-test identities. Today's work authorizes none of those production writes.

## Controlled Release Sequence

The following is an **owner-executed future runbook**, not actions already performed.

1. **Freeze the candidate.** Select the verified feature SHA, review a PR without merging yet, and record checks, lockfile and migration hashes. Confirm Vercel's real production branch/current deployment and environment mapping. No preview may use the production DB for write tests. Confirm production environment variable presence and correct server-only key scope without printing values; canonical site/recovery callback must refer to the existing production HTTPS domain.
2. **Rehearse on real Supabase staging.** Use schema-equivalent isolated data, private buckets and eligible student/officer/other-admin/approver identities. Apply only missing reviewed migrations in order; exercise actual Auth/Storage HTTP, upload/finalize, signing, permissions and failure/retry paths. Native/mocked tests are supporting evidence, not a substitute. Record sign-off for the known large-file and post-activation-revision limits below.
3. **Prepare a consistent backup and restore target.** Record the latest verified DB backup/PITR capability, retention, restoration procedure, RPO/RTO, operator and encrypted off-site export as required by the actual plan. Include application data, Auth identity relationships, grants, policies, functions, migration history and role requirements. Test restoration in isolation. Back up actual bytes from both private `project-documents` and `user-signatures` separately, preserving paths and a protected size/hash inventory; verify sampled downloads/hashes and object counts. Database backups contain Storage metadata, **not Storage object bytes**. Keep exports, manifests containing filenames/user data, secrets and live links outside Git. [Supabase backup scope](https://supabase.com/docs/guides/platform/backups).
4. **Enter maintenance.** Block mutating traffic, drain in-flight uploads/approvals, pause reminders and all other writers, and take the final aligned DB/Storage checkpoint. Record current production deployment and a known schema-compatible recovery artifact. Ensure old sessions cannot resume writes before the cutover completes.
5. **Verify migration plan, then apply only with separate authorization.** Owner runs `npx supabase migration list --linked` and `npx supabase db push --linked --dry-run`; the pending set must be exactly the reviewed missing files, normally 018, 019, 020. Stop for any unexpected older/missing/extra or manually applied entry. Only after approval run `npx supabase db push --linked`, with no `--include-all`, reset or repair. Never rerun an already-applied file. [CLI migration reference](https://supabase.com/docs/reference/cli/supabase-db-push).
6. **Verify each committed stage.** Confirm remote history, columns/functions/grants, table/bucket protections, one-active-version index, trigger/constraint definitions and no unintended cohort conversion. A fresh read-only snapshot must expose the required objects. Verify new FK/history semantics rather than blindly validating historical orphan rows. On any mismatch keep maintenance in place and investigate before continuing.
7. **Deploy the exact tested application.** After schema sign-off, owner authorizes the merge/promotion/deployment path for the actual production branch; do not deploy main's old source by assumption. Ensure its build SHA and environment are correct, production domains are assigned only intentionally, and there is no mixed old/new writer window. No merge or direct deployment is performed by this preparation task.
8. **Run the production smoke tests below under explicit write authorization.** Start with read-only routes and permission checks, then the approved test account/case. Inspect actual DB audit/notification/certificate rows where tests create them. No live-writing scripts or repeated recovery emails without the agreed test window.
9. **Reopen gradually.** Restore ordinary traffic/jobs only after pass evidence, then monitor Auth errors, missing-RPC/column errors, Storage failures, stuck reservations, decision reconciliation and reminder behavior. Record final deployment SHA/ID, migration versions, smoke outcomes and owner acceptance.

## Rollback and Forward Recovery

- **Before DB changes:** cancel the candidate; leave the known current deployment and data intact.
- **Migration failure:** keep writers frozen. Each file is transactional, but earlier files may already be committed. Inspect both history and catalogs; never blindly rerun or repair. Correct the failed/unapplied candidate through review and rehearsal, or prepare a new additive forward migration when a prior file was applied.
- **After 018-020:** prefer an additive forward fix or a known deployment compatible with all three. A Vercel rollback restores application code, not Supabase schema or Storage bytes. Old main/stabilization application writers are not certified compatible with this schema; do not use a one-click old-code rollback as a complete recovery plan.
- **After new intake/evidence writes:** never drop cohort/provenance columns, delete history, relax guards or rewrite signed records to make an old app work. Keep the affected operation closed and reconcile using approved evidence-preserving procedures. A fully aligned DB plus Storage restore is a last-resort owner decision with explicit data-loss/RPO approval, not automatic rollback.
- Failed finalizing/cleaning reservations are not automatically stolen. Already recorded or uncertain approvals retain their documents and report reconciliation; an error must not be treated as a confirmed rollback or permission to submit another decision.

## Production Smoke Tests

| Area | Required pass evidence |
| --- | --- |
| Routing/auth | Production root/login, unauthenticated direct URL protection, role navigation/logout and active-account checks; no token-bearing URL captured in screenshots/logs |
| Private documents | Authorized view/download works; unrelated, inactive and demoted users are denied; correct version/hash; neither private bucket is public |
| Student intake | Approved test student creates draft, uploads real file, submits into unassigned pool; no auto-created active workflow/certificate/approver notification from advisor selection |
| Officers | Two approved admins preview and race claim; only one wins. Nonowner cannot review/configure. Reasoned release/reassignment is audited; owner persists across revision/resubmission |
| Review/workflow | Revision and new version return to same owner; initial pass is not final completion; template/custom draft preserves IDs and certification requirements; explicit activation validates snapshot and notifies only actionable assignees once |
| Approval/evidence | Own current actionable assignment only; review/sign actual PDF/hash; ordered all/any/minimum progression; inspect actual action, audit, notification and certificate records. Case ownership alone grants no approval authority |
| Closure/legacy | Existing legacy projects/certificates remain accessible. Completed project report replacement remains one-active; failed replacement retains old active; both closure confirmations/deadline rules and immutable post-closure evidence work |
| Jobs/recovery | Resume reminders only after approved test; no duplicate email/job spam. Verify owner handling of a stuck upload/recorded-decision follow-up error rather than unsafe cleanup |

Smoke tests that mutate data require separately authorized accounts and records. This preparation did not execute them against production. Keep test evidence under retention rules; immutable closed evidence cannot be casually bulk-deleted afterward.

## Password Recovery Status and Test

Owner-reported update: an email was received from a request initiated at `localhost:3000`; its link went to the production Vercel domain, and Supabase URL Configuration was inspected to allow production URLs only. The owner accepts that local limitation. **No localhost redirect, SMTP, template, provider or authentication-code change is required or made for this purpose.** Delivery is observed for that owner test; the complete production reset flow is not yet signed off.

For one separately authorized production test, the owner uses a consenting eligible test account and the **same production browser/origin** throughout: open production `/forgot-password`, request once, correlate sanitized `/recover` status/time with mail receipt, open the fresh link, confirm `/auth/callback` reaches `/update-password` rather than only `/dashboard`, choose a different password, confirm sign-out, then sign in with the new password. PKCE state created on localhost is not a production-origin session; a localhost-to-production redirect is not proof that production-origin recovery is broken or complete. Do not reuse that cross-origin test as the production acceptance test. See the [PKCE storage/exchange contract](https://supabase.com/docs/guides/auth/sessions/pkce-flow). Expired/reused-link and same-password failures must have clear errors. No OTP, verifier, token, password, cookie or full recovery link belongs in the evidence.

## Validation and Remaining Gates

| December 4 check | Result |
| --- | --- |
| Typecheck / lint / production build after ws patch | Passed |
| Automated tests | 377 tests, 37 files passed |
| Full dependency audit | Initially 1 high dev-tooling issue; ws patched to 8.23.1; now 0 |
| Production-only dependency audit | 0 |
| Worktree and staged secret scanning | No findings |
| Isolated full-schema intake / document suites | 414 assertions / 209 checks passed; no remote writes |
| Clean checkout install/build/test | `npm ci`, typecheck, lint, 377 tests and production build passed at `35fb7c8`, without `.env.local`; tracked checkout clean |
| Remote history/catalog security verification | Blocked by platform 403; owner-run SQL required |
| Current Vercel production branch / auto deployment | Unverified; owner dashboard or connected read access required |
| Full production recovery / real Supabase browser UAT | Not executed; required owner acceptance |

**No-Go remains** until remote history/schema/grants are verified, the actual deployment configuration and maintenance control are confirmed, backup/restore and staging are signed off, and production smoke/recovery acceptance has an approved plan. Local tests and permission to push do not close those gates.

Clean verification directory: `%TEMP%/ise-release-clean-20261204`, created with `git clone --no-hardlinks`. Installation added 541 packages and reported zero vulnerabilities. It emitted the existing `whatwg-encoding` deprecation and `unrs-resolver` install-script coverage warnings; no install-script permission or security setting was changed. The handoff commit after `35fb7c8` adds only this report and sanitized read-only evidence, not application/build inputs. Push targets only `feature/staff-managed-project-intake`; any Vercel automatic build/environment must be checked separately, and is not represented as a verified production deployment.

Additional scoped limits from M2 still require explicit acceptance or follow-up: large replacement/completed/report uploads still traverse Server Actions and need direct/resumable conversion for the advertised large-file range; post-activation intake revision/reconfiguration remains locked pending policy; persisted modes reuse ordered steps and parallel eligible members, not a separate within-step sequential-person dispatcher; immutable closed evidence changes old cleanup behavior. No unsupported large-payload, recovery or workflow capability is represented as production-verified.
