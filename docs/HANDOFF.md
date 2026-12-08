# ISE Sign Development Handoff

**Branch:** `feature/staff-managed-project-intake`. **Verified functional baseline:** `5d30ee9e07f0fae4950899e89184b4c2ee16f8a9`. Get the latest portable handoff SHA from the branch (`git rev-parse HEAD` after checkout, or `git ls-remote origin refs/heads/feature/staff-managed-project-intake`). This file does not hard-code its own commit SHA.

## Completed

The authenticated browser UAT passed nine stages against isolated Supabase and Mailpit: student OTP login, PDF submission, admin preview/claim, revision/resubmission, initial review, workflow save/activation, approver signing, certificate, and report/closure. Closure simulated the activity end date on the synthetic project only. The [baseline receipt](uat-baseline.json) is a sanitized record, not a production export. Migration 021 removes client `TRUNCATE` grants without changing ordinary DML; it was verified locally only.

## Open

- Migration 021 has not been applied to production. The 018-020 production history discrepancy is deferred; their schema was verified, so do not reapply or repair them here.
- Production authenticated UAT and exact deployed SHA/backend binding remain separate owner checks. Old production investigation outputs and local fixtures are not needed for cloud development.
- `vercel.json` disables Git-triggered deployments for this exact feature branch. It does not authorize deployment, merging, or changes to a different branch's policy.

## Start from Another Device

