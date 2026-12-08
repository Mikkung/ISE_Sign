begin;

create table public.planning_editors (
  profile_id uuid primary key references public.profiles(id),
  granted_by uuid not null references public.profiles(id),
  granted_at timestamptz not null default now()
);
create table public.planning_templates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id),
  title text not null check (length(btrim(title)) between 1 and 160),
  description text not null default '' check (length(description) <= 2000),
  category text,
  created_at timestamptz not null default now()
);
create table public.planning_groups (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id),
  name text not null check (length(btrim(name)) between 1 and 100),
  emails text[] not null check (cardinality(emails) between 1 and 500),
  unique (owner_id, name)
);
create table public.planning_windows (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.planning_templates(id),
  owner_id uuid not null references public.profiles(id),
  title text not null check (length(btrim(title)) between 1 and 160),
  description text not null default '' check (length(description) <= 2000),
  category text,
  period_kind text not null check (period_kind in ('academic', 'calendar')),
  period_start date not null,
  period_end date not null check (period_end >= period_start),
  opens_at timestamptz not null,
  closes_at timestamptz not null check (closes_at > opens_at),
  strict_deadline boolean not null default false,
  email_enabled boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  deadline_revision integer not null default 0,
  preparation_revision integer not null default 0,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (template_id, period_kind, period_start),
  check ((opens_at at time zone 'Asia/Bangkok')::date between period_start and period_end),
  check ((closes_at at time zone 'Asia/Bangkok')::date between period_start and period_end),
  check (period_kind <> 'calendar' or (
    period_start = make_date(extract(year from period_start)::integer,1,1) and
    period_end = make_date(extract(year from period_start)::integer,12,31)
  ))
);
create table public.planning_units (
  id uuid primary key default gen_random_uuid(),
  window_id uuid not null references public.planning_windows(id) on delete cascade,
  label text not null check (length(btrim(label)) between 1 and 120),
  kind text not null check (kind in ('individual', 'organization', 'program', 'open')),
  expected_count integer,
  check ((kind = 'open' and expected_count is null) or
    (kind <> 'open' and expected_count is not null and expected_count between 1 and 1000)),
  unique (window_id, label)
);
create table public.planning_recipients (
  unit_id uuid not null references public.planning_units(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and length(email) <= 254),
  can_submit boolean not null default true,
  primary key (unit_id, email)
);
create index planning_recipients_email_idx on public.planning_recipients(email, unit_id);
create table public.planning_extensions (
  id uuid primary key default gen_random_uuid(),
  window_id uuid not null references public.planning_windows(id),
  revision integer not null,
  old_closes_at timestamptz not null,
  new_closes_at timestamptz not null check (new_closes_at > old_closes_at),
  reason text not null check (length(btrim(reason)) between 5 and 1000),
  actor_id uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (window_id, revision)
);
create table public.planning_reminder_rules (
  window_id uuid not null references public.planning_windows(id) on delete cascade,
  kind text not null check (kind in ('prepare', 'opening', 'closing', 'missing', 'extension')),
  offset_days integer not null check (offset_days between 0 and 90),
  primary key (window_id, kind)
);
create table public.planning_deliveries (
  id uuid primary key default gen_random_uuid(),
  window_id uuid not null references public.planning_windows(id),
  unit_id uuid references public.planning_units(id),
  email text not null,
  kind text not null check (kind in ('prepare', 'opening', 'closing', 'missing', 'extension')),
  channel public.notification_channel not null,
  revision integer not null,
  due_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'claimed', 'sent', 'failed', 'suppressed', 'unknown', 'skipped')),
  claimed_at timestamptz,
  finished_at timestamptz,
  unique nulls not distinct (window_id, unit_id, email, kind, channel, revision)
);
create index planning_deliveries_due_idx on public.planning_deliveries (due_at, id) where status = 'pending';

alter table public.projects add column planning_unit_id uuid references public.planning_units(id),
  add column planning_submitted_at timestamptz,
  add column planning_late boolean;
create index projects_planning_unit_idx on public.projects(planning_unit_id) where planning_unit_id is not null;
alter table public.notification_logs add column planning_window_id uuid references public.planning_windows(id);

