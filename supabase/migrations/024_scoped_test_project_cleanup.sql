begin;

-- Only the server-side opted-in cleanup may open a deletion scope.
create table public.test_project_cleanup_scope (
  project_id uuid primary key references public.projects(id) on delete cascade,
  requested_by uuid not null references public.profiles(id),
  requested_at timestamptz not null default now()
);
alter table public.test_project_cleanup_scope enable row level security;
revoke all on public.test_project_cleanup_scope from public, anon, authenticated, service_role;

-- The earlier Staff delete policy only matched registered project files,
-- which the integrity trigger had already blocked. Keep deletion server-only.
create policy project_document_cleanup_service_only on storage.objects
  as restrictive for delete to anon, authenticated using (bucket_id <> 'project-documents');

create function public.stage_test_project_cleanup(p_actor uuid, p_project_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id=p_actor and is_active and role='admin') then
    raise exception 'Active Admin required.' using errcode='42501';
  end if;
  if coalesce(cardinality(p_project_ids),0) not between 1 and 100 then raise exception 'Invalid selection.'; end if;
  perform id from public.projects where id=any(p_project_ids) order by id for update;
  if exists (select 1 from public.project_closures where project_id=any(p_project_ids)) then
    raise exception 'Closed projects retain their archived evidence.' using errcode='PT409';
  end if;
  if exists (select 1 from public.project_document_versions v join public.project_documents d on d.id=v.document_id
    where d.project_id=any(p_project_ids) and (
      v.storage_bucket is distinct from 'project-documents'
      or split_part(v.storage_path,'/',1) is distinct from d.project_id::text
      or v.storage_path !~ '^[a-zA-Z0-9_./-]+$'
      or v.storage_path ~ '(^|/)\.{1,2}(/|$)|//|/$'
    )) then raise exception 'A document path is outside the cleanup scope.' using errcode='PT422'; end if;

  insert into public.test_project_cleanup_scope(project_id,requested_by)
    select id,p_actor from public.projects where id=any(p_project_ids)
    on conflict (project_id) do nothing;
end;
$$;

create function public.test_project_cleanup_objects(p_project_ids uuid[])
returns table(path text, present boolean)
language sql stable security definer set search_path = '' as $$
  select v.storage_path, o.id is not null
  from public.test_project_cleanup_scope s join public.project_documents d on d.project_id=s.project_id
  join public.project_document_versions v on v.document_id=d.id
  left join storage.objects o on o.bucket_id=v.storage_bucket and o.name=v.storage_path
  where s.project_id=any(p_project_ids)
  order by v.storage_path;
$$;

create or replace function public.guard_registered_document_object()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.bucket_id = 'project-documents' and exists (
    select 1 from public.project_document_versions where storage_bucket=old.bucket_id and storage_path=old.name
  ) then
    if tg_op = 'DELETE' then
      if exists (select 1 from public.project_document_versions v join public.project_documents d on d.id=v.document_id
        join public.test_project_cleanup_scope s on s.project_id=d.project_id
        where v.storage_bucket=old.bucket_id and v.storage_path=old.name
          and split_part(old.name,'/',1)=s.project_id::text) then return old; end if;
      raise exception 'Registered document objects cannot be deleted.';
    end if;
    if (to_jsonb(new) - 'updated_at' - 'last_accessed_at')
      is distinct from (to_jsonb(old) - 'updated_at' - 'last_accessed_at') then
      raise exception 'Registered document objects cannot be overwritten or have metadata changed.';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create function public.guard_test_cleanup_project_mutation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_project uuid;
begin
  if tg_table_name = 'projects' then v_project := old.id;
  elsif tg_table_name = 'project_document_versions' then
    select project_id into v_project from public.project_documents where id=new.document_id;
  else v_project := new.project_id;
  end if;
  perform id from public.projects where id=v_project for key share;
  if exists (select 1 from public.test_project_cleanup_scope where project_id=v_project) then
    raise exception 'Test project cleanup is pending.' using errcode='PT409';
  end if;
  return new;
end;
$$;
create trigger guard_test_cleanup_project_update before update on public.projects
for each row execute function public.guard_test_cleanup_project_mutation();
create trigger guard_test_cleanup_document_insert before insert on public.project_documents
for each row execute function public.guard_test_cleanup_project_mutation();
create trigger guard_test_cleanup_version_insert before insert on public.project_document_versions
for each row execute function public.guard_test_cleanup_project_mutation();
create trigger guard_test_cleanup_closure_insert before insert on public.project_closures
for each row execute function public.guard_test_cleanup_project_mutation();

revoke execute on function public.admin_delete_test_projects(uuid[]) from public, anon, authenticated, service_role;
create function public.finish_test_project_cleanup(p_actor uuid, p_project_ids uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare selected uuid[];
begin
  if not exists (select 1 from public.profiles where id=p_actor and is_active and role='admin') then
    raise exception 'Active Admin required.' using errcode='42501';
  end if;
  perform id from public.projects where id=any(p_project_ids) order by id for update;
  select array_agg(project_id) into selected from public.test_project_cleanup_scope where project_id=any(p_project_ids);
  if selected is null then return jsonb_build_object('deletedCount',0); end if;
  if exists (select 1 from public.test_project_cleanup_objects(selected) where present) then
    raise exception 'Storage cleanup is incomplete.' using errcode='PT409';
  end if;
  perform set_config('request.jwt.claim.sub',p_actor::text,true);
  return public.admin_delete_test_projects(selected);
end;
$$;

revoke execute on function public.stage_test_project_cleanup(uuid,uuid[]),
  public.test_project_cleanup_objects(uuid[]), public.finish_test_project_cleanup(uuid,uuid[]),
  public.guard_test_cleanup_project_mutation() from public, anon, authenticated, service_role;
grant execute on function public.stage_test_project_cleanup(uuid,uuid[]),
  public.test_project_cleanup_objects(uuid[]), public.finish_test_project_cleanup(uuid,uuid[]) to service_role;
notify pgrst, 'reload schema';
commit;
