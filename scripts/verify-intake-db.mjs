/**
 * Full-schema local SQL integration/security checks, not mocked app tests.
 * node scripts/verify-intake-db.mjs --tooling-root=<owned TEMP tooling directory>
 * Optional --stage=<name-prefix>; all stages run by default, continuing after a
 * stage failure and exiting nonzero. JSONL evidence includes real table counts,
 * migration hashes, backend PIDs and early, actionable stage failures.
 * Uses only isolated-postgres.mjs. No app imports, dotenv, HTTP, SMTP or DB URLs.
 * Storage fixtures are SQL metadata, not actual uploaded bytes or hash validation.
 * Authenticated project fixtures use INSERT then SELECT: the existing read helper
 * queries the projects table and does not see an uninserted tuple in RETURNING.
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { withIsolatedPostgres } from './isolated-postgres.mjs';

const names = ['student', 'otherStudent', 'adminA', 'adminB', 'staff', 'approver',
  'approver2', 'inactiveOwner', 'demotedOwner', 'staleApprover', 'inactiveStudent'];
const ids = Object.fromEntries(names.map(name => [name, randomUUID()]));
const advisorId = randomUUID();
const legacy = {};
const historical = new Map();
const roleFor = name => ['adminA', 'adminB', 'inactiveOwner', 'demotedOwner'].includes(name)
  ? 'admin' : name === 'staff' ? 'staff' : ['approver', 'approver2', 'staleApprover'].includes(name) ? 'approver' : 'student';
const emailFor = name => `${name.toLowerCase()}-${ids[name].slice(0, 8)}@${roleFor(name) === 'student' ? 'student.chula.ac.th' : 'example.invalid'}`;
const hash = 'a'.repeat(64);
const tables = ['projects', 'profiles', 'project_documents', 'project_document_versions',
  'workflow_steps', 'workflow_assignments', 'approval_actions', 'approval_signature_stamps',
  'certificates', 'project_closures', 'revision_requests', 'notification_logs', 'audit_logs',
  'workflow_change_log', 'user_signature_assets', 'project_upload_reservations'];
let assertions = 0;
const outcomes = [];
const evidence = (event, data = {}) => console.log(JSON.stringify({ event, ...data }));
const eq = (actual, expected, message) => { assertions++; assert.deepEqual(actual, expected, message); };
const ok = (value, message) => { assertions++; assert(value, message); };

async function insert(client, table, row, { returning = true } = {}) {
  assert(/^(?:public|auth|storage)\.[a-z_]+$/.test(table));
  const entries = Object.entries(row).filter(([, value]) => value !== undefined);
  for (const [key] of entries) assert(/^[a-z_][a-z0-9_]*$/.test(key));
  return (await client.query(`insert into ${table} (${entries.map(([key]) => `"${key}"`).join(',')})
    values (${entries.map((_, index) => `$${index + 1}`).join(',')})${returning ? ' returning *' : ''}`, entries.map(([, value]) => value))).rows[0];
}

async function rpc(client, name, args) {
  assert(/^[a-z_]+$/.test(name));
  return (await client.query(`select public.${name}(${args.map((_, index) => `$${index + 1}`).join(',')}) as result`, args)).rows[0].result;
}

async function denied(client, sql, params = [], { message, allowZero = false, match } = {}) {
  // Roll back even a mistakenly successful attack so later scenarios remain useful.
  await client.query('begin');
  let result;
  let failure;
  try { result = await client.query(sql, params); }
  catch (error) { failure = error; }
  finally { await client.query('rollback'); }
  if (failure) {
    ok(['42501', 'P0001', '40001', '23503', '23514'].includes(failure.code),
      `${message ?? 'Denial'} must not pass due to a syntax/missing-object error: ${failure.message} [${failure.code}]`);
    if (match) ok(match.test(failure.message), `Unexpected denial: ${failure.message}`);
  } else {
    ok(allowZero && result.rowCount === 0, `${message ?? 'Unauthorized operation'} unexpectedly succeeded (${result.rowCount} rows)`);
  }
}

const denyRpc = (client, name, args, options) => denied(client,
  `select public.${name}(${args.map((_, index) => `$${index + 1}`).join(',')})`, args, options);
const transition = (client, projectId, action, { reason = null, owner = null, version = null, expected = null } = {}) =>
  rpc(client, 'intake_project_transition', [projectId, action, reason, owner, version, expected]);
const projectRow = async (client, id) => (await client.query('select * from public.projects where id = $1', [id])).rows[0];
const identityRow = name => ({ student_id: ids[name], requester_id: ids[name], requester_auth_user_id: ids[name],
  requester_name: `Isolated ${name}`, requester_email: emailFor(name), requester_type: roleFor(name) === 'student' ? 'student' : 'staff',
  requester_verified_at: new Date(), academic_program: 'ISE', project_type_category: 'Academic Competition', advisor_id: advisorId });

async function dates(client) {
  return (await client.query(`select (current_date + 365)::text as start, (current_date + 370)::text as "end"`)).rows[0];
}

async function storageObject(client, path, owner, { size = 42, type = 'application/pdf' } = {}) {
  return insert(client, 'storage.objects', { bucket_id: 'project-documents', name: path,
    owner: ids[owner] ?? owner, owner_id: ids[owner] ?? owner, metadata: { size, mimetype: type } });
}

async function preVersion(client, project, type = 'Proposal') {
  const doc = await insert(client, 'public.project_documents', { project_id: project.id, document_type: type });
  const path = `${project.id}/${doc.id}/v1-fixture.pdf`;
  await storageObject(client, path, project.student_id);
  const version = await insert(client, 'public.project_document_versions', { document_id: doc.id, version_number: 1,
    original_file_name: 'fixture.pdf', storage_path: path, file_size: 42, mime_type: 'application/pdf',
    uploaded_by: project.student_id, sha256_hash: hash });
  return { doc, version };
}

async function snapshot(client, table, strip = []) {
  const expression = strip.length ? `to_jsonb(t) - $1::text[]` : 'to_jsonb(t)';
  return (await client.query(`select ${expression} as row from public.${table} t order by (${expression})::text`, strip.length ? [strip] : [])).rows.map(row => row.row);
}

async function beforeMigration({ number, client }) {
  if (number !== 18) return;
  for (const name of names) {
    await insert(client, 'auth.users', { id: ids[name], email: emailFor(name),
      raw_user_meta_data: { display_name: `Isolated ${name}` }, created_at: new Date() });
    await client.query('update public.profiles set role = $2 where id = $1', [ids[name], roleFor(name)]);
    if (roleFor(name) === 'student') {
      await insert(client, 'public.student_directory', { student_id: emailFor(name).split('@')[0],
        email: emailFor(name), first_name: 'Isolated', last_name: name });
    }
  }
  await insert(client, 'public.ise_project_advisors', { id: advisorId, display_name: 'Isolated advisor', primary_email: 'advisor@example.invalid' });
  const date = await dates(client);
  const states = { draft: 'draft', configuredDraft: 'draft', submitted: 'submitted', staffReview: 'staff_review',
    approval: 'approval_pending', revision: 'revision_required', completed: 'completed', closed: 'completed',
    rejected: 'rejected', cancelled: 'cancelled' };
  for (const [name, status] of Object.entries(states)) {
    const project = await insert(client, 'public.projects', { ...identityRow('student'),
      title: `Historical ${name}`, start_date: date.start, end_date: date.end, status,
      submitted_at: status === 'draft' ? null : new Date(Date.now() - 86400000),
      assigned_staff_id: name === 'draft' ? null : ids.staff });
    legacy[name] = project.id;
    if (!['configuredDraft', 'approval', 'revision', 'completed', 'closed'].includes(name)) continue;
    const { doc, version } = await preVersion(client, project);
    const completed = ['completed', 'closed'].includes(name);
    const step = await insert(client, 'public.workflow_steps', { project_id: project.id, name: 'Historical approval',
      step_order: 1, assignee_role: 'approver', mode: 'parallel', completion_rule: 'all',
      status: completed ? 'approved' : name === 'approval' ? 'in_progress' : 'not_started' });
    const assignment = await insert(client, 'public.workflow_assignments', { workflow_step_id: step.id,
      approver_id: ids.approver, status: completed ? 'approved' : 'waiting' });
    if (completed) {
      const action = await insert(client, 'public.approval_actions', { assignment_id: assignment.id, project_id: project.id,
        workflow_step_id: step.id, approver_id: ids.approver, decision: 'approved', document_version_id: version.id,
        document_sha256_hash: hash, approver_display_name: 'Historical approver', approver_role_at_approval: 'approver' });
      await insert(client, 'public.certificates', { project_id: project.id, document_version_id: version.id,
        document_sha256_hash: hash, verification_code: `isolated-${randomUUID()}` });
      const signedPath = `${project.id}/${doc.id}/v2-signed.pdf`;
      await storageObject(client, signedPath, 'approver');
      const signed = await insert(client, 'public.project_document_versions', { document_id: doc.id, version_number: 2,
        original_file_name: 'signed.pdf', storage_path: signedPath, file_size: 42, mime_type: 'application/pdf',
        uploaded_by: ids.approver, sha256_hash: 'b'.repeat(64), active: false });
      const asset = await insert(client, 'public.user_signature_assets', { user_id: ids.approver, method: 'uploaded',
        storage_path: `${ids.approver}/${randomUUID()}.png`, mime_type: 'image/png', file_size: 10 });
      await insert(client, 'public.approval_signature_stamps', { assignment_id: assignment.id, approval_action_id: action.id,
        signer_id: ids.approver, source_document_version_id: version.id, signed_document_version_id: signed.id,
        signature_asset_id: asset.id, page_number: 1, x_ratio: 0.1, y_ratio: 0.1, width_ratio: 0.2, height_ratio: 0.1,
        printed_name: 'Historical approver', role_at_signing: 'approver' });
    }
    if (name === 'closed') {
      const summary = await preVersion(client, project, 'Activity Summary Report');
      await insert(client, 'public.project_closures', { project_id: project.id, activity_confirmed: true,
        finance_confirmed: true, summary_document_version_id: summary.version.id, closed_by: ids.student });
    }
  }
  for (const table of tables.filter(table => !['project_upload_reservations'].includes(table))) {
    historical.set(table, await snapshot(client, table));
  }
  evidence('historical-fixtures-seeded', { beforeMigration: 18, projects: Object.keys(legacy).length,
    rowCounts: Object.fromEntries([...historical].map(([table, rows]) => [table, rows.length])) });
}

async function context(db) {
  const root = await db.connect();
  const service = await db.connect({ role: 'service_role' });
  const clients = new Map();
  const date = await dates(root);
  const actor = async name => {
    if (!clients.has(name)) clients.set(name, await db.connect(name === 'anon' ? { role: 'anon' }
      : { role: 'authenticated', userId: ids[name] }));
    return clients.get(name);
  };
  async function project(name = 'student', extra = {}, client) {
    const values = { ...identityRow(name), id: randomUUID(), title: `Isolated ${randomUUID()}`,
      start_date: date.start, end_date: date.end, intake_model: 'legacy', ...extra };
    if (roleFor(name) === 'student') {
      const directory = (await root.query('select * from public.student_directory where email = $1', [emailFor(name)])).rows[0];
      Object.assign(values, { student_directory_id: directory.id, requester_student_id: directory.student_id,
        requester_first_name: directory.first_name, requester_last_name: directory.last_name });
    }
    await insert(client ?? await actor(name), 'public.projects', values, { returning: false });
    return projectRow(root, values.id);
  }
  async function document(p, { name = 'student', type = 'Proposal', asService = true } = {}) {
    const doc = await insert(await actor(name), 'public.project_documents', { project_id: p.id,
      document_type: type, created_by: ids[name] });
    const file = { storagePath: `${p.id}/${doc.id}/v1-${randomUUID()}.pdf`, name: 'fixture.pdf',
      size: 42, type: 'application/pdf', sha256Hash: hash };
    await storageObject(service, file.storagePath, name);
    const version = await rpc(asService ? service : await actor(name), 'register_project_document_version',
      [doc.id, ids[name], JSON.stringify(file), null]);
    return { doc, version, file };
  }
  async function submitted() {
    const p = await project();
    const attachment = await document(p);
    await transition(await actor('student'), p.id, 'submit');
    return { ...attachment, p: await projectRow(root, p.id) };
  }
  async function claimed(owner = 'adminA') {
    const fixture = await submitted();
    await transition(await actor(owner), fixture.p.id, 'claim');
    return { ...fixture, p: await projectRow(root, fixture.p.id), owner };
  }
  async function passed(owner = 'adminA') {
    const fixture = await claimed(owner);
    await transition(await actor(owner), fixture.p.id, 'review_pass', { version: fixture.version.id });
    return { ...fixture, p: await projectRow(root, fixture.p.id) };
  }
  const steps = () => [
    { name: 'First faculty decision', role: 'approver', assignmentMode: 'specific_users', approverIds: [ids.approver, ids.approver2],
      mode: 'parallel', completionRule: 'all', requiresSignature: false },
    { name: 'Final staff decision', role: 'staff', assignmentMode: 'specific_users', approverIds: [ids.staff],
      mode: 'sequential', completionRule: 'any', requiresSignature: false },
  ];
  const save = (client, projectId, input = steps(), intent = 'save') => rpc(client, 'save_intake_workflow', [projectId, JSON.stringify(input), intent]);
  const activate = (client, projectId) => rpc(client, 'activate_intake_workflow', [projectId]);
  async function workflow(projectId) {
    return {
      steps: (await root.query('select * from public.workflow_steps where project_id = $1 order by step_order', [projectId])).rows,
      assignments: (await root.query(`select a.* from public.workflow_assignments a join public.workflow_steps s on s.id = a.workflow_step_id
        where s.project_id = $1 order by a.id`, [projectId])).rows,
    };
  }
  async function counts(projectId) {
    return (await root.query(`select
      (select count(*)::int from public.workflow_steps where project_id = $1) as steps,
      (select count(*)::int from public.workflow_steps where project_id = $1 and status = 'in_progress') as active_steps,
      (select count(*)::int from public.workflow_assignments a join public.workflow_steps s on s.id = a.workflow_step_id
        where s.project_id = $1 and s.status = 'in_progress' and a.invalidated_at is null) as active_assignments,
      (select count(*)::int from public.approval_actions where project_id = $1) as actions,
      (select count(*)::int from public.approval_signature_stamps t join public.approval_actions a on a.id = t.approval_action_id where a.project_id = $1) as stamps,
      (select count(*)::int from public.certificates where project_id = $1) as certificates,
      (select count(*)::int from public.notification_logs where project_id = $1 and assignment_id is not null) as assignment_notifications,
      (select count(*)::int from public.notification_logs where project_id = $1 and channel = 'email') as email_notifications`, [projectId])).rows[0];
  }
  async function independentRace(label, actorName, first, second, expectedSuccesses = 1) {
    const config = actorName === 'service' ? { role: 'service_role' } : { role: 'authenticated', userId: ids[actorName] };
    const a = await db.connect(config);
    const b = await db.connect(config);
    const pidA = (await a.query('select pg_backend_pid() as pid')).rows[0].pid;
    const pidB = (await b.query('select pg_backend_pid() as pid')).rows[0].pid;
    eq(pidA === pidB, false, 'Race requires distinct backend processes');
    await a.query('begin');
    let pending;
    try {
      const resultA = await first(a);
      pending = second(b).then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason }));
      let blocked = false;
      for (let attempt = 0; attempt < 150; attempt++) {
        blocked = (await root.query('select $1::int = any(pg_blocking_pids($2::int)) as blocked', [pidA, pidB])).rows[0].blocked;
        if (blocked) break;
        await delay(15);
      }
      ok(blocked, `${label}: competing operation must wait on the first backend`);
      await a.query('commit');
      const resultB = await pending;
      eq(1 + Number(resultB.status === 'fulfilled'), expectedSuccesses, `${label}: wrong number of successful operations`);
      if (resultB.status === 'rejected') ok(['P0001', '40001', '23505'].includes(resultB.reason.code), `${label}: unexpected race error ${resultB.reason.message}`);
      evidence('business-concurrency-verified', { label, backendPids: [pidA, pidB], lockWaitObserved: true,
        successes: 1 + Number(resultB.status === 'fulfilled'), losingError: resultB.reason?.message });
      return [resultA, resultB];
    } finally {
      await a.query('rollback');
      if (pending) await pending;
      await Promise.all([a.end(), b.end()]);
    }
  }
  return { db, root, service, actor, project, document, submitted, claimed, passed, steps, save, activate,
    workflow, counts, independentRace, close: async () => { await Promise.all([...clients.values(), root, service].map(client => client.end())); } };
}

const stages = [];
const stage = (name, run) => stages.push({ name, run });

async function schemaEvidence(root) {
  const catalog = {};
  const schemas = ['public', 'auth', 'storage'];
  catalog.columns = (await root.query(`select table_schema,table_name,column_name,ordinal_position,data_type,udt_name,
    is_nullable,column_default from information_schema.columns where table_schema=any($1::text[])
    order by table_schema,table_name,ordinal_position`, [schemas])).rows;
  catalog.constraints = (await root.query(`select n.nspname as schema,c.relname as table,k.conname,pg_get_constraintdef(k.oid) as definition
    from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname=any($1::text[]) order by n.nspname,c.relname,k.conname`, [schemas])).rows;
  catalog.functions = (await root.query(`select n.nspname as schema,p.proname,pg_get_function_identity_arguments(p.oid) as arguments,
    pg_get_functiondef(p.oid) as definition,p.proacl from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname=any($1::text[]) and p.prokind in ('f','p') order by n.nspname,p.proname,arguments`, [schemas])).rows;
  catalog.policies = (await root.query(`select * from pg_policies where schemaname=any($1::text[])
    order by schemaname,tablename,policyname`, [schemas])).rows;
  catalog.triggers = (await root.query(`select n.nspname as schema,c.relname as table,t.tgname,pg_get_triggerdef(t.oid) as definition
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    where not t.tgisinternal and n.nspname=any($1::text[]) order by n.nspname,c.relname,t.tgname`, [schemas])).rows;
  catalog.tables = (await root.query(`select n.nspname as schema,c.relname as name,c.relrowsecurity as rls,c.relforcerowsecurity as forced_rls
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname=any($1::text[])
    order by n.nspname,c.relname`, [schemas])).rows;
  const schemaSha256 = createHash('sha256').update(JSON.stringify(catalog)).digest('hex');
  evidence('intake-schema-snapshot', { schemaSha256, counts: Object.fromEntries(Object.entries(catalog).map(([key, rows]) => [key, rows.length])),
    publicTables: catalog.tables.filter(row => row.schema === 'public').map(row => row.name) });
  return schemaSha256;
}

stage('upgrade-preserves-history', async ({ root }) => {
  const intakeColumns = ['intake_model', 'case_claimed_at', 'initial_review_status', 'initial_review_by', 'initial_review_at',
    'initial_review_comment', 'reviewed_document_version_id', 'intake_review_snapshot', 'intake_revision', 'workflow_activated_at'];
  for (const [table, before] of historical) {
    eq(await snapshot(root, table, table === 'projects' ? intakeColumns : table === 'project_closures' ? ['summary_document_sha256_hash']
      : table === 'project_document_versions' ? ['signing_source_version_id', 'signing_assignment_id'] : []),
      before, `Migration upgrade rewrote historical ${table}`);
  }
  eq((await root.query('select distinct intake_model from public.projects')).rows, [{ intake_model: 'legacy' }]);
  eq((await root.query('select summary_document_sha256_hash from public.project_closures where project_id = $1', [legacy.closed])).rows[0].summary_document_sha256_hash, null);
  eq((await root.query(`select count(*)::int as n from public.project_document_versions
    where signing_source_version_id is not null or signing_assignment_id is not null`)).rows[0].n, 0);
});

stage('student-draft-and-direct-write-boundaries', async c => {
  const student = await c.actor('student');
  const p = await c.project('student', { intake_model: 'legacy', assigned_staff_id: ids.adminB,
    initial_review_status: 'passed', initial_review_by: ids.adminB, initial_review_comment: 'forged',
    workflow_activated_at: new Date(), intake_revision: 99, intake_review_snapshot: { forged: true } });
  eq(p.intake_model, 'officer_v1');
  eq([p.assigned_staff_id, p.initial_review_by, p.initial_review_comment, p.workflow_activated_at, p.intake_review_snapshot], [null, null, null, null, null]);
  eq([p.initial_review_status, p.intake_revision, p.submitted_at], ['not_started', 0, null]);
  for (const mutation of ["submitted_at = now() - interval '10 years'", "status = 'submitted'", "assigned_staff_id = $2",
    "initial_review_status = 'passed'", 'initial_review_by = $2', 'initial_review_at = now()',
    "initial_review_comment = 'forged review'", 'reviewed_document_version_id = $2',
    "intake_review_snapshot = '{}'::jsonb", 'workflow_activated_at = now()', "intake_model = 'legacy'", 'intake_revision = 40']) {
    await denied(student, `update public.projects set ${mutation} where id = $1`, mutation.includes('$2') ? [p.id, ids.adminA] : [p.id],
      { message: `Student direct ${mutation}` });
  }
  await denied(student, `insert into public.projects (title,student_id,start_date,end_date,status,submitted_at)
    values ('forged submitted', $1, current_date+365, current_date+370, 'submitted', now()-interval '10 years')`, [ids.student]);
  await denied(await c.actor('otherStudent'), "update public.projects set title = 'stolen' where id = $1", [p.id], { allowZero: true });
  await denyRpc(student, 'intake_project_transition', [p.id, 'submit', null, null, null, null], { match: /supporting document/i });
  await c.document(p);
  for (const name of ['student', 'adminA', 'anon']) {
    await denyRpc(await c.actor(name), 'intake_project_snapshot', [p.id], { match: /permission denied/i });
  }
  const before = Date.now();
  await transition(student, p.id, 'submit');
  const after = await projectRow(c.root, p.id);
  ok(after.submitted_at.getTime() >= before - 1000 && after.submitted_at.getTime() <= Date.now() + 1000, 'Submission timestamp must be stamped by the current DB statement');
  eq([after.status, after.assigned_staff_id, after.initial_review_status, after.intake_revision], ['submitted', null, 'not_started', 1]);
  eq(await c.counts(p.id), { steps: 0, active_steps: 0, active_assignments: 0, actions: 0, stamps: 0, certificates: 0, assignment_notifications: 0, email_notifications: 0 });
  await denied(student, "update public.projects set submitted_at = now()-interval '1 year' where id=$1", [p.id], { allowZero: true });
  for (const name of ['adminA', 'adminB']) {
    eq((await (await c.actor(name)).query('select id from public.projects where id=$1', [p.id])).rows, [{ id: p.id }]);
    eq((await (await c.actor(name)).query(`select v.id from public.project_document_versions v join public.project_documents d on d.id=v.document_id where d.project_id=$1`, [p.id])).rowCount, 1);
  }
  eq((await (await c.actor('otherStudent')).query('select id from public.projects where id=$1', [p.id])).rowCount, 0);
  eq((await (await c.actor('anon')).query('select id from public.projects where id=$1', [p.id])).rowCount, 0);
});

stage('claim-concurrency-and-role-boundaries', async c => {
  const { p } = await c.submitted();
  for (const name of ['student', 'otherStudent', 'staff', 'approver']) {
    await denyRpc(await c.actor(name), 'intake_project_transition', [p.id, 'claim', null, null, null, null], { match: /officer/i });
  }
  await denyRpc(await c.actor('anon'), 'intake_project_transition', [p.id, 'claim', null, null, null, null]);
  await c.independentRace('adminA versus adminB claim', 'adminA',
    a => transition(a, p.id, 'claim'),
    async b => {
      // Separate actor and separate backend, without switching the first session.
      await b.query(`select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claims',$2,false)`,
        [ids.adminB, JSON.stringify({ sub: ids.adminB, role: 'authenticated' })]);
      return transition(b, p.id, 'claim');
    });
  const result = await projectRow(c.root, p.id);
  eq([result.assigned_staff_id, result.status, result.initial_review_status], [ids.adminA, 'staff_review', 'in_review']);
  ok(result.case_claimed_at instanceof Date);
  eq((await c.root.query("select count(*)::int as n from public.audit_logs where entity_id=$1 and action='intake.claimed'", [p.id])).rows[0].n, 1);
  await denied(await c.actor('adminB'), 'update public.projects set assigned_staff_id=$2 where id=$1', [p.id, ids.adminB]);
});

stage('owner-review-revision-and-resubmission', async c => {
  const { p, version } = await c.claimed();
  const owner = await c.actor('adminA');
  for (const name of ['adminB', 'staff', 'student', 'approver']) {
    await denyRpc(await c.actor(name), 'intake_project_transition', [p.id, 'review_pass', null, null, version.id, null]);
  }
  await denyRpc(owner, 'intake_project_transition', [p.id, 'review_pass', null, null, randomUUID(), null], { match: /documents changed/i });
  await denyRpc(owner, 'intake_project_transition', [p.id, 'review_pass', null, null, version.id, 'submitted'], { match: /case changed/i });
  for (const action of ['revision', 'reject']) {
    for (const reason of [null, '    ', 'four']) {
      await denyRpc(owner, 'intake_project_transition', [p.id, action, reason, null, version.id, null], { match: /meaningful/i });
    }
  }
  await transition(owner, p.id, 'revision', { reason: 'Please clarify the proposed budget.', version: version.id });
  const revision = await projectRow(c.root, p.id);
  eq([revision.status, revision.initial_review_status, revision.assigned_staff_id], ['revision_required', 'revision_required', ids.adminA]);
  eq((await c.root.query('select reason,resolved_at from public.revision_requests where project_id=$1', [p.id])).rows,
    [{ reason: 'Please clarify the proposed budget.', resolved_at: null }]);
  await denyRpc(owner, 'intake_project_transition', [p.id, 'release', 'Return to incoming pool', null, null, null]);
  const edited = await (await c.actor('student')).query("update public.projects set abstract='Budget clarified' where id=$1 returning id", [p.id]);
  eq(edited.rowCount, 1);
  await transition(await c.actor('student'), p.id, 'submit');
  const resubmitted = await projectRow(c.root, p.id);
  eq([resubmitted.status, resubmitted.assigned_staff_id, resubmitted.initial_review_status], ['staff_review', ids.adminA, 'in_review']);
  eq(resubmitted.submitted_at, p.submitted_at);
  eq(resubmitted.intake_revision, 2);
  eq([resubmitted.initial_review_by, resubmitted.initial_review_at, resubmitted.intake_review_snapshot], [null, null, null]);
  ok((await c.root.query('select resolved_at from public.revision_requests where project_id=$1', [p.id])).rows[0].resolved_at instanceof Date);
  await transition(owner, p.id, 'review_pass', { version: version.id, reason: 'Budget is now clear' });
  const passed = await projectRow(c.root, p.id);
  eq([passed.status, passed.initial_review_status, passed.initial_review_by, passed.reviewed_document_version_id],
    ['staff_approved', 'passed', ids.adminA, version.id]);
  ok(passed.initial_review_at instanceof Date);
  eq(passed.intake_review_snapshot.documents.map(doc => [doc.version, doc.hash]), [[version.id, hash]]);
  eq(passed.intake_review_snapshot.abstract, 'Budget clarified');
  eq(await c.counts(p.id), { steps: 0, active_steps: 0, active_assignments: 0, actions: 0, stamps: 0, certificates: 0, assignment_notifications: 0, email_notifications: 0 });
  await denyRpc(owner, 'intake_project_transition', [p.id, 'review_pass', null, null, version.id, null]);
});

stage('rejection-is-terminal', async c => {
  const { p, version } = await c.claimed();
  await transition(await c.actor('adminA'), p.id, 'reject', { reason: 'Outside the permitted project scope', version: version.id });
  const rejected = await projectRow(c.root, p.id);
  eq([rejected.status, rejected.initial_review_status], ['rejected', 'rejected']);
  ok(rejected.rejected_at instanceof Date);
  await denyRpc(await c.actor('student'), 'intake_project_transition', [p.id, 'submit', null, null, null, null]);
  await denied(await c.actor('student'), "update public.projects set title='Revived' where id=$1", [p.id], { allowZero: true });
  await denyRpc(await c.actor('adminA'), 'save_intake_workflow', [p.id, JSON.stringify(c.steps()), 'save']);
  await denyRpc(await c.actor('adminA'), 'activate_intake_workflow', [p.id]);
  await denyRpc(await c.actor('adminA'), 'intake_project_transition', [p.id, 'release', 'Attempt terminal release', null, null, null]);
});

stage('workflow-draft-stable-ids-and-student-bypass', async c => {
  const { p } = await c.passed();
  const owner = await c.actor('adminA');
  const initial = await c.save(owner, p.id);
  eq(initial.notifyAssignmentIds, []);
  let saved = await c.workflow(p.id);
  eq(saved.steps.length, 2);
  eq(saved.assignments.length, 3);
  eq(saved.steps.map(step => step.status), ['not_started', 'not_started']);
  eq(saved.steps.map(step => [step.activated_at, step.started_at, step.completed_at]), [[null, null, null], [null, null, null]]);
  eq(saved.assignments.map(assignment => assignment.first_notification_at), [null, null, null]);
  const stepIds = saved.steps.map(step => step.id);
  const assignmentIds = saved.assignments.map(assignment => assignment.id);
  const reordered = c.steps().map((step, index) => ({ ...step, id: stepIds[index] })).reverse();
  await c.save(owner, p.id, reordered);
  saved = await c.workflow(p.id);
  eq(saved.steps.map(step => step.id), [...stepIds].reverse(), 'Reorder must retain step IDs');
  eq(saved.assignments.map(assignment => assignment.id), assignmentIds, 'Reorder must retain unchanged assignment IDs');
  const restored = await c.save(owner, p.id, c.steps(), 'restore_default');
  eq(restored.notifyAssignmentIds, []);
  eq((await c.workflow(p.id)).steps.map(step => step.id), [...stepIds].reverse(), 'Restore keeps slot IDs');
  eq((await projectRow(c.root, p.id)).workflow_activated_at, null);
  eq((await c.counts(p.id)).assignment_notifications, 0);
  await denyRpc(owner, '_save_project_workflow', [p.id, JSON.stringify(c.steps()), 'save'], { match: /permission denied/i });
  for (const name of ['student', 'otherStudent', 'staff', 'approver', 'adminB']) {
    const actor = await c.actor(name);
    for (const entrypoint of ['save_student_project_workflow', 'save_intake_workflow', '_save_project_workflow']) {
      await denyRpc(actor, entrypoint, [p.id, JSON.stringify(c.steps()), 'save']);
    }
    await denyRpc(actor, 'activate_intake_workflow', [p.id]);
  }
  const probeFailures = [];
  const probe = async run => {
    try { await run(); }
    catch (error) {
      probeFailures.push(error);
      evidence('intake-probe-failed', { stage: 'workflow-draft-stable-ids-and-student-bypass', error: error.message });
    }
  };
  for (const name of ['student', 'adminA']) {
    const actor = await c.actor(name);
    await probe(() => denied(actor, "update public.workflow_steps set name='Forged config' where id=$1", [saved.steps[0].id], { allowZero: true }));
    await probe(() => denied(actor, 'delete from public.workflow_steps where id=$1', [saved.steps[0].id], { allowZero: true }));
    await probe(() => denied(actor, `insert into public.workflow_steps(project_id,name,step_order,assignee_role,mode,completion_rule)
      values ($1,'Bypass',100,'approver','parallel','any')`, [p.id]));
    await probe(() => denied(actor, "update public.workflow_assignments set approver_id=$2 where id=$1", [saved.assignments[0].id, ids.adminB], { allowZero: true }));
    await probe(() => denied(actor, 'delete from public.workflow_assignments where id=$1', [saved.assignments[0].id], { allowZero: true }));
    await probe(() => denied(actor, 'insert into public.workflow_assignments(workflow_step_id,approver_id) values ($1,$2)', [saved.steps[0].id, ids.adminB]));
  }
  if (probeFailures.length) throw new AggregateError(probeFailures, probeFailures.map(error => error.message).join('; '));
});

stage('workflow-row-relocation-cannot-escape-intake-guards', async c => {
  const owner = await c.actor('adminA');
  for (const activated of [false, true]) {
    const f = await c.passed();
    await c.save(owner, f.p.id);
    if (activated) await c.activate(owner, f.p.id);
    const source = await c.workflow(f.p.id);
    const target = await c.project('adminA');
    await rpc(owner, 'save_student_project_workflow', [target.id,
      JSON.stringify([{ ...c.steps()[0], approverIds: [ids.approver2] }]), 'save']);
    const destination = await c.workflow(target.id);
    eq((await projectRow(c.root, target.id)).intake_model, 'legacy');
    // Avoid unique-order and assignment-uniqueness collisions: these must be
    // guard denials, not unrelated constraints accidentally concealing a bypass.
    await denied(owner, 'update public.workflow_steps set project_id=$2,step_order=100 where id=$1',
      [source.steps[0].id, target.id], { message: `${activated ? 'Active' : 'Draft'} officer step moved into legacy`, match: /cannot be moved/i });
    const assignment = source.assignments.find(row => row.approver_id === ids.approver);
    await denied(owner, 'update public.workflow_assignments set workflow_step_id=$2 where id=$1',
      [assignment.id, destination.steps[0].id], { message: `${activated ? 'Active' : 'Draft'} officer assignment moved into legacy`, match: /cannot be moved/i });
    await denied(await c.actor('approver'), 'update public.workflow_assignments set workflow_step_id=$2 where id=$1',
      [assignment.id, destination.steps[0].id], { message: 'Assignee used self-update policy to relocate into a legacy step', match: /cannot be moved/i });
    eq(await c.workflow(f.p.id), source, 'Denied relocation must leave officer rows unchanged');
    eq(await c.workflow(target.id), destination, 'Denied relocation must leave legacy target unchanged');
    // A genuine legacy-to-legacy move remains permitted by the old admin policy.
    const otherLegacy = await c.project('adminA');
    eq((await owner.query('update public.workflow_steps set project_id=$2,step_order=100 where id=$1 returning id',
      [destination.steps[0].id, otherLegacy.id])).rowCount, 1);
    eq((await c.workflow(otherLegacy.id)).steps[0].id, destination.steps[0].id);
  }
});

stage('activation-validations-current-snapshot-and-assignees', async c => {
  const owner = await c.actor('adminA');
  const noSteps = await c.passed();
  await denyRpc(owner, 'activate_intake_workflow', [noSteps.p.id], { match: /complete.*workflow step/i });
  const unreviewed = await c.claimed();
  await denyRpc(owner, 'save_intake_workflow', [unreviewed.p.id, JSON.stringify(c.steps()), 'save'], { match: /passed intake review/i });
  await denyRpc(owner, 'activate_intake_workflow', [unreviewed.p.id], { match: /passed intake review/i });
  const f = await c.passed();
  for (const invalid of [[], [{ ...c.steps()[0], approverIds: [ids.student] }],
    [{ ...c.steps()[0], completionRule: 'minimum', minimumApprovals: 3 }],
    [{ ...c.steps()[0], approverIds: [ids.approver, ids.approver] }]]) {
    await denyRpc(owner, 'save_intake_workflow', [f.p.id, JSON.stringify(invalid), 'save']);
  }
  await c.save(owner, f.p.id);
  await c.root.query("update public.projects set abstract='Changed after review' where id=$1", [f.p.id]);
  await denyRpc(owner, 'activate_intake_workflow', [f.p.id], { match: /changed.*repeat.*review/i });
  await c.root.query('update public.projects set abstract=null where id=$1', [f.p.id]);
  const second = { ...f.file, storagePath: `${f.p.id}/${f.doc.id}/v2-current.pdf`, sha256Hash: 'c'.repeat(64) };
  await storageObject(c.service, second.storagePath, 'student');
  await denyRpc(c.service, 'register_project_document_version', [f.doc.id, ids.student, JSON.stringify(second), f.version.id],
    { match: /Supporting documents require/i });
  // Defense in depth: an invalid review pointer must also block activation.
  await c.root.query('update public.projects set reviewed_document_version_id=$2 where id=$1', [f.p.id, randomUUID()]);
  await denyRpc(owner, 'activate_intake_workflow', [f.p.id], { match: /changed.*repeat.*review/i });
  await c.root.query('update public.projects set reviewed_document_version_id=$2 where id=$1', [f.p.id, f.version.id]);
  const eligibility = await c.passed();
  await c.save(owner, eligibility.p.id);
  await c.root.query('update public.profiles set is_active=false where id=$1', [ids.approver2]);
  try { await denyRpc(owner, 'activate_intake_workflow', [eligibility.p.id], { match: /eligible active assignees/i }); }
  finally { await c.root.query('update public.profiles set is_active=true where id=$1', [ids.approver2]); }
  await c.root.query("update public.profiles set role='staff' where id=$1", [ids.approver2]);
  try { await denyRpc(owner, 'activate_intake_workflow', [eligibility.p.id], { match: /eligible active assignees/i }); }
  finally { await c.root.query("update public.profiles set role='approver' where id=$1", [ids.approver2]); }
  eq((await c.counts(eligibility.p.id)).active_steps, 0);
  eq((await c.counts(eligibility.p.id)).assignment_notifications, 0);
});

stage('activation-real-concurrency-idempotence-notifications', async c => {
  const { p } = await c.passed();
  await c.save(await c.actor('adminA'), p.id);
  const [first, second] = await c.independentRace('activate intake workflow', 'adminA',
    actor => c.activate(actor, p.id), actor => c.activate(actor, p.id), 2);
  eq([first.alreadyActivated, second.value.alreadyActivated], [false, true]);
  eq([first.notifyAssignmentIds, second.value.notifyAssignmentIds], [[], []]);
  const current = await projectRow(c.root, p.id);
  eq([current.status, current.assigned_staff_id], ['approval_pending', ids.adminA]);
  ok(current.workflow_activated_at instanceof Date);
  const wf = await c.workflow(p.id);
  eq(wf.steps.map(step => step.status), ['in_progress', 'waiting']);
  ok(wf.steps[0].activated_at instanceof Date && wf.steps[0].started_at instanceof Date);
  eq(wf.steps[1].activated_at, null);
  const notifications = (await c.root.query(`select recipient_id,assignment_id,channel,type,dedupe_key from public.notification_logs
    where project_id=$1 and assignment_id is not null order by recipient_id`, [p.id])).rows;
  eq(notifications.length, 2);
  eq(notifications.map(row => row.recipient_id).sort(), [ids.approver, ids.approver2].sort());
  ok(notifications.every(row => row.channel === 'in_app' && row.type === 'initial_notification'
    && row.dedupe_key === `${row.assignment_id}:initial_notification:in_app`));
  eq(new Set(notifications.map(row => row.dedupe_key)).size, 2);
  const beforeCounts = await c.counts(p.id);
  eq(beforeCounts.active_assignments, 2);
  eq(beforeCounts.email_notifications, 0);
  const beforeLogs = (await c.root.query("select count(*)::int as n from public.audit_logs where entity_id=$1 and action='workflow.activated_by_case_owner'", [p.id])).rows[0].n;
  eq(beforeLogs, 1);
  eq((await c.activate(await c.actor('adminA'), p.id)).alreadyActivated, true);
  eq(await c.counts(p.id), beforeCounts);
  eq((await c.root.query("select count(*)::int as n from public.audit_logs where entity_id=$1 and action='workflow.activated_by_case_owner'", [p.id])).rows[0].n, 1);
  await denyRpc(await c.actor('adminA'), 'save_intake_workflow', [p.id, JSON.stringify(c.steps()), 'save']);
  await denyRpc(await c.actor('student'), 'save_student_project_workflow', [p.id, JSON.stringify(c.steps()), 'save']);
  await denyRpc(await c.actor('adminA'), 'intake_project_transition', [p.id, 'release', 'Cannot release active workflow', null, null, null]);
});

stage('release-and-reassign-preserve-approval-evidence', async c => {
  const adminA = await c.actor('adminA');
  const adminB = await c.actor('adminB');
  const draft = await c.passed();
  await c.save(adminA, draft.p.id);
  const draftWorkflow = await c.workflow(draft.p.id);
  for (const action of ['release', 'reassign']) {
    for (const reason of [null, 'four']) {
      await denyRpc(adminA, 'intake_project_transition', [draft.p.id, action, reason, ids.adminB, null, null]);
    }
  }
  for (const target of [ids.student, ids.staff, ids.approver, ids.adminA, null]) {
    await denyRpc(adminA, 'intake_project_transition', [draft.p.id, 'reassign', 'Invalid target owner test', target, null, null]);
  }
  await transition(adminB, draft.p.id, 'release', { reason: 'Return to incoming pool for balancing' });
  const released = await projectRow(c.root, draft.p.id);
  eq([released.assigned_staff_id, released.case_claimed_at, released.status, released.initial_review_status,
    released.initial_review_by, released.intake_review_snapshot], [null, null, 'submitted', 'not_started', null, null]);
  eq(await c.workflow(draft.p.id), draftWorkflow, 'Release must not rewrite a draft workflow');
  await transition(adminB, draft.p.id, 'claim');
  eq((await projectRow(c.root, draft.p.id)).assigned_staff_id, ids.adminB);
  const f = await c.passed();
  await c.save(adminA, f.p.id);
  await c.activate(adminA, f.p.id);
  const workflow = await c.workflow(f.p.id);
  const assignment = workflow.assignments.find(row => row.approver_id === ids.approver);
  const action = await insert(c.service, 'public.approval_actions', { assignment_id: assignment.id, project_id: f.p.id,
    workflow_step_id: assignment.workflow_step_id, approver_id: ids.approver, decision: 'approved',
    document_version_id: f.version.id, document_sha256_hash: hash, approver_display_name: 'Isolated approver',
    approver_role_at_approval: 'approver' });
  const beforeActions = (await c.root.query('select * from public.approval_actions where project_id=$1 order by id', [f.p.id])).rows;
  const beforeNotifications = (await c.counts(f.p.id)).assignment_notifications;
  await denyRpc(await c.actor('staff'), 'intake_project_transition', [f.p.id, 'reassign', 'Unauthorized transfer', ids.adminB, null, null]);
  await transition(adminB, f.p.id, 'reassign', { reason: 'Officer workload transfer after activation', owner: ids.adminB });
  eq((await projectRow(c.root, f.p.id)).assigned_staff_id, ids.adminB);
  eq(await c.workflow(f.p.id), workflow);
  eq((await c.root.query('select * from public.approval_actions where project_id=$1 order by id', [f.p.id])).rows, beforeActions);
  eq((await c.counts(f.p.id)).assignment_notifications, beforeNotifications);
  eq((await c.root.query('select id from public.approval_actions where id=$1', [action.id])).rowCount, 1);
  const audit = (await c.root.query("select actor_id,metadata from public.audit_logs where entity_id=$1 and action='intake.reassigned'", [f.p.id])).rows;
  eq(audit.length, 1);
  eq(audit[0].actor_id, ids.adminB);
  eq([audit[0].metadata.previousOwnerId, audit[0].metadata.caseOwnerId, audit[0].metadata.reason],
    [ids.adminA, ids.adminB, 'Officer workload transfer after activation']);
  await denyRpc(adminA, 'activate_intake_workflow', [f.p.id]);
  eq((await c.activate(adminB, f.p.id)).alreadyActivated, true);
});

stage('inactive-and-demoted-owner-have-no-authority', async c => {
  const adminB = await c.actor('adminB');
  for (const name of ['inactiveOwner', 'demotedOwner']) {
    const f = await c.passed(name);
    const owner = await c.actor(name);
    if (name === 'inactiveOwner') await c.root.query('update public.profiles set is_active=false where id=$1', [ids[name]]);
    else await c.root.query("update public.profiles set role='staff' where id=$1", [ids[name]]);
    try {
      eq((await owner.query('select public.is_intake_officer() as officer,public.is_intake_case_owner($1) as owner', [f.p.id])).rows[0],
        { officer: false, owner: false });
      eq((await projectRow(c.root, f.p.id)).assigned_staff_id, ids[name], 'Stale owner identity must remain recorded');
      await denyRpc(owner, 'save_intake_workflow', [f.p.id, JSON.stringify(c.steps()), 'save']);
      await denyRpc(owner, 'activate_intake_workflow', [f.p.id]);
      await denyRpc(owner, 'intake_project_transition', [f.p.id, 'release', 'Inactive owner attempted release', null, null, null]);
      await denied(owner, "update public.projects set title='Stale owner write' where id=$1", [f.p.id], { allowZero: true });
      await denyRpc(adminB, 'intake_project_transition', [f.p.id, 'reassign', 'Cannot target stale officer', ids[name], null, null]);
      await transition(adminB, f.p.id, 'reassign', { reason: 'Explicit stale owner remediation', owner: ids.adminB });
      eq((await projectRow(c.root, f.p.id)).assigned_staff_id, ids.adminB);
      await c.save(adminB, f.p.id);
    } finally {
      await c.root.query("update public.profiles set role='admin',is_active=true where id=$1", [ids[name]]);
    }
  }
  const student = await c.actor('inactiveStudent');
  await c.root.query('update public.profiles set is_active=false where id=$1', [ids.inactiveStudent]);
  try {
    await denied(student, `insert into public.projects(title,student_id,requester_id,requester_auth_user_id,start_date,end_date)
      values ('inactive insert',$1,$1,$1,current_date+365,current_date+370)`, [ids.inactiveStudent]);
    eq((await student.query('select id from public.projects')).rowCount, 0);
  } finally { await c.root.query('update public.profiles set is_active=true where id=$1', [ids.inactiveStudent]); }
  const forgedJwt = await c.db.connect({ role: 'authenticated', userId: ids.student,
    claims: { app_metadata: { role: 'admin' }, user_role: 'admin' } });
  try { eq((await forgedJwt.query('select public.is_intake_officer() as officer')).rows[0].officer, false); }
  finally { await forgedJwt.end(); }
});

stage('approval-actor-and-self-open-stale-role-enforcement', async c => {
  const f = await c.passed();
  const input = [{ ...c.steps()[0], approverIds: [ids.staleApprover] }];
  await c.save(await c.actor('adminA'), f.p.id, input);
  await c.activate(await c.actor('adminA'), f.p.id);
  const wf = await c.workflow(f.p.id);
  const assignment = wf.assignments[0];
  const actor = await c.actor('staleApprover');
  eq((await actor.query("update public.workflow_assignments set status='opened' where id=$1 returning id", [assignment.id])).rowCount, 1);
  const opened = (await c.root.query('select first_opened_at,last_opened_at from public.workflow_assignments where id=$1', [assignment.id])).rows[0];
  ok(opened.first_opened_at instanceof Date && opened.last_opened_at instanceof Date);
  const actionSql = `insert into public.approval_actions(assignment_id,project_id,workflow_step_id,approver_id,decision,
    document_version_id,document_sha256_hash,approver_display_name,approver_role_at_approval)
    values ($1,$2,$3,$4,'approved',$5,$6,'Isolated signer','approver')`;
  const params = [assignment.id, f.p.id, wf.steps[0].id, ids.staleApprover, f.version.id, hash];
  const actorFailures = [];
  const probe = async (label, run) => {
    try { await run(); }
    catch (error) {
      actorFailures.push(error);
      evidence('intake-probe-failed', { stage: 'approval-actor-and-self-open-stale-role-enforcement', label, error: error.message });
    }
  };
  // Browser-authenticated writes cannot bypass the trusted officer approval path.
  await denied(actor, actionSql, params);
  await denied(await c.actor('adminA'), actionSql, [...params.slice(0, 3), ids.adminA, ...params.slice(4)]);
  for (const demotedRole of ['student', 'staff']) {
    await c.root.query('update public.profiles set role=$2 where id=$1', [ids.staleApprover, demotedRole]);
    try {
      await probe(`${demotedRole} demotion self-open`, () => denied(actor, "update public.workflow_assignments set status='opened' where id=$1", [assignment.id], { allowZero: true }));
      await probe(`${demotedRole} demotion direct approval`, () => denied(actor, actionSql, params));
      // Even trusted server writes must re-check the current profile and assignment.
      await probe(`${demotedRole} demotion service approval`, () => denied(c.service, actionSql, params, { match: /assignment|approver role/i }));
    } finally { await c.root.query("update public.profiles set role='approver' where id=$1", [ids.staleApprover]); }
  }
  await c.root.query('update public.profiles set is_active=false where id=$1', [ids.staleApprover]);
  try {
    await denied(actor, "update public.workflow_assignments set status='opened' where id=$1", [assignment.id], { allowZero: true });
    await denied(c.service, actionSql, params, { match: /active assignment/i });
  } finally { await c.root.query('update public.profiles set is_active=true where id=$1', [ids.staleApprover]); }
  const decisionAudits = client => client.query(`select actor_id,entity_type,created_by,metadata from public.audit_logs
    where entity_id=$1 and action='approval.decision_recorded' order by id`, [f.p.id]);
  eq((await decisionAudits(c.root)).rowCount, 0, 'Failed authorization probes must not leave approval audits');
  await c.service.query('begin');
  let approval;
  try {
    approval = await insert(c.service, 'public.approval_actions', { assignment_id: assignment.id, project_id: f.p.id,
      workflow_step_id: wf.steps[0].id, approver_id: ids.staleApprover, decision: 'approved',
      document_version_id: f.version.id, document_sha256_hash: hash,
      approver_display_name: 'Isolated eligible signer', approver_role_at_approval: 'approver' });
    eq((await decisionAudits(c.service)).rows, [{ actor_id: ids.staleApprover, entity_type: 'project', created_by: ids.staleApprover,
      metadata: { assignmentId: assignment.id, approvalActionId: approval.id, decision: 'approved',
        previousAssignmentState: 'opened', documentVersionId: f.version.id, documentHash: hash } }],
    'Service approval must create its exact audit inside the decision transaction');
    eq((await decisionAudits(c.root)).rowCount, 0, 'Uncommitted approval audit must be invisible to independent connections');
    await c.service.query('commit');
  } finally { await c.service.query('rollback'); }
  eq((await c.counts(f.p.id)).actions, 1);
  eq((await decisionAudits(c.root)).rowCount, 1);
  // The BEFORE INSERT trigger runs again, then the unique assignment constraint
  // rejects the action. Its tentative audit must unwind with that same statement.
  assertions++;
  await assert.rejects(() => c.service.query(actionSql, params), error => error.code === '23505');
  eq((await decisionAudits(c.root)).rows.map(row => row.metadata.approvalActionId), [approval.id],
    'A failed action INSERT must not leave an orphan or duplicate decision audit');
  if (actorFailures.length) throw new AggregateError(actorFailures, actorFailures.map(error => error.message).join('; '));
});

stage('legacy-and-nonstudent-requester-compatibility', async c => {
  const student = await c.actor('student');
  eq((await student.query("update public.projects set title='Historical own draft edited' where id=$1 returning id", [legacy.draft])).rowCount, 1);
  const originalIds = (await c.workflow(legacy.configuredDraft)).steps.map(step => step.id);
  const input = [{ ...c.steps()[0], id: originalIds[0] }];
  const result = await rpc(student, 'save_student_project_workflow', [legacy.configuredDraft, JSON.stringify(input), 'save']);
  eq(result.notifyAssignmentIds, []);
  eq((await c.workflow(legacy.configuredDraft)).steps.map(step => step.id), originalIds);
  eq((await projectRow(c.root, legacy.configuredDraft)).intake_model, 'legacy');
  const submission = await rpc(student, 'save_student_project_workflow', [legacy.submitted, JSON.stringify(c.steps()), 'save']);
  eq(submission.notifyAssignmentIds.length, 2, 'Legacy saver must still return first-step assignment IDs');
  eq((await projectRow(c.root, legacy.submitted)).status, 'approval_pending');
  eq((await projectRow(c.root, legacy.submitted)).workflow_activated_at, null);
  await denyRpc(await c.actor('adminA'), 'intake_project_transition', [legacy.draft, 'claim', null, null, null, null]);
  await denyRpc(await c.actor('adminA'), 'save_intake_workflow', [legacy.draft, JSON.stringify(c.steps()), 'save']);
  for (const name of ['staff', 'approver', 'adminA']) {
    const p = await c.project(name, { intake_model: 'officer_v1' });
    eq(p.intake_model, 'legacy', 'Nonstudent clients cannot opt into officer intake');
    const actor = await c.actor(name);
    const input = c.steps().map(step => ({ ...step, approverIds: step.approverIds.filter(id => id !== ids[name]) }))
      .filter(step => step.approverIds.length > 0);
    await rpc(actor, 'save_student_project_workflow', [p.id, JSON.stringify(input), 'save']);
    eq((await c.workflow(p.id)).steps.length, input.length);
    eq((await projectRow(c.root, p.id)).status, 'draft');
    const updated = await actor.query("update public.projects set status='submitted' where id=$1 returning submitted_at", [p.id]);
    eq(updated.rowCount, 1);
    ok(updated.rows[0].submitted_at instanceof Date);
    eq((await rpc(actor, 'save_student_project_workflow', [p.id, JSON.stringify(input), 'restore_default'])).notifyAssignmentIds.length,
      input[0].approverIds.length);
    eq((await projectRow(c.root, p.id)).status, 'approval_pending');
  }
  eq((await c.root.query('select count(*)::int as n from public.certificates where project_id=any($1::uuid[])', [[legacy.completed, legacy.closed]])).rows[0].n, 2);
});

stage('document-integrity-integration-and-replacement-race', async c => {
  const p = await c.project();
  const f = await c.document(p);
  const student = await c.actor('student');
  const next = { ...f.file, storagePath: `${p.id}/${f.doc.id}/v2-next.pdf`, sha256Hash: 'd'.repeat(64) };
  await storageObject(c.service, next.storagePath, 'student');
  await denyRpc(student, 'register_project_document_version', [f.doc.id, ids.student, JSON.stringify(next), f.version.id], { match: /trusted service actor/i });
  const malformed = { ...next, size: 999 };
  await denyRpc(c.service, 'register_project_document_version', [f.doc.id, ids.student, JSON.stringify(malformed), f.version.id], { match: /metadata/i });
  eq((await c.root.query('select id from public.project_document_versions where document_id=$1 and active', [f.doc.id])).rows, [{ id: f.version.id }]);
  const alternate = { ...next, storagePath: `${p.id}/${f.doc.id}/v2-alternate.pdf`, sha256Hash: 'e'.repeat(64) };
  await storageObject(c.service, alternate.storagePath, 'student');
  await c.independentRace('replace active document compare-and-swap', 'service',
    actor => rpc(actor, 'register_project_document_version', [f.doc.id, ids.student, JSON.stringify(next), f.version.id]),
    actor => rpc(actor, 'register_project_document_version', [f.doc.id, ids.student, JSON.stringify(alternate), f.version.id]));
  const versions = (await c.root.query('select id,active,version_number from public.project_document_versions where document_id=$1 order by version_number', [f.doc.id])).rows;
  eq(versions.map(row => [row.version_number, row.active]), [[1, false], [2, true]]);
  await denied(c.service, "update public.project_document_versions set sha256_hash=$2 where id=$1", [versions[1].id, 'f'.repeat(64)], { match: /immutable/i });
  await denied(c.service, "update storage.objects set metadata='{}' where name=$1", [next.storagePath], { match: /cannot be overwritten/i });
  await denied(c.service, 'delete from storage.objects where name=$1', [next.storagePath], { match: /cannot be deleted/i });
  await denied(await c.actor('adminA'), "update public.project_documents set document_type='Changed evidence type' where id=$1", [f.doc.id], { allowZero: true, match: /immutable/i });
  await denied(c.service, 'delete from public.project_document_versions where id=(select document_version_id from public.certificates where project_id=$1)',
    [legacy.completed], { match: /referenced document evidence/i });
});

stage('reservation-service-boundaries-and-finalize-cleanup-race', async c => {
  const reserve = (actor, id, files) => rpc(actor, 'reserve_project_upload', [id, ids.student, JSON.stringify(files)]);
  const claim = (actor, id, operation) => rpc(actor, 'claim_project_upload', [id, ids.student, operation]);
  const complete = (actor, id, success) => rpc(actor, 'complete_project_upload', [id, ids.student, success]);
  const id = randomUUID();
  for (const name of ['student', 'adminA', 'anon']) {
    const actor = await c.actor(name);
    await denyRpc(actor, 'reserve_project_upload', [id, ids.student, '[]'], { match: /permission denied/i });
    await denyRpc(actor, 'claim_project_upload', [id, ids.student, 'finalize'], { match: /permission denied/i });
    await denyRpc(actor, 'complete_project_upload', [id, ids.student, true], { match: /permission denied/i });
  }
  eq((await reserve(c.service, id, [])).state, 'prepared');
  await c.independentRace('reservation finalize versus cleanup', 'service',
    actor => claim(actor, id, 'finalize'), actor => claim(actor, id, 'cleanup'));
  await denyRpc(c.service, 'complete_project_upload', [id, ids.student, true], { match: /owned project/i });
  eq((await complete(c.service, id, false)).state, 'abandoned');
  await denyRpc(c.service, 'claim_project_upload', [id, ids.student, 'finalize']);
  eq((await claim(c.service, id, 'cleanup')).state, 'cleaning');
  eq((await complete(c.service, id, true)).state, 'abandoned');
  const finalId = randomUUID();
  const docId = randomUUID();
  const file = { documentId: docId, storagePath: `${finalId}/${docId}/v1-reserved.pdf`,
    name: 'reserved.pdf', size: 42, type: 'application/pdf', sha256Hash: hash };
  await reserve(c.service, finalId, [file]);
  await storageObject(c.service, file.storagePath, 'student');
  await denied(await c.actor('student'), `insert into public.projects(id,title,student_id,requester_id,requester_auth_user_id,start_date,end_date)
    values ($1,'Prepared reservation bypass',$2,$2,$2,current_date+365,current_date+370)`, [finalId, ids.student]);
  await claim(c.service, finalId, 'finalize');
  // The service path is intentional: integration chooses officer_v1 explicitly
  // after authorizing the student; authenticated inserts are DB-forced separately.
  const p = await c.project('student', { id: finalId, intake_model: 'officer_v1' }, c.service);
  await insert(c.service, 'public.project_documents', { id: docId, project_id: p.id, document_type: 'Proposal' });
  // Exercise main's direct service INSERT path, not only the registration RPC.
  await insert(c.service, 'public.project_document_versions', { document_id: docId, version_number: 1,
    original_file_name: file.name, storage_path: file.storagePath, file_size: file.size, mime_type: file.type,
    uploaded_by: ids.student, sha256_hash: file.sha256Hash });
  eq((await complete(c.service, finalId, true)).state, 'finalized');
  await denyRpc(c.service, 'claim_project_upload', [finalId, ids.student, 'cleanup']);
  await denyRpc(c.service, 'complete_project_upload', [finalId, ids.student, true]);
  eq((await projectRow(c.root, finalId)).intake_model, 'officer_v1');
});

stage('deadline-only-compatibility-without-intake-control-bypass', async c => {
  const f = await c.passed();
  await c.save(await c.actor('adminA'), f.p.id);
  await c.activate(await c.actor('adminA'), f.p.id);
  const workflow = await c.workflow(f.p.id);
  for (const name of ['adminA', 'adminB', 'staff']) {
    const actor = await c.actor(name);
    eq((await actor.query('select public.can_manage_project_deadlines($1) as allowed', [f.p.id])).rows[0].allowed, true);
    eq((await actor.query(`update public.projects set opening_deadline=opening_deadline-1,
      closure_deadline=closure_deadline+1 where id=$1 returning id`, [f.p.id])).rowCount, 1,
    `${name} must retain narrow deadline management after activation`);
    for (const mutation of ['assigned_staff_id=$2', "status='completed'", "initial_review_comment='forged mixed review'", "title='smuggled mixed title'"]) {
      await denied(actor, `update public.projects set opening_deadline=opening_deadline-1,${mutation} where id=$1`,
        mutation.includes('$2') ? [f.p.id, ids.adminB] : [f.p.id], { message: `${name} mixed deadline/control update` });
    }
    await denied(actor, `update public.projects set opening_deadline=public.project_opening_deadline(start_date,travel_requirement)+1
      where id=$1`, [f.p.id], { match: /cannot be later/i });
    await denied(actor, 'update public.projects set closure_deadline=end_date-1 where id=$1', [f.p.id], { match: /on or after/i });
  }
  for (const name of ['student', 'approver', 'otherStudent']) {
    await denied(await c.actor(name), 'update public.projects set opening_deadline=opening_deadline-1 where id=$1', [f.p.id], { allowZero: true });
  }
  eq(await c.workflow(f.p.id), workflow);
  const after = await projectRow(c.root, f.p.id);
  eq([after.status, after.assigned_staff_id, after.initial_review_comment], ['approval_pending', ids.adminA, null]);
  // The pre-existing 017 closure lock must remain effective for both roles.
  for (const name of ['adminA', 'staff']) {
    await denied(await c.actor(name), 'update public.projects set closure_deadline=closure_deadline+1 where id=$1',
      [legacy.closed], { match: /after project closure/i });
  }
});

stage('case-owner-is-not-an-independent-certifier', async c => {
  const f = await c.passed();
  await denied(await c.actor('adminA'), `insert into public.certificates(project_id,document_version_id,document_sha256_hash,verification_code)
    values ($1,$2,$3,$4)`, [f.p.id, f.version.id, hash, `forged-${randomUUID()}`],
  { message: 'A case owner must not certify an initial review with no approval assignments or actions' });
  eq((await c.counts(f.p.id)).certificates, 0);
});

export async function verifyIntakeDb(options = {}) {
  assertions = 0;
  outcomes.length = 0;
  const { stagePrefix = '', ...runnerOptions } = options;
  const selected = stages.filter(item => item.name.startsWith(stagePrefix));
  assert(selected.length > 0, `No stages match ${stagePrefix}`);
  await withIsolatedPostgres(async db => {
    const c = await context(db);
    try {
      const schemaSha256 = await schemaEvidence(c.root);
      for (const item of selected) {
        const started = Date.now();
        const before = assertions;
        evidence('intake-stage-started', { stage: item.name });
        try {
          await item.run(c);
          outcomes.push({ stage: item.name, passed: true, assertions: assertions - before });
          evidence('intake-stage-passed', { ...outcomes.at(-1), elapsedMs: Date.now() - started });
        } catch (error) {
          const result = { stage: item.name, passed: false, assertions: assertions - before,
            error: error.message, sqlState: error.code, detail: error.detail, hint: error.hint,
            stack: error.stack?.split('\n').slice(0, 6).join('\n') };
          outcomes.push(result);
          evidence('intake-stage-failed', result);
        }
      }
      const rowCounts = {};
      for (const table of tables) rowCounts[table] = (await c.root.query(`select count(*)::int as n from public.${table}`)).rows[0].n;
      rowCounts.storage_objects = (await c.root.query('select count(*)::int as n from storage.objects')).rows[0].n;
      evidence('intake-db-summary', { passedStages: outcomes.filter(result => result.passed).length,
        failedStages: outcomes.filter(result => !result.passed).length, assertions, historicalProjects: Object.keys(legacy).length,
        migrationCount: db.migrations.length, migrationHashes: db.migrations, schemaSha256, rowCounts,
        limitations: ['SQL Storage metadata only; no real bytes, Auth/Storage HTTP, emails or app-server behavior'] });
    } finally { await c.close(); }
  }, { ...runnerOptions, requireThrough: 20, beforeMigration });
  if (outcomes.some(result => !result.passed)) throw new Error(`${outcomes.filter(result => !result.passed).length} intake DB stage(s) failed; see intake-stage-failed evidence`);
  return { assertions, stages: outcomes.length };
}

async function main() {
  const options = {};
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--tooling-root=')) options.toolingRoot = arg.slice('--tooling-root='.length);
    else if (arg.startsWith('--runtime=')) options.runtime = arg.slice('--runtime='.length);
    else if (arg.startsWith('--stage=')) options.stagePrefix = arg.slice('--stage='.length);
    else throw new Error(`Unknown argument ${arg}; existing database targets are forbidden`);
  }
  await verifyIntakeDb(options);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
