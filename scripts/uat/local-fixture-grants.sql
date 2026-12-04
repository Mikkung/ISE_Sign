-- Disposable local Supabase only. Match verified hosted DML on dependencies that
-- predate the CLI's opt-in defaults. Preserve RLS and do not grant TRUNCATE.
grant select on public.ise_project_advisors, public.project_closures to service_role;
grant select, insert, update, delete on public.approval_signature_stamps, public.user_signature_assets to service_role, authenticated;
