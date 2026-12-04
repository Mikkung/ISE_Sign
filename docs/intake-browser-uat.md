# Intake Browser UAT Evidence

1 December 2026. **Isolated component-fixture checks passed, not full application E2E, deployed RLS, delivery or migration certification.** No login, real Server Action, database operation, notification or email was performed by this harness. The existing port 3010 application was not used.

## Results

- Playwright drove installed Chrome at desktop **1440 x 1000** and mobile **390 x 844**.
- **16 interaction checks passed; eight full-page screenshots saved.** Browser receipt: [receipt.json](../presentation-build/intake-uat/receipt.json), started `2026-12-01T08:23:49.516Z`, completed `08:23:56.853Z` for the reviewed capture set.
- Checks per viewport: GET search; tab navigation retaining the query; pagination; revision reason validation and local submit; local claim submit; explicit template role choice and true/false signature preservation; local draft save without implicit activation; separately confirmed local activation.
- Screenshot-time document width did not exceed viewport width. The list table deliberately scrolls inside its container on mobile. No page errors or external browser requests were recorded.
- Actual screenshots were inspected for layout. No mobile source change was needed. The long mobile workflow stacks its controls and keeps signature requirements, preview, Save Workflow and separate activation visible through normal page scrolling.
- Focused template/helper/data/UI unit run: **30 tests passed**. A subsequent `tsc --noEmit --incremental false` passed. Main's wider test results are separate evidence, not produced by this browser harness.

| State | Desktop | Mobile |
| --- | --- | --- |
| Intake list and filters | [desktop-list.png](../presentation-build/intake-uat/desktop-list.png) | [mobile-list.png](../presentation-build/intake-uat/mobile-list.png) |
| Document preview / case actions | [desktop-review.png](../presentation-build/intake-uat/desktop-review.png) | [mobile-review.png](../presentation-build/intake-uat/mobile-review.png) |
| Template roles / signature controls | [desktop-template-signatures.png](../presentation-build/intake-uat/desktop-template-signatures.png) | [mobile-template-signatures.png](../presentation-build/intake-uat/mobile-template-signatures.png) |
| Missing-environment state | [desktop-unavailable.png](../presentation-build/intake-uat/desktop-unavailable.png) | [mobile-unavailable.png](../presentation-build/intake-uat/mobile-unavailable.png) |

All generated files are under the existing ignored `presentation-build/intake-uat/`; screenshots and fixture bundles must not be staged as application source. These links are local artifacts and will not exist in a fresh checkout until the harness is rerun.

## Template Certification Fix

Migration 001 defines `workflow_template_steps.certification_required BOOLEAN NOT NULL DEFAULT TRUE`. Previously the template loaders omitted it and `intakeTemplateSteps` set every loaded step's signature requirement to false.

The template record/row now expose the boolean, both template loaders select and map it, and intake configuration copies it to `requiresSignature`. True and false values are preserved; missing certification metadata is rejected rather than silently downgraded. Unit tests cover selection/mapping, both booleans, missing metadata and the rendered signature control. The browser captures show one required-signature step and one non-required step. Templates still require an explicit officer-selected role for every step; the fix does not invent a role or mandatory step sequence. No template record or owner configuration was changed.

## Reproduce Safely

Run from the repository root in PowerShell. Tooling is installed only in TEMP; no repository dependency, lockfile, application fixture route or configuration change is required.

```powershell
npm install --prefix "$env:TEMP/ise-intake-browser-tools" --no-save --ignore-scripts --no-audit --no-fund playwright esbuild
node scripts/verify-intake-ui.mjs
```

The script uses locally installed `react`, `react-dom`, `tailwindcss` and `postcss`, plus Playwright Chromium. Install Chromium with the tooling directory's `playwright` CLI, or set `ISE_BROWSER_CHANNEL=chrome` to use installed Chrome. When TEMP tooling lives elsewhere, set `INTAKE_BROWSER_TOOLS` to that directory; it must contain `node_modules/playwright` and `node_modules/esbuild`. No `.env` file is loaded or needed by the script. For the full authenticated browser flow, see [the handoff](HANDOFF.md).

The harness bundles the actual intake components and shared workflow editor. Build-time shims replace the intake Server Action module, data-module page-size constant and Next Link. The source components are not rewritten. It serves only on an automatically selected `127.0.0.1` port, with GET/HEAD-only responses, and closes the browser/server on completion. All browser requests outside that exact loopback origin are blocked. Form actions append in-memory fixture events and never invoke Supabase or send mail. A readable synthetic image substitutes for the secured document response; it is not a real student's document or a test of signed URL authorization.

Each run replaces the generated bundle, images and receipt in the ignored output directory. A nonzero exit or receipt `status: fail` is a failed/incomplete run, not visual acceptance. Source/layout changes require a fresh run and screenshot inspection.

## Limits And Later UAT

