# Intake Owner Action Pack

Original Track A checkpoint: 1 December 2026, Asia/Bangkok. The original investigation was documentation/read-only only; later local implementation is recorded in the dated addendum below. Historical statements are not claims about the current worktree.

**Blocked for remote equivalence, Auth delivery/root-cause confirmation, and secure data-writing UAT sign-off.** Local evidence supports planning, not deployment certification. This pack authorizes no login attempts, email, configuration changes, database writes, migrations, deployment, or commits. App admin privileges are not Supabase platform privileges.

## Implementation Addendum: 1 December 2026

Fresh sanitized evidence: [intake read-only snapshot](intake-supabase-readonly-2026-12-01.json), captured **2026-12-01 08:09:09 UTC / 15:09:09 Bangkok**. This supersedes the older snapshot only for the API metadata it inspects. Main reports that the read-only linked migration-list attempt returned **403 again**; Track A did not retry authentication or independently execute that command.

- The inspected proposed project columns `intake_model`, `initial_review_status`, `case_claimed_at`, `workflow_activated_at` are **absent** from the exposed remote schema. The proposed RPC paths `intake_project_transition`, `save_intake_workflow`, `activate_intake_workflow`, `reserve_project_upload`, `claim_project_upload`, `complete_project_upload`, `register_project_document_version` are also **absent**. This is an inspected subset, not a complete remote schema dump or proof of exact migration history.
- Existing inspected requester/advisor/deadline/closure fields and seven existing RPC paths are present. Auth email is enabled; the documents bucket remains private. Deployed RPC bodies, RLS definitions and migration equivalence remain unverified. Built-in versus custom Auth SMTP, URL/template/hook configuration and delivery logs remain unknown.
- Local implementation now includes the admin intake workspace, initial review and ownership actions, officer workflow draft/save/explicit activation, requester integration and document hardening. Missing remote columns/RPCs must produce a clear unavailable-environment state, never synthetic data or a claim of deployment readiness. UI mocks and local/isolated checks do not certify deployed RLS or full end-to-end behavior.
- The latest known recovery timestamp remains **27 November 2026 13:05:56 Bangkok**, historical request metadata, **not delivery proof**. The fresh snapshot does not establish a new recovery attempt or successful mail delivery. Privileged OTP, MFA and recovery eligibility policy remain unchanged.

| Local proposed migration | Current local responsibility; not remotely applied by this work |
| --- | --- |
| [018_student_project_intake.sql](../supabase/migrations/018_student_project_intake.sql) | New-student cohort enforcement, persistent owner, atomic claim/review/release/reassign, trusted first-submission timestamp/cutoff guards and stale-role/current-approval-actor boundaries. Legacy rows, including drafts, stay legacy; nonstudent behavior remains legacy. |
| [019_intake_workflow_control.sql](../supabase/migrations/019_intake_workflow_control.sql) | Shared workflow persistence, assigned-officer draft configuration after passed review, separate explicit atomic activation and actionable-notification boundary. Draft saves do not activate or notify approvers. |
| [020_document_integrity_and_upload_reservations.sql](../supabase/migrations/020_document_integrity_and_upload_reservations.sql) | Upload reservation/finalize/cleanup coordination, transactional version replacement, signing/document integrity and immutable closure evidence. Local source still needs its stated tests and security review; the filename is not proof of deployed protection. |

**Implemented administrative ownership policy:** per [intake architecture](intake-implementation-plan.md), any active admin may explicitly release or reassign an eligible case with a reason of at least five characters and an audit record. Release is limited to owned `submitted`/`staff_review`/`staff_approved` cases before activation; it returns the case to `submitted`, clears owner and initial review, and preserves draft configuration/history. Release is not allowed during requester revision or after activation. Reassignment can transfer any owned non-cancelled case, including after activation, only to a different active admin who is not the requester; it preserves status, review and approval evidence. These are implemented local policy boundaries, not an unresolved requirement for a new exceptional-reassignment policy. Disabled/demoted ownership is retained as evidence until an authorized transfer.

**Owner gate remains:** reconcile remote history/definitions and review proposed 018-020 before any separately authorized migration or deployment. No owner configuration, Auth provider, SMTP, URL, template or hook change was made or requested by this addendum. Do not infer 016/017 pending status or repair/reapply them from the repeated 403. DB1-DB3 and AUTH1-AUTH3/MAIL1 below remain the owner evidence requests.

## Historical Track A Evidence And Limits

