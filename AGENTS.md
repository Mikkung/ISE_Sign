<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# ISE Sign Development

Work on `feature/staff-managed-project-intake`. Start with [docs/HANDOFF.md](docs/HANDOFF.md). `5d30ee9` is the verified authenticated UAT baseline; portable setup commits do not change the workflow rules.

## Architecture and Business Rules

- Next.js 16 App Router, TypeScript, React 19, Tailwind, Vitest. Routes/actions are in `src/app`, domain helpers and tests in `src/lib`, Supabase client factories in `src/lib/supabase`, and session/route protection in `src/proxy.ts`.
- Supabase Auth handles requester email OTP and staff/approver/admin password login. Server-side roles, active profiles, project ownership, assignments and the database's RLS/RPC checks are authoritative.
- New student projects use `officer_v1`; existing and non-student projects retain the legacy path. Active admins are intake officers. The assigned officer performs initial review, workflow configuration and activation; ownership is not approval authority.
- Keep the reviewed snapshot, version provenance, approval evidence and audit history. Workflow save must preserve step IDs. Certificate evidence refers to the signed version. Closure requires completion, ended activity, a report and both confirmations. Approval detail can write opened timestamps during rendering.
- Files go to private Storage; server actions authorize upload/finalization and verify bytes. Do not bypass the trusted hashing, document guards or version immutability.

## Tests and Safety

- Use Node.js 24 and `npm ci`; run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`. Use `npm test -- <test-file>` for targeted unit regressions. Authenticated functional UAT uses `npm run uat:up`, `npm run uat:test`, then `npm run uat:down` with the isolated setup in the handoff.
- For the owner-only Codex Cloud HTTP Preview on port 3000, run `PREVIEW_ORIGIN=<owner-only-origin> npm run uat:preview` after dependency setup. Use only synthetic accounts and PDFs. See the [preview instructions](docs/HANDOFF.md#owner-only-cloud-preview).
- Do not upload `.env.local`, secrets, private documents, production records, dumps or live test artifacts. Full UAT uses synthetic data in an unlinked Supabase stack and Mailpit, not production SMTP.
- Never apply or repair remote migrations, merge into `main`, deploy, or change hosted settings without approval. Preserve migrations 001-020. Migration 021 is verified locally only. Keep the Vercel development-branch deployment opt-out intact.
