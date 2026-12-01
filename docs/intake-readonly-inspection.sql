-- Owner-only evidence collection. No function execution or schema/data changes.
-- Review definitions for embedded secrets before sharing sanitized output.
begin transaction read only;

select version, name from supabase_migrations.schema_migrations order by version;

select n.nspname as schema_name, p.proname,
  pg_get_function_identity_arguments(p.oid) as signature,
  pg_get_userbyid(p.proowner) as owner, p.prosecdef as security_definer,
  p.proconfig, p.proacl, pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prokind = 'f' and p.proname = any(array[
  'current_user_role','is_admin','user_can_access_project','staff_can_manage_project',
  'can_manage_project_deadlines','is_intake_officer','is_intake_case_owner',
  'intake_project_transition','intake_project_snapshot','guard_project_intake_write',
  'guard_intake_workflow_write','guard_current_approval_actor','guard_intake_certificate',
  'save_student_project_workflow','_save_project_workflow','save_intake_workflow',
  'activate_intake_workflow','reserve_project_upload','claim_project_upload','complete_project_upload',
  'register_project_document_version','set_project_signed_document_active',
  'assert_document_actor','assert_document_version_purpose','assert_current_document_signer',
  'assert_document_signing_pair','validate_document_version_insert','guard_document_version_integrity',
  'guard_document_identity','close_project','cancel_project','admin_delete_test_projects'
]) order by p.proname, signature;

select n.nspname as schema_name, c.relname, c.relrowsecurity, c.relforcerowsecurity,
  pg_get_userbyid(c.relowner) as owner, c.relacl
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public','storage') and c.relkind in ('r','p')
order by n.nspname, c.relname;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies where schemaname in ('public','storage')
order by schemaname, tablename, policyname;

select n.nspname as schema_name, c.relname, k.conname, pg_get_constraintdef(k.oid) as definition
from pg_constraint k join pg_class c on c.oid = k.conrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public','storage') order by n.nspname, c.relname, k.conname;

select schemaname, tablename, indexname, indexdef from pg_indexes
where schemaname in ('public','storage') order by schemaname, tablename, indexname;

select n.nspname as schema_name, c.relname, t.tgname, pg_get_triggerdef(t.oid) as definition
from pg_trigger t join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal and n.nspname in ('public','storage','auth')
order by n.nspname, c.relname, t.tgname;

select extname, extversion from pg_extension order by extname;
select id, public, file_size_limit, allowed_mime_types from storage.buckets
where id in ('project-documents','user-signatures');

commit;