1. **Codex Cloud:** Connect the GitHub repo `Mikkung/ISE_Sign`, select `feature/staff-managed-project-intake`, and set the environment to Node.js 24. Use `npm ci` as the setup script and, if using a cached environment, as the maintenance script so the selected branch's lockfile is used. No production secrets or database access are needed. Task: `Read AGENTS.md and docs/HANDOFF.md, then continue on this branch without deploying or touching production.` [OpenAI Codex Cloud environment setup](https://learn.chatgpt.com/docs/environments/cloud-environment).
2. **Codespaces:** On GitHub select the feature branch, then **Code > Codespaces > Create codespace**. The dev container installs Node 24, Docker-in-Docker and locked dependencies. Run the commands below in its terminal. Port forwarding is not needed for headless UAT. Do not make Supabase, Postgres, Mailpit, or the UAT app public. [Codespaces port controls](https://docs.github.com/en/codespaces/developing-in-a-codespace/forwarding-ports-in-your-codespace).
3. **Another local machine:** Clone the same branch, use the Node version in `.nvmrc`, start a local Docker engine, and use the same commands. No Windows paths, existing database, OneDrive files, or previous test account passwords are needed.

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

Those checks run without an `.env.local`. For ordinary connected development use `.env.example` with a separately authorized disposable backend. Never copy production settings to a Codespace or Codex environment.

## Owner-only Cloud Preview

Enable **HTTP Preview** on port **3000** in Codex Cloud. With Node.js 24,
locked dependencies installed via `npm ci`, and local Docker available, run
the following from the repository root. Replace the example origin with the
owner-only HTTP Preview URL shown for this environment.

```sh
PREVIEW_ORIGIN="https://<environment-id>--3000--preview.chatgpt.site" npm run uat:preview
```

The command starts or reuses the isolated, unlinked UAT stack and prints the
hosted login URL. Keep the process running. The app, Supabase and Mailpit
listen on loopback. The owner-only port 3000 relays the app, session operations,
and signed PDF transfers. Use only synthetic accounts and PDFs.

- Requester sign-in uses `student-preview@example.invalid`. After requesting
  a code, open `/__preview/student-code` on the same hosted origin.
- Staff sign-in uses `admin-preview@example.invalid` or
  `approver-preview@example.invalid`. Read the generated password from
  `.uat/preview/password.txt` in the Cloud terminal.
- Stop the launcher with Ctrl+C. Run `npm run uat:down` to stop the isolated
  Supabase services.

## Isolated Authenticated UAT

Use Codespaces or a workstation with a local Docker daemon. If Codex Cloud does not provide Docker, run build/unit tests there and run full UAT in Codespaces. The commands below work in Bash or PowerShell, except that `--with-deps` is for Linux and can require sudo.

```sh
npm install --prefix .uat/tools --no-save --package-lock=false playwright@1.65.1
node .uat/tools/node_modules/playwright/cli.js install chromium
# On Linux, use 'install --with-deps chromium' if browser libraries are missing.
npm run uat:up
npm run uat:test
npm run uat:down
```

- `uat:up` stages the migrations and OTP templates in `.uat/stack`; the CLI starts an **unlinked** Docker project named `ise-portable-uat` and initializes only a fresh local database. It prints no keys. Mailpit captures OTPs; outbound app mail stays disabled. The small local fixture grant file aligns normal test-table DML with the previously verified hosted baseline; RLS and migration 021 remain active.
- `uat:test` starts its own app on `127.0.0.1:3070`, uses real Auth, REST and Storage on the verified loopback stack, generates synthetic accounts/PDFs, and writes `.uat/result.json`. It terminates the app when done. Set `ISE_BROWSER_CHANNEL=chrome` to use an installed Chrome instead of bundled Chromium.
- For manual use on the same machine, start `npm run uat:dev` instead of `uat:test`. Use `http://127.0.0.1:3070/login` and Mailpit at `http://127.0.0.1:57324`. Use the browser runner for full UAT from a mobile Codespaces terminal: a browser outside the Codespace cannot reach loopback Storage. Do not expose private services just to make cross-origin uploads work.
- `uat:down` stops only `ise-portable-uat` and retains synthetic Docker volumes. Use a fresh Codespace for a clean database; don't reset any linked or hosted Supabase project. `.uat/` is ignored.

Optional targeted SQL grant test, using the existing native PostgreSQL fixture:

```sh
npm install --prefix "$TMPDIR/ise-pg-tools" --no-save embedded-postgres@17.12.0-beta.19 pg@8.16.3
ISE_ISOLATED_PG_TOOLING_ROOT="$TMPDIR/ise-pg-tools" node scripts/uat/truncate.mjs
```

Set `TMPDIR` to an existing writable OS temporary directory first (e.g. `export TMPDIR=/tmp` on Linux). On Windows use `$env:TEMP` for the npm prefix and set `$env:ISE_ISOLATED_PG_TOOLING_ROOT` to that same directory. See [isolated runner](../scripts/isolated-postgres.mjs) for supported tools.

## Next Work

1. Verify the checkout and the deployment setting with `git status --short --branch` and `git show HEAD:vercel.json`.
2. Run only the tests relevant to the next change. Use `npm run uat:test` when changing authenticated UAT behavior or its environment.
3. Keep the production release separate. Do not reapply 018-020 or apply 021 remotely without explicit approval. Never push a commit on the feature branch that removes the Vercel opt-out. Use `node scripts/scan-release-secrets.mjs --staged` before committing.

### Annual Project Planning

Apply `022_annual_project_planning.sql` then `023_planning_reminder_delivery.sql` to the isolated database before starting the updated app. Run the existing isolated UAT stack, build with its loopback Supabase configuration, then run `node scripts/uat/planning.mjs`. That browser check creates only synthetic accounts, windows and PDFs. It uses local Mailpit for Student sign-in and leaves the test windows archived. The existing Vercel branch opt-out remains in force.

Admin can manage all planning windows and grant active Staff planning access by email. Granted Staff manage their own templates, groups and windows. Student access is scoped to their published recipient snapshots. Group membership is notification-only unless explicitly listed as an authorized submitter. A draft contributes zero to the target. The first submitted project counts once through later workflow or revision statuses. Cancelled and rejected projects cease to count. Historical lateness is retained after an extension. Archived windows stop reminders and first submissions, while already-submitted projects can continue their existing workflow.

Planning reminders use an independently scheduled authenticated `POST /api/planning-reminders/run` with the existing `SCHEDULER_SECRET`. Run it separately from approval reminders. Configure a scheduler with a POST method and secret header, and begin with an email-disabled window. Check recent deliveries in the window management screen. A claimed delivery with uncertain outcome becomes `unknown` and requires manual reconciliation. Keep the verified pre-planning deployment available for rollback. Disable the planning scheduler before rolling back the app and retain the additive schema and audit history.

### Guided intake and test project cleanup

Apply `024_scoped_test_project_cleanup.sql` before deploying the updated cleanup action. Keep `ENABLE_TEST_DATA_TOOLS` off unless an authorized Admin is actively cleaning approved test data. When enabling it, set the server-only `TEST_DATA_PROJECT_IDS` to the exact comma-separated UUIDs approved for removal. Only those projects appear in the cleanup workspace. Closed projects retain their archived evidence and are excluded from cleanup by the database.

If Storage deletion is interrupted, keep the same approved UUIDs and retry. Projects in a pending cleanup scope are write-locked by application database guards until cleanup completes. The action verifies Storage absence before deleting project records and reports removed, absent and remaining counts without exposing paths. Use `node scripts/uat/test-cleanup.mjs` against the isolated stack to exercise partial deletion, retry and planned-project cleanup.

For a production retest after approval, open an incoming test case, check inline PDF pages and versions, claim the case, and follow **Start Initial Review**. Passing review opens **Workflow Configuration**. Save and inspect the draft sequence before explicitly activating it. Keep the production Planning Scheduler off during this retest.
