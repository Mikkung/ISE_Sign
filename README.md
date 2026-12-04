# ISE Project Approval

Internal web application for student project submission, staff review, dynamic approvals, reminders, audit history, and authenticated electronic certification.

## Architecture

- Next.js 16 App Router with TypeScript.
- Tailwind CSS with ISE maroon accent `#8B2332`.
- Supabase PostgreSQL, Auth, Storage, and Row Level Security.
- Server Components for read-heavy pages.
- Server Actions and protected API routes for mutations and scheduled reminder processing.
- Pure TypeScript workflow, reminder, and certification rules with Vitest coverage.

Without Supabase environment variables, the app builds and renders empty database-backed pages. Real project data, authentication, uploads, notifications, reminders, audit logs, and certificates require Supabase configuration.

## Main Routes

- `/dashboard`
- `/projects`
- `/projects/new`
- `/projects/[projectId]`
- `/projects/[projectId]/edit`
- `/projects/[projectId]/documents`
- `/projects/[projectId]/workflow`
- `/projects/[projectId]/history`
- `/staff/review`
- `/staff/review/[projectId]`
- `/approvals`
- `/approvals/[assignmentId]`
- `/notifications`
- `/admin/users`
- `/admin/project-types`
- `/admin/workflow-templates`
- `/admin/reminder-rules`
- `/admin/reports`
- `/admin/audit-logs`

## Local Development

For Codex Cloud, Codespaces, or isolated authenticated UAT, start with the [development handoff](docs/HANDOFF.md).

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Add Supabase values to `.env.local` before testing authenticated workflows.

## Validation

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

Vitest is rooted at this repository and collects `src/lib/**/*.test.ts`.
Use `npm ci` for a clean install. The December 2026 stabilization checks use Node.js 24.11.1.
See [the stabilization report](docs/stabilization-2026-12-01.md) for dated results and open blockers.

Run `node scripts/scan-release-secrets.mjs` before staging and add `--staged` before committing.
The scanner checks configured sensitive values and common token/private-key formats; it is not a full-history or comprehensive DLP audit.

## Supabase Setup

Inspect linked migration history before considering any database changes:

```bash
supabase migration list --linked
```

Local migration files are `supabase/migrations/001` through `021`. Migration 021 is locally verified and not applied to production.
Never edit or reapply an applied migration. Database pushes, seeds and data-writing verification require separate authorization and must not target production during stabilization.
If linked inspection is denied, the project owner can run [the read-only inspection SQL](docs/stabilization-readonly-inspection.sql).
API schema presence does not prove migration history, function bodies or RLS definitions match.

The live-writing verification scripts require both `--allow-test-writes` and `ISE_WRITE_TEST_HOST` matching a disposable UAT project's Supabase hostname. They must not run against production. `scripts/inspect-supabase-readonly.mjs` reads health/schema/bucket metadata without sending mail or modifying remote data.

Auth recovery/OTP emails use Supabase Auth's email configuration. Application `SMTP_*` settings configure notification mail only; they do not establish which provider Supabase Auth uses.

## Environment Variables

See `.env.example` for the full list. Never expose `SUPABASE_SERVICE_ROLE_KEY`, `SCHEDULER_SECRET`, or SMTP credentials to browser code.

## Documentation

- [Database setup](docs/database-setup.md)
- [Reminder scheduler](docs/reminder-scheduler.md)
- [Role and permission matrix](docs/role-permission-matrix.md)
- [Workflow status diagram](docs/workflow-status-diagram.md)
- [Testing instructions](docs/testing.md)
