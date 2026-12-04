begin;

-- RLS and row-level audit guards do not cover TRUNCATE. Keep normal DML grants.
revoke truncate on all tables in schema public from public, anon, authenticated;

-- Cover future tables created by the same migration owner, including legacy
-- defaults that granted ALL globally or in the public schema.
alter default privileges revoke truncate on tables from public, anon, authenticated;
alter default privileges in schema public revoke truncate on tables from public, anon, authenticated;

commit;
