# M2 Local Intake Implementation Report

1 December 2026, Asia/Bangkok. No deployment, remote migration application, production mutations, recovery emails, or Auth/SMTP configuration changes were performed.

## Recommendation

**Go for local code review and isolated integration UAT. No-Go for linked-project data-writing UAT or production deployment.** Proposed migrations 018-020 are local only. Remote equivalence, actual Auth delivery, full browser/Auth/Storage integration and the policy decisions below remain gates.

## Branch and Checkpoints

Branch: `feature/staff-managed-project-intake`, created from verified stabilization `cae16b7dc56679e63f2f710572757abf563f16c3`. Main is not merged or modified.

| Checkpoint | Commit | Included work | Evidence / remaining risk |
| --- | --- | --- | --- |
| A | `017e288` | Architecture, transition/permission/legacy matrices | [Implementation plan](intake-implementation-plan.md) |
| C/D/E database | `7db4991` | New migrations 018 and 019: intake cohort, ownership/review/timestamps/current roles, shared saver and atomic activation | Full-schema intake suite: 17 stages, 414 assertions after the follow-up fix; remote definitions unverified |
| G database | `497d141` | New migration 020, disposable PostgreSQL runner and document verification | 209 document checks and 23 infrastructure checks; Storage HTTP/content is not simulated by SQL metadata |
| B/C/D application | `43d68db` | Intake routes/components/actions, requester restrictions, legacy entry-point guards, atomic replacement/signing activation and reservation integration; focused unit/component tests | No live-writing browser UAT |
| E/G failure paths | `67aa985` | Preserve recorded/uncertain approval evidence; immutable certificate INSERT with confirmed-race handling; transactional decision audit; exclude generated fixtures from lint/typecheck | Seven full-action failure-injection cases added in the next checkpoint |
| F evidence | `35c24c7` | Native/browser runners, sanitized receipts and failure-injection tests | 377 tests in 37 files; 414 intake assertions; browser fixture is not full E2E |
| G handoff | Documentation commit after `35c24c7` | Read-only remote snapshot/inspector, owner pack, catalog SQL, diagrams and this report | Exact final commits are available with `git log cae16b7..HEAD`; documentation changes do not authorize remote application |

Source changes are limited to `src/app/actions/{projects,intake}.ts`, intake routes/components, project detail/edit/documents/workflow and staff-review routing, shell navigation, data/types/editability/workflow helpers and their tests. New SQL files are `018_student_project_intake.sql`, `019_intake_workflow_control.sql`, and `020_document_integrity_and_upload_reservations.sql`. Existing migrations **001-017 are unchanged**.

Included verification/docs: `scripts/isolated-postgres.mjs`, `scripts/verify-intake-db.mjs`, `scripts/verify-document-integrity.mjs`, `scripts/verify-intake-ui.mjs`, the extended read-only inspector and `docs/intake-*` evidence. ESLint/TypeScript now exclude generated presentation fixtures; source/security checks are not disabled. Generated browser bundles/screenshots stay under ignored `presentation-build/intake-uat/`; existing presentations, caches, conflict copies, `.env.local`, dependencies and `.next` remain excluded and are not deleted. No credentials are staged. The [release manifest](intake-release-manifest.json) lists the exact included files and checkpoint hashes.

## Implemented Process

New student draft -> submission RPC -> unassigned pool -> atomic active-admin claim -> initial review -> revision/reject/pass -> officer-owned workflow draft -> explicit activation -> existing ordered approval/signing/progression/certificate engine -> separate project closure.

- `/admin/intake`: seven views, real query counts, title/code/requester/type/date/owner/status filters and pagination.
- `/admin/intake/[projectId]`: supporting-document preview before claim, ownership/review details, reasoned claim/release/reassign/review controls and audit history.
- `/projects/[projectId]/workflow`: assigned active officer editor after passed review; requester/other-admin read-only progress. Templates require explicit roles and retain certification requirements.
- Students cannot configure new workflows through the legacy action, RPC or direct workflow writes. Selecting an advisor does not create assignments. Initial pass/save does not activate assignments, notify approvers or issue certificates.
- Case owner persists through revision/resubmission, approval and closure. Another active admin can explicitly reassign with a reason, including after activation, without resetting evidence. Release is pre-activation only and not allowed during pending requester revision. Disabled/demoted owners remain recorded until reasoned reassignment.
- First submission time is database-controlled. Deadline-only management by authorized admin/related staff remains compatible with 017; mixed ownership/status writes are rejected.
- Review records the exact current supporting-document snapshot. Activation checks it again, validates current roles/active assignees, locks the project and inserts actionable notifications atomically with dedupe keys. A repeated activation adds no duplicate notifications/history.

