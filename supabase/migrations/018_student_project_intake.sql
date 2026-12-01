begin;

alter table public.projects
  add column intake_model text not null default 'legacy' check (intake_model in ('legacy', 'officer_v1')),
  add column case_claimed_at timestamptz,
  add column initial_review_status text not null default 'not_started'
    check (initial_review_status in ('not_started', 'in_review', 'revision_required', 'passed', 'rejected')),
  add column initial_review_by uuid references public.profiles(id),
  add column initial_review_at timestamptz,
  add column initial_review_comment text,
  add column reviewed_document_version_id uuid,
  add column intake_review_snapshot jsonb,
  add column intake_revision integer not null default 0 check (intake_revision >= 0),
  add column workflow_activated_at timestamptz;

comment on column public.projects.intake_model is
  'Existing rows stay legacy, including configured drafts. New authenticated student inserts are officer_v1.';
comment on column public.projects.assigned_staff_id is
  'For officer_v1 this is the persistent case owner; ownership does not confer approval assignment authority.';
create index projects_intake_pool_idx on public.projects(intake_model, status, assigned_staff_id, submitted_at);

create function public.is_intake_officer()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(public.current_user_role() = 'admin', false)
$$;
create function public.is_intake_case_owner(p_project_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_intake_officer() and exists (
    select 1 from public.projects where id = p_project_id and intake_model = 'officer_v1'
      and assigned_staff_id = auth.uid()
  )
$$;
revoke all on function public.is_intake_officer() from public, anon;
revoke all on function public.is_intake_case_owner(uuid) from public, anon;
grant execute on function public.is_intake_officer(), public.is_intake_case_owner(uuid) to authenticated, service_role;

create function public.intake_project_snapshot(p_project_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'title', p.title, 'abstract', p.abstract, 'advisor', p.advisor_id,
    'program', p.academic_program, 'type', p.project_type_category, 'customType', p.project_type_custom,
    'start', p.start_date, 'end', p.end_date, 'travel', p.travel_requirement,
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object('document', d.id, 'version', v.id, 'hash', v.sha256_hash)
        order by d.id, v.id)
      from public.project_documents d join public.project_document_versions v on v.document_id = d.id
      where d.project_id = p.id and v.active and v.file_size > 0
        and d.document_type not in ('Completed Document', 'Activity Summary Report')
    ), '[]'::jsonb)
  ) from public.projects p where p.id = p_project_id
$$;
revoke all on function public.intake_project_snapshot(uuid) from public, anon, authenticated;

