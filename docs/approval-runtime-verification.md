# Approval Runtime Verification

`scripts/verify-approval-route.mjs` checks the running app against connected Supabase using temporary accounts and records. It creates a separate requester and approver, a submitted request, an active workflow assignment, a 2.5 MB PDF, and a saved signature. It verifies authenticated HTML, browser-style prefetch/navigation, and first/last opened timestamps. It does not approve, reject, or sign existing projects.

Run only against a disposable UAT project, with that project's credentials in `.env.local` and its local app running. This script writes users, projects, storage objects and timestamps. It must not run against production. Both explicit opt-ins are required:

```powershell
$env:ISE_WRITE_TEST_HOST = "YOUR_DISPOSABLE_UAT_PROJECT.supabase.co"
node scripts/verify-approval-route.mjs --allow-test-writes
```

Optional real browser verification uses an isolated headless Chrome session. The driver is installed outside the repository; Chrome must already be installed at its standard Windows location:

```powershell
npm install --prefix "$env:TEMP/ise-browser-check" --no-save --package-lock=false playwright
node scripts/verify-approval-route.mjs --allow-test-writes --browser
```

The script reads `.env.local` without printing credentials. `APPROVAL_CHECK_URL` can override the default `http://localhost:3000`. Temporary project, document, workflow, signature, storage, and account records are removed in `finally`; cleanup errors cause a nonzero exit code.

The browser check clicks the assigned request in My Approvals, waits for the certification and saved signature, reloads the detail page, and checks for `enqueueModel` errors. A passing fresh session does not establish why a different existing browser session failed. Preserve the full error stack and request details if the original session still fails after a hard reload.
