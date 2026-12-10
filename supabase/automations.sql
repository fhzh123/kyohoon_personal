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