| Evidence read | What it establishes; what it does not |
| --- | --- |
| [Stabilization report](stabilization-2026-12-01.md), [release manifest](stabilization-release-manifest-2026-12-01.json) | Recorded baseline, release scope, 279 tests and isolated checks. Historical results were not rerun in Track A and do not certify live Auth/RLS. |
| [Migration manifest](stabilization-migration-manifest-2026-12-01.json) | Local 001-017 filenames and LF-normalized SHA-256 hashes; 001-015 unchanged from the recorded base. Linked history inspection returned 403. Whether 016/017 are applied is unknown; do not reapply or repair history on that basis. |
| [Sanitized snapshot](stabilization-supabase-readonly-2026-12-01.json) | Captured 2026-12-01 13:32:52 Bangkok (06:32:52 UTC): inspected fields and seven RPC paths present, email Auth enabled, documents bucket private. No proof of deployed function bodies, grants, constraints, triggers, policy correctness or authenticated-user RLS. |
| [November 27 report](ISE_Sign_System_Status_Report_2026-11-27.html) | Dated incident/test evidence only. Latest known recovery timestamp **2026-11-27 13:05:56 Bangkok / 06:05:56 UTC** is historical request metadata, **not delivery proof** or a December attempt. |
| Local source and SQL | Existing generic engine and recovery handling; not remote provider/configuration. Notification SMTP being configured does not identify Supabase Auth SMTP. Built-in service versus custom SMTP remains **unknown**. |

No `.env.local` values were read or copied. No additional authentication attempts or remote inspection were performed in Track A.

## Exact Owner Evidence Requests

For intake-specific catalog coverage, also run [intake-readonly-inspection.sql](intake-readonly-inspection.sql) with existing authorized SQL access. It reads migration history, RPC definitions/owners/grants/search paths, table grants/RLS, policies, constraints, indexes, triggers, extensions and bucket metadata in a read-only transaction. It does not execute business RPCs or apply migrations. Missing proposed functions are evidence to record, not permission to install them.

Assign named people to the owner roles below. Return sanitized metadata through the approved internal channel, with project alias, environment, capture time/time zone, inspected range, and any permission/retention gap. Do not include passwords, SMTP credentials, API/Management tokens, cookies, OTPs, recovery tokens, full reset URLs, or unredacted recipient/account identifiers. Review SQL definitions and screenshots for embedded secrets before sharing.

| ID / owner | Read-only action | Required return / completion evidence |
| --- | --- | --- |
| DB1 / Supabase project owner or DBA | Using existing authorized platform access, run [stabilization-readonly-inspection.sql](stabilization-readonly-inspection.sql); replace `OWNER_EMAIL_HERE` locally only. It uses `BEGIN TRANSACTION READ ONLY`, bounded queries, and `COMMIT` to end the read-only transaction. If a statement fails, record it and end the transaction; do not bypass permissions. | Ordered remote migration versions/names; compare with all 17 local manifest entries, recording missing, extra or divergent entries without assuming filenames prove content equality. No `db push`, migration apply/repair, or auth retry is requested. |
| DB2 / DBA and backend maintainer | Supply the SQL's deployed RPC signatures/bodies, `SECURITY DEFINER` flags, RLS enabled/forced flags and `public`/`storage` policy definitions (`roles`, command, `USING`, `WITH CHECK`), selected triggers/constraints and private bucket metadata. | Local/deployed comparison and unresolved objects. RPC path existence and service-role success cannot substitute for bodies or user-level authorization tests. |
| DB3 / DBA | Close the inspection SQL's coverage gaps with **read-only catalog metadata**, not function execution: include `project_opening_deadline`, `project_closure_deadline`, relevant function owner/EXECUTE grants and `search_path`; project/deadline and document/closure triggers, constraints, indexes and table grants. Include append-only protections for approval actions, invalidations, certificates, audit and workflow history. | Definitions covering `projects`, `project_document_versions`, `project_closures`, `workflow_steps`, `workflow_assignments`, `approval_actions` and related evidence tables. The supplied SQL selects constraints only for `workflow_change_log`, and triggers only there and on `auth.users`; it is not a full schema-equivalence dump. |
| AUTH1 / Supabase Auth administrator | Inspect Auth `/recover` logs around **2026-11-27 06:05:56 UTC**; record the actual time window and retention. The SQL's recent audit action/timestamp rows are supporting evidence, not a delivery trace. | Timestamp/time zone, method/path/status, safe error code and request/correlation ID, if available. No event outside retained logs means unknown, not no request. Correlate actor/time; `invalid_credentials` and `same_password` are not recovery-send failures. |
| AUTH2 / Auth administrator | Inspect Email/SMTP settings without changing them. | Explicit built-in versus custom SMTP selection, sanitized provider/service label and relevant rate-limit/rejection metadata. No host, credentials or provider are inferred from local notification SMTP or public Auth settings. |
| AUTH3 / Auth administrator and app owner | Inspect Site URL and allowed Redirect URLs for the intended environment; compare exact scheme, hostname, port and `/auth/callback?next=/update-password`. Inspect Reset Password template and any Send Email hook. | Sanitized configured origin/allowlist, intended origin, placeholder-only template link construction, hook enabled/disabled and sanitized destination identifier/error metadata. Never share signed/live URLs, hook secrets or token-bearing payloads. Record proposed corrections separately for approval; do not toggle settings. |
| MAIL1 / Actual delivery-service owner and university mail administrator | After AUTH2 identifies the actual service, correlate the retained request with delivery events and mailbox trace/quarantine. If those logs are inaccessible, record that limitation. | Safe request/message IDs and delivered/deferred/rejected/bounce/suppression events with timestamps; mailbox receipt/quarantine outcome. Provider acceptance alone is not inbox delivery. Do not attribute quota, outage or university blocking without correlated evidence. |