This checks actual browser layout, native form validation and component interactions using synthetic data and local action callbacks. It does **not** test real list-query execution, authentication/session guards, role enforcement, database concurrency, receipt of notifications, actual PDF rendering, production Next navigation, or the complete project submission/approval/signing/closure workflow. Filter datasets and counters are fixture values; only the GET form/navigation path is exercised here. Pass/reject/release/reassign are rendered but not all submitted in this browser run; their mocked unit tests are separate evidence. Pending controls have mocked unit coverage; timing-sensitive browser race behavior is not certified.

Before real UAT, the owner must reconcile and separately approve the target migration history and RPC/policy definitions, select a disposable UAT environment, authorize any data-writing tests, and provide eligible test identities. Do not use this harness as permission to sign in, apply migrations, modify owner configuration, or execute live action/email scripts. The [owner action pack](intake-owner-action-pack.md) records fresh API metadata, repeated migration-list 403, missing proposed remote columns/RPC paths and unresolved Auth evidence.

## Main Action Review And Resolution

The following observations were sent to Main immediately against the original implementation worktree. **No edits were made to `src/app/actions/projects.ts` or migrations by this reviewer.** They were failure-path risks from source inspection, not a live exploit or a deployed-state finding. Main's subsequent source fixes resolve the destructive-cleanup risk as described below; these historical findings must not be reported as still-open cleanup defects.

1. **P1: signing swaps versions in separate requests.** At review time `createSignedDocumentVersionForApproval` deactivated the source and activated the signed candidate with separate updates (`src/app/actions/projects.ts:3000`, `:3009`), followed by another restoration update on failure (`:3015`). Migration 020 supplies the atomic `set_project_signed_document_active` RPC. A process failure or actor/assignment change between requests can reject activation/restoration after deactivation and leave no active version. Integrate the atomic operation and cover failed activation/restoration.
2. **P1: approval commit versus rollback bookkeeping.** `approvalRecorded` became true only after `recordApprovalDecision` returned (`:3019`, `:3032`). The helper inserted append-only approval evidence (`:3202`) before assignment update (`:3228`) and recomputation (`:3247`). A later error could escape while the outer flag remained false, causing the signing catch (`:3094`) to attempt restoration/removal of a document already referenced by committed approval evidence. Database guards may reject that cleanup, leaving partially completed state. Preserve committed evidence and add an atomic decision boundary or explicit reconciliation, with injected post-insert failure tests.

**Resolution follow-up:** Main wired `set_project_signed_document_active` for intake signing and restoration. The signed catch now uses a trusted service-client evidence read scoped by assignment **and the verified actual actor**. If approval evidence is recorded, the read fails, or trusted access is unavailable, it retains document evidence and reports officer reconciliation instead of restoring or deleting. When the helper has already returned a recorded approval and subsequent stamp processing fails, it likewise reports recorded-approval/signature follow-up reconciliation without cleanup or retry instructions. This closes the reported destructive rollback/cleanup risk, not every distributed failure mode.

The certificate helper now returns an existing trusted certificate without updating it; otherwise it uses INSERT only, not UPSERT. A `23505` is accepted only when a second trusted read confirms an existing certificate for the project. Other insert errors propagate into evidence-preserving reconciliation.

Focused regression evidence: [intake-approval-reconciliation.test.ts](../src/lib/intake-approval-reconciliation.test.ts) invokes the exported full approval action with mocked Supabase/storage/PDF I/O. **Seven tests passed**: committed evidence after assignment-update failure; failed evidence read; unavailable trusted client; certificate INSERT failure; existing immutable certificate plus post-record stamp failure; confirmed certificate duplicate; unconfirmed certificate duplicate. The tests assert no signed-version restoration/deletion or storage removal, exact actual-actor/assignment evidence scoping, and the explicit reconciliation messages. They also verify certificate INSERT-only behavior and reject silent success for an unconfirmed duplicate. They do not execute deployed RLS or the database trigger.

Read-only SQL inspection confirms migration 018's current approval guard inserts `approval.decision_recorded` audit evidence in the new-model BEFORE INSERT trigger. Its audit insert is in the same database statement/transaction as the approval insert, so an approval INSERT failure rolls back that audit insert. Main owns the separate native SQL rerun and its evidence; this regression test does not claim to validate that database atomicity.

**Remaining limitation: distributed follow-up reconciliation.** Assignment updates, workflow progression, signature-stamp persistence and certificate generation can still fail across separate requests after a decision is recorded. The fix preserves the committed evidence and asks an officer to reconcile; it does not turn the entire application workflow into one distributed transaction. Do not automatically resubmit an approval or delete its documents to resolve that state.

Line numbers above are original review-time anchors and may have moved. Other positive observations: intake submit delegates to the transition RPC, legacy workflow mutation actions reject officer-managed cases, upload finalization/cleanup use reservation RPCs, and signing verifies source bytes against the recorded SHA-256 hash. None of these local source/tests certify the deployed database.
