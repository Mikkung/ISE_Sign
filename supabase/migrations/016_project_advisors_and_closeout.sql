create table if not exists public.ise_project_advisors (
  id uuid primary key default gen_random_uuid(),
  display_name text not null,
  primary_email text not null,
  alternate_emails text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  constraint ise_project_advisors_display_name_required check (length(btrim(display_name)) > 0),
  constraint ise_project_advisors_primary_email_normalized check (primary_email = lower(btrim(primary_email))),
  constraint ise_project_advisors_primary_email_valid check (primary_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
);

create unique index if not exists ise_project_advisors_primary_email_key
  on public.ise_project_advisors(primary_email);

alter table public.projects
  add column if not exists advisor_id uuid references public.ise_project_advisors(id),
  add column if not exists closure_deadline date;

alter table public.projects
  drop constraint if exists projects_academic_program_allowed;

alter table public.projects
  add constraint projects_academic_program_allowed
  check (academic_program is null or academic_program in ('ADME', 'AERO', 'ICE', 'ISE', 'ROBOTICS&AI', 'SEMI', 'NANO'));

update public.projects
set closure_deadline = (end_date + interval '1 month')::date
where closure_deadline is null
  and end_date is not null;

create index if not exists projects_advisor_idx on public.projects(advisor_id);
create index if not exists projects_closure_deadline_idx on public.projects(closure_deadline);

insert into public.ise_project_advisors (display_name, primary_email, alternate_emails)
values
  ('Prof. Artiwan Shotipruk, Ph.D.', 'artiwan.sh@chula.ac.th', '{}'),
  ('Asst. Prof. Tawan Paphapote', 'tawan.p@chula.ac.th', '{}'),
  ('Asst. Prof. Pimporn Ponpesh, Ph.D.', 'pimporn.p@chula.ac.th', array['pponpesh@gmail.com']),
  ('Assoc. Prof. Chotirat Ratanamahatana, Ph.D.', 'chotirat.r@chula.ac.th', '{}'),
  ('Chonlatep Usaku, Ph.D.', 'chonlatep.u@chula.ac.th', '{}'),
  ('Prof. Pramote Dechaumphai, Ph.D.', 'pramote.d@chula.ac.th', '{}'),
  ('Assoc. Prof. Charusluk Viphavakit, Ph.D.', 'charusluk.v@chula.ac.th', '{}'),
  ('Pinunta Rojratsirikul, Ph.D.', 'pinunta.r@chula.ac.th', '{}'),
  ('Porpin Pungetmongkol, Ph.D.', 'porpin.p@chula.ac.th', '{}'),
  ('Apipon Methachittipan, Ph.D.', 'apipon.m@chula.ac.th', '{}'),
  ('Joshua Kyle Staubs, Ph.D.', 'joshua.s@chula.ac.th', '{}'),
  ('Sirin Nitinawarat, Ph.D.', 'sirin.n@chula.ac.th', '{}'),
  ('Prof. Yan Zhao, Ph.D.', 'yan.z@chula.ac.th', '{}'),
  ('Chee Keong Ngaw, Ph.D.', 'chee.k@chula.ac.th', '{}'),
  ('Assoc. Prof. Ronnapee Chaichaowarat, Ph.D.', 'ronnapee.c@chula.ac.th', '{}'),
  ('Aung Pyae, Ph.D.', 'aung.p@chula.ac.th', '{}'),
  ('Prof. Viboon Sangveraphunsiri, Ph.D', 'viboon.s@chula.ac.th', '{}'),
  ('Pitaakphong Rattanagraikanakorn, Ph.D.', 'borrdephong.p@chula.ac.th', '{}'),
  ('Paulo Fernando Rocha Garcia, Ph.D.', 'paulo.g@chula.ac.th', '{}'),
  ('Sindhu Achuthan Kutty, Ph.D.', 'sindhu.a@chula.ac.th', '{}'),
  ('Kumbesan Sandrasegaran, Ph.D.', 'sandrasegaran.k@chula.ac.th', '{}'),
  ('Soracha Dechaumphai, Ph.D.', 'soracha.d@chula.ac.th', '{}'),
  ('Assoc. Prof. Daricha Sutivong, Ph.D.', 'daricha.s@chula.ac.th', '{}')
on conflict (primary_email) do update
set display_name = excluded.display_name,
    alternate_emails = excluded.alternate_emails,
    active = true,
    updated_at = now();

drop trigger if exists ise_project_advisors_updated_at on public.ise_project_advisors;
create trigger ise_project_advisors_updated_at
before update on public.ise_project_advisors
for each row execute function public.set_updated_at();

alter table public.ise_project_advisors enable row level security;

drop policy if exists "project advisors authenticated read" on public.ise_project_advisors;
drop policy if exists "project advisors admin manage" on public.ise_project_advisors;

create policy "project advisors authenticated read"
on public.ise_project_advisors
for select
using (auth.uid() is not null);

create policy "project advisors admin manage"
on public.ise_project_advisors
for all
using (public.is_admin())
with check (public.is_admin());

grant select on public.ise_project_advisors to authenticated;
grant insert, update, delete on public.ise_project_advisors to authenticated;
revoke all on public.ise_project_advisors from anon;
revoke all on public.ise_project_advisors from public;
