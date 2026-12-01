begin;

-- The 014 ordered-step save engine, shared by legacy and officer intake callers.
-- Intake contracts and trusted direct-write guards are supplied by migration 018.
create or replace function public._save_project_workflow(
  p_project_id uuid,
  p_steps jsonb,
  p_intent text default 'save'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_project record;
  v_is_intake boolean;
  v_change_type text;
  v_action_count integer := 0;
  v_now timestamptz := now();
  v_before_state jsonb := '[]'::jsonb;
  v_after_state jsonb := '[]'::jsonb;
  v_notify_assignment_ids jsonb := '[]'::jsonb;
  v_offset integer := 10000;
  v_existing_step_count integer := 0;
  v_input_step_count integer := 0;
  v_input_existing_id_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'Authentication is required to save this workflow.';
  end if;

  select *
    into v_project
    from public.projects
    where id = p_project_id
    for update;

  if not found then
    raise exception 'You can edit only your own project workflow.';
  end if;

  v_is_intake := v_project.intake_model = 'officer_v1';
  if v_is_intake then
    -- Check inside the private implementation as well as the public wrapper.
    perform 1 from public.profiles where id = v_user_id for share;
    if not public.is_intake_officer() or not public.is_intake_case_owner(p_project_id) then
      raise exception 'Only the active intake case owner can save this workflow.';
    end if;
    if v_project.status::text <> 'staff_approved'
       or v_project.initial_review_status <> 'passed'
       or v_project.workflow_activated_at is not null then
      raise exception 'A passed intake review is required before configuring an inactive workflow.';
    end if;
    if exists (
      select 1 from public.workflow_steps step
      where step.project_id = p_project_id
        and (step.status::text not in ('not_started', 'waiting')
          or step.activated_at is not null or step.started_at is not null or step.completed_at is not null)
    ) or exists (
      select 1 from public.workflow_assignments assignment
      join public.workflow_steps step on step.id = assignment.workflow_step_id
      where step.project_id = p_project_id
        and (assignment.status <> 'waiting' or assignment.invalidated_at is not null)
    ) then
      raise exception 'This workflow has already started.';
    end if;
  else
    if v_project.student_id <> v_user_id then
      raise exception 'You can edit only your own project workflow.';
    end if;
    if v_project.status::text not in ('draft', 'submitted', 'approval_pending', 'revision_required') then
      raise exception 'This workflow can no longer be edited.';
    end if;
  end if;

  v_change_type := case
    when v_is_intake and p_intent = 'restore_default' then 'workflow.default_restored_by_case_owner'
    when v_is_intake then 'workflow.updated_by_case_owner'
    when p_intent = 'restore_default' then 'workflow.default_restored_by_student'
    else 'workflow.updated_by_student'
  end;

  select count(*)
    into v_action_count
    from public.approval_actions
    where project_id = p_project_id;

  if v_action_count > 0 then
    raise exception 'The workflow can no longer be edited because approval has already started.';
  end if;

  if coalesce(jsonb_typeof(p_steps), '') <> 'array' or jsonb_array_length(p_steps) < 1 then
    raise exception 'The workflow must contain at least one approval step.';
  end if;

  drop table if exists pg_temp.student_workflow_input;
  create temporary table pg_temp.student_workflow_input (
    final_order integer not null,
    step_id uuid,
    role_type text not null,
    step_mode text,
    assignment_mode text not null,
    step_name text not null,
    completion_rule text not null,
    minimum_approvals integer,
    requires_signature boolean not null,
    due_at timestamptz,
    approver_ids_json jsonb not null
  ) on commit drop;

  drop table if exists pg_temp.student_workflow_assignments;
  create temporary table pg_temp.student_workflow_assignments (
    final_order integer not null,
    approver_id uuid not null
  ) on commit drop;

  drop table if exists pg_temp.student_workflow_step_map;
  create temporary table pg_temp.student_workflow_step_map (
    final_order integer not null,
    workflow_step_id uuid not null
  ) on commit drop;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', step.id,
      'name', step.name,
      'order', step.step_order,
      'role', step.assignee_role,
      'assignmentMode', step.assignment_mode,
      'mode', step.mode,
      'completionRule', step.completion_rule,
      'minimumApprovals', step.minimum_approvals,
      'dueAt', step.due_at,
      'requiresSignature', step.certification_required,
      'approverIds', coalesce((
        select jsonb_agg(assignment.approver_id order by assignment.approver_id)
        from public.workflow_assignments assignment
        where assignment.workflow_step_id = step.id
      ), '[]'::jsonb)
    )
    order by step.step_order
  ), '[]'::jsonb)
    into v_before_state
    from public.workflow_steps step
    where step.project_id = p_project_id;

  if exists (
    select 1
    from jsonb_array_elements(p_steps) step
    where step ? 'id'
      and nullif(step ->> 'id', '') is not null
      and not ((step ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  ) then
    raise exception 'The workflow could not be saved. Reload the latest workflow and try again.';
  end if;

  insert into pg_temp.student_workflow_input (
    final_order,
    step_id,
    role_type,
    step_mode,
    assignment_mode,
    step_name,
    completion_rule,
    minimum_approvals,
    requires_signature,
    due_at,
    approver_ids_json
  )
  select
    ordinality::integer,
    case when nullif(step ->> 'id', '') is null then null else (step ->> 'id')::uuid end,
    lower(coalesce(step ->> 'role', '')),
    step ->> 'mode',
    case
      when coalesce(step ->> 'assignmentMode', step ->> 'selectionMode', '') in ('any_active_role', 'pool') then 'any_active_role'
      when coalesce(step ->> 'assignmentMode', step ->> 'selectionMode', '') in ('specific_users', 'specific') then 'specific_users'
      else ''
    end,
    case
      when nullif(btrim(coalesce(step ->> 'name', '')), '') is not null then left(btrim(step ->> 'name'), 160)
      when lower(coalesce(step ->> 'role', '')) = 'staff' then 'Staff Review'
      when lower(coalesce(step ->> 'role', '')) = 'approver' then 'Faculty Approval'
      else 'Workflow Step'
    end,
    lower(coalesce(step ->> 'completionRule', '')),
    case
      when nullif(step ->> 'minimumApprovals', '') is null then null
      else (step ->> 'minimumApprovals')::integer
    end,
    coalesce(
      (step ->> 'requiresSignature')::boolean,
      (step ->> 'certificationRequired')::boolean,
      false
    ),
    case when nullif(step ->> 'dueAt', '') is null then null else (step ->> 'dueAt')::timestamptz end,
    case when jsonb_typeof(step -> 'approverIds') = 'array' then step -> 'approverIds' else '[]'::jsonb end
  from jsonb_array_elements(p_steps) with ordinality as item(step, ordinality);

  if exists (select 1 from pg_temp.student_workflow_input where role_type not in ('staff', 'approver', 'admin')) then
    raise exception 'Each workflow step must choose Staff, Faculty Approver, or Admin.';
  end if;

  if exists (
    select 1 from pg_temp.student_workflow_input
    where step_mode is not null and step_mode not in ('sequential', 'parallel')
  ) then
    raise exception 'Each workflow step needs a valid sequential or parallel mode.';
  end if;

  if exists (select 1 from pg_temp.student_workflow_input where assignment_mode not in ('any_active_role', 'specific_users')) then
    raise exception 'Each workflow step needs a valid assignment mode.';
  end if;

  if exists (select 1 from pg_temp.student_workflow_input where completion_rule not in ('any', 'all', 'minimum')) then
    raise exception 'The workflow has an invalid completion rule.';
  end if;

  select count(*)
    into v_existing_step_count
    from public.workflow_steps
    where project_id = p_project_id;

  select count(*),
         count(*) filter (where step_id is not null)
    into v_input_step_count,
         v_input_existing_id_count
    from pg_temp.student_workflow_input;

  if v_existing_step_count > 0
    and v_input_step_count = v_existing_step_count
    and (
      coalesce(p_intent, 'save') = 'restore_default'
      or v_input_existing_id_count = 0
    )
  then
    update pg_temp.student_workflow_input input
      set step_id = step.id
      from public.workflow_steps step
      where input.step_id is null
        and step.project_id = p_project_id
        and step.step_order = input.final_order;

    select count(*) filter (where step_id is not null)
      into v_input_existing_id_count
      from pg_temp.student_workflow_input;
  end if;

  if exists (
    select 1
    from pg_temp.student_workflow_input input
    where input.step_id is not null
      and not exists (
        select 1
        from public.workflow_steps existing
        where existing.id = input.step_id
          and existing.project_id = p_project_id
      )
  ) then
    raise exception 'The workflow could not be saved. Reload the latest workflow and try again.';
  end if;

  if exists (
    select 1 from pg_temp.student_workflow_input
    where step_id is not null
    group by step_id having count(*) > 1
  ) then
    raise exception 'The workflow contains duplicate step IDs.';
  end if;

  if v_existing_step_count > 0
    and coalesce(p_intent, 'save') <> 'restore_default'
    and v_input_existing_id_count = 0
  then
    raise exception 'The workflow could not be saved. Reload the latest workflow and try again.';
  end if;

  if v_existing_step_count > 0
    and v_input_step_count <= v_existing_step_count
    and exists (select 1 from pg_temp.student_workflow_input where step_id is null)
  then
    raise exception 'The workflow could not be saved. Reload the latest workflow and try again.';
  end if;

  if exists (
    select 1
    from pg_temp.student_workflow_input input
    cross join lateral jsonb_array_elements(input.approver_ids_json) approver(value)
    where input.assignment_mode = 'specific_users'
      and not ((approver.value #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  ) then
    raise exception 'A workflow step includes an invalid approver.';
  end if;

  insert into pg_temp.student_workflow_assignments (final_order, approver_id)
  select input.final_order, profile.id
  from pg_temp.student_workflow_input input
  join public.profiles profile on profile.role::text = input.role_type
  where input.assignment_mode = 'any_active_role'
    and profile.is_active is not false
    and profile.role::text in ('staff', 'approver', 'admin')
    and profile.id <> v_project.student_id;

  insert into pg_temp.student_workflow_assignments (final_order, approver_id)
  select input.final_order, (approver.value #>> '{}')::uuid
  from pg_temp.student_workflow_input input
  cross join lateral jsonb_array_elements(input.approver_ids_json) approver(value)
  where input.assignment_mode = 'specific_users';

  if exists (
    select 1
    from (
      select final_order, approver_id, count(*) as duplicate_count
      from pg_temp.student_workflow_assignments
      group by final_order, approver_id
      having count(*) > 1
    ) duplicates
  ) then
    raise exception 'The workflow could not be saved because a step has duplicate approvers.';
  end if;

  if exists (
    select 1
    from pg_temp.student_workflow_input input
    left join pg_temp.student_workflow_assignments assignment on assignment.final_order = input.final_order
    group by input.final_order
    having count(assignment.approver_id) = 0
  ) then
    raise exception 'Each workflow step needs at least one active approver.';
  end if;

  if exists (
    select 1
    from pg_temp.student_workflow_assignments assignment
    join pg_temp.student_workflow_input input on input.final_order = assignment.final_order
    left join public.profiles profile on profile.id = assignment.approver_id
    where profile.id is null
      or profile.is_active is false
      or profile.role::text <> input.role_type
      or profile.role::text = 'student'
      or profile.id = v_project.student_id
  ) then
    raise exception 'A workflow step includes an invalid approver.';
  end if;

  if exists (
    select 1
    from pg_temp.student_workflow_input input
    join (
      select final_order, count(*) as approver_count
      from pg_temp.student_workflow_assignments
      group by final_order
    ) counts on counts.final_order = input.final_order
    where input.completion_rule = 'minimum'
      and (
        input.minimum_approvals is null
        or input.minimum_approvals < 1
        or input.minimum_approvals > counts.approver_count
      )
  ) then
    raise exception 'The workflow has an invalid minimum approval count.';
  end if;

  -- Place retained steps above all existing orders before reordering them.
  select coalesce(max(step_order), 0) + v_input_step_count + 1 into v_offset
    from public.workflow_steps where project_id = p_project_id;

  update public.workflow_steps step
    set step_order = input.final_order + v_offset,
        updated_at = v_now
    from pg_temp.student_workflow_input input
    where step.id = input.step_id
      and step.project_id = p_project_id;

  delete from public.workflow_assignments assignment
    using public.workflow_steps step
    where assignment.workflow_step_id = step.id
      and step.project_id = p_project_id
      and (not v_is_intake or not exists (
        select 1 from pg_temp.student_workflow_input input
        join pg_temp.student_workflow_assignments desired on desired.final_order = input.final_order
        where input.step_id = step.id and desired.approver_id = assignment.approver_id
      ));

  delete from public.workflow_steps step
    where step.project_id = p_project_id
      and not exists (
        select 1
        from pg_temp.student_workflow_input input
        where input.step_id = step.id
      );

  update public.workflow_steps step
    set name = input.step_name,
        step_order = input.final_order,
        assignee_role = input.role_type::public.app_role,
        assignment_mode = input.assignment_mode,
        mode = coalesce(input.step_mode::public.step_mode, step.mode),
        status = case
          when not v_is_intake and v_project.status::text in ('submitted', 'approval_pending', 'revision_required') and input.final_order = 1 then 'in_progress'::public.workflow_step_status
          when not v_is_intake and v_project.status::text in ('submitted', 'approval_pending', 'revision_required') then 'waiting'::public.workflow_step_status
          else 'not_started'::public.workflow_step_status
        end,
        completion_rule = input.completion_rule::public.completion_rule,
        minimum_approvals = case when input.completion_rule = 'minimum' then input.minimum_approvals else null end,
        certification_required = input.requires_signature,
        revision_allowed = true,
        due_at = input.due_at,
        completed_at = null,
        updated_at = v_now
    from pg_temp.student_workflow_input input
    where step.id = input.step_id
      and step.project_id = p_project_id;

  insert into pg_temp.student_workflow_step_map (final_order, workflow_step_id)
  select input.final_order, input.step_id
  from pg_temp.student_workflow_input input
  where input.step_id is not null;

  with inserted as (
    insert into public.workflow_steps (
      id,
      project_id,
      name,
      step_order,
      assignee_role,
      assignment_mode,
      mode,
      status,
      completion_rule,
      minimum_approvals,
      certification_required,
      revision_allowed,
      due_at,
      created_by
    )
    select
      gen_random_uuid(),
      p_project_id,
      input.step_name,
      input.final_order,
      input.role_type::public.app_role,
      input.assignment_mode,
      coalesce(input.step_mode, 'parallel')::public.step_mode,
      case
        when not v_is_intake and v_project.status::text in ('submitted', 'approval_pending', 'revision_required') and input.final_order = 1 then 'in_progress'::public.workflow_step_status
        when not v_is_intake and v_project.status::text in ('submitted', 'approval_pending', 'revision_required') then 'waiting'::public.workflow_step_status
        else 'not_started'::public.workflow_step_status
      end,
      input.completion_rule::public.completion_rule,
      case when input.completion_rule = 'minimum' then input.minimum_approvals else null end,
      input.requires_signature,
      true,
      input.due_at,
      v_user_id
    from pg_temp.student_workflow_input input
    where input.step_id is null
    order by input.final_order
    returning step_order, id
  )
  insert into pg_temp.student_workflow_step_map (final_order, workflow_step_id)
  select inserted.step_order, inserted.id
  from inserted;

  -- Intake edits retain assignment identities for unchanged step/person pairs.
  update public.workflow_assignments assignment
    set due_at = input.due_at, updated_at = v_now
    from pg_temp.student_workflow_step_map step_map
    join pg_temp.student_workflow_input input on input.final_order = step_map.final_order
    join public.workflow_steps step on step.id = step_map.workflow_step_id
    where v_is_intake and step.project_id = p_project_id
      and assignment.workflow_step_id = step.id;

  insert into public.workflow_assignments (
    workflow_step_id,
    approver_id,
    status,
    due_at,
    created_by
  )
  select
    step_map.workflow_step_id,
    assignment.approver_id,
    'waiting',
    input.due_at,
    v_user_id
  from pg_temp.student_workflow_assignments assignment
  join pg_temp.student_workflow_step_map step_map on step_map.final_order = assignment.final_order
  join pg_temp.student_workflow_input input on input.final_order = assignment.final_order
  where not exists (
    select 1 from public.workflow_assignments existing
    where existing.workflow_step_id = step_map.workflow_step_id
      and existing.approver_id = assignment.approver_id and existing.invalidated_at is null
  );

  if not v_is_intake and v_project.status::text in ('submitted', 'approval_pending', 'revision_required') then
    update public.projects
    set status = 'approval_pending',
        updated_at = v_now
    where id = p_project_id;

    select coalesce(jsonb_agg(assignment.id), '[]'::jsonb)
      into v_notify_assignment_ids
      from public.workflow_assignments assignment
      join public.workflow_steps step on step.id = assignment.workflow_step_id
      where step.project_id = p_project_id
        and step.step_order = 1;
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', step.id,
      'name', step.name,
      'order', step.step_order,
      'role', step.assignee_role,
      'assignmentMode', step.assignment_mode,
      'mode', step.mode,
      'completionRule', step.completion_rule,
      'minimumApprovals', step.minimum_approvals,
      'dueAt', step.due_at,
      'requiresSignature', step.certification_required,
      'approverIds', coalesce((
        select jsonb_agg(assignment.approver_id order by assignment.approver_id)
        from public.workflow_assignments assignment
        where assignment.workflow_step_id = step.id
      ), '[]'::jsonb)
    )
    order by step.step_order
  ), '[]'::jsonb)
    into v_after_state
    from public.workflow_steps step
    where step.project_id = p_project_id;

  insert into public.workflow_change_log (
    project_id,
    changed_by,
    change_type,
    reason,
    before_state,
    after_state,
    created_by
  )
  values (
    p_project_id,
    v_user_id,
    v_change_type,
    null,
    v_before_state,
    v_after_state,
    v_user_id
  );

  if v_is_intake then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata, created_by)
    values (v_user_id, v_change_type, 'project', p_project_id,
      jsonb_build_object('oldStatus', v_project.status, 'newStatus', v_project.status,
        'beforeState', v_before_state, 'afterState', v_after_state), v_user_id);
  end if;

  return jsonb_build_object(
    'changeType', v_change_type,
    'signerOnly', false,
    'beforeState', v_before_state,
    'afterState', v_after_state,
    'notifyAssignmentIds', v_notify_assignment_ids
  );
end;
$$;

revoke all on function public.save_student_project_workflow(uuid, jsonb, text) from public;

revoke all on function public._save_project_workflow(uuid, jsonb, text) from public, anon, authenticated;

create or replace function public.save_student_project_workflow(
  p_project_id uuid, p_steps jsonb, p_intent text default 'save'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_model text;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required to save this workflow.';
  end if;
  select intake_model into v_model from public.projects where id = p_project_id for update;
  if v_model = 'officer_v1' then
    raise exception 'Use the intake case-owner workflow controls for this project.';
  end if;
  return public._save_project_workflow(p_project_id, p_steps, p_intent);
end;
$$;

create or replace function public.save_intake_workflow(
  p_project_id uuid, p_steps jsonb, p_intent text default 'save'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_project public.projects%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required to save this workflow.';
  end if;
  select * into v_project from public.projects where id = p_project_id for update;
  if not found or v_project.intake_model <> 'officer_v1' then
    raise exception 'An officer intake project is required.';
  end if;
  perform 1 from public.profiles where id = auth.uid() for share;
  if not public.is_intake_officer() or not public.is_intake_case_owner(p_project_id) then
    raise exception 'Only the active intake case owner can save this workflow.';
  end if;
  if v_project.status::text <> 'staff_approved'
     or v_project.initial_review_status <> 'passed'
     or v_project.workflow_activated_at is not null then
    raise exception 'A passed intake review is required before configuring an inactive workflow.';
  end if;
  return public._save_project_workflow(p_project_id, p_steps, p_intent);
end;
$$;

create or replace function public.activate_intake_workflow(p_project_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_project public.projects%rowtype;
  v_now timestamptz := now();
  v_first_step_id uuid;
  v_first_step_name text;
  v_step_count integer;
  v_before_state jsonb;
  v_after_state jsonb;
begin
  if v_user_id is null then
    raise exception 'Authentication is required to activate this workflow.';
  end if;

  -- All intake writers serialize on this same project lock (018).
  select * into v_project from public.projects where id = p_project_id for update;
  if not found or v_project.intake_model <> 'officer_v1' then
    raise exception 'An officer intake project is required.';
  end if;
  perform 1 from public.profiles where id = v_user_id for share;
  if not public.is_intake_officer() or not public.is_intake_case_owner(p_project_id) then
    raise exception 'Only the active intake case owner can activate this workflow.';
  end if;

  -- A retry by the current active case owner must not notify or append audit again.
  if v_project.workflow_activated_at is not null then
    return jsonb_build_object('activated', true, 'alreadyActivated', true,
      'activatedAt', v_project.workflow_activated_at, 'notifyAssignmentIds', '[]'::jsonb);
  end if;
  if v_project.status::text <> 'staff_approved' or v_project.initial_review_status <> 'passed' then
    raise exception 'A passed intake review is required before activation.';
  end if;

  perform 1 from public.project_documents document
    where document.project_id = p_project_id for share;
  perform 1 from public.project_document_versions version
    join public.project_documents document on document.id = version.document_id
    where document.project_id = p_project_id and version.active for share of version;

  if v_project.intake_review_snapshot is null
     or v_project.intake_review_snapshot is distinct from public.intake_project_snapshot(p_project_id)
     or not exists (
       select 1 from public.project_document_versions version
       join public.project_documents document on document.id = version.document_id
       where document.project_id = p_project_id
         and version.id = v_project.reviewed_document_version_id and version.active
     ) then
    raise exception 'The project or active documents changed. Repeat the intake review before activation.';
  end if;

  perform 1 from public.workflow_steps step
    where step.project_id = p_project_id order by step.step_order for update;
  perform 1 from public.workflow_assignments assignment
    join public.workflow_steps step on step.id = assignment.workflow_step_id
    where step.project_id = p_project_id for update of assignment;
  perform 1 from public.profiles profile
    where profile.id in (
      select assignment.approver_id from public.workflow_assignments assignment
      join public.workflow_steps step on step.id = assignment.workflow_step_id
      where step.project_id = p_project_id
    ) order by profile.id for share;

  select count(*) into v_step_count from public.workflow_steps where project_id = p_project_id;
  if v_step_count = 0 or exists (
    select 1 from (
      select step_order, row_number() over (order by step_order) as expected_order
      from public.workflow_steps where project_id = p_project_id
    ) ordered where step_order <> expected_order
  ) then
    raise exception 'Configure at least one complete, contiguously ordered workflow step before activation.';
  end if;

  if exists (
    select 1 from public.approval_actions where project_id = p_project_id
  ) or exists (
    select 1 from public.workflow_steps step where step.project_id = p_project_id
      and (step.status::text not in ('not_started', 'waiting')
        or step.activated_at is not null or step.started_at is not null or step.completed_at is not null)
  ) then
    raise exception 'This workflow has already started.';
  end if;

  if exists (
    select 1 from public.workflow_steps step
    left join public.workflow_assignments assignment on assignment.workflow_step_id = step.id
    left join public.profiles profile on profile.id = assignment.approver_id
    where step.project_id = p_project_id
      and (nullif(btrim(step.name), '') is null
        or step.assignee_role is null or step.assignee_role::text not in ('staff', 'approver', 'admin')
        or step.assignment_mode is null or step.assignment_mode not in ('any_active_role', 'specific_users')
        or step.mode is null or step.mode::text not in ('sequential', 'parallel')
        or step.completion_rule is null or step.completion_rule::text not in ('any', 'all', 'minimum')
        or assignment.id is null or assignment.status <> 'waiting' or assignment.invalidated_at is not null
        or profile.id is null or profile.is_active is not true
        or profile.role is distinct from step.assignee_role
        or profile.id = v_project.student_id
        or profile.id = v_project.requester_id)
  ) or exists (
    select 1 from public.workflow_steps step
    join public.workflow_assignments assignment on assignment.workflow_step_id = step.id
    where step.project_id = p_project_id and step.completion_rule::text = 'minimum'
    group by step.id, step.minimum_approvals
    having step.minimum_approvals is null or step.minimum_approvals < 1
      or step.minimum_approvals > count(assignment.id)
  ) then
    raise exception 'The workflow configuration requires eligible active assignees and valid completion rules.';
  end if;

  select id, name into v_first_step_id, v_first_step_name from public.workflow_steps
    where project_id = p_project_id order by step_order limit 1;

  -- Both persisted modes use the existing ordered-step engine: all eligible
  -- assignees in the active step are actionable, subject to its completion rule.

  v_before_state := jsonb_build_object('status', v_project.status,
    'workflowActivatedAt', v_project.workflow_activated_at);
  v_after_state := jsonb_build_object('status', 'approval_pending',
    'workflowActivatedAt', v_now, 'activeStepId', v_first_step_id);

  update public.workflow_steps
    set status = case when id = v_first_step_id then 'in_progress'::public.workflow_step_status
          else 'waiting'::public.workflow_step_status end,
        activated_at = case when id = v_first_step_id then v_now else null end,
        started_at = case when id = v_first_step_id then v_now else null end,
        updated_at = v_now
    where project_id = p_project_id;

  update public.projects set status = 'approval_pending', workflow_activated_at = v_now,
    current_responsible = v_first_step_name, updated_at = v_now
    where id = p_project_id;

  insert into public.notification_logs (
    recipient_id, project_id, assignment_id, channel, type, subject, body,
    status, sent_at, dedupe_key, created_by
  )
  select assignment.approver_id, p_project_id, assignment.id, 'in_app', 'initial_notification',
    'New approval assignment', format('Please review %s at %s.', v_project.title, v_first_step_name),
    'sent', v_now, assignment.id::text || ':initial_notification:in_app', v_user_id
  from public.workflow_assignments assignment
  join public.workflow_steps step on step.id = assignment.workflow_step_id
  where step.project_id = p_project_id and step.id = v_first_step_id
    and assignment.status = 'waiting' and assignment.invalidated_at is null
  on conflict (dedupe_key) where dedupe_key is not null do nothing;

  update public.workflow_assignments assignment
    set assigned_at = v_now, first_notification_at = v_now, updated_at = v_now
    from public.workflow_steps step
    where assignment.workflow_step_id = step.id
      and step.project_id = p_project_id and step.id = v_first_step_id;

  insert into public.workflow_change_log (
    project_id, changed_by, change_type, before_state, after_state, created_by
  ) values (
    p_project_id, v_user_id, 'workflow.activated_by_case_owner', v_before_state, v_after_state, v_user_id
  );
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata, created_by)
  values (v_user_id, 'workflow.activated_by_case_owner', 'project', p_project_id,
    jsonb_build_object('oldStatus', v_project.status, 'newStatus', 'approval_pending',
      'workflowActivatedAt', v_now, 'activeStepId', v_first_step_id), v_user_id);

  -- Notifications have already been inserted transactionally; callers must not send them again.
  return jsonb_build_object('activated', true, 'alreadyActivated', false,
    'activatedAt', v_now, 'activeStepId', v_first_step_id, 'notifyAssignmentIds', '[]'::jsonb);
end;
$$;

revoke all on function public.save_student_project_workflow(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.save_intake_workflow(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.activate_intake_workflow(uuid) from public, anon, authenticated;
grant execute on function public.save_student_project_workflow(uuid, jsonb, text) to authenticated;
grant execute on function public.save_intake_workflow(uuid, jsonb, text) to authenticated;
grant execute on function public.activate_intake_workflow(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
