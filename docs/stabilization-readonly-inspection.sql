-- Owner-operated inspection only. Do not run migration SQL or change policies.
-- Replace OWNER_EMAIL_HERE locally before inspecting the relevant account.
begin transaction read only;
set local statement_timeout = '15s';

select version, name
from supabase_migrations.schema_migrations
order by version;

select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as force_rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'storage') and c.relkind = 'r'
order by n.nspname, c.relname;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname in ('public', 'storage')
order by schemaname, tablename, policyname;

select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.workflow_change_log'::regclass;

select tgname, pg_get_triggerdef(oid) as definition
from pg_trigger
where tgrelid in ('public.workflow_change_log'::regclass, 'auth.users'::regclass)
  and not tgisinternal
order by tgrelid, tgname;

select p.proname, pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer, pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in (
  'save_student_project_workflow', 'cancel_project', 'admin_delete_test_projects',
  'close_project', 'can_manage_project_deadlines', 'enforce_project_deadlines',
  'handle_new_auth_user', 'current_user_role', 'user_can_access_project', 'staff_can_manage_project'
)
order by p.proname, arguments;

select id, public, file_size_limit, allowed_mime_types
from storage.buckets where id = 'project-documents';

-- Audit events establish requests/actions, not SMTP delivery or mailbox receipt.
-- Only bounded metadata is selected; no recovery tokens or auth session values.
select created_at, payload ->> 'action' as action
from auth.audit_log_entries
where created_at >= now() - interval '14 days'
  and payload ->> 'actor_username' = 'OWNER_EMAIL_HERE'
order by created_at desc limit 30;

commit;