create or replace function public.staff_can_manage_project(p_project_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.current_user_role() is not null and exists (
    select 1 from public.projects p where p.id = p_project_id and (
      (p.intake_model = 'officer_v1' and public.is_intake_case_owner(p.id))
      or (p.intake_model = 'legacy' and (
        public.is_admin() or (public.current_user_role() = 'staff' and (
          p.assigned_staff_id = auth.uid() or exists (
            select 1 from public.user_unit_memberships m where m.user_id = auth.uid()
              and (p.organizational_unit_id is null or m.unit_id = p.organizational_unit_id)
          )
        ))
      ))
    )
  )
$$;

create or replace function public.user_can_access_project(p_project_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.current_user_role() is not null and exists (
    select 1 from public.projects p where p.id = p_project_id and (
      public.is_admin() or coalesce(p.requester_id, p.student_id) = auth.uid()
      or (p.assigned_staff_id = auth.uid() and public.current_user_role() in ('staff', 'admin'))
      or exists (select 1 from public.project_members m where m.project_id = p.id and m.user_id = auth.uid())
      or (public.current_user_role() in ('staff', 'approver', 'admin') and exists (
        select 1 from public.workflow_steps s join public.workflow_assignments a on a.workflow_step_id = s.id
        where s.project_id = p.id and a.approver_id = auth.uid() and a.invalidated_at is null
          and (p.intake_model = 'legacy' or s.assignee_role = public.current_user_role())
      ))
      or (p.intake_model = 'legacy' and public.current_user_role() = 'staff' and exists (
        select 1 from public.user_unit_memberships m where m.user_id = auth.uid()
          and (p.organizational_unit_id is null or m.unit_id = p.organizational_unit_id)
      ))
    )
  )
$$;

-- Invoker context distinguishes direct authenticated table writes from narrow definer RPCs.
create function public.guard_project_intake_write()
returns trigger language plpgsql set search_path = '' as $$
declare v_today date := (statement_timestamp() at time zone 'Asia/Bangkok')::date;
begin
  if current_user not in ('anon', 'authenticated') then return new; end if;
  if public.current_user_role() is null then raise exception 'An active authenticated profile is required.'; end if;
  if tg_op = 'INSERT' then
    new.intake_model := case when public.current_user_role() = 'student' then 'officer_v1' else 'legacy' end;
    if new.status <> 'draft' or new.submitted_at is not null then
      raise exception 'Create a draft before submitting a project.';
    end if;
    new.assigned_staff_id := null;
    new.case_claimed_at := null;
    new.initial_review_status := 'not_started';
    new.initial_review_by := null;
    new.initial_review_at := null;
    new.initial_review_comment := null;
    new.reviewed_document_version_id := null;
    new.intake_review_snapshot := null;
    new.intake_revision := 0;
    new.workflow_activated_at := null;
    return new;
  end if;
  if new.intake_model is distinct from old.intake_model then
    raise exception 'The project intake model cannot be changed by the requester.';
  end if;
  if old.status = 'draft' then
    if new.status = 'draft' and new.submitted_at is not null then
      raise exception 'Draft projects cannot have a submission timestamp.';
    elsif new.status <> 'draft' and new.status <> 'cancelled' then
      if old.submitted_at is not null then raise exception 'The draft submission timestamp is inconsistent.'; end if;
      if public.current_user_role() = 'student' and (old.opening_deadline is null or v_today > old.opening_deadline) then
        raise exception 'The project opening deadline has passed.';
      end if;
      new.submitted_at := statement_timestamp();
    end if;
  elsif new.submitted_at is distinct from old.submitted_at then
    raise exception 'The original submission timestamp cannot be changed.';
  end if;
  if old.intake_model = 'officer_v1' then
    -- Retain 017's narrow admin/related-staff deadline management. Its existing
    -- trigger still validates lead time and blocks all changes after closure.
    if public.can_manage_project_deadlines(old.id)
      and (to_jsonb(new) - array['opening_deadline','closure_deadline','updated_at'])
        is not distinct from (to_jsonb(old) - array['opening_deadline','closure_deadline','updated_at']) then
      return new;
    end if;
    if (to_jsonb(new) - array['title','abstract','academic_program','advisor_id','project_type_id',
      'project_type_category','project_type_custom','start_date','end_date','travel_requirement','updated_at'])
      is distinct from (to_jsonb(old) - array['title','abstract','academic_program','advisor_id','project_type_id',
      'project_type_category','project_type_custom','start_date','end_date','travel_requirement','updated_at']) then
      raise exception 'Intake transitions and ownership require an authorized RPC.';
    end if;
    if coalesce(old.requester_id, old.student_id) <> auth.uid()
      or old.status not in ('draft', 'revision_required') or old.workflow_activated_at is not null then
      raise exception 'Only the requester may edit an eligible intake draft or revision.';
    end if;
  end if;
  return new;
end;
$$;
create trigger a_guard_project_intake_write before insert or update on public.projects
for each row execute function public.guard_project_intake_write();

create policy "active profiles project boundary" on public.projects as restrictive for all to authenticated
using (public.current_user_role() is not null) with check (public.current_user_role() is not null);

create function public.guard_intake_workflow_write()
returns trigger language plpgsql set search_path = '' as $$
declare v_project uuid; v_model text; v_activated timestamptz; v_step public.workflow_steps%rowtype;
  v_old_project uuid;
begin
  if current_user not in ('anon', 'authenticated') then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  if public.current_user_role() is null then raise exception 'An active authenticated profile is required.'; end if;
  if tg_table_name = 'workflow_assignments' and public.current_user_role() not in ('staff','approver','admin') then
    raise exception 'The current role cannot act on an approval assignment.';
  end if;
  if tg_table_name = 'workflow_steps' then
    if tg_op = 'DELETE' then v_project := old.project_id; else v_project := new.project_id; end if;
    if tg_op = 'UPDATE' then v_old_project := old.project_id; end if;
  else
    select * into v_step from public.workflow_steps where id = case when tg_op = 'DELETE' then old.workflow_step_id else new.workflow_step_id end;
    v_project := v_step.project_id;
    if tg_op = 'UPDATE' then
      select project_id into v_old_project from public.workflow_steps where id = old.workflow_step_id;
    end if;
  end if;
  if tg_op = 'UPDATE' and v_old_project is distinct from v_project
    and exists (select 1 from public.projects where id = v_old_project and intake_model = 'officer_v1') then
    raise exception 'An officer workflow row cannot be moved to another project.';
  end if;
  select intake_model, workflow_activated_at into v_model, v_activated from public.projects where id = v_project;
  if v_model = 'officer_v1' then
    if tg_table_name = 'workflow_assignments' and tg_op = 'UPDATE' then
      if old.approver_id = auth.uid() and public.current_user_role() = v_step.assignee_role
      and v_activated is not null and v_step.status = 'in_progress'
      and old.status in ('waiting','opened') and new.status = 'opened'
      and (to_jsonb(new) - array['status','first_opened_at','last_opened_at','updated_at'])
        is not distinct from (to_jsonb(old) - array['status','first_opened_at','last_opened_at','updated_at']) then
      new.first_opened_at := coalesce(old.first_opened_at, statement_timestamp());
      new.last_opened_at := statement_timestamp();
      return new;
      end if;
    end if;
    raise exception 'Officer workflow configuration and decisions require authorized server operations.';
  end if;
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;
create trigger guard_intake_workflow_write before insert or update or delete on public.workflow_steps
for each row execute function public.guard_intake_workflow_write();
create trigger guard_intake_assignment_write before insert or update or delete on public.workflow_assignments
for each row execute function public.guard_intake_workflow_write();

-- An assignment's self-update policy must not outlive access to its step.
-- The invoker trigger cannot inspect a step hidden by current-role RLS.
create policy "current self assignment role" on public.workflow_assignments as restrictive for update to authenticated
using (public.current_user_role() is not null and (approver_id <> auth.uid() or exists (
  select 1 from public.workflow_steps s where s.id = workflow_assignments.workflow_step_id
    and s.assignee_role = public.current_user_role()
)))
with check (public.current_user_role() is not null and (approver_id <> auth.uid() or exists (
  select 1 from public.workflow_steps s where s.id = workflow_assignments.workflow_step_id
    and s.assignee_role = public.current_user_role()
)));

create policy "intake certificates trusted boundary" on public.certificates as restrictive for insert to authenticated
with check (exists (select 1 from public.projects p where p.id = certificates.project_id and p.intake_model = 'legacy'));
create function public.guard_intake_certificate()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_project public.projects%rowtype;
begin
  select * into v_project from public.projects where id = new.project_id for update;
  if v_project.intake_model = 'officer_v1' and (
    v_project.status <> 'completed' or v_project.workflow_activated_at is null
    or not exists (select 1 from public.workflow_steps where project_id = new.project_id)
    or exists (select 1 from public.workflow_steps where project_id = new.project_id and status <> 'completed')
    or not exists (select 1 from public.approval_actions where project_id = new.project_id and decision = 'approved')
    or not exists (select 1 from public.project_document_versions v join public.project_documents d on d.id = v.document_id
      where v.id = new.document_version_id and d.project_id = new.project_id and v.sha256_hash = new.document_sha256_hash)
  ) then raise exception 'A completed activated approval workflow is required for certification.'; end if;
  return new;
end;
$$;
create trigger guard_intake_certificate before insert on public.certificates
for each row execute function public.guard_intake_certificate();

create function public.guard_current_approval_actor()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_assignment public.workflow_assignments%rowtype; v_step public.workflow_steps%rowtype;
  v_project public.projects%rowtype; v_role public.app_role;
begin
  select role into v_role from public.profiles where id = new.approver_id and is_active for share;
  select * into v_assignment from public.workflow_assignments where id = new.assignment_id for update;
  select * into v_step from public.workflow_steps where id = v_assignment.workflow_step_id;
  select * into v_project from public.projects where id = v_step.project_id for update;
  if v_role is null or v_role not in ('staff','approver','admin')
    or v_assignment.approver_id is distinct from new.approver_id
    or v_assignment.status not in ('waiting','opened') or v_assignment.invalidated_at is not null
    or v_assignment.completed_at is not null or v_step.status <> 'in_progress'
    or new.project_id is distinct from v_project.id or new.workflow_step_id is distinct from v_step.id
    or coalesce(v_project.requester_id, v_project.student_id) = new.approver_id
    or v_project.status not in ('approval_pending','partially_approved') then
    raise exception 'The current active assignment does not authorize this approval.';
  end if;
  if v_project.intake_model = 'officer_v1' and (v_project.workflow_activated_at is null or v_role <> v_step.assignee_role) then
    raise exception 'The intake workflow is not active for this approver role.';
  end if;
  if not exists (select 1 from public.project_document_versions v join public.project_documents d on d.id = v.document_id
    where v.id = new.document_version_id and d.project_id = v_project.id
      and v.sha256_hash = new.document_sha256_hash and v.file_size > 0) then
    raise exception 'Approval document evidence does not match this project.';
  end if;
  if v_project.intake_model = 'officer_v1' then
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, metadata, created_by)
    values (new.approver_id, 'approval.decision_recorded', 'project', v_project.id,
      jsonb_build_object('assignmentId', new.assignment_id, 'approvalActionId', new.id,
        'decision', new.decision, 'previousAssignmentState', v_assignment.status,
        'documentVersionId', new.document_version_id, 'documentHash', new.document_sha256_hash), new.approver_id);
  end if;
  return new;
end;
$$;
create trigger guard_current_approval_actor before insert on public.approval_actions
for each row execute function public.guard_current_approval_actor();
create policy "current approval actor boundary" on public.approval_actions as restrictive for insert to authenticated
with check (public.current_user_role() in ('staff','approver','admin') and approver_id = auth.uid()
  and exists (select 1 from public.projects p where p.id = approval_actions.project_id and p.intake_model = 'legacy'));

create function public.intake_project_transition(
  p_project_id uuid, p_action text, p_reason text default null, p_case_owner_id uuid default null,
  p_reviewed_version_id uuid default null, p_expected_status text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid(); v_project public.projects%rowtype; v_before text; v_now timestamptz := statement_timestamp();
  v_snapshot jsonb; v_version uuid; v_owner uuid; v_event text; v_reason text := nullif(btrim(p_reason), '');
begin
  if v_actor is null or public.current_user_role() is null then raise exception 'An active authenticated profile is required.'; end if;
  select * into v_project from public.projects where id = p_project_id for update;
  if not found or v_project.intake_model <> 'officer_v1' then raise exception 'Officer intake project not found.'; end if;
  perform 1 from public.profiles where id = v_actor and is_active for share;
  if not found or public.current_user_role() is null then raise exception 'An active authenticated profile is required.'; end if;
  v_before := v_project.status::text;
  if p_expected_status is not null and p_expected_status <> v_before then
    raise exception 'This case changed. Refresh before trying again.';
  end if;
  if length(coalesce(v_reason, '')) > 2000 then raise exception 'The reason is too long.'; end if;
  if p_action = 'submit' then
    if coalesce(v_project.requester_id, v_project.student_id) <> v_actor
      or v_project.status not in ('draft', 'revision_required') then raise exception 'Only the requester may submit an eligible project.'; end if;
    if v_project.workflow_activated_at is not null then raise exception 'Active workflow revisions require an approved reconfiguration policy. Contact the case owner.'; end if;
    if v_project.status = 'draft' and v_project.submitted_at is not null then raise exception 'The draft submission timestamp is inconsistent.'; end if;
    if v_project.start_date is null or v_project.end_date is null or v_project.opening_deadline is null
      or (coalesce(v_project.submitted_at, v_now) at time zone 'Asia/Bangkok')::date > v_project.opening_deadline then
      raise exception 'The project opening deadline has passed or the activity dates are missing.';
    end if;
    if not exists (select 1 from public.ise_project_advisors where id = v_project.advisor_id and active) then
      raise exception 'Choose an active project advisor before submission.';
    end if;
    v_snapshot := public.intake_project_snapshot(p_project_id);
    if jsonb_array_length(v_snapshot -> 'documents') = 0 then raise exception 'Upload a supporting document before submission.'; end if;
    update public.projects set status = case when assigned_staff_id is null then 'submitted'::public.project_status else 'staff_review'::public.project_status end,
      submitted_at = coalesce(submitted_at, v_now), initial_review_status = case when assigned_staff_id is null then 'not_started' else 'in_review' end,
      initial_review_by = null, initial_review_at = null, initial_review_comment = null,
      reviewed_document_version_id = null, intake_review_snapshot = null, intake_revision = intake_revision + 1,
      current_responsible = case when assigned_staff_id is null then 'Incoming intake pool' else 'Case owner initial review' end,
      updated_at = v_now where id = p_project_id;
    update public.revision_requests set resolved_at = v_now, updated_at = v_now where project_id = p_project_id and resolved_at is null;
    v_event := case when v_before = 'revision_required' then 'resubmitted' else 'submitted' end;
  else
    if not public.is_intake_officer() then raise exception 'An active intake officer is required.'; end if;
    if p_action = 'claim' then
      if v_project.status <> 'submitted' or v_project.assigned_staff_id is not null or v_project.workflow_activated_at is not null
        or coalesce(v_project.requester_id, v_project.student_id) = v_actor then raise exception 'This project is no longer available to claim.'; end if;
      update public.projects set assigned_staff_id = v_actor, case_claimed_at = v_now, status = 'staff_review',
        initial_review_status = 'in_review', current_responsible = 'Case owner initial review', updated_at = v_now where id = p_project_id;
      v_event := 'claimed';
    elsif p_action in ('release','reassign') then
      if length(coalesce(v_reason,'')) < 5 then raise exception 'Provide a meaningful ownership change reason.'; end if;
      if v_project.assigned_staff_id is null or v_project.status = 'cancelled' then raise exception 'This case has no transferable owner.'; end if;
      if p_action = 'release' then
        if v_project.workflow_activated_at is not null or v_project.status not in ('submitted','staff_review','staff_approved') then
          raise exception 'Only an eligible case before workflow activation may be released.';
        end if;
        update public.projects set assigned_staff_id = null, case_claimed_at = null, status = 'submitted',
          initial_review_status = 'not_started', initial_review_by = null, initial_review_at = null,
          initial_review_comment = null, reviewed_document_version_id = null, intake_review_snapshot = null,
          current_responsible = 'Incoming intake pool', updated_at = v_now where id = p_project_id;
        v_event := 'released';
      else
        perform 1 from public.profiles where id = p_case_owner_id and role = 'admin' and is_active for share;
        if p_case_owner_id is null or p_case_owner_id = v_project.assigned_staff_id
          or p_case_owner_id = coalesce(v_project.requester_id,v_project.student_id)
          or not exists (select 1 from public.profiles where id = p_case_owner_id and role = 'admin' and is_active) then
          raise exception 'Choose a different active intake officer.';
        end if;
        update public.projects set assigned_staff_id = p_case_owner_id, case_claimed_at = v_now, updated_at = v_now where id = p_project_id;
        v_event := 'reassigned';
      end if;
    elsif p_action in ('review_pass','revision','reject') then
      if v_project.assigned_staff_id is distinct from v_actor or v_project.status <> 'staff_review'
        or v_project.workflow_activated_at is not null or v_project.initial_review_status <> 'in_review' then
        raise exception 'Only the assigned officer may review this eligible case.';
      end if;
      if p_action in ('revision','reject') and length(coalesce(v_reason,'')) < 5 then
        raise exception 'Provide a meaningful revision or rejection reason.';
      end if;
      select v.id into v_version from public.project_documents d join public.project_document_versions v on v.document_id = d.id
        where d.project_id = p_project_id and v.active and v.file_size > 0
          and d.document_type not in ('Completed Document','Activity Summary Report') order by v.uploaded_at desc, v.id limit 1;
      if v_version is null or p_reviewed_version_id is null or p_reviewed_version_id <> v_version then
        raise exception 'The submitted documents changed. Refresh and review the current version.';
      end if;
      v_snapshot := public.intake_project_snapshot(p_project_id);
      update public.projects set status = case p_action when 'review_pass' then 'staff_approved'::public.project_status
          when 'revision' then 'revision_required'::public.project_status else 'rejected'::public.project_status end,
        initial_review_status = case p_action when 'review_pass' then 'passed' when 'revision' then 'revision_required' else 'rejected' end,
        initial_review_by = v_actor, initial_review_at = v_now, initial_review_comment = v_reason,
        reviewed_document_version_id = v_version, intake_review_snapshot = v_snapshot,
        rejected_at = case when p_action = 'reject' then v_now else rejected_at end,
        current_responsible = case p_action when 'review_pass' then 'Case owner workflow configuration'
          when 'revision' then 'Requester revision' else null end, updated_at = v_now where id = p_project_id;
      if p_action = 'revision' then
        insert into public.revision_requests(project_id, requested_by, reason, created_by)
          values (p_project_id, v_actor, v_reason, v_actor);
      end if;
      v_event := case p_action when 'review_pass' then 'review_passed' when 'revision' then 'revision_requested' else 'rejected' end;
    else raise exception 'Unknown intake action.';
    end if;
  end if;
  select assigned_staff_id into v_owner from public.projects where id = p_project_id;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, metadata, created_by)
    select v_actor, 'intake.' || v_event, 'project', p_project_id,
      jsonb_build_object('projectId', p_project_id, 'previousState', v_before, 'newState', status,
        'previousOwnerId', v_project.assigned_staff_id, 'caseOwnerId', v_owner, 'reason', v_reason,
        'documentVersionId', v_version, 'intakeRevision', intake_revision), v_actor
    from public.projects where id = p_project_id;
  insert into public.notification_logs(recipient_id, project_id, channel, type, subject, body, status, provider, dedupe_key, created_by)
    select recipient, p_project_id, 'in_app', 'intake.' || v_event, 'Project intake update',
      'Project ' || v_project.code || ': ' || replace(v_event, '_', ' '), 'logged', 'in_app',
      'intake:' || p_project_id::text || ':' || v_event || ':' || p.intake_revision::text || ':' ||
        coalesce(v_owner::text, 'pool') || ':' || recipient::text || ':' ||
        case when v_event in ('claimed','released','reassigned') then v_now::text else '' end, v_actor
    from public.projects p cross join lateral (
      select coalesce(p.requester_id,p.student_id) as recipient
      union select v_owner where v_owner is not null
      union select id from public.profiles where is_active and role = 'admin' and v_owner is null
    ) recipients where p.id = p_project_id and recipient is not null and recipient <> v_actor
    on conflict (dedupe_key) where dedupe_key is not null do nothing;
  return (select jsonb_build_object('projectId',id,'status',status,'caseOwnerId',assigned_staff_id,
    'reviewStatus',initial_review_status,'event',v_event) from public.projects where id = p_project_id);
end;
$$;
revoke all on function public.intake_project_transition(uuid,text,text,uuid,uuid,text) from public, anon;
grant execute on function public.intake_project_transition(uuid,text,text,uuid,uuid,text) to authenticated;

notify pgrst, 'reload schema';
commit;
