# Project Deadlines and Closure

Apply `supabase/migrations/017_project_opening_deadlines_and_closure.sql` before running this version of the app. Existing migrations remain unchanged.

## Rules

- Student projects without international travel or visa requirements must be opened at least two calendar months before the activity start date.
- Student projects involving international travel or visa requirements must be opened at least four calendar months before the activity start date.
- The opening cutoff is inclusive and checked when saving a new draft, creating a project, and initially submitting an existing draft. Subsequent revisions retain the original submission date.
- Activities ending in June have a July 31 closeout deadline in the same year. Other activities have a deadline one calendar month after the end date. Calendar calculations clamp to the last day of the destination month.
- All deadline checks use the Asia/Bangkok calendar date.
- Admins and staff assigned to the project or its workflow may change deadlines. Opening deadlines must still preserve the two/four month lead time. Other staff cannot change deadlines.
- Only the requester may close an approved project, after the activity ends, within the closeout deadline, with a summary report and both required confirmations. Overdue projects require a responsible staff member or admin to adjust the closeout deadline first.
- Closure records capture the requester, timestamp, confirmations, and summary document version. The approval status remains `completed`; closure is recorded separately. Repeated closure calls do not duplicate records or audit events.
- Existing projects default to no international travel/visa requirement because past records did not capture this information. Review the classification on existing drafts before submission.

## Browser Verification

1. Sign in as a student and create a project. Select each travel category and check that the opening deadline changes between two and four months before the start date.
2. Set a start date whose opening deadline is before today. Confirm the error is visible and both create buttons are disabled. Check a valid future start date allows draft save and submission with an attachment.
3. Open a previously saved draft whose deadline has expired. Confirm initial submission fails without creating workflow records. A revision of a project originally submitted on time should remain possible.
4. As an admin or staff in the workflow, set an earlier opening deadline or update the closeout deadline. Confirm unrelated staff and students cannot do so.
5. Check end dates in May, June, July, January, and December, including month ends. June must show July 31; other months must show one calendar month later.
6. Open an approval-completed project as its requester. Confirm closure is unavailable before the activity ends or without a summary report. Upload one combined report.
7. Check just one confirmation: Close Project must remain disabled. Check both: it becomes enabled when all other conditions pass. Submit and reload to verify the closed state persists.
8. Confirm one `project_closures` row and one `audit_logs` entry with action `project.closed` exist. Check the report version matches the uploaded report.
9. Repeat the closure request and confirm no duplicate closure or audit record. Check another requester cannot close the project and direct requests with a missing confirmation fail.
10. Test an overdue closeout deadline. Closure must be blocked; an authorized deadline extension should make it available again.

## Isolated SQL Verification

`scripts/verify-project-deadlines.mjs` applies the actual migration to an in-memory PostgreSQL runtime with a minimal pre-017 schema, synthetic users, and baseline RLS. It checks date rules, direct database writes, deadline permissions, report requirements, confirmations, closure audit records, and duplicate calls. This complements application tests and does not replace verification against the real Supabase schema.

Install the optional runtime outside the repository, then run the script:

```powershell
npm install --prefix "$env:TEMP/ise-deadline-sql-check" --no-save --package-lock=false @electric-sql/pglite
node scripts/verify-project-deadlines.mjs
```

## Deployment

Run `npx supabase migration list` and confirm migration 017 is pending before `npx supabase db push`. Never reapply already-applied migrations. If the connected database is unavailable, restore database connectivity first, then apply the pending migration before deploying the app changes.
