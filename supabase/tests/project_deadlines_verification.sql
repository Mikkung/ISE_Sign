-- Read-only verification against the connected Supabase database.
select version from supabase_migrations.schema_migrations where version = '017';

select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'projects'
  and column_name in ('travel_requirement', 'opening_deadline', 'closure_deadline')
order by column_name;

select public.project_opening_deadline('2026-06-30', 'international_or_visa') as international_cutoff,
  public.project_opening_deadline('2027-01-31', 'non_immigration') as standard_cutoff,
  public.project_closure_deadline('2026-06-01') as june_closeout,
  public.project_closure_deadline('2026-05-31') as may_closeout;

select relrowsecurity as closure_rls_enabled,
  has_table_privilege('authenticated', oid, 'select') as authenticated_read,
  has_table_privilege('authenticated', oid, 'insert') as authenticated_direct_insert,
  has_table_privilege('authenticated', oid, 'update') as authenticated_direct_update,
  has_table_privilege('authenticated', oid, 'delete') as authenticated_direct_delete
from pg_class where oid = 'public.project_closures'::regclass;

select p.proname, p.prosecdef as security_definer,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute,
  has_function_privilege('anon', p.oid, 'execute') as anonymous_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('close_project', 'can_manage_project_deadlines')
order by p.proname;

select pg_get_triggerdef(oid) as deadline_trigger
from pg_trigger where tgrelid = 'public.projects'::regclass
  and tgname = 'enforce_project_deadlines' and not tgisinternal;

select policyname, cmd, qual, with_check from pg_policies
where schemaname = 'public' and (tablename = 'project_closures'
  or policyname = 'workflow staff update project deadlines');
