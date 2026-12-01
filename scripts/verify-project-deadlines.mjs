import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Optional isolated PostgreSQL checks. No live database or application credentials are used.
const runtimeRoot = process.env.PGLITE_TEST_ROOT ?? join(tmpdir(), "ise-deadline-sql-check");
const { PGlite } = createRequire(join(runtimeRoot, "package.json"))("@electric-sql/pglite");
const db = new PGlite();
let checks = 0;
const ids = {
  student: "00000000-0000-4000-8000-000000000001",
  other: "00000000-0000-4000-8000-000000000002",
  assigned: "00000000-0000-4000-8000-000000000003",
  workflow: "00000000-0000-4000-8000-000000000004",
  unrelated: "00000000-0000-4000-8000-000000000005",
  admin: "00000000-0000-4000-8000-000000000006"
};

async function actor(name) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [ids[name] ?? ""]);
  if (name) await db.exec("set role authenticated");
}
async function rejects(sql, params, message) {
  await assert.rejects(() => db.query(sql, params), message);
  checks++;
}
function equal(actual, expected) {
  assert.deepEqual(actual, expected);
  checks++;
}
async function project({ status = "draft", endOffset = -5, submitted = false } = {}) {
  await actor(null);
  const { rows } = await db.query(`insert into public.projects
    (student_id, requester_id, assigned_staff_id, title, status, start_date, end_date, submitted_at)
    values ($1, $1, $2, 'Deadline test', $3, current_date - 40, current_date + $4::integer,
      case when $5 then now() - interval '6 months' end) returning id`,
  [ids.student, ids.assigned, status, endOffset, submitted]);
  return rows[0].id;
}

