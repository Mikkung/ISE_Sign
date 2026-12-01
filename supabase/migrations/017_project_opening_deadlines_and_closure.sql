begin;

create function public.project_opening_deadline(p_start_date date, p_travel_requirement text)
returns date language sql immutable strict set search_path = '' as $$
  select (p_start_date - case when p_travel_requirement = 'international_or_visa'
    then interval '4 months' else interval '2 months' end)::date
$$;

create function public.project_closure_deadline(p_end_date date)
returns date language sql immutable strict set search_path = '' as $$
  select case when extract(month from p_end_date) = 6
    then make_date(extract(year from p_end_date)::integer, 7, 31)
    else (p_end_date + interval '1 month')::date end
$$;

alter table public.projects
  add column travel_requirement text not null default 'non_immigration'
    check (travel_requirement in ('non_immigration', 'international_or_visa')),
  add column opening_deadline date;

-- Preserve custom closeout dates; refresh only the previous automatic default.
update public.projects
set opening_deadline = public.project_opening_deadline(start_date, travel_requirement),
    closure_deadline = case when closure_deadline is null
      or closure_deadline = (end_date + interval '1 month')::date
      then public.project_closure_deadline(end_date) else closure_deadline end
where start_date is not null or end_date is not null;

create function public.can_manage_project_deadlines(p_project_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or (
    public.current_user_role() = 'staff' and exists (
      select 1 from public.projects p where p.id = p_project_id and (
        p.assigned_staff_id = auth.uid() or exists (
          select 1 from public.workflow_steps s
          join public.workflow_assignments a on a.workflow_step_id = s.id
          where s.project_id = p.id and a.approver_id = auth.uid() and a.invalidated_at is null
        )
      )
    )
  )
$$;
revoke all on function public.can_manage_project_deadlines(uuid) from public, anon;
grant execute on function public.can_manage_project_deadlines(uuid) to authenticated;

-- Give staff assigned within the workflow access to deadline updates as well.
create policy "workflow staff update project deadlines" on public.projects
for update using (public.can_manage_project_deadlines(id))
with check (public.can_manage_project_deadlines(id));

create table public.project_closures (
  project_id uuid primary key references public.projects(id) on delete cascade,
  activity_confirmed boolean not null check (activity_confirmed),
  finance_confirmed boolean not null check (finance_confirmed),
  -- Retain the exact historical version without interfering with admin test cleanup.
  summary_document_version_id uuid not null,
  closed_by uuid not null references public.profiles(id),
  closed_at timestamptz not null default now()
);
alter table public.project_closures enable row level security;
create policy "project closures permitted read" on public.project_closures
for select using (public.user_can_access_project(project_id));
revoke all on public.project_closures from public, anon, authenticated;
grant select on public.project_closures to authenticated;

create function public.enforce_project_deadlines()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_default date;
  v_today date := (statement_timestamp() at time zone 'Asia/Bangkok')::date;
  v_check_opening boolean := false;
  v_opened_on date := v_today;
begin
  v_default := public.project_opening_deadline(new.start_date, new.travel_requirement);
  if tg_op = 'INSERT' then
    -- New projects cannot supply their own opening deadline or creation date.
    new.opening_deadline := v_default;
    new.closure_deadline := public.project_closure_deadline(new.end_date);
    new.created_at := statement_timestamp();
    v_check_opening := true;
  else
    if exists (select 1 from public.project_closures where project_id = old.id)
       and (new.start_date is distinct from old.start_date or new.end_date is distinct from old.end_date
         or new.travel_requirement is distinct from old.travel_requirement
         or new.opening_deadline is distinct from old.opening_deadline
         or new.closure_deadline is distinct from old.closure_deadline) then
      raise exception 'Dates and deadlines cannot be changed after project closure.';
    end if;
    if auth.uid() is not null and public.current_user_role() = 'staff'
       and public.can_manage_project_deadlines(old.id) and not public.staff_can_manage_project(old.id)
       and (to_jsonb(new) - 'opening_deadline' - 'closure_deadline' - 'updated_at')
         is distinct from (to_jsonb(old) - 'opening_deadline' - 'closure_deadline' - 'updated_at') then
      raise exception 'This staff assignment permits deadline updates only.';
    end if;
    if new.created_at is distinct from old.created_at then
      raise exception 'Project creation date cannot be changed.';
    end if;
    if new.opening_deadline is distinct from old.opening_deadline
       or new.closure_deadline is distinct from old.closure_deadline then
      if auth.uid() is not null and not public.can_manage_project_deadlines(old.id) then
        raise exception 'Only an admin or staff in this project workflow can edit deadlines.';
      end if;
    end if;
    if new.start_date is distinct from old.start_date
       or new.travel_requirement is distinct from old.travel_requirement then
      new.opening_deadline := case when old.opening_deadline is null
        or old.opening_deadline = public.project_opening_deadline(old.start_date, old.travel_requirement)
        then v_default else least(old.opening_deadline, v_default) end;
      v_check_opening := true;
      if old.submitted_at is not null then
        v_opened_on := (old.submitted_at at time zone 'Asia/Bangkok')::date;
      end if;
    end if;
    if new.end_date is distinct from old.end_date and (old.closure_deadline is null
       or old.closure_deadline = public.project_closure_deadline(old.end_date)) then
      new.closure_deadline := public.project_closure_deadline(new.end_date);
    end if;
    -- Initial submission checks again so an old draft cannot bypass the cutoff.
    if old.submitted_at is null and new.status <> 'draft' and new.status <> 'cancelled' then
      v_check_opening := true;
      v_opened_on := v_today;
    end if;
    if old.submitted_at is not null and new.submitted_at is distinct from old.submitted_at then
      raise exception 'The original project submission date cannot be changed.';
    end if;
  end if;
  if new.opening_deadline > v_default then
    raise exception 'Opening deadline cannot be later than the required 2 or 4 month lead time.';
  end if;
  if new.start_date is not null and new.opening_deadline is null then
    raise exception 'An opening deadline is required.';
  end if;
  if new.end_date is not null and (new.closure_deadline is null or new.closure_deadline < new.end_date) then
    raise exception 'Closeout deadline must be on or after the activity end date.';
  end if;
  if public.current_user_role() = 'student' and v_check_opening
     and (new.opening_deadline is null or v_opened_on > new.opening_deadline) then
    raise exception 'The project opening deadline has passed. Required lead time is 2 months, or 4 months for international travel or visa.';
  end if;
  return new;
end;
$$;
create trigger enforce_project_deadlines before insert or update on public.projects
for each row execute function public.enforce_project_deadlines();

create function public.close_project(
  p_project_id uuid, p_activity_confirmed boolean, p_finance_confirmed boolean
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_project public.projects%rowtype;
  v_version_id uuid;
  v_today date := (statement_timestamp() at time zone 'Asia/Bangkok')::date;
  v_closed_at timestamptz := statement_timestamp();
begin
  if auth.uid() is null or public.current_user_role() is null then
    raise exception 'An active authenticated profile is required.';
  end if;
  select * into v_project from public.projects where id = p_project_id for update;
  if not found or coalesce(v_project.requester_id, v_project.student_id) <> auth.uid() then
    raise exception 'Only the project requester can close this project.';
  end if;
  if exists (select 1 from public.project_closures where project_id = p_project_id) then
    return jsonb_build_object('closed', true, 'alreadyClosed', true);
  end if;
  if v_project.status <> 'completed' then
    raise exception 'Project closure is available only after approval is completed.';
  end if;
  if v_project.end_date is null or v_today < v_project.end_date then
    raise exception 'The activity must end before the project can be closed.';
  end if;
  if v_project.closure_deadline is null or v_today > v_project.closure_deadline then
    raise exception 'The project closure deadline has passed. Contact the responsible staff or an admin.';
  end if;
  if p_activity_confirmed is distinct from true or p_finance_confirmed is distinct from true then
    raise exception 'Complete both closure confirmations before closing the project.';
  end if;
  select v.id into v_version_id from public.project_documents d
  join public.project_document_versions v on v.document_id = d.id
  where d.project_id = p_project_id and d.document_type = 'Activity Summary Report'
    and v.active and v.file_size > 0
  order by v.version_number desc limit 1;
  if v_version_id is null then
    raise exception 'Upload the activity summary report before closing the project.';
  end if;
  insert into public.project_closures (
    project_id, activity_confirmed, finance_confirmed, summary_document_version_id, closed_by, closed_at
  ) values (p_project_id, true, true, v_version_id, auth.uid(), v_closed_at);
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata, created_by)
  values (auth.uid(), 'project.closed', 'project', p_project_id,
    jsonb_build_object('documentVersionId', v_version_id, 'activityConfirmed', true,
      'financeConfirmed', true, 'closedAt', v_closed_at), auth.uid());
  return jsonb_build_object('closed', true, 'closedAt', v_closed_at);
end;
$$;
revoke all on function public.close_project(uuid, boolean, boolean) from public, anon;
grant execute on function public.close_project(uuid, boolean, boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
