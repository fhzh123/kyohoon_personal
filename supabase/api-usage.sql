begin;

create table if not exists public.api_usage_viewers (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table if not exists public.api_usage_keys (
  provider text not null check (provider in ('openai', 'claude', 'gemini')),
  id text not null check (id ~ '^[a-f0-9]{64}$'),
  last4 text check (last4 ~ '^[A-Za-z0-9_-]{4}$'),
  label text check (char_length(label) <= 200),
  team text check (char_length(team) <= 120),
  active boolean,
  observed_at timestamptz not null,
  primary key (provider, id)
);

create table if not exists public.api_usage_daily (
  provider text not null check (provider in ('openai', 'claude', 'gemini')),
  day date not null,
  key_id text,
  cost_usd numeric check (cost_usd between -1e15 and 1e15),
  requests bigint check (requests between 0 and 9007199254740991),
  input_tokens bigint check (input_tokens between 0 and 9007199254740991),
  output_tokens bigint check (output_tokens between 0 and 9007199254740991),
  unique nulls not distinct (provider, day, key_id),
  foreign key (provider, key_id) references public.api_usage_keys(provider, id)
);

create table if not exists public.api_usage_coverage (
  provider text not null check (provider in ('openai', 'claude', 'gemini')),
  day date not null,
  synced_at timestamptz not null,
  primary key (provider, day)
);

create table if not exists public.api_usage_syncs (
  provider text primary key check (provider in ('openai', 'claude', 'gemini')),
  synced_at timestamptz not null,
  status text not null check (status in ('ready', 'partial', 'unavailable')),
  note text not null default '' check (char_length(note) <= 240)
);

alter table public.api_usage_viewers enable row level security;
alter table public.api_usage_keys enable row level security;
alter table public.api_usage_daily enable row level security;
alter table public.api_usage_coverage enable row level security;
alter table public.api_usage_syncs enable row level security;

revoke all on public.api_usage_viewers, public.api_usage_keys, public.api_usage_daily,
  public.api_usage_coverage, public.api_usage_syncs from public, anon, authenticated, service_role;
grant select on public.api_usage_viewers, public.api_usage_keys, public.api_usage_daily,
  public.api_usage_coverage, public.api_usage_syncs to authenticated;

drop policy if exists api_usage_viewers_self on public.api_usage_viewers;
create policy api_usage_viewers_self on public.api_usage_viewers for select to authenticated
using (
  user_id = (select auth.uid())
  and exists (select 1 from public.workspace_members m where m.user_id = api_usage_viewers.user_id and m.active)
);

drop policy if exists api_usage_keys_team on public.api_usage_keys;
create policy api_usage_keys_team on public.api_usage_keys for select to authenticated
using (team = 'AI연구1팀' and exists (select 1 from public.api_usage_viewers));

drop policy if exists api_usage_daily_team on public.api_usage_daily;
create policy api_usage_daily_team on public.api_usage_daily for select to authenticated
using (
  exists (select 1 from public.api_usage_viewers) and (
    key_id is null or exists (
      select 1 from public.api_usage_keys k where k.provider = api_usage_daily.provider and k.id = api_usage_daily.key_id
    )
  )
);

drop policy if exists api_usage_coverage_viewers on public.api_usage_coverage;
create policy api_usage_coverage_viewers on public.api_usage_coverage for select to authenticated
using (exists (select 1 from public.api_usage_viewers));

drop policy if exists api_usage_syncs_viewers on public.api_usage_syncs;
create policy api_usage_syncs_viewers on public.api_usage_syncs for select to authenticated
using (exists (select 1 from public.api_usage_viewers));

-- 화면에서 붙이는 별명입니다. 수집(replace_api_usage)은 이 열을 건드리지 않습니다.
alter table public.api_usage_keys add column if not exists alias text check (char_length(alias) <= 40);

-- 팀을 확인하지 못한 키(team is null)도 열람자에게 보입니다. 다른 팀으로 적힌 키는 보이지 않습니다.
drop policy if exists api_usage_keys_team on public.api_usage_keys;
create policy api_usage_keys_team on public.api_usage_keys for select to authenticated
using ((team is null or team = 'AI연구1팀') and exists (select 1 from public.api_usage_viewers));

-- 열람자는 별명과 "우리 팀 키" 표시만 바꿀 수 있습니다.
grant update (alias, team) on public.api_usage_keys to authenticated;
drop policy if exists api_usage_keys_edit on public.api_usage_keys;
create policy api_usage_keys_edit on public.api_usage_keys for update to authenticated
using ((team is null or team = 'AI연구1팀') and exists (select 1 from public.api_usage_viewers))
with check ((team is null or team = 'AI연구1팀') and exists (select 1 from public.api_usage_viewers));

-- A single read snapshot avoids PostgREST row limits and mixed revisions across requests.
-- SQL NULL is the access-denied result. RLS applies to this call and direct reads alike.
create or replace function public.read_api_usage(p_start date, p_end date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select case when exists (select 1 from public.api_usage_viewers) then
    jsonb_build_object(
      'keys', (select coalesce(jsonb_agg(to_jsonb(k) - 'observed_at'), '[]'::jsonb) from public.api_usage_keys k),
      'daily', (select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb) from public.api_usage_daily d
        where d.day between p_start and p_end),
      'coverage', (select coalesce(jsonb_agg(to_jsonb(c) - 'synced_at'), '[]'::jsonb)
        from public.api_usage_coverage c where c.day between p_start and p_end),
      'syncs', (select coalesce(jsonb_agg(to_jsonb(s) || jsonb_build_object(
        'through', (select max(c.day) from public.api_usage_coverage c where c.provider = s.provider)
      )), '[]'::jsonb) from public.api_usage_syncs s)
    )
  end;
$$;

revoke all on function public.read_api_usage(date, date) from public, anon, service_role;
grant execute on function public.read_api_usage(date, date) to authenticated;

-- Called by the Supabase SQL connector. Each call covers one provider and one inclusive period.
create or replace function public.replace_api_usage(
  p_provider text, p_start date, p_end date, p_synced_at timestamptz, p_status text,
  p_note text, p_keys jsonb, p_daily jsonb
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  key_count integer;
  daily_count integer;
begin
  if p_provider is null or p_provider not in ('openai', 'claude', 'gemini')
    or p_status is null or p_status not in ('ready', 'partial', 'unavailable')
    or p_start is null or p_end is null or p_end - p_start not between 0 and 91
    or p_synced_at is null or not isfinite(p_synced_at)
    or p_end >= (p_synced_at at time zone 'UTC')::date
    or p_synced_at > now() + interval '1 hour'
    or jsonb_typeof(p_keys) is distinct from 'array'
    or jsonb_typeof(p_daily) is distinct from 'array' then
    raise exception 'Invalid API usage batch';
  end if;
  if (p_status = 'unavailable' and (p_keys <> '[]'::jsonb or p_daily <> '[]'::jsonb))
    or (p_status = 'partial' and p_daily = '[]'::jsonb)
    or (p_status = 'ready' and exists (
      select 1 from jsonb_to_recordset(p_keys) as k(last4 text, team text, active boolean)
      where k.last4 is null or k.team is null or k.active is null
    ))
    or (p_status = 'ready' and exists (
      select 1 from jsonb_to_recordset(p_daily) as d(cost_usd numeric, requests bigint, input_tokens bigint, output_tokens bigint)
      where d.cost_usd is null or d.requests is null or d.input_tokens is null or d.output_tokens is null
    )) then
    raise exception 'API usage status does not match the batch';
  end if;

  -- ready는 기간을 통째로 바꾸므로, 날짜가 빠진 묶음은 기존 행을 지우게 됩니다.
  if p_status = 'ready' and (
    select count(distinct d.day) from jsonb_to_recordset(p_daily) as d(day date)
    where d.day between p_start and p_end
  ) <> p_end - p_start + 1 then
    raise exception 'A ready batch needs rows for every day in the period';
  end if;

  perform pg_advisory_xact_lock(hashtext('public.replace_api_usage'), hashtext(p_provider));

  if p_status <> 'unavailable' then
    if exists (
      select 1 from public.api_usage_coverage c
      where c.provider = p_provider and c.day between p_start and p_end and c.synced_at > p_synced_at
    ) then
      raise exception 'API usage period already has a newer collection';
    end if;
    if exists (
      select 1 from jsonb_to_recordset(p_daily) as d(day date)
      where d.day is null or d.day not between p_start and p_end
    ) then
      raise exception 'API usage row outside requested period';
    end if;

    insert into public.api_usage_keys as existing (provider, id, last4, label, team, active, observed_at)
    select p_provider, k.id, k.last4, k.label, k.team, k.active, p_synced_at
    from jsonb_to_recordset(p_keys) as k(id text, last4 text, label text, team text, active boolean)
    on conflict (provider, id) do update
    -- 이번에 확인하지 못한 값(null)은 알고 있던 값을 지우지 않습니다.
    set last4 = coalesce(excluded.last4, existing.last4), label = coalesce(excluded.label, existing.label),
      team = coalesce(excluded.team, existing.team), active = coalesce(excluded.active, existing.active),
      observed_at = excluded.observed_at
    where existing.observed_at <= excluded.observed_at;
    get diagnostics key_count = row_count;

    if p_status = 'ready' then
      delete from public.api_usage_daily d where d.provider = p_provider and d.day between p_start and p_end;
    end if;
    insert into public.api_usage_daily as existing (provider, day, key_id, cost_usd, requests, input_tokens, output_tokens)
    select p_provider, d.day, d.key_id, d.cost_usd, d.requests, d.input_tokens, d.output_tokens
    from jsonb_to_recordset(p_daily) as d(day date, key_id text, cost_usd numeric, requests bigint,
      input_tokens bigint, output_tokens bigint)
    on conflict (provider, day, key_id) do update
    set cost_usd = coalesce(excluded.cost_usd, existing.cost_usd),
      requests = coalesce(excluded.requests, existing.requests),
      input_tokens = coalesce(excluded.input_tokens, existing.input_tokens),
      output_tokens = coalesce(excluded.output_tokens, existing.output_tokens);
    get diagnostics daily_count = row_count;

    insert into public.api_usage_coverage (provider, day, synced_at)
    select p_provider, p_start + offset_days, p_synced_at
    from generate_series(0, p_end - p_start) as days(offset_days)
    where p_status = 'ready' or exists (
      select 1 from jsonb_to_recordset(p_daily) as d(day date) where d.day = p_start + offset_days
    )
    on conflict (provider, day) do update set synced_at = excluded.synced_at;
  end if;

  insert into public.api_usage_syncs as existing (provider, synced_at, status, note)
  values (p_provider, p_synced_at, p_status, coalesce(p_note, ''))
  on conflict (provider) do update set synced_at = excluded.synced_at, status = excluded.status, note = excluded.note
  where existing.synced_at <= excluded.synced_at;

  return jsonb_build_object('provider', p_provider, 'status', p_status,
    'keys', coalesce(key_count, 0), 'days', coalesce(daily_count, 0));
end;
$$;

revoke all on function public.replace_api_usage(text, date, date, timestamptz, text, text, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.replace_api_usage(text, date, date, timestamptz, text, text, jsonb, jsonb) to postgres;

commit;