Reported original destination: `http://localhost:3001/dashboard`. The sanitized snapshot says the configured canonical origin is loopback but its port is not 3001; the actual configured value was not read. Local recovery code uses the request origin for loopback and the canonical origin otherwise. Remote URL rejection or a template/hook dropping the callback remains a hypothesis, not a proven cause.

## Controlled Recovery: Later, Explicitly Authorized Only

All prerequisites must be met before a new attempt; this is a future runbook, not authorization to execute:

1. Name the Auth owner, app observer and consenting mailbox owner; approve exactly one attempt, account, time window and intended environment. Prefer a disposable UAT account/project. Any real-account test needs separate explicit account-owner authorization and a password-change plan.
2. Review DB/Auth evidence and log availability; document any remaining gap. Confirm actual Auth sender/provider, URL allowlist, template and hook path. Approve any configuration correction separately before testing. Do not switch SMTP speculatively.
3. Resolve applicable privileged OTP/MFA and recovery eligibility decisions below. Confirm the chosen account is eligible. Keep credentials and the new password solely with its owner.
4. Use the same browser, hostname and port from request through PKCE callback. Reserve provider/mailbox trace access and record fresh UTC and Bangkok timestamps. Do not reuse old links or links from automated fixtures in another browser.
5. Only after approval, the owner requests once. Correlate `/recover` -> actual delivery service -> mailbox -> `/auth/callback` -> `/update-password`. Record redacted outcome, never a token or complete URL. A UI inbox notice alone does not pass.
6. The owner saves a different password, confirms sign-out and signs in with the new password. Record outcomes without credentials. Stop on rate limits, unexpected routing, missing logs or missing mail; no automatic retries or repeated sends. Keep the cause unresolved when correlation is incomplete.

Write/security scripts are out of scope. A later approved disposable UAT run must use both `--allow-test-writes` and `ISE_WRITE_TEST_HOST` matching the selected UAT host; no production target.

## Policy Decisions: Unchanged

| Decision owner | Decision to record before implementation | Current evidence / boundary |
| --- | --- | --- |
| Security/product owner | May generic requester email OTP authenticate existing privileged `staff`/`approver`/`admin` identities, or must those identities use a separate/password-only route? | Existing OTP identity mapping preserves privileged roles and fails closed for inactive profiles; role preservation is not a decision that privileged OTP is acceptable. No change here. |
| Security/platform owner | Which roles/actions require MFA or step-up assurance, including after recovery? | Requirements and deployed enforcement are unverified. Do not claim MFA is enabled, absent, or bypassed remotely. No change here. |
| Security/Auth owner | Who is recovery-eligible, including OTP-only requesters and inactive/privileged accounts? Is recovery intent required, or may a verified normal session update its password? | Local update action checks `getUser()` and calls `updateUser()`; it is not restricted to a recovery-only session. Account/role eligibility and reauthentication policy need explicit approval. No change here. |

## Proposed Intake Contract

The [before/after diagrams](intake-workflow-diagrams.html) are a schematic of the inspected local generic engine and the requested target, **not a claim that the target or local migrations are deployed**.

