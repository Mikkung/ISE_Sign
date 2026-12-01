# Staff Managed Project Intake Architecture

Checkpoint A. Base: `cae16b7dc56679e63f2f710572757abf563f16c3`. Feature branch: `feature/staff-managed-project-intake`.

## Scope and Compatibility

Only newly created student-originated projects use `intake_model = officer_v1`. An insert trigger determines this from the authenticated current role; a student cannot opt out by submitting `legacy`. Existing rows, including existing drafts and configured workflows, retain `legacy`. Non-student requester behavior stays unchanged. No historical assignments, actions, certificates or documents are reset.

`assigned_staff_id` is reused as the persistent case owner for officer intake. Officer capability is centralized in `is_intake_officer()` and the application permission helper; this milestone permits active admins only. Case ownership does not confer assignment-specific approval authority. A disabled/demoted owner remains recorded and must be explicitly reassigned by another active admin with a reason.

The existing generic workflow persistence, ordering, completion rules, signing, progression, reminders and certificate generation are reused. Initial review is not an approval step or final certification. Draft workflow saves never activate or notify approvers for the new model. Configuration and activation are locked after activation; post-activation revision/reconfiguration requires an explicit future policy rather than silently rewriting approval evidence.

## Status Transitions

| Action | Existing state | Next state | Actor and conditions |
| --- | --- | --- | --- |
| Save draft | New or draft | draft | Requester, existing project/document validation |
| Submit | draft | submitted, unassigned | Active requester; database stamps first submission; valid dates, advisor and document |
| Claim | submitted, no owner | staff_review | Active admin; project row lock; only one competing owner succeeds |
| Pass initial review | staff_review | staff_approved | Assigned active officer; current project/document snapshot recorded |
| Request revision | staff_review | revision_required | Assigned active officer; meaningful reason |
| Resubmit | revision_required, not activated | staff_review | Active requester; same case owner; review must run again |
| Reject | staff_review | rejected | Assigned active officer; meaningful reason |
| Save workflow | staff_approved, passed review | unchanged | Assigned active officer; stable step IDs; complete valid configuration |
| Activate | staff_approved, passed current snapshot | approval_pending | Assigned active officer; atomic activation and deduped actionable notifications |
| Approval progression | approval_pending | Existing engine states | Only eligible assigned approvers; owner unchanged |
| Release | submitted/staff_review/staff_approved, not activated | submitted, unassigned | Active admin; mandatory reason; reset initial review, preserve draft configuration/history |
| Reassign | Owned non-cancelled case | unchanged | Active admin; explicit active officer target and mandatory reason |
| Cancel | Existing cancellable state | cancelled | Existing authorized cancellation with reason; preserve history |
| Close | completed after activity | completed plus closure record | Existing requester/report/deadline/confirmation rules |

Release is not permitted while requester corrections are pending or after activation. Reassignment can transfer responsibility without rewriting approvals, including after activation. Duplicate activation is idempotent; duplicate review decisions fail their state precondition. A first submission timestamp is trusted database state, never requester authority.

## Permission Matrix

| Capability for officer_v1 projects | Requester | Assigned active admin | Other active admin | Assigned approver | Inactive or demoted user |
| --- | --- | --- | --- | --- | --- |
| View | Own | Yes | Yes, including before claim | Existing permitted assignment visibility | No authority from stale role/assignment |
| Edit project/support documents | Own draft or pre-activation revision | No requester impersonation | No | No | No |
| Submit or resubmit | Own eligible project | No | No | No | No |
| Claim incoming case | No | Eligible if unassigned | Eligible if unassigned | No | No |
| Routine initial review | No | Yes | No | No | No |
| Configure/activate workflow | No | After passed review, before activation | No | No | No |
| Release/reassign with reason | No | Yes | Yes | No | No |
| Approve/certify | No self-approval | Only if independently assigned | Only if independently assigned | Eligible own actionable assignment | No |

Read visibility and mutation authority are separate. Direct REST and RPC calls must enforce the same restrictions as Server Actions. Privileged-role OTP/password/MFA and recovery-session eligibility policy are unchanged by this milestone.

## Existing Project Matrix

| Existing project state | Intake model | Compatibility behavior |
| --- | --- | --- |
| Draft without workflow | legacy | Preserve data/documents and legacy behavior; no silent conversion |
| Draft with configured workflow | legacy | Preserve configured IDs and assignments |
| Submitted or under review | legacy | Do not move into incoming pool |
| Approval in progress | legacy | Existing active assignments continue unchanged |
| Revision required | legacy | Existing revision/restart behavior retained |
| Completed or closed | legacy | Preserve certificate, closure and signed evidence |
| Rejected/cancelled | legacy | Preserve terminal state/history |
| New non-student request | legacy | Existing requester flow unchanged |
| New student request | officer_v1 | New intake process from first draft |

## Additive Database Boundaries

- Proposed 018 adds intake metadata, capability/access helpers, trusted timestamp and transition guards, atomic claim/review/reassignment RPC, restrictive workflow writes and stale-role checks.
- Proposed 019 refactors the existing SQL workflow saver into one shared internal implementation with separate legacy/officer entry points; adds atomic, idempotent officer activation.
- Proposed 020 addresses transactional document replacement, immutable closure evidence and upload reservation state transitions. Large-file conversions may remain a separately stated next milestone if not safely completed here.
- Migrations 001-017 remain untouched. Proposed identifiers are next available locally; owner must compare remote history before any separately authorized application.
- SQL definer entry points derive actor from `auth.uid()` and current active profiles; internal functions have execute grants revoked from public/anon/authenticated. Narrow service-only upload operations never expose service credentials to the browser.
- Material transitions append audit records with actor/project/time/old/new state and reason. Notification inserts use the existing dedupe mechanism and represent generation, not confirmed email delivery.

## Verification and Checkpoints

Checkpoint B/C: new submission, intake list/detail, atomic ownership and initial review. Checkpoint D/E: reused officer workflow builder/activation and database enforcement. Checkpoint F: full existing tests plus isolated full-schema SQL/security/concurrency tests and local browser checks. Checkpoint G: document hardening, owner action pack, final evidence and scoped commits.

Docker executable exists but its daemon is unavailable. An isolated native PostgreSQL runner is being prepared outside the repository; it must apply the full public migration chain with documented Supabase auth/storage infrastructure scaffolding. If unavailable, report reduced coverage explicitly rather than labeling simplified or mocked checks as full-schema verification.

Track A continues read-only only. The known 403, historical recovery timestamp and unknown Auth SMTP provider do not block local Track B. No linked migrations, production records, authentication configuration or email deliveries are changed by this plan.
