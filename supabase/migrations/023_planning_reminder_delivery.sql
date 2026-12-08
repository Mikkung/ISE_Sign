begin;

create function public.planning_delivery_eligible(p_id uuid)
returns table(title text, email text, kind text, channel public.notification_channel,
  window_id uuid, recipient_id uuid, opens_at timestamptz, closes_at timestamptz)
language sql volatile security definer set search_path = '' as $$
  select w.title, d.email, d.kind, d.channel, w.id, p.id, w.opens_at, w.closes_at
  from public.planning_deliveries d join public.planning_windows w on w.id=d.window_id
  left join public.planning_units u on u.id=d.unit_id
  left join public.profiles p on lower(p.email)=d.email and p.is_active
  where d.id=p_id and d.status='claimed'
    and (d.channel <> 'email' or w.email_enabled)
    and (d.channel <> 'in_app' or p.id is not null)
    and (
      (d.kind='prepare' and w.status in ('draft','published') and clock_timestamp()<w.opens_at
        and d.revision=w.preparation_revision and p.id=w.owner_id and (p.role='admin' or (p.role='staff' and exists
          (select 1 from public.planning_editors g where g.profile_id=p.id))))
      or
      (d.kind<>'prepare' and w.status='published'
        and public.planning_known_student(d.email)
        and exists (select 1 from public.planning_recipients r where r.unit_id=u.id and r.email=d.email)
        and (d.kind='opening' or d.revision=w.deadline_revision)
        and (d.kind='missing' or clock_timestamp()<w.closes_at)
        and (
          case when u.expected_count is null then
            d.kind <> 'missing' and not exists (
              select 1 from public.projects pr where pr.planning_unit_id=u.id and pr.planning_submitted_at is not null
                and pr.status not in ('cancelled','rejected') and coalesce(pr.requester_id,pr.student_id)=p.id
            )
          else
            (select count(*) from public.projects pr where pr.planning_unit_id=u.id
              and pr.planning_submitted_at is not null and pr.status not in ('cancelled','rejected')) < u.expected_count
          end
        ))
    );
$$;

create function public.planning_claim_delivery(p_limit integer)
returns table(id uuid)
language plpgsql security definer set search_path = '' as $$
declare v_now timestamptz := clock_timestamp();
begin
  -- An abandoned claim may already have reached SMTP. It is never requeued.
  update public.planning_deliveries d set status='unknown', finished_at=v_now
    where d.id in (select stale.id from public.planning_deliveries stale
      where stale.status='claimed' and stale.claimed_at < v_now - interval '5 minutes'
      order by stale.claimed_at limit 100 for update skip locked);

  with audience as (
    select w.id window_id, null::uuid unit_id, p.email, r.kind, w.preparation_revision revision, w.email_enabled,
      ((w.opens_at at time zone 'Asia/Bangkok') - make_interval(days=>r.offset_days)) at time zone 'Asia/Bangkok' due_at,
      w.created_at since, w.opens_at until
    from public.planning_windows w join public.planning_reminder_rules r on r.window_id=w.id and r.kind='prepare'
    join public.profiles p on p.id=w.owner_id and p.is_active
    where w.status in ('draft','published') and w.opens_at>v_now
    union all
    select w.id, u.id, recipient.email, r.kind,
      case when r.kind='opening' then 0 else w.deadline_revision end, w.email_enabled,
      case r.kind
        when 'opening' then ((w.opens_at at time zone 'Asia/Bangkok') + make_interval(days=>r.offset_days)) at time zone 'Asia/Bangkok'
        when 'closing' then ((w.closes_at at time zone 'Asia/Bangkok') - make_interval(days=>r.offset_days)) at time zone 'Asia/Bangkok'
        when 'missing' then ((w.closes_at at time zone 'Asia/Bangkok') + make_interval(days=>r.offset_days)) at time zone 'Asia/Bangkok'
        when 'extension' then ((e.created_at at time zone 'Asia/Bangkok') + make_interval(days=>r.offset_days)) at time zone 'Asia/Bangkok'
      end,
      case when r.kind in ('closing','missing','extension') then greatest(w.published_at,e.created_at) else w.published_at end,
      case when r.kind='missing' then null else w.closes_at end
    from public.planning_windows w join public.planning_reminder_rules r on r.window_id=w.id and r.kind<>'prepare'
    join public.planning_units u on u.window_id=w.id join public.planning_recipients recipient on recipient.unit_id=u.id
    left join public.planning_extensions e on e.window_id=w.id and e.revision=w.deadline_revision
    where w.status='published' and (r.kind<>'missing' or u.expected_count is not null)
      and (r.kind='missing' or w.closes_at>v_now)
  )
  insert into public.planning_deliveries(window_id,unit_id,email,kind,channel,revision,due_at)
    select a.window_id,a.unit_id,a.email,a.kind,ch.channel,a.revision,greatest(a.due_at,a.since)
    from audience a cross join (values ('in_app'::public.notification_channel),('email'::public.notification_channel)) ch(channel)
    where a.due_at is not null and greatest(a.due_at,a.since)<=v_now and (a.until is null or a.until>v_now)
      and (ch.channel='in_app' or a.email_enabled)
      and not exists (select 1 from public.planning_deliveries d where d.window_id=a.window_id
        and d.unit_id is not distinct from a.unit_id and d.email=a.email and d.kind=a.kind
        and d.channel=ch.channel and d.revision=a.revision)
    order by a.due_at, a.window_id, a.unit_id, a.email, a.kind, ch.channel limit 80
    on conflict do nothing;

  return query
    with candidates as (
      select d.id from public.planning_deliveries d where d.status='pending' and d.due_at<=v_now
      order by d.due_at,d.id limit least(greatest(coalesce(p_limit,1),1),8) for update skip locked
    )
    update public.planning_deliveries d set status='claimed', claimed_at=v_now
      from candidates c where d.id=c.id returning d.id;
end;
$$;

create function public.planning_finish_delivery(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('sent','failed','suppressed','unknown','skipped') then raise exception 'Invalid delivery result.'; end if;
  update public.planning_deliveries set status=p_status,finished_at=clock_timestamp() where id=p_id and status='claimed';
end;
$$;

revoke execute on function public.planning_delivery_eligible(uuid), public.planning_claim_delivery(integer),
  public.planning_finish_delivery(uuid,text) from public, anon, authenticated;
grant execute on function public.planning_delivery_eligible(uuid), public.planning_claim_delivery(integer),
  public.planning_finish_delivery(uuid,text) to service_role;
commit;
