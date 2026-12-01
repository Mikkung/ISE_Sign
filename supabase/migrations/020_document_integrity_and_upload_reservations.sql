begin;

-- Phase 8 contract (all camelCase file keys match the server's signed manifest):
-- reserve_project_upload(project_id, user_id, files): service only, one-shot, 2h TTL.
-- files = [{documentId, storagePath, name, size, type, ...optional manifest keys}].
-- claim_project_upload(project_id, user_id, 'finalize'|'cleanup'): service only.
-- complete_project_upload(project_id, user_id, success): service only.
-- All three return the reservation row as JSON, and raise on replay/conflict.
-- Failed finalize is terminal (abandoned); only cleanup may follow. Failed cleanup
-- stays cleaning. No automatic lease stealing: a crashed finalizer needs operator
-- reconciliation, not a timeout that could race with its still-running worker.
-- The server MUST verify HMAC/user/manifest and hash downloaded bytes itself.
-- Officer intake version INSERT/registration is service-only even before
-- activation; otherwise a client could forge a well-formed content hash.

create function public.document_actor_is_service()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(current_setting('role', true) = 'service_role', false)
    or session_user = 'service_role'
$$;
revoke all on function public.document_actor_is_service() from public, anon, authenticated;

create table public.project_upload_reservations (
  project_id uuid primary key, -- Deliberately no project FK: reserved before INSERT.
  owner_id uuid not null references public.profiles(id) on delete restrict,
  authorized_files jsonb not null check (jsonb_typeof(authorized_files) = 'array'),
  state text not null default 'prepared'
    check (state in ('prepared', 'finalizing', 'finalized', 'cleaning', 'abandoned')),
  created_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null default (statement_timestamp() + interval '2 hours'),
  claimed_at timestamptz,
  claimed_operation text check (claimed_operation in ('finalize', 'cleanup')),
  completed_at timestamptz,
  updated_at timestamptz not null default statement_timestamp(),
  check (expires_at > created_at)
);
alter table public.project_upload_reservations enable row level security;
revoke all on public.project_upload_reservations from public, anon, authenticated, service_role;
grant select on public.project_upload_reservations to service_role;

create function public.reserve_project_upload(p_project_id uuid, p_user_id uuid, p_files jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_file jsonb;
  v_document_id uuid;
  v_result public.project_upload_reservations%rowtype;
begin
  if not public.document_actor_is_service() then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  if p_project_id is null or not exists (
    select 1 from public.profiles where id = p_user_id and is_active
  ) then
    raise exception 'An active upload owner and project UUID are required.';
  end if;
  if p_files is null or jsonb_typeof(p_files) <> 'array' then
    raise exception 'Files must be an array.';
  end if;
  if jsonb_array_length(p_files) > 12 then raise exception 'Too many files.'; end if;
  for v_file in select value from jsonb_array_elements(p_files) loop
    if jsonb_typeof(v_file) <> 'object' or not (v_file ?& array['documentId','storagePath','name','size','type']) then
      raise exception 'Incomplete file manifest.';
    end if;
    v_document_id := (v_file->>'documentId')::uuid;
    if v_document_id is null or jsonb_typeof(v_file->'size') <> 'number'
      or (v_file->>'size')::numeric <> trunc((v_file->>'size')::numeric)
      or (v_file->>'size')::numeric not between 1 and 52428800
      or coalesce(length(v_file->>'name'), 0) not between 1 and 255
      or coalesce(length(v_file->>'storagePath'), 0) > 700
      or coalesce(v_file->>'storagePath', '') !~ (
        '^' || p_project_id::text || '/' || v_document_id::text || '/v1-[A-Za-z0-9._-]+$')
      or not exists (select 1 from storage.buckets b where b.id = 'project-documents'
        and not b.public and (v_file->>'type') = any(b.allowed_mime_types)
        and (v_file->>'size')::bigint <= b.file_size_limit) then
      raise exception 'Invalid authorized file path, name, size, MIME type, or private bucket.';
    end if;
  end loop;
  if exists (select 1 from jsonb_array_elements(p_files) f
      group by f->>'documentId' having count(*) > 1)
    or exists (select 1 from jsonb_array_elements(p_files) f
      group by f->>'storagePath' having count(*) > 1) then
    raise exception 'Duplicate document or storage path.';
  end if;
  -- Serialize reservation creation with the project INSERT trigger, including
  -- the absent-row case that SELECT FOR UPDATE cannot lock.
  perform pg_advisory_xact_lock(hashtextextended(p_project_id::text, 20));
  if exists (select 1 from public.projects where id = p_project_id) then
    raise exception 'Project already exists.';
  end if;
  insert into public.project_upload_reservations(project_id, owner_id, authorized_files)
    values (p_project_id, p_user_id, p_files) returning * into v_result;
  return to_jsonb(v_result);
end;
$$;

create function public.claim_project_upload(p_project_id uuid, p_user_id uuid, p_operation text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result public.project_upload_reservations%rowtype;
begin
  if not public.document_actor_is_service() then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project_id::text, 20));
  select * into v_result from public.project_upload_reservations
    where project_id = p_project_id and owner_id = p_user_id for update;
  if not found then raise exception 'Upload reservation not found for owner.'; end if;
  if p_operation is null or p_operation not in ('finalize', 'cleanup') then
    raise exception 'Invalid upload operation.';
  end if;
  if exists (select 1 from public.projects where id = p_project_id)
    or exists (select 1 from public.project_document_versions v
      join jsonb_array_elements(v_result.authorized_files) f on f->>'storagePath' = v.storage_path
      where v.storage_bucket = 'project-documents') then
    raise exception 'Saved projects or registered documents cannot be claimed.';
  end if;
  if p_operation = 'finalize' then
    if v_result.state <> 'prepared' or v_result.expires_at <= clock_timestamp()
      or not exists (select 1 from public.profiles where id = p_user_id and is_active) then
      raise exception 'Reservation cannot be finalized (expired, inactive, or already claimed).';
    end if;
  elsif not (v_result.state = 'prepared'
    or (v_result.state = 'abandoned' and v_result.claimed_operation = 'finalize')) then
    raise exception 'Reservation cannot be cleaned while claimed or finalized.';
  end if;
  update public.project_upload_reservations
    set state = case when p_operation = 'finalize' then 'finalizing' else 'cleaning' end,
      claimed_at = clock_timestamp(), updated_at = clock_timestamp(), completed_at = null,
      claimed_operation = p_operation
    where project_id = p_project_id returning * into v_result;
  return to_jsonb(v_result);
end;
$$;

create function public.complete_project_upload(p_project_id uuid, p_user_id uuid, p_success boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_result public.project_upload_reservations%rowtype;
begin
  if not public.document_actor_is_service() then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  if p_success is null then raise exception 'Success must be a boolean.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project_id::text, 20));
  select * into v_result from public.project_upload_reservations
    where project_id = p_project_id and owner_id = p_user_id for update;
  if not found or v_result.state not in ('finalizing', 'cleaning') then
    raise exception 'No matching claimed upload reservation.';
  end if;
  if v_result.state = 'finalizing' and p_success then
    perform 1 from public.projects where id = p_project_id
      and coalesce(requester_id, student_id) = p_user_id for update;
    if not found then raise exception 'Finalization requires the owned project.'; end if;
    if exists (select 1 from jsonb_array_elements(v_result.authorized_files) f
      where not exists (select 1 from public.project_document_versions v
        join public.project_documents d on d.id = v.document_id
        where d.project_id = p_project_id and d.id = (f->>'documentId')::uuid
          and v.storage_bucket = 'project-documents' and v.storage_path = f->>'storagePath'
          and v.uploaded_by = p_user_id and v.original_file_name = f->>'name'
          and v.file_size = (f->>'size')::bigint and v.mime_type = f->>'type' and v.active)) then
      raise exception 'Finalization requires every authorized document version.';
    end if;
  else
    if exists (select 1 from public.projects where id = p_project_id)
      or exists (select 1 from public.project_document_versions v
        join jsonb_array_elements(v_result.authorized_files) f on f->>'storagePath' = v.storage_path
        where v.storage_bucket = 'project-documents') then
      raise exception 'Cannot abandon or clean a saved project or registered documents.';
    end if;
    if v_result.state = 'cleaning' and p_success and exists (
      select 1 from storage.objects o join jsonb_array_elements(v_result.authorized_files) f
        on f->>'storagePath' = o.name where o.bucket_id = 'project-documents'
    ) then
      raise exception 'Cleanup is not complete while reserved storage objects remain.';
    end if;
  end if;
  update public.project_upload_reservations set
    state = case when state = 'finalizing' and p_success then 'finalized'
      when state = 'cleaning' and not p_success then 'cleaning' else 'abandoned' end,
    completed_at = case when state = 'cleaning' and not p_success then null else clock_timestamp() end,
    updated_at = clock_timestamp()
    where project_id = p_project_id returning * into v_result;
  return to_jsonb(v_result);
end;
$$;

revoke all on function public.reserve_project_upload(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.claim_project_upload(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.complete_project_upload(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.reserve_project_upload(uuid, uuid, jsonb) to service_role;
grant execute on function public.claim_project_upload(uuid, uuid, text) to service_role;
grant execute on function public.complete_project_upload(uuid, uuid, boolean) to service_role;

create function public.guard_reserved_project_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_reservation public.project_upload_reservations%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.id::text, 20));
  select * into v_reservation from public.project_upload_reservations where project_id = new.id for update;
  if found and (v_reservation.state <> 'finalizing'
    or v_reservation.owner_id is distinct from coalesce(new.requester_id, new.student_id)) then
    raise exception 'Reserved project must be created by its claimed finalizer for its owner.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_reserved_project_insert() from public, anon, authenticated;
create trigger guard_reserved_project_insert before insert on public.projects
  for each row execute function public.guard_reserved_project_insert();

-- Used both by the RPC and legacy INSERT/active-toggle flows. Merely being able
-- to SELECT a project is never sufficient without an active profile.
create function public.assert_document_actor(p_project_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_project public.projects%rowtype;
begin
  select * into v_project from public.projects where id = p_project_id for update;
  if not found then raise exception 'Project not found.'; end if;
  if exists (select 1 from public.project_closures where project_id = p_project_id) then
    raise exception 'Closed project documents cannot be changed.' using errcode = '42501';
  end if;
  -- Keep deactivation serialized with the entire registration/toggle transaction,
  -- including service writes attributed to an uploader rather than auth.uid().
  perform 1 from public.profiles where id = p_user_id and is_active for share;
  if not found then
    raise exception 'An active document actor is required.' using errcode = '42501';
  end if;
  if public.document_actor_is_service() then return; end if;
  if p_user_id is distinct from auth.uid() or not public.user_can_access_project(p_project_id) then
    raise exception 'Document actor is not authorized.' using errcode = '42501';
  end if;
  if v_project.intake_model = 'officer_v1' and (
    coalesce(v_project.requester_id, v_project.student_id) is distinct from p_user_id
    or v_project.status not in ('draft', 'revision_required')
    or v_project.workflow_activated_at is not null
    or exists (select 1 from public.workflow_steps where project_id = p_project_id
      and (activated_at is not null or started_at is not null or completed_at is not null
        or status not in ('not_started', 'waiting')))
  ) then
    raise exception 'Only requester draft/revision uploads before activation are allowed; otherwise use a trusted service actor.' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.assert_document_actor(uuid, uuid) from public, anon, authenticated;

create function public.assert_current_document_signer(p_project_id uuid, p_user_id uuid, p_assignment_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_project public.projects%rowtype; v_role public.app_role; v_assignment_id uuid;
begin
  perform public.assert_document_actor(p_project_id, p_user_id);
  select * into v_project from public.projects where id = p_project_id;
  select role into v_role from public.profiles where id = p_user_id;
  if not public.document_actor_is_service() or v_project.intake_model <> 'officer_v1'
    or v_project.workflow_activated_at is null
    or v_project.status not in ('approval_pending', 'partially_approved')
    or coalesce(v_project.requester_id, v_project.student_id) = p_user_id
    or v_role not in ('staff', 'approver', 'admin') then
    raise exception 'No current eligible document signing assignment.' using errcode = '42501';
  end if;
  select a.id into v_assignment_id from public.workflow_steps s join public.workflow_assignments a on a.workflow_step_id = s.id
    where s.project_id = p_project_id and s.status = 'in_progress' and s.assignee_role = v_role
      and a.approver_id = p_user_id and a.status in ('waiting', 'opened')
      and a.invalidated_at is null and a.completed_at is null
      and (p_assignment_id is null or a.id = p_assignment_id)
      and not exists (select 1 from public.approval_actions where assignment_id = a.id)
    order by s.step_order, a.id limit 1 for share of s, a;
  if not found then
    raise exception 'No current eligible document signing assignment.' using errcode = '42501';
  end if;
  -- Refresh after acquiring the assignment lock, including an approval INSERT
  -- that committed while we waited without updating the assignment status yet.
  if exists (select 1 from public.approval_actions where assignment_id = v_assignment_id) then
    raise exception 'No current eligible document signing assignment.' using errcode = '42501';
  end if;
  return v_assignment_id;
end;
$$;
revoke all on function public.assert_current_document_signer(uuid, uuid, uuid) from public, anon, authenticated;

create function public.assert_document_version_purpose(p_document_id uuid, p_user_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_document public.project_documents%rowtype; v_project public.projects%rowtype; v_role public.app_role;
begin
  select * into v_document from public.project_documents where id = p_document_id;
  perform public.assert_document_actor(v_document.project_id, p_user_id);
  select * into v_document from public.project_documents where id = p_document_id for update;
  if not found then raise exception 'Document not found.'; end if;
  select * into v_project from public.projects where id = v_document.project_id;
  if v_project.intake_model <> 'officer_v1' then return; end if;
  if not public.document_actor_is_service() then
    raise exception 'Officer intake version registration requires a trusted service actor.' using errcode = '42501';
  end if;
  select role into v_role from public.profiles where id = p_user_id;
  if v_document.document_type = 'Completed Document' then
    if p_active is true and v_project.status = 'completed' and v_role = 'admin'
      and v_project.assigned_staff_id = p_user_id then return; end if;
    raise exception 'Completed Document requires the current active admin case owner and a completed project.' using errcode = '42501';
  elsif v_document.document_type = 'Activity Summary Report' then
    if p_active is true and v_project.status = 'completed'
      and coalesce(v_project.requester_id, v_project.student_id) = p_user_id then return; end if;
    raise exception 'Activity Summary Report requires the requester and a completed project.' using errcode = '42501';
  elsif p_active is false then
    perform public.assert_current_document_signer(v_project.id, p_user_id);
    return;
  end if;
  if p_active is true and coalesce(v_project.requester_id, v_project.student_id) = p_user_id
    and v_project.status in ('draft', 'revision_required') and v_project.workflow_activated_at is null
    and not exists (select 1 from public.workflow_steps s where s.project_id = v_project.id
      and (s.activated_at is not null or s.started_at is not null or s.completed_at is not null
        or s.status not in ('not_started', 'waiting'))) then return; end if;
  raise exception 'Supporting documents require the requester draft/revision before activation.' using errcode = '42501';
end;
$$;
revoke all on function public.assert_document_version_purpose(uuid, uuid, boolean) from public, anon, authenticated;

-- Server-populated provenance, not a client-supplied signing flag or filename.
-- Existing versions stay NULL; no historical paths or evidence are rewritten.
alter table public.project_document_versions add column signing_source_version_id uuid
  references public.project_document_versions(id) on delete restrict,
  add column signing_assignment_id uuid references public.workflow_assignments(id) on delete restrict;

create function public.validate_document_version_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_object storage.objects%rowtype;
  v_reservation public.project_upload_reservations%rowtype;
  v_reserved boolean := false;
begin
  select project_id into v_project_id from public.project_documents where id = new.document_id;
  perform public.assert_document_version_purpose(new.document_id, new.uploaded_by, new.active);
  new.signing_source_version_id := null;
  if not new.active and exists (select 1 from public.projects
    where id = v_project_id and intake_model = 'officer_v1') then
    new.signing_assignment_id := public.assert_current_document_signer(
      v_project_id, new.uploaded_by, new.signing_assignment_id);
    select id into new.signing_source_version_id from public.project_document_versions
      where document_id = new.document_id and active for share;
    if not found or new.mime_type <> 'application/pdf'
      or new.version_number <> (select coalesce(max(version_number), 0) + 1
        from public.project_document_versions where document_id = new.document_id) then
      raise exception 'Signing requires the current source version, PDF, and next version number.';
    end if;
  else
    new.signing_assignment_id := null;
  end if;
  perform 1 from public.project_documents where id = new.document_id for update;
  if new.storage_bucket <> 'project-documents'
    or new.storage_path !~ ('^' || v_project_id::text || '/' || new.document_id::text
      || '/v' || new.version_number::text || '-[A-Za-z0-9._-]+$') then
    raise exception 'Document storage path must match project, document, and version.';
  end if;
  select * into v_reservation from public.project_upload_reservations where project_id = v_project_id;
  if found then
    if v_reservation.state in ('prepared', 'cleaning', 'abandoned') then
      raise exception 'Upload reservation is not finalizing or finalized.';
    end if;
    select exists (select 1 from jsonb_array_elements(v_reservation.authorized_files) f
      where f->>'documentId' = new.document_id::text and f->>'storagePath' = new.storage_path
        and f->>'name' = new.original_file_name and (f->>'size')::bigint = new.file_size
        and f->>'type' = new.mime_type and v_reservation.owner_id = new.uploaded_by)
      into v_reserved;
    if v_reservation.state = 'finalizing' and not v_reserved then
      raise exception 'Version does not match the reserved manifest.';
    end if;
  end if;
  select * into v_object from storage.objects
    where bucket_id = new.storage_bucket and name = new.storage_path for share;
  if not found then raise exception 'Uploaded storage object not found.'; end if;
  if not exists (select 1 from storage.buckets b where b.id = new.storage_bucket
      and not b.public and new.mime_type = any(b.allowed_mime_types)
      and new.file_size <= b.file_size_limit)
    or new.file_size > 52428800
    or (v_object.metadata->>'size') is null
    or (v_object.metadata->>'size')::bigint <> new.file_size
    or (v_object.metadata->>'mimetype') is distinct from new.mime_type then
    raise exception 'Storage metadata does not match the registered size or MIME type.';
  end if;
  if (to_jsonb(v_object)->>'owner_id' is not null
      and to_jsonb(v_object)->>'owner_id' <> new.uploaded_by::text)
    or (to_jsonb(v_object)->>'owner' is not null
      and to_jsonb(v_object)->>'owner' <> new.uploaded_by::text)
    or (coalesce(to_jsonb(v_object)->>'owner_id', to_jsonb(v_object)->>'owner') is null
      and not v_reserved and not public.document_actor_is_service()) then
    raise exception 'Storage object owner does not match the document actor or reservation.';
  end if;
  -- Storage metadata is not a trustworthy content digest. Only the app server
  -- can compute SHA-256 from the downloaded object; SQL validates its format.
  return new;
end;
$$;
revoke all on function public.validate_document_version_insert() from public, anon, authenticated;
create trigger validate_document_version_insert before insert on public.project_document_versions
  for each row execute function public.validate_document_version_insert();

create function public.register_project_document_version(
  p_document_id uuid, p_user_id uuid, p_file jsonb, p_expected_active_version_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_active_id uuid;
  v_next integer;
  v_result public.project_document_versions%rowtype;
begin
  select project_id into v_project_id from public.project_documents where id = p_document_id;
  perform public.assert_document_version_purpose(p_document_id, p_user_id, true);
  perform 1 from public.project_documents where id = p_document_id for update;
  if not found then raise exception 'Document not found.'; end if;
  select id into v_active_id from public.project_document_versions where document_id = p_document_id and active;
  if v_active_id is distinct from p_expected_active_version_id then
    raise exception 'Active document version changed; reload before replacement.' using errcode = '40001';
  end if;
  if p_file is null or jsonb_typeof(p_file) <> 'object'
    or not (p_file ?& array['storagePath','name','size','type','sha256Hash'])
    or coalesce(length(p_file->>'name'), 0) not between 1 and 255
    or coalesce(length(p_file->>'storagePath'), 0) not between 1 and 700
    or jsonb_typeof(p_file->'size') <> 'number'
    or (p_file->>'size')::numeric <> trunc((p_file->>'size')::numeric) then
    raise exception 'Invalid version file metadata.';
  end if;
  select coalesce(max(version_number), 0) + 1 into v_next
    from public.project_document_versions where document_id = p_document_id;
  -- An INSERT error unwinds this UPDATE in the same statement/transaction.
  update public.project_document_versions set active = false
    where document_id = p_document_id and active;
  insert into public.project_document_versions (
    document_id, version_number, original_file_name, storage_bucket, storage_path,
    file_size, mime_type, uploaded_by, sha256_hash, revision_note, created_by
  ) values (p_document_id, v_next, p_file->>'name', 'project-documents', p_file->>'storagePath',
    (p_file->>'size')::bigint, p_file->>'type', p_user_id, p_file->>'sha256Hash',
    p_file->>'revisionNote', p_user_id) returning * into v_result;
  return to_jsonb(v_result);
end;
$$;
revoke all on function public.register_project_document_version(uuid, uuid, jsonb, uuid) from public, anon;
grant execute on function public.register_project_document_version(uuid, uuid, jsonb, uuid) to authenticated, service_role;

create function public.assert_document_signing_pair(p_signed_version_id uuid, p_user_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_signed public.project_document_versions%rowtype; v_project_id uuid;
begin
  select * into v_signed from public.project_document_versions where id = p_signed_version_id;
  select project_id into v_project_id from public.project_documents where id = v_signed.document_id;
  if v_signed.signing_source_version_id is null or v_signed.signing_assignment_id is null
    or (p_user_id is not null and p_user_id is distinct from v_signed.uploaded_by) then
    raise exception 'A matching server-recorded signing pair is required.' using errcode = '42501';
  end if;
  perform public.assert_current_document_signer(v_project_id, v_signed.uploaded_by, v_signed.signing_assignment_id);
  perform 1 from public.project_documents where id = v_signed.document_id for update;
  if v_signed.version_number <> (select max(version_number) from public.project_document_versions
      where document_id = v_signed.document_id)
    or exists (select 1 from public.approval_actions where document_version_id = v_signed.id)
    or exists (select 1 from public.approval_signature_stamps where signed_document_version_id = v_signed.id) then
    raise exception 'Signing pair is stale or already recorded as approval evidence.' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.assert_document_signing_pair(uuid, uuid) from public, anon, authenticated;

-- Atomic alternative to separate REST deactivate/activate/restore requests.
-- Returns the selected active version as JSON; never guesses the source uploader
-- is the actor. Restore is permitted only while the signer is still eligible and
-- before an approval references the signed candidate.
create function public.set_project_signed_document_active(
  p_signed_version_id uuid, p_user_id uuid, p_restore_source boolean default false
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_signed public.project_document_versions%rowtype; v_active_id uuid; v_target uuid;
  v_result public.project_document_versions%rowtype;
begin
  if not public.document_actor_is_service() then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
  if p_user_id is null or p_restore_source is null then raise exception 'Signer and restore flag are required.'; end if;
  perform public.assert_document_signing_pair(p_signed_version_id, p_user_id);
  select * into v_signed from public.project_document_versions where id = p_signed_version_id;
  select id into v_active_id from public.project_document_versions where document_id = v_signed.document_id and active;
  if v_active_id is null or v_active_id not in (v_signed.id, v_signed.signing_source_version_id) then
    raise exception 'Active document changed outside this signing pair.' using errcode = '40001';
  end if;
  v_target := case when p_restore_source then v_signed.signing_source_version_id else v_signed.id end;
  update public.project_document_versions set active = false
    where document_id = v_signed.document_id and active and id <> v_target;
  update public.project_document_versions set active = true where id = v_target returning * into v_result;
  return to_jsonb(v_result);
end;
$$;
revoke all on function public.set_project_signed_document_active(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_project_signed_document_active(uuid, uuid, boolean) to service_role;

create function public.guard_document_version_integrity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_project_id uuid; v_project public.projects%rowtype; v_type text; v_signed_id uuid;
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.project_documents d
      join public.project_closures c on c.project_id = d.project_id where d.id = old.document_id) then
      raise exception 'Closed project documents cannot be changed.' using errcode = '42501';
    end if;
    if exists (select 1 from public.project_closures where summary_document_version_id = old.id)
      or exists (select 1 from public.approval_actions where document_version_id = old.id)
      or exists (select 1 from public.approval_signature_stamps
        where source_document_version_id = old.id or signed_document_version_id = old.id)
      or exists (select 1 from public.certificates where document_version_id = old.id) then
      raise exception 'Referenced document evidence cannot be deleted.';
    end if;
    return old;
  end if;
  if (to_jsonb(new) - 'active' - 'updated_at') is distinct from (to_jsonb(old) - 'active' - 'updated_at') then
    raise exception 'Document version metadata is immutable; register a new version.';
  end if;
  if new.active is distinct from old.active then
    select project_id into v_project_id from public.project_documents where id = old.document_id;
    select * into v_project from public.projects where id = v_project_id for update;
    if exists (select 1 from public.project_closures where project_id = v_project_id) then
      raise exception 'Closed project documents cannot be changed.' using errcode = '42501';
    end if;
    if v_project.intake_model = 'officer_v1' and public.document_actor_is_service() then
      select document_type into v_type from public.project_documents where id = old.document_id for update;
      if v_type not in ('Completed Document', 'Activity Summary Report')
        and v_project.workflow_activated_at is not null
        and v_project.status in ('approval_pending', 'partially_approved') then
        select id into v_signed_id from public.project_document_versions
          where document_id = old.document_id and signing_source_version_id is not null
            and (id = old.id or signing_source_version_id = old.id)
          order by version_number desc limit 1;
        perform public.assert_document_signing_pair(v_signed_id);
      else
        perform public.assert_document_version_purpose(old.document_id,
          case when v_type = 'Completed Document' then v_project.assigned_staff_id
            else coalesce(v_project.requester_id, v_project.student_id) end, true);
      end if;
    elsif not public.document_actor_is_service() then
      perform public.assert_document_actor(v_project_id, auth.uid());
    end if;
    -- Legacy service toggles are trusted operations after the closure check;
    -- OLD.uploaded_by is immutable attribution, never the current actor. INSERT
    -- and registration still validate their explicitly supplied active actor.
  end if;
  return new;
end;
$$;
revoke all on function public.guard_document_version_integrity() from public, anon, authenticated;
create trigger guard_document_version_integrity before update or delete on public.project_document_versions
  for each row execute function public.guard_document_version_integrity();

create function public.guard_document_identity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.id is distinct from old.id or new.project_id is distinct from old.project_id
    or (new.document_type is distinct from old.document_type and exists (
      select 1 from public.project_document_versions where document_id = old.id)) then
    raise exception 'Document identity and versioned document type are immutable.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_document_identity() from public, anon, authenticated;
create trigger guard_document_identity before update on public.project_documents
  for each row execute function public.guard_document_identity();

alter table public.project_closures
  add column summary_document_sha256_hash text
    check (summary_document_sha256_hash ~ '^[0-9a-f]{64}$'),
  add constraint project_closures_summary_version_fk foreign key (summary_document_version_id)
    references public.project_document_versions(id) on delete restrict not valid;
-- No UPDATE/backfill: historical closures keep NULL snapshots, including any
-- historical orphan rows. The NOT VALID FK checks new writes without rewriting history.
create function public.snapshot_project_closure_document()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.projects where id = new.project_id for update;
  select v.sha256_hash into new.summary_document_sha256_hash
    from public.project_document_versions v join public.project_documents d on d.id = v.document_id
    where v.id = new.summary_document_version_id and d.project_id = new.project_id
      and d.document_type = 'Activity Summary Report' and v.active for share of v;
  if not found then raise exception 'Closure requires an active summary version in this project.'; end if;
  return new;
end;
$$;
revoke all on function public.snapshot_project_closure_document() from public, anon, authenticated;
create trigger snapshot_project_closure_document before insert on public.project_closures
  for each row execute function public.snapshot_project_closure_document();
create trigger project_closures_append_only before update or delete on public.project_closures
  for each row execute function public.prevent_update_delete();

create function public.guard_registered_document_object()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.bucket_id = 'project-documents' and exists (
    select 1 from public.project_document_versions where storage_bucket = old.bucket_id and storage_path = old.name
  ) then
    if tg_op = 'DELETE' then raise exception 'Registered document objects cannot be deleted.'; end if;
    if (to_jsonb(new) - 'updated_at' - 'last_accessed_at')
      is distinct from (to_jsonb(old) - 'updated_at' - 'last_accessed_at') then
      raise exception 'Registered document objects cannot be overwritten or have metadata changed.';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.guard_registered_document_object() from public, anon, authenticated;
create trigger guard_registered_document_object before update or delete on storage.objects
  for each row execute function public.guard_registered_document_object();

-- Retain project_document_versions_one_active_idx and all existing bucket/RLS
-- protections. No new authenticated table writes or storage policies are granted.
notify pgrst, 'reload schema';
commit;