- **Cohort:** database-enforce `intake_model = 'officer_v1'` only for **NEW student projects** created after the approved cutover. All legacy projects, **including existing drafts submitted after cutover**, remain legacy. Nonstudent creation and processing remain unchanged. Do not backfill/reclassify legacy records or rely only on a UI/role check.
- **Ownership:** `assigned_staff_id` is the persistent **case owner**, not the current approver or active workflow-step assignee. An active admin claims an unassigned case atomically; student/other-user spoofing, takeover and concurrent double claim must fail at the database boundary. Revision/resubmission, pass, workflow activation and closure do not clear or silently replace the owner. Explicit reasoned release/reassignment follows the implemented administrative policy in the addendum above; ordinary workflow progression never silently transfers ownership.
- **Sequence:** student submission -> unassigned queue -> active-admin claim -> initial review -> revision and return to **the same owner**, rejection, or pass -> officer configures an approval-workflow draft -> **explicit activation** -> existing approvals/signing/certificate engine -> closure under existing prerequisites. Passing review or saving workflow configuration must not auto-activate or notify approvers as if active.

| Intake stage | Exact project status / invariant |
| --- | --- |
| Submitted, unassigned | `submitted`; `assigned_staff_id IS NULL`; no active approval workflow. |
| Claimed / initial review | `staff_review`; persistent owner is the claiming active admin. |
| Revision requested | `revision_required`; retain owner; student resubmission returns to that owner's `staff_review`, not the unassigned queue. |
| Rejected | `rejected`; retain owner and audit evidence; no approval activation. |
| Initial review passed / officer configures workflow draft | `staff_approved`; retain owner; workflow configuration is draft, **project is not reset to `draft`**. |
| Explicitly activated / approvals active | `approval_pending`; existing ordered engine owns subsequent approval/revision/rejection/signature/certificate behavior. Intake ownership remains independent of active assignees. |
| Approval complete / closure | Existing engine can reach `completed`; closure is separately recorded in `project_closures`, not a new `closed` project status. Existing summary, activity/finance, date/deadline and immutable-evidence requirements remain. |

### Original Track A Migration Plan

Historical planning at the original Track A checkpoint: these numbered work packages were not authored, applied or certified by Track A. Current proposed local files and responsibility allocation are recorded in the addendum above; remote reconciliation is still required.

| Planned migration | Responsibility and acceptance evidence for its implementation owner |
| --- | --- |
| **018 core intake** | DB-enforced new-student cohort marker, persistent owner, atomic active-admin claim, guarded initial-review transitions and same-owner revision return. Test direct API/RPC tampering, inactive/demoted/other actors, concurrent claim, legacy drafts and nonstudent invariance. |
| **019 shared workflow** | Officer saves a workflow draft after `staff_approved`; explicit authorized activation alone enters `approval_pending` and joins the existing engine. Reuse ordered completion rules, approvals/signing/certificates, revision/rejection, reminders and history. Test no premature assignments/notifications or duplicate activation and no legacy/nonstudent regressions. |
| **020 document hardening** | Address reviewed local findings: authoritative initial-submission timestamp/cutoff enforcement; transactional summary-version replacement retaining the one-active index; immutable referenced path/hash/metadata and trusted closure hash evidence; coordinated finalize/cleanup exclusion. Inspect deployed policies and stale-role direct REST approval authority; retain constraints and append-only evidence. Verify rollback, second upload, tampering and concurrency on full-schema disposable UAT. |

Large/resumable-upload architecture and load testing remain separate unresolved stabilization work unless explicitly assigned. Migration 020 is not blanket closure of every finding. App action guards are not proof of hardened deployed RLS.

## Handoff / Stop Conditions

Return DB1-DB3, AUTH1-AUTH3 and MAIL1 evidence or an explicit permission/retention limitation per item; named policy decisions; and a separately approved UAT/cutover plan. Missing remote evidence, delivery correlation or policy approval stays open. Local tests or a request timestamp cannot close these gates.

At the original Track A checkpoint, that investigation changed only this pack and the diagram HTML, with no app/migration changes, secrets access, new authentication attempts, email, DB writes or commits. This historical statement does not describe the later implementation worktree. Existing stabilization checks above are dated evidence, not new test claims.

Source anchors: `src/app/actions/projects.ts:1280` (submission/default engine), `:2357` (workflow-save RPC), `:2742` (activation), `:1899` (closure); `src/lib/workflow-execution.ts:60` (decisions/completion); `src/lib/site-url.ts:39` and `src/app/auth/callback/route.ts:17` (recovery routing); `src/app/actions/auth.ts:98`, `:133`, `:178` (request/update/OTP); local migrations 001, 012-017. Remote behavior remains unverified.
