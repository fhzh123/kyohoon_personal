-- 자동화 관리 (/work/automations): Claude 예약 작업이 회차마다 남기는 실행 기록.
-- 예약 작업은 Supabase 커넥터의 execute_sql로 public.record_automation_run(...)을 부르고,
-- 사이트는 주인 계정의 세션으로 읽기만 합니다. 회원 계정은 쓸 수 없습니다.
-- Apply after schema.sql and selectstar-access.sql as the project owner.
begin;

create table if not exists public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  job_id text not null check (job_id in ('flex-report', 'mm-weekly', 'team-resources')),
  status text not null check (status in ('success', 'skipped', 'warning', 'failed')),
  started_at timestamptz not null,
  finished_at timestamptz,
  title text not null default '' check (char_length(title) <= 200),
  summary text not null default '' check (char_length(summary) <= 2000),
  -- [{"label": "총 투입시간", "value": "18시간"}]
  facts jsonb not null default '[]' check (jsonb_typeof(facts) = 'array' and jsonb_array_length(facts) <= 12),
  -- [{"name": "flex 문서 작성", "status": "done|skipped|failed|pending", "note": "..."}]
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) <= 12),
  -- [{"label": "Notion 페이지", "url": "https://..."}]
  links jsonb not null default '[]' check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 6),
  session_url text check (session_url is null or session_url ~ '^https://'),
  created_at timestamptz not null default now()
);

create index if not exists automation_runs_job_started
  on public.automation_runs (job_id, started_at desc);

alter table public.automation_runs enable row level security;

revoke all on public.automation_runs from public, anon, authenticated;
grant select on public.automation_runs to authenticated;
grant select, insert, update, delete on public.automation_runs to service_role;

drop policy if exists automation_runs_owner_read on public.automation_runs;
create policy automation_runs_owner_read
on public.automation_runs
for select to authenticated
using ((select exists (
  select 1 from public.workspace_members
  where user_id = (select auth.uid()) and active and role = 'editor' and is_owner
)));

-- 예약 작업이 부르는 한 줄짜리 기록 함수. 빈 값은 기본값으로 둡니다.
create or replace function public.record_automation_run(
  p_job_id text,
  p_status text,
  p_started_at timestamptz,
  p_title text default '',
  p_summary text default '',
  p_facts jsonb default '[]',
  p_steps jsonb default '[]',
  p_links jsonb default '[]',
  p_session_url text default null,
  p_finished_at timestamptz default now()
) returns uuid
language sql
set search_path = ''
as $$
  insert into public.automation_runs
    (job_id, status, started_at, finished_at, title, summary, facts, steps, links, session_url)
  values (
    p_job_id, p_status, p_started_at, p_finished_at,
    left(coalesce(p_title, ''), 200), left(coalesce(p_summary, ''), 2000),
    coalesce(p_facts, '[]'), coalesce(p_steps, '[]'), coalesce(p_links, '[]'),
    nullif(p_session_url, '')
  )
  returning id;
$$;

revoke all on function public.record_automation_run(text, text, timestamptz, text, text, jsonb, jsonb, jsonb, text, timestamptz)
  from public, anon, authenticated;

commit;

-- 2단계: 예약 작업 목록을 자동으로 반영합니다.
-- "자동화 목록 동기화" 예약 작업(docs/automation-sync.md)이 계정의 예약 작업 목록을 읽어
-- automation_jobs에 올리고, 실행 세션의 마지막 보고로 automation_runs를 채웁니다.
-- job_id는 이제 Claude 예약 작업 id(trig_...)입니다.
begin;

create table if not exists public.automation_jobs (
  id text primary key check (id ~ '^trig_[A-Za-z0-9]+$'),
  name text not null check (char_length(name) between 1 and 200),
  cron text not null default '' check (char_length(cron) <= 120),
  enabled boolean not null default true,
  next_run_at timestamptz,
  last_fired_at timestamptz,
  runs_on text not null default '' check (char_length(runs_on) <= 80),
  output text not null default '' check (char_length(output) <= 200),
  description text not null default '' check (char_length(description) <= 600),
  -- [{"name": "주차 계산", "detail": "..."}]
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) <= 12),
  prompt_hash text not null default '',
  synced_at timestamptz not null default now()
);

alter table public.automation_jobs enable row level security;
revoke all on public.automation_jobs from public, anon, authenticated;
grant select on public.automation_jobs to authenticated;
grant select, insert, update, delete on public.automation_jobs to service_role;

drop policy if exists automation_jobs_owner_read on public.automation_jobs;
create policy automation_jobs_owner_read
on public.automation_jobs
for select to authenticated
using ((select exists (
  select 1 from public.workspace_members
  where user_id = (select auth.uid()) and active and role = 'editor' and is_owner
)));

-- 처음 세 작업의 기록을 예약 작업 id로 옮깁니다.
alter table public.automation_runs drop constraint if exists automation_runs_job_id_check;
update public.automation_runs set job_id = case job_id
  when 'flex-report' then 'trig_01McXBfFAZhtwxkDnbYMCFAD'
  when 'mm-weekly' then 'trig_01KkAX9hvURQuqGK48JXrVAB'
  when 'team-resources' then 'trig_01CsKBiAFjfF8RhVzG4Wu7zE'
  else job_id end;
alter table public.automation_runs
  add constraint automation_runs_job_id_check check (job_id ~ '^trig_[A-Za-z0-9]+$');
-- 같은 세션을 두 번 기록하지 않습니다.
create unique index if not exists automation_runs_session_once
  on public.automation_runs (session_url) where session_url is not null;

-- 사라진 예약 작업은 목록에서 지웁니다. 실행 기록은 남겨 둡니다.
create or replace function public.prune_automation_jobs(p_keep text[])
returns integer
language sql
set search_path = ''
as $$
  with gone as (
    delete from public.automation_jobs where not (id = any(p_keep)) returning 1
  )
  select count(*)::integer from gone;
$$;
revoke all on function public.prune_automation_jobs(text[]) from public, anon, authenticated;

commit;