See the [before/after diagrams](intake-workflow-diagrams.html) and [transition, permission and legacy matrices](intake-implementation-plan.md). Existing drafts and all other existing states remain `legacy`; new nonstudent projects retain their existing process. No historical workflow IDs, approvals, signed artifacts or certificates are rewritten.

## Database and Document Security

- SQL derives intake actors from authenticated identity and current active profiles, not payload actor fields or JWT role metadata. Internal saver/helpers are not executable by authenticated clients; narrow storage operations are service-only.
- Current-role restrictions close stale assignment self-open/approval access. Moving an intake workflow row into a legacy project cannot escape guards. Case ownership is not independent approval or certificate authority.
- Immutable document metadata/path/hash and registered Storage objects are protected. Closure snapshots include the report hash and prevent later evidence changes. Existing closure rows are not backfilled or changed.
- Replacement uses a locked compare-and-swap RPC and preserves the old active version on failure; the one-active index remains. New completed/summary paths follow the version-scoped format; historical paths remain unchanged.
- Trusted server code computes SHA-256 from uploaded bytes. New intake registration requires the service boundary plus current actor, purpose, project state, path, size/MIME and storage metadata validation. Signing verifies the source hash, records server-derived provenance and switches/restores the signing pair atomically.
- Prepared uploads use one-shot reservation states, ownership/path manifests and exclusive finalize/cleanup claims. Cleanup cannot delete registered/saved or actively finalizing files. Failed cleanups and crashed finalizers require reconciliation rather than unsafe automatic lease stealing.
- In-app notification records mean generation/availability, not confirmed email delivery. Isolated suites send no notifications to real services.

## Verification

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run test` | 377 passed, 37 files |
| `npm run build` | Passed, including both intake routes |
| Native PostgreSQL intake | 17/17 stages, 414 assertions |
| Native PostgreSQL document integrity | 209 checks |
| Native PostgreSQL infrastructure | 23 checks |
| Browser component fixture | 16 interaction checks, 8 desktop/mobile screenshots, zero external requests/page errors |
| Secret scan, worktree and each staged checkpoint | No findings |
| `npm audit` and production-only audit | Zero reported vulnerabilities |
| Independent clean checkout | `npm ci`, typecheck, lint, all 377 tests and production build passed without `.env.local`; tracked worktree clean |

[Native evidence and migration hashes](intake-native-test-evidence.json) include 10 pre-018 historical states, actual created/inspected SQL records, stable IDs/history and independent-backend lock races for claim, activation, document replacement and finalize/cleanup. The test suite found and drove fixes for table-specific trigger fields, demoted self-open, premature certification, row relocation and deadline compatibility. Atomic approval audit creation/rollback is verified. Seven mocked full-action tests verify retained signed evidence after assignment/certificate/stamp follow-up failures or unavailable outcome reads; they are not deployed RLS proof.

Reproduce native tests after installing the documented, pinned PostgreSQL/pg tooling in an owned TEMP directory:

```powershell
node scripts/isolated-postgres.mjs --tooling-root=<TEMP-tooling-directory> --require-through=20 --self-test
node scripts/verify-intake-db.mjs --tooling-root=<TEMP-tooling-directory>
node scripts/verify-document-integrity.mjs --tooling-root=<TEMP-tooling-directory>
node scripts/verify-intake-ui.mjs
```

The runner applies all unmodified public migrations 001-020 to disposable PostgreSQL 17.12 with documented Auth/Storage SQL infrastructure scaffolding. It does not certify actual Supabase Auth/Storage HTTP, installed remote extensions (including safeupdate), production grants or deployed RLS. All owned native clusters/processes were removed/stopped. Browser fixture actions are deliberately stubbed; they are not proof of authenticated Server Action/Storage end-to-end behavior. Existing PDF, completion-rule and reminder tests remain regression coverage, not newly executed live email/certificate flows.

Clean checkout: `%TEMP%/ise-intake-clean-20261201-1530`, independently cloned with `--no-hardlinks`, verified at `35c24c7`. No environment file or workspace dependency directory was copied. `npm ci` installed 541 packages and reported zero vulnerabilities; it emitted a deprecation warning for `whatwg-encoding` and an install-script coverage warning for `unrs-resolver`, without a failed command or security-setting change. The final handoff commit changes only reports/read-only inspection tooling, not the application/build inputs. Local preview: `http://127.0.0.1:3010/login` returned 200; no sign-in was performed. Intake is unavailable against the current remote schema until a separately authorized isolated environment is provisioned.

## Read-Only Remote and Authentication Evidence

Fresh [read-only snapshot](intake-supabase-readonly-2026-12-01.json), 1 December 2026 08:09:09 UTC / 15:09:09 Bangkok:

