/**
 * Phase 8 / migration 020 only. No app imports, dotenv, remote targets or emails.
 * node scripts/verify-document-integrity.mjs --tooling-root=<owned TEMP tooling>
 * Uses the independent native full-schema harness, not mock public tables.
 * Exported verifier can also be called by another isolated harness test runner.
 *
 * Integration contract and known limits:
 * - Prepare verifies identity and reserves the exact signed manifest BEFORE
 *   returning signed URLs; keep the existing HMAC proof and validate it first.
 * - Finalize claims once, downloads/hash-checks bytes, inserts owned project,
 *   registers versions via register_project_document_version, then completes.
 * - Cleanup claims once, removes ONLY returned authorized_files.storagePath,
 *   then completes. Never remove storage before acquiring the cleanup claim.
 * - Finalize failure must remove its partial project before complete(false).
 *   It becomes abandoned, not retryable. A new prepare needs a fresh UUID.
 * - Failed cleanup remains cleaning: the same worker may retry storage removal
 *   and completion. Crashed finalizing/cleaning claims need operator recovery;
 *   no automatic stealing, which would require a fencing token on this contract.
 * - Storage SQL metadata is not the bytes. The trusted server must hash the
 *   download; SQL can only validate hash format and size/MIME/owner/path metadata.
 * - A signed URL may remain usable until its own expiry after abandonment;
 *   late uploads cannot finalize, but orphan sweeping must wait for URL expiry.
 * - SQL guards do not prevent out-of-band object-store deletion, a privileged
 *   operator disabling triggers, or guarantee external Storage API side-effect
 *   ordering. This runner tests PostgreSQL, not the live Auth/Storage HTTP APIs.
 * - Closure history is NOT backfilled; historical hash snapshots remain NULL.
 *   Closed projects now resist cascading deletion, including admin test cleanup.
 * - Authenticated legacy insert/toggle flows remain, but metadata mutation does
 *   not. Officer intake version INSERT/registration is always service-only;
 *   server actions must hash the download and authorize ownership/assignments.
 *   Every INSERT/registration actor, including service-attributed uploaders, must
 *   be active. Service toggles never treat historical uploader attribution as
 *   the current actor; legacy toggles retain the trusted-service closure guard,
 *   while officer toggles validate the current purpose or recorded signer.
 *   Profile share locks serialize deactivation with writes. Closure blocks all
 *   registration/active toggles/deletion, including service and non-summary files.
 * - Officer purposes are checked under the project lock, including service:
 *   requester draft/revision supporting files before activation, completed files
 *   by the current admin case owner, summaries by the requester after completion,
 *   and inactive signing candidates by an eligible current assignment actor.
 * - Signing INSERT captures signing_source_version_id and signing_assignment_id
 *   server-side (send the intended assignment UUID to avoid implicit selection).
 *   Later toggles validate that exact assignment, not another parallel one.
 *   Prefer the
 *   service-only set_project_signed_document_active(signed_id, user_id, restore)
 *   RPC over separate REST toggles: it switches/restores the exact pair atomically.
 *   Restore requires a still-eligible signer and no recorded approval for the
 *   candidate; a revoked/completed assignment needs operator reconciliation.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { withIsolatedPostgres } from './isolated-postgres.mjs';

export async function verifyDocumentIntegrity(db) {
  assert(db.migrations.some(m => m.name === '020_document_integrity_and_upload_reservations.sql'));
  const clients = [];
  const connect = async options => { const c = await db.connect(options); clients.push(c); return c; };
  const admin = await connect();
  const service = await connect({ role: 'service_role' });
  const service2 = await connect({ role: 'service_role' });
  const ownerId = randomUUID();
  const otherId = randomUUID();
  const approverId = randomUUID();
  const officerId = randomUUID();
  const alternateOfficerId = randomUUID();
  let checks = 0;
  const equal = (a, b) => { assert.deepEqual(a, b); checks++; };
  const rejects = async (fn, expected = /./) => { await assert.rejects(fn, expected); checks++; };
  const rpc = async (c, name, args) => (await c.query(
    `select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) as result`, args
  )).rows[0].result;
  const reserve = (c, projectId, files, userId = ownerId) => rpc(c, 'reserve_project_upload', [projectId, userId, JSON.stringify(files)]);
  const claim = (c, projectId, op, userId = ownerId) => rpc(c, 'claim_project_upload', [projectId, userId, op]);
  const complete = (c, projectId, success, userId = ownerId) => rpc(c, 'complete_project_upload', [projectId, userId, success]);
  const register = (c, documentId, file, previous = null, userId = ownerId) =>
    rpc(c, 'register_project_document_version', [documentId, userId, JSON.stringify(file), previous]);
  const insertVersion = (c, documentId, f, version = 1, userId = ownerId, active = true) => c.query(
    `insert into public.project_document_versions(document_id,version_number,original_file_name,storage_path,
      file_size,mime_type,uploaded_by,sha256_hash,active,signing_source_version_id,signing_assignment_id)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id,signing_source_version_id,signing_assignment_id`,
    [documentId, version, f.name, f.storagePath, f.size, f.type, userId, f.sha256Hash, active,
      f.signingSourceVersionId ?? null, f.signingAssignmentId ?? null]
  );
  const switchSigned = (c, signedId, userId = approverId, restore = false) =>
    rpc(c, 'set_project_signed_document_active', [signedId, userId, restore]);
  const file = (projectId, documentId, version = 1) => ({
    documentId, storagePath: `${projectId}/${documentId}/v${version}-${randomUUID()}-file.pdf`,
    name: 'file.pdf', size: 128, type: 'application/pdf', sha256Hash: 'a'.repeat(64),
  });
  const object = (f, owner = ownerId, metadata = {}) => admin.query(
    `insert into storage.objects(bucket_id,name,owner_id,metadata) values ('project-documents',$1,$2,$3)`,
    [f.storagePath, owner, JSON.stringify({ size: f.size, mimetype: f.type, ...metadata })]
  );
  const project = (id = randomUUID(), model = 'officer_v1', userId = ownerId, client = admin) => client.query(
    `insert into public.projects(id,title,student_id,requester_id,requester_auth_user_id,intake_model,
      requester_name,requester_type,requester_email,requester_verified_at,project_type_category,start_date,end_date)
     values ($1,'Phase 8 fixture',$2,$2,$2,$3,'Fixture Owner','student','fixture@example.invalid',now(),
       'Open House',current_date + 400,current_date + 401)`, [id, userId, model]
  ).then(() => id);
  const document = (projectId, id = randomUUID(), type = 'Attachment') => admin.query(
    `insert into public.project_documents(id,project_id,document_type) values ($1,$2,$3)`, [id, projectId, type]
  ).then(() => id);
  const active = async documentId => (await admin.query(
    `select id from public.project_document_versions where document_id=$1 and active`, [documentId]
  )).rows.map(r => r.id);
  async function waitBlocked(blocker, waiter) {
    const a = (await blocker.query('select pg_backend_pid() as pid')).rows[0].pid;
    // PID is obtained before launching waiter's query, to avoid queueing behind it.
    for (let n = 0; n < 150; n++) {
      const blocked = (await admin.query('select $1::int = any(pg_blocking_pids($2::int)) as blocked', [a, waiter])).rows[0].blocked;
      if (blocked) { checks++; return; }
      await delay(20);
    }
    assert.fail('Expected a real PostgreSQL lock wait on independent backends');
  }
  try {
    for (const id of [ownerId, otherId, approverId, officerId, alternateOfficerId]) {
      await admin.query(`insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,'{"display_name":"Phase 8"}')`,
        [id, `${id}@example.invalid`]);
    }
    await admin.query(`update public.profiles set role='approver' where id=$1`, [approverId]);
    await admin.query(`update public.profiles set role='admin' where id=any($1::uuid[])`, [[officerId, alternateOfficerId]]);
    const owner = await connect({ role: 'authenticated', userId: ownerId });
    const other = await connect({ role: 'authenticated', userId: otherId });
    const anon = await connect({ role: 'anon' });
    equal((await admin.query(`select relrowsecurity from pg_class where oid='public.project_upload_reservations'::regclass`)).rows[0].relrowsecurity, true);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      equal((await admin.query(`select has_table_privilege($1,'public.project_upload_reservations','INSERT,UPDATE,DELETE') as allowed`, [role])).rows[0].allowed, false);
    }
    const reservationId = randomUUID();
    const reservedFile = file(reservationId, randomUUID());
    for (const c of [owner, other, anon]) {
      await rejects(() => reserve(c, reservationId, [reservedFile]), /permission denied/);
      await rejects(() => claim(c, reservationId, 'finalize'), /permission denied/);
      await rejects(() => complete(c, reservationId, true), /permission denied/);
    }
    equal((await reserve(service, reservationId, [reservedFile])).state, 'prepared');
    equal((await admin.query('select id from public.projects where id=$1', [reservationId])).rowCount, 0);
    await rejects(() => reserve(service, reservationId, [reservedFile]), /duplicate key/);
    await rejects(() => claim(service, reservationId, 'finalize', otherId), /not found for owner/);
    await rejects(() => claim(service, reservationId, 'unknown'), /Invalid upload operation/);
    await rejects(() => complete(service, reservationId, true), /No matching claimed/);
    await rejects(() => project(reservationId), /claimed finalizer/);
    await object(reservedFile, null); // Signed service upload: owner is legitimately NULL.
    equal((await claim(service, reservationId, 'finalize')).state, 'finalizing');
    await rejects(() => claim(service2, reservationId, 'cleanup'), /while claimed or finalized/);
    await rejects(() => claim(service2, reservationId, 'finalize'), /already claimed/);
    await rejects(() => complete(service, reservationId, true), /requires the owned project/);
    await project(reservationId);
    await document(reservationId, reservedFile.documentId);
    await rejects(() => complete(service, reservationId, true), /every authorized/);
    await rejects(() => register(owner, reservedFile.documentId, reservedFile), /version registration requires a trusted service actor/);
    await rejects(() => insertVersion(owner, reservedFile.documentId, { ...reservedFile, sha256Hash: 'f'.repeat(64) }), /version registration requires a trusted service actor/);
    await rejects(() => register(service, reservedFile.documentId, { ...reservedFile, name: 'substituted.pdf' }), /reserved manifest/);
    const reservedVersion = await register(service, reservedFile.documentId, reservedFile);
    equal(reservedVersion.active, true);
    await rejects(() => complete(service, reservationId, false), /Cannot abandon/);
    equal((await complete(service, reservationId, true)).state, 'finalized');
    await rejects(() => complete(service2, reservationId, true), /No matching claimed/);
    await rejects(() => claim(service2, reservationId, 'cleanup'), /Saved projects/);
    await rejects(() => admin.query(`delete from storage.objects where name=$1`, [reservedFile.storagePath]), /cannot be deleted/);
    await rejects(() => admin.query(`update storage.objects set metadata='{}' where name=$1`, [reservedFile.storagePath]), /cannot be overwritten/);

    // First-version and failed-second-version paths, using real Storage metadata.
    const projectId = await project(randomUUID(), 'legacy');
    const docId = await document(projectId);
    const f1 = file(projectId, docId);
    await object(f1);
    await rejects(() => register(other, docId, f1, null, otherId), /not authorized/);
    await rejects(() => register(owner, docId, f1, null, otherId), /not authorized/);
    await rejects(() => register(anon, docId, f1), /permission denied/);
    const first = await register(owner, docId, f1);
    equal(first.version_number, 1);
    const second = file(projectId, docId, 2);
    await rejects(() => register(owner, docId, second, first.id), /object not found/);
    equal(await active(docId), [first.id]);
    await object(second, otherId);
    await rejects(() => register(owner, docId, second, first.id), /owner does not match/);
    equal(await active(docId), [first.id]);
    await admin.query('delete from storage.objects where name=$1', [second.storagePath]);
    await object(second, ownerId, { size: second.size + 1 });
    await rejects(() => register(owner, docId, second, first.id), /metadata does not match/);
    equal(await active(docId), [first.id]);
    await admin.query(`update storage.objects set metadata=$2 where name=$1`, [second.storagePath, JSON.stringify({ size: second.size, mimetype: 'image/png' })]);
    await rejects(() => register(owner, docId, second, first.id), /metadata does not match/);
    equal(await active(docId), [first.id]);
    await admin.query(`update storage.objects set metadata=$2 where name=$1`, [second.storagePath, JSON.stringify({ size: second.size, mimetype: second.type })]);
    await rejects(() => register(owner, docId, { ...second, sha256Hash: 'bad' }, first.id), /check constraint/);
    equal(await active(docId), [first.id]);
    await rejects(() => register(owner, docId, { ...second, storagePath: f1.storagePath }, first.id), /path must match/);
    equal(await active(docId), [first.id]);
    await rejects(() => register(owner, docId, second), /Active document version changed/);
    await admin.query('update public.profiles set is_active=false where id=$1', [ownerId]);
    await rejects(() => register(owner, docId, second, first.id), /active document actor/);
    await admin.query('update public.profiles set is_active=true where id=$1', [ownerId]);

    // Two replacements share an expected-active token. Winner commits, loser
    // observes a real lock wait, then fails stale without deactivating the winner.
    const loserFile = file(projectId, docId, 2);
    await object(loserFile);
    const waiterPid = (await service2.query('select pg_backend_pid() as pid')).rows[0].pid;
    await service.query('begin');
    const winner = await register(service, docId, second, first.id);
    const pendingReplacement = register(service2, docId, loserFile, first.id);
    const replacementRejected = rejects(() => pendingReplacement, /Active document version changed/);
    try { await waitBlocked(service, waiterPid); }
    finally { await service.query('commit'); }
    await replacementRejected;
    equal(await active(docId), [winner.id]);
    equal((await admin.query(`select version_number from public.project_document_versions where document_id=$1 order by version_number`, [docId])).rows,
      [{ version_number: 1 }, { version_number: 2 }]);

    for (const [column, value] of Object.entries({
      storage_path: 'elsewhere', sha256_hash: 'b'.repeat(64), mime_type: 'image/png', file_size: 64,
      document_id: reservedFile.documentId, version_number: 99, original_file_name: 'renamed.pdf',
      revision_note: 'changed', uploaded_by: otherId,
    })) {
      for (const c of [owner, service]) {
        await rejects(() => c.query(`update public.project_document_versions set ${column}=$1 where id=$2`, [value, winner.id]), /metadata is immutable/);
      }
    }
    await rejects(() => service.query('update public.project_documents set project_id=$1 where id=$2', [reservationId, docId]), /identity/);
    await rejects(() => service.query(`update public.project_documents set document_type='Activity Summary Report' where id=$1`, [docId]), /identity/);

    // Legacy direct INSERTs, RPC registration, and active toggles remain allowed.
    const legacyDoc = await document(projectId, randomUUID(), 'Legacy upload');
    const legacyFile = file(projectId, legacyDoc);
    await object(legacyFile);
    const legacyVersion = (await insertVersion(owner, legacyDoc, legacyFile)).rows[0];
    await owner.query('update public.project_document_versions set active=false where id=$1', [legacyVersion.id]);
    await owner.query('update public.project_document_versions set active=true where id=$1', [legacyVersion.id]);
    equal(await active(legacyDoc), [legacyVersion.id]);
    const legacySecond = file(projectId, legacyDoc, 2);
    await object(legacySecond, approverId);
    await admin.query('update public.profiles set is_active=false where id=$1', [ownerId]);
    await service.query('update public.project_document_versions set active=false where id=$1', [legacyVersion.id]);
    equal(await active(legacyDoc), []);
    await service.query('update public.project_document_versions set active=true where id=$1', [legacyVersion.id]);
    equal(await active(legacyDoc), [legacyVersion.id]);
    const legacyReplacement = await register(service, legacyDoc, legacySecond, legacyVersion.id, approverId);
    equal(await active(legacyDoc), [legacyReplacement.id]);
    await rejects(() => register(service, legacyDoc, file(projectId, legacyDoc, 3), legacyReplacement.id), /active document actor/);
    await rejects(() => service.query(`update public.project_document_versions set sha256_hash=$1 where id=$2`,
      ['b'.repeat(64), legacyVersion.id]), /metadata is immutable/);
    await admin.query('update public.profiles set is_active=true where id=$1', [ownerId]);
    const legacySummaryDoc = await document(projectId, randomUUID(), 'Activity Summary Report');
    const legacySummaryFile = file(projectId, legacySummaryDoc);
    await object(legacySummaryFile);
    await register(service, legacySummaryDoc, legacySummaryFile);
    await admin.query(`update public.projects set status='completed',start_date=current_date-100,
      end_date=current_date-1 where id=$1`, [projectId]);
    await rpc(owner, 'close_project', [projectId, true, true]);
    await rejects(() => service.query('update public.project_document_versions set active=false where id=$1', [legacyReplacement.id]), /Closed project documents/);
    await rejects(() => register(service, legacyDoc, file(projectId, legacyDoc, 3), legacyReplacement.id, approverId), /Closed project documents/);
    equal(await active(legacyDoc), [legacyReplacement.id]);

    // Authenticated project/document creation stays allowed, but a well-formed
    // forged hash cannot enter officer history via direct REST-equivalent INSERT
    // or RPC, even in a draft/revision before any step or activation timestamp.
    const intakeProjectId = await project(randomUUID(), 'officer_v1', ownerId, owner);
    equal((await admin.query('select intake_model from public.projects where id=$1', [intakeProjectId])).rows[0].intake_model, 'officer_v1');
    const intakeDocId = randomUUID();
    await owner.query(`insert into public.project_documents(id,project_id,document_type) values ($1,$2,'Attachment')`, [intakeDocId, intakeProjectId]);
    const intakeFile = file(intakeProjectId, intakeDocId);
    await object(intakeFile);
    const forgedFile = { ...intakeFile, sha256Hash: 'f'.repeat(64) };
    for (const status of ['draft', 'revision_required']) {
      await admin.query('update public.projects set status=$1 where id=$2', [status, intakeProjectId]);
      await rejects(() => insertVersion(owner, intakeDocId, forgedFile), /version registration requires a trusted service actor/);
      await rejects(() => register(owner, intakeDocId, forgedFile), /version registration requires a trusted service actor/);
      equal(await active(intakeDocId), []);
    }
    await admin.query('update public.profiles set is_active=false where id=$1', [ownerId]);
    await rejects(() => register(service, intakeDocId, intakeFile), /active document actor/);
    await rejects(() => insertVersion(service, intakeDocId, intakeFile), /active document actor/);
    await admin.query('update public.profiles set is_active=true where id=$1', [ownerId]);
    await rejects(() => register(service, intakeDocId, intakeFile, null, officerId), /Supporting documents require/);
    await rejects(() => insertVersion(service, intakeDocId, intakeFile, 1, otherId), /Supporting documents require/);
    const intakeVersion = await register(service, intakeDocId, intakeFile);
    await owner.query('update public.project_document_versions set active=false where id=$1', [intakeVersion.id]);
    await owner.query('update public.project_document_versions set active=true where id=$1', [intakeVersion.id]);
    await admin.query('update public.profiles set is_active=false where id=$1', [ownerId]);
    await rejects(() => service.query('update public.project_document_versions set active=false where id=$1', [intakeVersion.id]), /active document actor/);
    equal(await active(intakeDocId), [intakeVersion.id]);
    await admin.query('update public.profiles set is_active=true where id=$1', [ownerId]);

    // A service registration's profile share lock blocks concurrent deactivation.
    const deactivator = await connect();
    const deactivationPid = (await deactivator.query('select pg_backend_pid() as pid')).rows[0].pid;
    const intakeSecond = file(intakeProjectId, intakeDocId, 2);
    await object(intakeSecond);
    await service.query('begin');
    const intakeSecondVersion = await register(service, intakeDocId, intakeSecond, intakeVersion.id);
    const pendingDeactivation = deactivator.query('update public.profiles set is_active=false where id=$1', [ownerId]);
    pendingDeactivation.catch(() => {});
    try { await waitBlocked(service, deactivationPid); }
    finally { await service.query('commit'); }
    await pendingDeactivation;
    await rejects(() => register(service, intakeDocId, intakeSecond, intakeSecondVersion.id), /active document actor/);
    await admin.query('update public.profiles set is_active=true where id=$1', [ownerId]);

    // Conversely, a deactivation that locks first makes a waiting service
    // registration recheck the now-inactive profile and retain the active version.
    await deactivator.query('begin');
    await deactivator.query('update public.profiles set is_active=false where id=$1', [ownerId]);
    const pendingInactiveRegistration = register(service2, intakeDocId, intakeSecond, intakeSecondVersion.id);
    const inactiveRegistrationRejected = rejects(() => pendingInactiveRegistration, /active document actor/);
    try { await waitBlocked(deactivator, waiterPid); }
    finally { await deactivator.query('commit'); }
    await inactiveRegistrationRejected;
    equal(await active(intakeDocId), [intakeSecondVersion.id]);
    await admin.query('update public.profiles set is_active=true where id=$1', [ownerId]);

    // Project activation alone, and a started step alone, each close the
    // authenticated active-toggle boundary. Service writes still need an active actor.
    await admin.query(`update public.projects set status='staff_approved' where id=$1`, [intakeProjectId]);
    await rejects(() => owner.query('update public.project_document_versions set active=false where id=$1', [intakeSecondVersion.id]), /trusted service actor/);
    await admin.query(`update public.projects set status='revision_required',workflow_activated_at=now() where id=$1`, [intakeProjectId]);
    await rejects(() => owner.query('update public.project_document_versions set active=false where id=$1', [intakeSecondVersion.id]), /trusted service actor/);
    await rejects(() => service.query('update public.project_document_versions set active=false where id=$1', [intakeSecondVersion.id]), /Supporting documents require/);
    await admin.query(`update public.projects set workflow_activated_at=null where id=$1`, [intakeProjectId]);
    const stepId = randomUUID();
    await admin.query(`insert into public.workflow_steps(id,project_id,name,step_order,mode,status,completion_rule,assignee_role)
      values ($1,$2,'Started fixture',1,'sequential','in_progress','all','approver')`, [stepId, intakeProjectId]);
    await rejects(() => owner.query('update public.project_document_versions set active=false where id=$1', [intakeSecondVersion.id]), /trusted service actor/);
    const third = file(intakeProjectId, intakeDocId, 3);
    await object(third, approverId);
    await rejects(() => register(owner, intakeDocId, third, intakeSecondVersion.id), /trusted service actor/);
    await rejects(() => register(service, intakeDocId, third, intakeSecondVersion.id), /Supporting documents require/);
    equal(await active(intakeDocId), [intakeSecondVersion.id]);

    // Activation wins after the app's requester pre-check but before the service
    // replacement obtains its project lock. The DB rechecks and retains the source.
    await admin.query(`update public.workflow_steps set status='not_started' where id=$1`, [stepId]);
    equal((await admin.query(`select status::text,workflow_activated_at from public.projects where id=$1`, [intakeProjectId])).rows[0],
      { status: 'revision_required', workflow_activated_at: null });
    await admin.query('begin');
    await admin.query(`update public.projects set status='approval_pending',workflow_activated_at=now() where id=$1`, [intakeProjectId]);
    await admin.query(`update public.workflow_steps set status='in_progress',activated_at=now() where id=$1`, [stepId]);
    const pendingStaleUpload = register(service2, intakeDocId, third, intakeSecondVersion.id);
    const staleUploadRejected = rejects(() => pendingStaleUpload, /Supporting documents require/);
    try { await waitBlocked(admin, waiterPid); }
    finally { await admin.query('commit'); }
    await staleUploadRejected;
    equal(await active(intakeDocId), [intakeSecondVersion.id]);
    await rejects(() => insertVersion(service, intakeDocId, third, 3, approverId, false), /No current eligible document signing assignment/);
    await rejects(() => register(service, intakeDocId, third, intakeSecondVersion.id, approverId), /Supporting documents require/);
    await rejects(() => service.query('update public.project_document_versions set active=false where id=$1', [intakeSecondVersion.id]), /matching server-recorded signing pair/);

    const signingAssignment = randomUUID();
    await admin.query(`insert into public.workflow_assignments(id,workflow_step_id,approver_id)
      values ($1,$2,$3)`, [signingAssignment, stepId, approverId]);
    await rejects(() => insertVersion(service, intakeDocId, third, 3, officerId, false), /No current eligible document signing assignment/);
    await rejects(() => insertVersion(service, intakeDocId, third, 3, ownerId, false), /No current eligible document signing assignment/);
    for (const status of ['approved', 'invalidated', 'cancelled', 'revision_requested']) {
      await admin.query('update public.workflow_assignments set status=$1 where id=$2', [status, signingAssignment]);
      await rejects(() => insertVersion(service, intakeDocId, third, 3, approverId, false), /No current eligible document signing assignment/);
    }
    await admin.query(`update public.workflow_assignments set status='waiting',invalidated_at=now() where id=$1`, [signingAssignment]);
    await rejects(() => insertVersion(service, intakeDocId, third, 3, approverId, false), /No current eligible document signing assignment/);
    await admin.query('update public.workflow_assignments set invalidated_at=null,completed_at=now() where id=$1', [signingAssignment]);
    await rejects(() => insertVersion(service, intakeDocId, third, 3, approverId, false), /No current eligible document signing assignment/);
    await admin.query('update public.workflow_assignments set completed_at=null where id=$1', [signingAssignment]);
    await admin.query(`update public.workflow_steps set assignee_role='staff' where id=$1`, [stepId]);
    await rejects(() => insertVersion(service, intakeDocId, third, 3, approverId, false), /No current eligible document signing assignment/);
    await admin.query(`update public.workflow_steps set assignee_role='approver',status='waiting' where id=$1`, [stepId]);
    await rejects(() => insertVersion(service, intakeDocId, third, 3, approverId, false), /No current eligible document signing assignment/);
    await admin.query(`update public.workflow_steps set status='in_progress' where id=$1`, [stepId]);
    for (const state of ['staff_approved', 'rejected', 'completed']) {
      await admin.query('update public.projects set status=$1 where id=$2', [state, intakeProjectId]);
      await rejects(() => insertVersion(service, intakeDocId, third, 3, approverId, false), /No current eligible document signing assignment/);
    }
    await admin.query(`update public.projects set status='approval_pending',workflow_activated_at=null where id=$1`, [intakeProjectId]);
    await rejects(() => insertVersion(service, intakeDocId, third, 3, approverId, false), /No current eligible document signing assignment/);
    await admin.query('update public.projects set workflow_activated_at=now() where id=$1', [intakeProjectId]);
    await admin.query(`update public.profiles set is_active=false where id=$1`, [approverId]);
    await rejects(() => insertVersion(service, intakeDocId, third, 3, approverId, false), /active document actor/);
    await admin.query(`update public.profiles set is_active=true where id=$1`, [approverId]);
    third.signingSourceVersionId = reservedVersion.id; // Caller provenance must be overwritten.
    third.signingAssignmentId = signingAssignment;
    const thirdVersion = (await insertVersion(service, intakeDocId, third, 3, approverId, false)).rows[0];
    equal(thirdVersion.signing_source_version_id, intakeSecondVersion.id);
    equal(thirdVersion.signing_assignment_id, signingAssignment);
    equal(await active(intakeDocId), [intakeSecondVersion.id]);
    await rejects(() => switchSigned(owner, thirdVersion.id), /permission denied/);
    await rejects(() => switchSigned(service, thirdVersion.id, officerId), /matching server-recorded signing pair/);
    // The source student's deactivation does not make them the signing actor.
    await admin.query('update public.profiles set is_active=false where id=$1', [ownerId]);
    equal((await switchSigned(service, thirdVersion.id)).id, thirdVersion.id);
    equal((await switchSigned(service, thirdVersion.id, approverId, true)).id, intakeSecondVersion.id);
    equal(await active(intakeDocId), [intakeSecondVersion.id]);
    await service.query('update public.project_document_versions set active=false where id=$1', [intakeSecondVersion.id]);
    await service.query('update public.project_document_versions set active=true where id=$1', [thirdVersion.id]);
    equal(await active(intakeDocId), [thirdVersion.id]);
    await admin.query('update public.profiles set is_active=true where id=$1', [ownerId]);
    await rejects(() => service.query('update public.project_document_versions set active=true where id=$1', [intakeVersion.id]), /matching server-recorded signing pair/);
    await rejects(() => service.query('update public.project_document_versions set signing_source_version_id=$1 where id=$2', [intakeVersion.id, thirdVersion.id]), /metadata is immutable/);
    await rejects(() => service.query('update public.project_document_versions set signing_assignment_id=null where id=$1', [thirdVersion.id]), /metadata is immutable/);

    // Revocation wins a concurrent signing INSERT; FOR SHARE rechecks the live
    // assignment, rather than trusting the service's earlier ownership check.
    const revokedFile = file(intakeProjectId, intakeDocId, 4);
    revokedFile.signingAssignmentId = signingAssignment;
    await object(revokedFile, approverId);
    const parallelStep = randomUUID();
    await admin.query(`insert into public.workflow_steps(id,project_id,name,step_order,mode,status,completion_rule,assignee_role)
      values ($1,$2,'Parallel eligible assignment',2,'parallel','in_progress','all','approver')`, [parallelStep, intakeProjectId]);
    await admin.query('insert into public.workflow_assignments(workflow_step_id,approver_id) values ($1,$2)', [parallelStep, approverId]);
    await deactivator.query('begin');
    await deactivator.query('update public.workflow_assignments set invalidated_at=now() where id=$1', [signingAssignment]);
    const pendingRevokedSign = insertVersion(service2, intakeDocId, revokedFile, 4, approverId, false);
    const revokedSignRejected = rejects(() => pendingRevokedSign, /No current eligible document signing assignment/);
    try { await waitBlocked(deactivator, waiterPid); }
    finally { await deactivator.query('commit'); }
    await revokedSignRejected;
    await rejects(() => switchSigned(service, thirdVersion.id, approverId, true), /No current eligible document signing assignment/);
    await rejects(() => service.query('update public.project_document_versions set active=false where id=$1', [thirdVersion.id]), /No current eligible document signing assignment/);
    equal(await active(intakeDocId), [thirdVersion.id]);
    await admin.query('update public.workflow_assignments set invalidated_at=null where id=$1', [signingAssignment]);
    await admin.query(`insert into public.approval_actions(assignment_id,project_id,workflow_step_id,approver_id,
      decision,document_version_id,document_sha256_hash,approver_display_name,approver_role_at_approval)
      values ($1,$2,$3,$4,'approved',$5,$6,'Fixture signer','approver')`,
    [signingAssignment, intakeProjectId, stepId, approverId, thirdVersion.id, third.sha256Hash]);
    await rejects(() => switchSigned(service, thirdVersion.id, approverId, true), /No current eligible document signing assignment/);
    await rejects(() => service.query('update public.project_document_versions set active=false where id=$1', [thirdVersion.id]), /No current eligible document signing assignment/);
    await rejects(() => insertVersion(service, intakeDocId, revokedFile, 4, approverId, false), /No current eligible document signing assignment/);

    // Closure API is unchanged; trigger takes the hash from the exact current
    // version, never a caller-provided value. Old version remains immutable.
    const summaryDoc = await document(intakeProjectId, randomUUID(), 'Activity Summary Report');
    const summary = file(intakeProjectId, summaryDoc);
    summary.storagePath = `${intakeProjectId}/${summaryDoc}/v1-summary-report-${randomUUID()}.pdf`;
    await object(summary);
    await rejects(() => register(service, summaryDoc, summary), /requester and a completed project/);
    const completedDoc = await document(intakeProjectId, randomUUID(), 'Completed Document');
    const completedFile = file(intakeProjectId, completedDoc);
    completedFile.storagePath = `${intakeProjectId}/${completedDoc}/v1-completed-${randomUUID()}.pdf`;
    await object(completedFile, officerId);
    await admin.query('update public.projects set assigned_staff_id=$1 where id=$2', [officerId, intakeProjectId]);
    await rejects(() => register(service, completedDoc, completedFile, null, officerId), /current active admin case owner/);
    await admin.query(`update public.projects set status='completed',start_date=current_date-100,
      end_date=current_date-1,assigned_staff_id=$2 where id=$1`, [intakeProjectId, officerId]);
    await rejects(() => register(service, summaryDoc, summary, null, officerId), /requester and a completed project/);
    const summaryVersion = await register(service, summaryDoc, summary);
    equal(await active(summaryDoc), [summaryVersion.id]);
    await rejects(() => register(service, completedDoc, completedFile), /current active admin case owner/);
    await rejects(() => register(service, completedDoc, completedFile, null, alternateOfficerId), /current active admin case owner/);
    await admin.query('update public.profiles set is_active=false where id=$1', [officerId]);
    await rejects(() => register(service, completedDoc, completedFile, null, officerId), /active document actor/);
    await admin.query('update public.profiles set is_active=true where id=$1', [officerId]);
    await admin.query(`update public.profiles set role='staff' where id=$1`, [officerId]);
    await rejects(() => register(service, completedDoc, completedFile, null, officerId), /current active admin case owner/);
    await admin.query(`update public.profiles set role='admin' where id=$1`, [officerId]);
    await admin.query('begin');
    await admin.query('update public.projects set assigned_staff_id=$1 where id=$2', [alternateOfficerId, intakeProjectId]);
    const staleCaseOwner = register(service2, completedDoc, completedFile, null, officerId);
    const staleCaseOwnerRejected = rejects(() => staleCaseOwner, /current active admin case owner/);
    try { await waitBlocked(admin, waiterPid); }
    finally { await admin.query('commit'); }
    await staleCaseOwnerRejected;
    equal(await active(completedDoc), []);
    await admin.query('update public.projects set assigned_staff_id=$1 where id=$2', [officerId, intakeProjectId]);
    const completedVersion = await register(service, completedDoc, completedFile, null, officerId);
    equal(await active(completedDoc), [completedVersion.id]);
    equal((await rpc(owner, 'close_project', [intakeProjectId, true, true])).closed, true);
    equal((await admin.query(`select summary_document_version_id,summary_document_sha256_hash from public.project_closures where project_id=$1`, [intakeProjectId])).rows[0],
      { summary_document_version_id: summaryVersion.id, summary_document_sha256_hash: summary.sha256Hash });
    await rejects(() => service.query('delete from public.project_document_versions where id=$1', [summaryVersion.id]), /Closed project documents|evidence cannot be deleted|foreign key/);
    await rejects(() => service.query(`update public.project_document_versions set sha256_hash=$1 where id=$2`, ['c'.repeat(64), summaryVersion.id]), /metadata is immutable/);
    await rejects(() => service.query('delete from public.project_closures where project_id=$1', [intakeProjectId]), /append-only/);
    await rejects(() => service.query(`update public.project_closures set summary_document_sha256_hash=$1 where project_id=$2`, ['c'.repeat(64), intakeProjectId]), /append-only/);
    await rejects(() => service.query('delete from public.projects where id=$1', [intakeProjectId]), /append-only|evidence|foreign key/);
    const replacementSummary = file(intakeProjectId, summaryDoc, 2);
    const replacementAttachment = file(intakeProjectId, intakeDocId, 4);
    await object(replacementSummary);
    await object(replacementAttachment);
    for (const c of [owner, service]) {
      await rejects(() => register(c, summaryDoc, replacementSummary, summaryVersion.id), /Closed project documents/);
      await rejects(() => insertVersion(c, summaryDoc, replacementSummary, 2), /Closed project documents/);
      await rejects(() => register(c, intakeDocId, replacementAttachment, thirdVersion.id), /Closed project documents/);
      await rejects(() => c.query('update public.project_document_versions set active=false where id=$1', [summaryVersion.id]), /Closed project documents/);
      await rejects(() => c.query('update public.project_document_versions set active=false where id=$1', [thirdVersion.id]), /Closed project documents/);
      await rejects(() => c.query('update public.project_document_versions set active=true where id=$1', [intakeVersion.id]), /Closed project documents/);
    }
    equal(await active(summaryDoc), [summaryVersion.id]);
    equal(await active(intakeDocId), [thirdVersion.id]);
    for (const version of [intakeVersion, thirdVersion, completedVersion]) {
      await rejects(() => service.query('delete from public.project_document_versions where id=$1', [version.id]), /Closed project documents/);
    }

    // Approval and both stamp pointers retain inactive source/signed history.
    const evidenceProject = await project(randomUUID(), 'legacy');
    const evidenceDoc = await document(evidenceProject);
    const sourceFile = file(evidenceProject, evidenceDoc);
    await object(sourceFile);
    const sourceVersion = await register(service, evidenceDoc, sourceFile);
    const signedFile = file(evidenceProject, evidenceDoc, 2);
    await object(signedFile, approverId);
    const signedVersion = await register(service, evidenceDoc, signedFile, sourceVersion.id, approverId);
    const evidenceStep = randomUUID(); const assignmentId = randomUUID(); const actionId = randomUUID(); const assetId = randomUUID();
    await admin.query(`update public.projects set status='approval_pending' where id=$1`, [evidenceProject]);
    await admin.query(`insert into public.workflow_steps(id,project_id,name,step_order,mode,status,completion_rule,assignee_role)
      values ($1,$2,'Evidence fixture',1,'sequential','in_progress','all','approver')`, [evidenceStep, evidenceProject]);
    await admin.query(`insert into public.workflow_assignments(id,workflow_step_id,approver_id) values ($1,$2,$3)`, [assignmentId, evidenceStep, approverId]);
    await admin.query(`insert into public.approval_actions(id,assignment_id,project_id,workflow_step_id,approver_id,
      decision,document_version_id,document_sha256_hash,approver_display_name,approver_role_at_approval)
      values ($1,$2,$3,$4,$5,'approved',$6,$7,'Fixture Approver','approver')`,
    [actionId, assignmentId, evidenceProject, evidenceStep, approverId, signedVersion.id, signedFile.sha256Hash]);
    await rejects(() => service.query('delete from public.project_document_versions where id=$1', [signedVersion.id]), /evidence cannot be deleted|foreign key/);
    await admin.query(`insert into public.user_signature_assets(id,user_id,method,storage_path,mime_type,file_size)
      values ($1,$2,'uploaded',$3,'image/png',128)`, [assetId, approverId, `${approverId}/${randomUUID()}.png`]);
    await admin.query(`insert into public.approval_signature_stamps(assignment_id,approval_action_id,signer_id,
      source_document_version_id,signed_document_version_id,signature_asset_id,page_number,
      x_ratio,y_ratio,width_ratio,height_ratio,printed_name,role_at_signing)
      values ($1,$2,$3,$4,$5,$6,1,0,0,0.2,0.2,'Fixture Approver','approver')`,
    [assignmentId, actionId, approverId, sourceVersion.id, signedVersion.id, assetId]);
    await rejects(() => service.query('delete from public.project_document_versions where id=$1', [sourceVersion.id]), /evidence cannot be deleted|foreign key/);
    await rejects(() => service.query(`update public.project_document_versions set revision_note='rewrite' where id=$1`, [sourceVersion.id]), /metadata is immutable/);

    // Cleanup/finalize race: cleanup holds the reservation lock first. A blocked
    // finalizer must lose and no project may be inserted, even by the service.
    const cleanupId = randomUUID(); const cleanupFile = file(cleanupId, randomUUID());
    await reserve(service, cleanupId, [cleanupFile]);
    await object(cleanupFile, null);
    await service.query('begin');
    equal((await claim(service, cleanupId, 'cleanup')).state, 'cleaning');
    const pendingClaim = claim(service2, cleanupId, 'finalize');
    const claimRejected = rejects(() => pendingClaim, /already claimed/);
    try { await waitBlocked(service, waiterPid); }
    finally { await service.query('commit'); }
    await claimRejected;
    await rejects(() => project(cleanupId), /claimed finalizer/);
    await rejects(() => complete(service, cleanupId, true), /storage objects remain/);
    equal((await complete(service, cleanupId, false)).state, 'cleaning');
    await admin.query('delete from storage.objects where name=$1', [cleanupFile.storagePath]);
    equal((await complete(service, cleanupId, true)).state, 'abandoned');
    await rejects(() => claim(service, cleanupId, 'finalize'), /already claimed/);
    await rejects(() => claim(service, cleanupId, 'cleanup'), /while claimed or finalized/);
    await rejects(() => complete(service, cleanupId, true), /No matching claimed/);

    const failedId = randomUUID();
    await reserve(service, failedId, []);
    await claim(service, failedId, 'finalize');
    equal((await complete(service, failedId, false)).state, 'abandoned');
    equal((await claim(service, failedId, 'cleanup')).state, 'cleaning');
    equal((await complete(service, failedId, true)).state, 'abandoned');
    const expiredId = randomUUID();
    await reserve(service, expiredId, []);
    await admin.query(`update public.project_upload_reservations set created_at=now()-interval '3h',expires_at=now()-interval '1h' where project_id=$1`, [expiredId]);
    await rejects(() => claim(service, expiredId, 'finalize'), /expired/);
    equal((await claim(service, expiredId, 'cleanup')).state, 'cleaning');
    await complete(service, expiredId, true);
    equal((await admin.query(`select count(*)::int as count from pg_indexes where schemaname='public' and indexname='project_document_versions_one_active_idx'`)).rows[0].count, 1);
    equal((await admin.query(`select public from storage.buckets where id='project-documents'`)).rows[0].public, false);
    console.log(JSON.stringify({ event: 'document-integrity-passed', checks, migrationCount: db.migrations.length,
      concurrency: 'independent backends; replacement, cleanup, deactivation, activation and assignment revocation lock waits observed' }));
    return { checks };
  } finally {
    for (const c of clients) await c.query('rollback').catch(() => {});
    for (const c of clients) await c.end();
  }
}

async function main() {
  const options = { requireThrough: 20 };
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--tooling-root=')) options.toolingRoot = arg.slice('--tooling-root='.length);
    else if (arg.startsWith('--runtime=')) options.runtime = arg.slice('--runtime='.length);
    else throw new Error(`Unknown option ${arg}; only disposable loopback databases are allowed`);
  }
  await withIsolatedPostgres(verifyDocumentIntegrity, options);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