try {
  // A minimal pre-017 schema, with authenticated roles and RLS, isolates this migration.
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create table public.profiles (id uuid primary key, role text not null, is_active boolean not null default true);
    create table public.projects (
      id uuid primary key default gen_random_uuid(), title text not null, status text not null default 'draft',
      start_date date, end_date date, closure_deadline date, requester_id uuid, student_id uuid,
      assigned_staff_id uuid, submitted_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz default now()
    );
    create table public.workflow_steps (id uuid primary key default gen_random_uuid(), project_id uuid references public.projects(id));
    create table public.workflow_assignments (
      id uuid primary key default gen_random_uuid(), workflow_step_id uuid references public.workflow_steps(id),
      approver_id uuid, invalidated_at timestamptz
    );
    create table public.project_documents (id uuid primary key default gen_random_uuid(), project_id uuid, document_type text);
    create table public.project_document_versions (
      id uuid primary key default gen_random_uuid(), document_id uuid, version_number integer, active boolean, file_size bigint
    );
    create table public.audit_logs (
      actor_id uuid, action text, entity_type text, entity_id uuid, metadata jsonb, created_by uuid
    );
    create function public.current_user_role() returns text language sql stable security definer as $$
      select role from public.profiles where id = auth.uid() and is_active
    $$;
    create function public.is_admin() returns boolean language sql stable security definer as $$
      select coalesce(public.current_user_role() = 'admin', false)
    $$;
    create function public.user_can_access_project(p_project_id uuid) returns boolean language sql stable security definer as $$
      select exists(select 1 from public.projects where id = p_project_id
        and (requester_id = auth.uid() or assigned_staff_id = auth.uid() or public.is_admin()
          or exists(select 1 from public.workflow_steps s join public.workflow_assignments a on a.workflow_step_id = s.id
            where s.project_id = p_project_id and a.approver_id = auth.uid() and a.invalidated_at is null)))
    $$;
    create function public.staff_can_manage_project(p_project_id uuid) returns boolean language sql stable security definer as $$
      select exists(select 1 from public.projects where id = p_project_id and
        (public.is_admin() or (public.current_user_role() = 'staff' and assigned_staff_id = auth.uid())))
    $$;
    alter table public.projects enable row level security;
    create policy baseline_read on public.projects for select using (public.user_can_access_project(id));
    create policy baseline_insert on public.projects for insert with check (requester_id = auth.uid());
    create policy baseline_update on public.projects for update
      using (requester_id = auth.uid() or public.staff_can_manage_project(id))
      with check (requester_id = auth.uid() or public.staff_can_manage_project(id));
    grant usage on schema public, auth to authenticated;
    grant select, insert, update on all tables in schema public to authenticated;
  `);
  for (const [name, id] of Object.entries(ids)) {
    await db.query("insert into public.profiles (id, role) values ($1, $2)", [id, name === "admin" ? "admin" : ["student", "other"].includes(name) ? "student" : "staff"]);
  }
  await db.exec(await readFile(new URL("../supabase/migrations/017_project_opening_deadlines_and_closure.sql", import.meta.url), "utf8"));
  checks++;
  const dates = await db.query(`select public.project_opening_deadline('2026-06-30', 'international_or_visa')::text as opening,
    public.project_opening_deadline('2027-01-31', 'non_immigration')::text as domestic,
    public.project_closure_deadline('2026-06-01')::text as june,
    public.project_closure_deadline('2026-05-31')::text as may,
    public.project_closure_deadline('2028-01-31')::text as leap`);
  equal(dates.rows[0], { opening: "2026-02-28", domestic: "2026-11-30", june: "2026-07-31", may: "2026-06-30", leap: "2028-02-29" });

  await actor("student");
  await rejects(`insert into public.projects (requester_id, student_id, title, start_date, end_date)
    values ($1, $1, 'Too late', current_date + 10, current_date + 11)`, [ids.student], /opening deadline has passed/);
  const timelyId = "00000000-0000-4000-8000-000000000007";
  await db.query(`insert into public.projects (id, requester_id, student_id, title, start_date, end_date)
    values ($1, $2, $2, 'On time', current_date + interval '6 months', current_date + interval '7 months')`, [timelyId, ids.student]);
  equal((await db.query("select id from public.projects where id = $1", [timelyId])).rows.length, 1);
  await rejects("update public.projects set opening_deadline = opening_deadline + 1 where id = $1", [timelyId], /Only an admin or staff/);
  await rejects("update public.projects set created_at = now() - interval '1 year' where id = $1", [timelyId], /creation date cannot/);

  const oldDraft = await project();
  await actor("student");
  await rejects("update public.projects set status = 'submitted', submitted_at = now() - interval '1 year' where id = $1", [oldDraft], /opening deadline has passed/);
  const revision = await project({ status: "revision_required", submitted: true });
  await actor("student");
  const revisionResult = await db.query("update public.projects set title = 'Revised title' where id = $1 returning id", [revision]);
  equal(revisionResult.rows.length, 1);

  await actor(null);
  const { rows: steps } = await db.query("insert into public.workflow_steps (project_id) values ($1) returning id", [oldDraft]);
  await db.query("insert into public.workflow_assignments (workflow_step_id, approver_id) values ($1, $2)", [steps[0].id, ids.workflow]);
  await actor("workflow");
  equal((await db.query("select public.can_manage_project_deadlines($1) as allowed", [oldDraft])).rows[0].allowed, true);
  equal((await db.query("update public.projects set closure_deadline = closure_deadline + 1 where id = $1 returning id", [oldDraft])).rows.length, 1);
  await rejects("update public.projects set title = 'Unauthorized change' where id = $1", [oldDraft], /deadline updates only/);
  await actor("unrelated");
  equal((await db.query("select public.can_manage_project_deadlines($1) as allowed", [oldDraft])).rows[0].allowed, false);
  equal((await db.query("update public.projects set closure_deadline = closure_deadline + 1 where id = $1 returning id", [oldDraft])).rows.length, 0);
  await actor("admin");
  await rejects("update public.projects set opening_deadline = start_date where id = $1", [oldDraft], /lead time/);

  const closureId = await project({ status: "completed", submitted: true });
  await actor("other");
  await rejects("select public.close_project($1, true, true)", [closureId], /Only the project requester/);
  await actor("student");
  await rejects("select public.close_project($1, false, true)", [closureId], /both closure confirmations/);
  await rejects("select public.close_project($1, true, false)", [closureId], /both closure confirmations/);
  await rejects("select public.close_project($1, true, true)", [closureId], /summary report/);
  await rejects("select public.close_project($1, true, true)", [oldDraft], /approval is completed/);
  await actor(null);
  const { rows: documents } = await db.query("insert into public.project_documents (project_id, document_type) values ($1, 'Activity Summary Report') returning id", [closureId]);
  const { rows: versions } = await db.query("insert into public.project_document_versions (document_id, version_number, active, file_size) values ($1, 2, true, 100) returning id", [documents[0].id]);
  await actor("student");
  equal((await db.query("select public.close_project($1, true, true) as result", [closureId])).rows[0].result.closed, true);
  const { rows: closedRows } = await db.query("select activity_confirmed, finance_confirmed, summary_document_version_id, closed_by from public.project_closures where project_id = $1", [closureId]);
  equal(closedRows[0], { activity_confirmed: true, finance_confirmed: true, summary_document_version_id: versions[0].id, closed_by: ids.student });
  equal((await db.query("select public.close_project($1, true, true) as result", [closureId])).rows[0].result.alreadyClosed, true);
  equal((await db.query("select count(*)::integer as count from public.audit_logs where entity_id = $1 and action = 'project.closed'", [closureId])).rows[0].count, 1);
  await rejects("insert into public.project_closures (project_id, activity_confirmed, finance_confirmed, summary_document_version_id, closed_by) values ($1, true, true, $2, $3)", [oldDraft, versions[0].id, ids.student], /permission denied/);
  await actor("other");
  equal((await db.query("select * from public.project_closures where project_id = $1", [closureId])).rows.length, 0);
  await actor("admin");
  await rejects("update public.projects set closure_deadline = closure_deadline + 1 where id = $1", [closureId], /after project closure/);

  const future = await project({ status: "completed", endOffset: 5, submitted: true });
  await actor("student");
  await rejects("select public.close_project($1, true, true)", [future], /activity must end/);
  const overdue = await project({ status: "completed", submitted: true });
  await db.query("update public.projects set closure_deadline = current_date - 1 where id = $1", [overdue]);
  await actor("student");
  await rejects("select public.close_project($1, true, true)", [overdue], /closure deadline has passed/);
  await actor(null);
  await db.query("update public.profiles set is_active = false where id = $1", [ids.student]);
  await actor("student");
  await rejects("select public.close_project($1, true, true)", [overdue], /active authenticated profile/);
  console.log(`Passed ${checks} isolated PostgreSQL migration, permission, and closure checks.`);
} catch (error) {
  console.error("PostgreSQL verification failed", { checksCompleted: checks, code: error.code, message: error.message });
  process.exitCode = 1;
} finally {
  await db.close();
}