create function public.planning_can_manage(p_owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(public.current_user_role() = 'admin' or (
    public.current_user_role() = 'staff' and p_owner = auth.uid() and exists (
      select 1 from public.planning_editors where profile_id = auth.uid()
    )
  ), false);
$$;

create function public.planning_student_email()
returns text language sql stable security definer set search_path = '' as $$
  select lower(email) from public.profiles
  where id = auth.uid() and is_active and role = 'student';
$$;

create function public.planning_can_see_unit(p_unit uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.planning_units u join public.planning_windows w on w.id = u.window_id
    where u.id = p_unit and (public.planning_can_manage(w.owner_id) or (
      w.status = 'published' and exists (
        select 1 from public.planning_recipients r where r.unit_id = u.id and r.email = public.planning_student_email()
      )
    ))
  );
$$;

create function public.planning_can_see_window(p_window uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.planning_windows w where w.id = p_window and (
    public.planning_can_manage(w.owner_id) or (
      w.status = 'published' and exists (select 1 from public.planning_units u
        where u.window_id = w.id and public.planning_can_see_unit(u.id))
    )
  ));
$$;

create function public.planning_owns_window(p_window uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.planning_windows w where w.id = p_window and public.planning_can_manage(w.owner_id));
$$;

alter table public.planning_editors enable row level security;
alter table public.planning_templates enable row level security;
alter table public.planning_groups enable row level security;
alter table public.planning_windows enable row level security;
alter table public.planning_units enable row level security;
alter table public.planning_recipients enable row level security;
alter table public.planning_extensions enable row level security;
alter table public.planning_reminder_rules enable row level security;
alter table public.planning_deliveries enable row level security;

revoke all on public.planning_editors, public.planning_templates, public.planning_groups, public.planning_windows,
  public.planning_units, public.planning_recipients, public.planning_extensions, public.planning_reminder_rules,
  public.planning_deliveries from public, anon, authenticated;
grant select on public.planning_editors, public.planning_templates, public.planning_groups, public.planning_windows,
  public.planning_units, public.planning_recipients, public.planning_extensions, public.planning_reminder_rules,
  public.planning_deliveries to authenticated;

create policy planning_grants_read on public.planning_editors for select to authenticated using
  (profile_id = auth.uid() or public.current_user_role() = 'admin');
create policy planning_templates_read on public.planning_templates for select to authenticated using (public.planning_can_manage(owner_id));
create policy planning_groups_read on public.planning_groups for select to authenticated using (public.planning_can_manage(owner_id));
create policy planning_windows_read on public.planning_windows for select to authenticated using (public.planning_can_see_window(id));
create policy planning_units_read on public.planning_units for select to authenticated using (public.planning_can_see_unit(id));
create policy planning_recipients_read on public.planning_recipients for select to authenticated using (
  exists (select 1 from public.planning_units u where u.id = unit_id and public.planning_owns_window(u.window_id))
  or (email = public.planning_student_email() and public.planning_can_see_unit(unit_id))
);
create policy planning_extensions_read on public.planning_extensions for select to authenticated using (public.planning_owns_window(window_id));
create policy planning_rules_read on public.planning_reminder_rules for select to authenticated using (public.planning_owns_window(window_id));
create policy planning_deliveries_read on public.planning_deliveries for select to authenticated using (public.planning_owns_window(window_id));

-- Existing blanket staff policies do not expose planning-only notification rosters.
create policy planning_notification_read on public.notification_logs as restrictive for select to authenticated using (
  planning_window_id is null or recipient_id = auth.uid() or public.planning_owns_window(planning_window_id)
);
create policy planning_notification_insert on public.notification_logs as restrictive for insert to authenticated with check (
  planning_window_id is null
);

create function public.planning_known_student(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles where lower(email) = p_email and (not is_active or role <> 'student'))
    and (
      exists (select 1 from public.profiles where lower(email) = p_email and is_active and role = 'student')
      or exists (select 1 from public.student_directory where email = p_email and is_active)
    );
$$;

create function public.planning_save_editor(p_email text, p_grant boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if public.current_user_role() is distinct from 'admin' then raise exception 'Admin required.'; end if;
  select id into v_id from public.profiles where lower(email) = lower(btrim(p_email)) and role = 'staff' and (is_active or not p_grant);
  if v_id is null then raise exception 'Select a staff account.'; end if;
  if p_grant then
    insert into public.planning_editors values (v_id, auth.uid()) on conflict do nothing;
  else
    delete from public.planning_editors where profile_id = v_id;
  end if;
  insert into public.audit_logs(actor_id,action,entity_type,entity_id)
    values (auth.uid(),case when p_grant then 'planning.editor_granted' else 'planning.editor_revoked' end,'profile',v_id);
end;
$$;

create function public.planning_save_template(p_id uuid, p_title text, p_description text, p_category text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_id is null then
    if not public.planning_can_manage(auth.uid()) then raise exception 'Planning editor required.'; end if;
    insert into public.planning_templates(owner_id,title,description,category)
      values(auth.uid(),btrim(p_title),coalesce(p_description,''),p_category) returning id into v_id;
  else
    update public.planning_templates set title = btrim(p_title), description = coalesce(p_description,''), category = p_category
      where id = p_id and public.planning_can_manage(owner_id) returning id into v_id;
  end if;
  if v_id is null then raise exception 'Template unavailable.'; end if;
  return v_id;
end;
$$;

create function public.planning_save_group(p_name text, p_emails text[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_emails text[];
begin
  if not public.planning_can_manage(auth.uid()) then raise exception 'Planning editor required.'; end if;
  select array_agg(distinct lower(btrim(email))) into v_emails from unnest(p_emails) email;
  if exists (select 1 from unnest(v_emails) email where not public.planning_known_student(email)) then
    raise exception 'Use active student addresses from the directory or student accounts.';
  end if;
  insert into public.planning_groups(owner_id,name,emails) values(auth.uid(),btrim(p_name),v_emails)
    on conflict(owner_id,name) do update set emails=excluded.emails returning id into v_id;
  return v_id;
end;
$$;

create function public.planning_save_draft(p_id uuid, p_template uuid, p_draft jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_template public.planning_templates; v_window public.planning_windows;
  v_unit jsonb; v_unit_id uuid; v_group uuid; v_emails text[]; v_email text;
  v_rule text; v_offset integer; v_prior_offset integer;
begin
  select * into v_template from public.planning_templates where id = p_template;
  if not found or not public.planning_can_manage(v_template.owner_id) then raise exception 'Template unavailable.'; end if;
  if p_id is not null then
    select * into v_window from public.planning_windows where id=p_id for update;
    if not found or v_window.template_id <> p_template or v_window.status <> 'draft'
       or not public.planning_can_manage(v_window.owner_id) then raise exception 'Draft unavailable.'; end if;
    select offset_days into v_prior_offset from public.planning_reminder_rules where window_id=p_id and kind='prepare';
  end if;
  if jsonb_typeof(p_draft->'units') is distinct from 'array'
     or jsonb_array_length(p_draft->'units') not between 1 and 50 then raise exception 'Add between 1 and 50 submission units.'; end if;
  insert into public.planning_windows(id,template_id,owner_id,title,description,category,period_kind,period_start,period_end,opens_at,closes_at,strict_deadline,email_enabled)
  values(coalesce(p_id,gen_random_uuid()),p_template,v_template.owner_id,v_template.title,v_template.description,v_template.category,
    p_draft->>'periodKind',(p_draft->>'periodStart')::date,(p_draft->>'periodEnd')::date,
    (p_draft->>'opensAt')::timestamp at time zone 'Asia/Bangkok',(p_draft->>'closesAt')::timestamp at time zone 'Asia/Bangkok',
    coalesce((p_draft->>'strict')::boolean,false),coalesce((p_draft->>'email')::boolean,false))
  on conflict(id) do update set period_kind=excluded.period_kind,period_start=excluded.period_start,period_end=excluded.period_end,
    opens_at=excluded.opens_at,closes_at=excluded.closes_at,strict_deadline=excluded.strict_deadline,email_enabled=excluded.email_enabled,
    title=excluded.title,description=excluded.description,category=excluded.category,
    preparation_revision=planning_windows.preparation_revision + case when
      planning_windows.opens_at is distinct from excluded.opens_at or
      v_prior_offset is distinct from (p_draft->'rules'->>'prepare')::integer then 1 else 0 end
  returning * into v_window;

  delete from public.planning_units where window_id=v_window.id;
  delete from public.planning_reminder_rules where window_id=v_window.id;
  for v_unit in select value from jsonb_array_elements(p_draft->'units') loop
    insert into public.planning_units(window_id,label,kind,expected_count)
      values(v_window.id,btrim(v_unit->>'label'),v_unit->>'kind',(v_unit->>'expected')::integer) returning id into v_unit_id;
    v_group := nullif(v_unit->>'groupId','')::uuid;
    v_emails := array(select lower(btrim(value)) from jsonb_array_elements_text(coalesce(v_unit->'submitters','[]'::jsonb)));
    if v_group is not null then
      perform 1 from public.planning_groups g
        where g.id=v_group and public.planning_can_manage(g.owner_id);
      if not found then raise exception 'Audience group unavailable.'; end if;
    end if;
    v_emails := array(select distinct email from unnest(v_emails) email);
    if cardinality(v_emails) not between 1 and 500 or (v_unit->>'kind' = 'individual' and cardinality(v_emails) <> 1) then
      raise exception 'Select eligible submitters. An individual unit requires one submitter.';
    end if;
    foreach v_email in array v_emails loop
      if not public.planning_known_student(v_email) then raise exception 'Use active student addresses from the directory or student accounts.'; end if;
      insert into public.planning_recipients values (v_unit_id,v_email,true);
    end loop;
    for v_email in
      select lower(btrim(value)) from jsonb_array_elements_text(coalesce(v_unit->'notify','[]'::jsonb))
      union select unnest(emails) from public.planning_groups where id=v_group
    loop
      if not public.planning_known_student(v_email) then raise exception 'Use active student addresses from the directory or student accounts.'; end if;
      insert into public.planning_recipients values (v_unit_id,v_email,false) on conflict do nothing;
    end loop;
    if (select count(*) from public.planning_recipients where unit_id=v_unit_id) > 500 then raise exception 'Audience is too large.'; end if;
  end loop;
  for v_rule, v_offset in select key, value::integer from jsonb_each_text(coalesce(p_draft->'rules','{}'::jsonb)) loop
    insert into public.planning_reminder_rules values (v_window.id,v_rule,v_offset);
  end loop;
  return v_window.id;
end;
$$;

create function public.planning_change_window(p_id uuid, p_action text, p_close timestamp default null, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare w public.planning_windows; v_close timestamptz;
begin
  select * into w from public.planning_windows where id=p_id for update;
  if not found or not public.planning_can_manage(w.owner_id) then raise exception 'Window unavailable.'; end if;
  if p_action='publish' and w.status='draft' then
    if w.closes_at <= clock_timestamp() then raise exception 'The closing time has passed.'; end if;
    if not exists (select 1 from public.planning_units where window_id=p_id) then raise exception 'Add a submission unit before publishing.'; end if;
    if exists (select 1 from public.planning_units u join public.planning_recipients r on r.unit_id=u.id
       where u.window_id=p_id and not public.planning_known_student(r.email)) then raise exception 'Review inactive recipients before publishing.'; end if;
    update public.planning_windows set status='published',published_at=clock_timestamp() where id=p_id;
  elsif p_action='archive' and w.status in ('draft','published') then
    update public.planning_windows set status='archived' where id=p_id;
    update public.planning_deliveries set status='suppressed',finished_at=clock_timestamp() where window_id=p_id and status='pending';
  elsif p_action='extend' and w.status='published' then
    v_close := p_close at time zone 'Asia/Bangkok';
    if v_close is null or v_close <= greatest(w.closes_at,clock_timestamp())
       or (v_close at time zone 'Asia/Bangkok')::date > w.period_end
       or length(coalesce(btrim(p_reason),'')) not between 5 and 1000 then
      raise exception 'Choose a later future deadline within the period and provide an audit reason.';
    end if;
    insert into public.planning_extensions(window_id,revision,old_closes_at,new_closes_at,reason,actor_id)
      values(p_id,w.deadline_revision+1,w.closes_at,v_close,btrim(p_reason),auth.uid());
    update public.planning_windows set closes_at=v_close,deadline_revision=w.deadline_revision+1 where id=p_id;
    update public.planning_deliveries set status='suppressed',finished_at=clock_timestamp()
      where window_id=p_id and kind in ('closing','missing','extension') and status='pending';
  else raise exception 'This change is not available for the current window.';
  end if;
  insert into public.audit_logs(actor_id,action,entity_type,entity_id) values(auth.uid(),'planning.'||p_action,'planning_window',p_id);
end;
$$;

create function public.planning_next_year(p_id uuid, p_start date, p_end date, p_open timestamp, p_close timestamp)
returns uuid language plpgsql security definer set search_path = '' as $$
declare w public.planning_windows; t public.planning_templates; v_id uuid; u public.planning_units; v_unit uuid;
begin
  select * into w from public.planning_windows where id=p_id for share;
  if not found or not public.planning_can_manage(w.owner_id) then raise exception 'Window unavailable.'; end if;
  select * into t from public.planning_templates where id=w.template_id;
  if p_start <= w.period_end then raise exception 'Confirm a later non-overlapping period.'; end if;
  insert into public.planning_windows(template_id,owner_id,title,description,category,period_kind,period_start,period_end,opens_at,closes_at,strict_deadline,email_enabled)
    values(w.template_id,w.owner_id,t.title,t.description,t.category,w.period_kind,p_start,p_end,
      p_open at time zone 'Asia/Bangkok',p_close at time zone 'Asia/Bangkok',w.strict_deadline,w.email_enabled) returning id into v_id;
  for u in select * from public.planning_units where window_id=p_id loop
    insert into public.planning_units(window_id,label,kind,expected_count)
      values(v_id,u.label,u.kind,u.expected_count) returning id into v_unit;
    insert into public.planning_recipients(unit_id,email,can_submit)
      select v_unit,email,can_submit from public.planning_recipients where unit_id=u.id;
  end loop;
  insert into public.planning_reminder_rules(window_id,kind,offset_days)
    select v_id,kind,offset_days from public.planning_reminder_rules where window_id=p_id;
  return v_id;
end;
$$;

create function public.planning_can_submit(p_unit uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.planning_units u join public.planning_windows w on w.id=u.window_id
    join public.planning_recipients r on r.unit_id=u.id
    where u.id=p_unit and w.status='published' and r.can_submit
      and r.email=public.planning_student_email() and public.planning_known_student(r.email));
$$;

create function public.planning_guard_project()
returns trigger language plpgsql security definer set search_path = '' as $$
declare w public.planning_windows; u public.planning_units; v_now timestamptz;
begin
  if tg_op = 'INSERT' then
    if new.planning_submitted_at is not null or new.planning_late is not null then raise exception 'Planning timestamps are computed.'; end if;
    if new.planning_unit_id is not null and (
      new.status <> 'draft' or new.submitted_at is not null
      or coalesce(new.requester_id,new.student_id) is distinct from auth.uid()
      or not public.planning_can_submit(new.planning_unit_id)
    ) then raise exception 'You are not eligible to link a project to this window.'; end if;
    return new;
  end if;
  if new.planning_unit_id is distinct from old.planning_unit_id or
     new.planning_submitted_at is distinct from old.planning_submitted_at or new.planning_late is distinct from old.planning_late then
    raise exception 'Planning links and submission records cannot be changed directly.';
  end if;
  if new.planning_unit_id is null or old.planning_submitted_at is not null or
     old.status <> 'draft' or new.status in ('draft','cancelled') then return new; end if;
  select * into u from public.planning_units where id=new.planning_unit_id;
  -- All first submissions and window updates serialize on this row.
  select * into w from public.planning_windows where id=u.window_id for update;
  v_now := clock_timestamp();
  if coalesce(old.requester_id,old.student_id) is distinct from auth.uid()
     or not public.planning_can_submit(u.id) then raise exception 'You are not eligible to submit to this window.'; end if;
  if v_now < w.opens_at or (w.strict_deadline and v_now >= w.closes_at) then
    raise exception 'This planning window is outside its submission period.';
  end if;
  new.planning_submitted_at := v_now;
  new.planning_late := v_now >= w.closes_at;
  return new;
end;
$$;

create trigger zz_planning_guard_project before insert or update on public.projects
for each row execute function public.planning_guard_project();

create function public.planning_progress(p_window uuid)
returns table(unit_id uuid, submitted integer, late integer, drafts integer)
language sql stable security definer set search_path = '' as $$
  select u.id,
    count(p.id) filter(where p.planning_submitted_at is not null and p.status not in ('cancelled','rejected'))::integer,
    count(p.id) filter(where p.planning_late and p.status not in ('cancelled','rejected'))::integer,
    count(p.id) filter(where p.status='draft')::integer
  from public.planning_units u left join public.projects p on p.planning_unit_id=u.id
  where u.window_id=p_window and public.planning_can_see_unit(u.id)
  group by u.id;
$$;

revoke execute on function
  public.planning_can_manage(uuid), public.planning_student_email(), public.planning_can_see_unit(uuid),
  public.planning_can_see_window(uuid), public.planning_owns_window(uuid), public.planning_known_student(text),
  public.planning_save_editor(text,boolean), public.planning_save_template(uuid,text,text,text),
  public.planning_save_group(text,text[]), public.planning_save_draft(uuid,uuid,jsonb),
  public.planning_change_window(uuid,text,timestamp,text), public.planning_next_year(uuid,date,date,timestamp,timestamp),
  public.planning_can_submit(uuid), public.planning_guard_project(), public.planning_progress(uuid)
from public, anon, authenticated;

grant execute on function public.planning_can_manage(uuid), public.planning_student_email(), public.planning_can_see_unit(uuid),
  public.planning_can_see_window(uuid), public.planning_owns_window(uuid),
  public.planning_save_editor(text,boolean), public.planning_save_template(uuid,text,text,text),
  public.planning_save_group(text,text[]), public.planning_save_draft(uuid,uuid,jsonb),
  public.planning_change_window(uuid,text,timestamp,text), public.planning_next_year(uuid,date,date,timestamp,timestamp),
  public.planning_can_submit(uuid), public.planning_progress(uuid) to authenticated;

commit;