- Auth health/settings and REST schema return 200; email Auth enabled; private `project-documents` bucket exists with 52,428,800-byte limit.
- Inspected baseline columns/RPC paths exist. Proposed intake columns and seven intake/upload RPC paths are absent from the exposed schema. This is not a complete migration-history or function-body comparison.
- `supabase migration list --linked` again fails during login-role initialization with **403 insufficient platform privileges**. Exact remote 001-017 history, function bodies, constraints, triggers, grants and RLS/Storage policies remain unverified. No migration apply/repair was attempted.
- Local canonical origin is loopback but not port 3001. The sanitized result identifies a mismatch to investigate, not proof of the email-delivery root cause. No origin/configuration was changed.
- Auth email provider, delivery/bounce/suppression/rate-limit evidence, remote redirects/template/hook configuration remain unavailable. Application notification SMTP is separate from Auth SMTP.
- Latest known recovery timestamp remains **27 November 2026 13:05:56 Bangkok**; it is not a new attempt or delivery confirmation. Earlier 400 invalid-credentials and 422 same-password errors do not establish why `/recover` mail was not delivered. No additional recovery email was sent.

## Remaining Work and Policies

1. Review exact remote history/definitions and reconcile assumptions before separately authorizing any migration. A fresh isolated Supabase UAT project with Auth/Storage HTTP is required for full data-writing browser UAT; do not point the new feature at production as a test.
2. Replacement, completed-document and activity-summary uploads still use file-bearing Server Actions. Their atomic persistence is fixed, but direct/resumable/TUS conversion and Vercel large-payload verification are an explicit next milestone. No body limit was raised to disguise this gap.
3. The reused engine orders steps and makes eligible members of its active step actionable subject to all/any/minimum rules. Persisted sequential/parallel mode does not implement a separate within-step per-person sequential dispatcher. Model strict person-by-person ordering as distinct steps; do not claim a new dispatcher was built.
4. Post-activation workflow reconfiguration/revision restart stays locked for new intake until an explicit evidence-preservation policy exists. A later revision request does not silently reset completed approvals or signed artifacts.
5. Exceptional signing failures can leave retained inactive artifacts or need officer reconciliation if restoration eligibility was revoked. A trusted read checks whether decision evidence already committed before rollback; recorded/unknown outcomes retain documents and clearly report reconciliation. Certificate errors are no longer ignored and existing immutable certificates are not upserted. Existing approval progression still spans multiple application/database operations; a complete distributed failure/retry redesign is not claimed.
6. Crashed finalizing/cleaning reservations are not automatically stolen. Delayed signed-token uploads can require an authorized scoped orphan sweep after token expiry. Define retention/reconciliation operations before production.
7. Immutable closed evidence intentionally prevents old bulk test cleanup from deleting closed evidence. Use disposable UAT environments; do not disable append-only protections for cleanup. Define lawful retention/exception policy separately.
8. Privileged OTP/password-only/MFA and recovery-session eligibility remain owner decisions, unchanged here. Actual reset-email delivery/root cause and recovery end-to-end sign-off remain open.

## Owner Actions and Browser UAT

Follow the [exact owner action pack](intake-owner-action-pack.md) and the [additional intake catalog inspection](intake-readonly-inspection.sql) for read-only Dashboard/SQL evidence and a separately approved, single controlled recovery test. They cover migration history, deployed definitions/policies, `/recover` logs, actual Auth sender/provider, delivery tracing, Site/Redirect URLs, templates/hooks and hostname/port consistency. Do not share secrets or full recovery links.

After a separately approved isolated Supabase environment is provisioned, test:

1. Student: save draft, upload real file, submit; verify unassigned state/no active approver assignments or notifications; try direct workflow access and writes and timestamp tampering.
2. Two officers in separate browsers: preview private documents, race claim; only one owner wins. Nonowner can view but not review/configure; release/reassign needs a reason and history.
3. Owner: request revision; student uploads new version and resubmits to same owner; pass review without certificate; save custom/template workflow and verify no activation/approver notification until explicit start.
4. Approvers: confirm only own current actionable assignments, review actual version/hash, sign, advance all/any/minimum ordered steps, verify actual audit/notification/certificate rows and private signed documents.
5. Unauthorized/inactive/demoted account: test direct URLs and REST/RPC mutations, not just menus. Reassign a disabled owner's case without losing evidence.
6. Requester: after completed approval, upload/replace summary, close with both confirmations within deadline; attempt evidence modification and concurrent replacement. Test legacy in-progress/completed examples and reminders without sending real mail.
7. Record actual IDs/outcomes in the isolated environment. These browser/UAT scenarios are prepared, not claimed as completed live flows.
