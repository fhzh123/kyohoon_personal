-- Today: the owner's daily page. Run after calendar.sql (it adds public.is_site_owner()).
-- today_settings  one row: weekday routines, quick links and the starred conferences (config jsonb).
-- today_tasks     morning to-dos (kind 'morning', `day` is the day they belong to) and
--                 to-dos with a due date (kind 'dated', `day` is the due date).
-- today_checks    one row per routine ticked on a day; unticking deletes the row.
-- Until this runs, Today still shows the schedule and the deadlines and says the lists are not ready.
begin;

create table if not exists public.today_settings (
  id text primary key default 'site' check (id = 'site'),
  config jsonb not null check (jsonb_typeof(config) = 'object'),
  revision uuid not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.today_tasks (
  id uuid primary key,
  kind text not null check (kind in ('morning', 'dated')),
  title text not null check (char_length(title) between 1 and 300),
  day date not null,
  done boolean not null default false,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists today_tasks_kind_day_idx on public.today_tasks (kind, day);

create table if not exists public.today_checks (
  day date not null,
  routine_id text not null check (char_length(routine_id) between 1 and 40),
  checked_at timestamptz not null default now(),
  primary key (day, routine_id)
);

alter table public.today_settings enable row level security;
alter table public.today_tasks enable row level security;
alter table public.today_checks enable row level security;
revoke all on public.today_settings, public.today_tasks, public.today_checks from anon, authenticated;
grant select, insert, update on public.today_settings to authenticated;
grant select, insert, update, delete on public.today_tasks, public.today_checks to authenticated;
grant all on public.today_settings, public.today_tasks, public.today_checks to service_role;

drop policy if exists today_settings_owner_only on public.today_settings;
create policy today_settings_owner_only on public.today_settings
for all to authenticated
using ((select public.is_site_owner()))
with check ((select public.is_site_owner()));

drop policy if exists today_tasks_owner_only on public.today_tasks;
create policy today_tasks_owner_only on public.today_tasks
for all to authenticated
using ((select public.is_site_owner()))
with check ((select public.is_site_owner()));

drop policy if exists today_checks_owner_only on public.today_checks;
create policy today_checks_owner_only on public.today_checks
for all to authenticated
using ((select public.is_site_owner()))
with check ((select public.is_site_owner()));

commit;
notify pgrst, 'reload schema';
