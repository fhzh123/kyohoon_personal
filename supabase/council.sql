-- 노사협의회 설문: 구글 폼 응답, 응답별 검토 기록, 새 응답 알림을 받을 기기.
-- 원문 응답은 민감하므로 사이트 주인(is_site_owner)만 읽고 고칠 수 있습니다.
-- 구글 시트의 Apps Script가 사이트(/api/council/webhook)로 응답을 보내면, 사이트는 anon 키로
-- council_ingest를 부릅니다. 이 함수는 비밀값을 확인한 뒤에만 저장합니다.
-- Run after calendar.sql (it adds public.is_site_owner()).
begin;

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.council_responses (
  id text primary key check (length(id) between 8 and 80),
  submitted_at timestamptz,
  email text not null default '',
  answers jsonb not null check (jsonb_typeof(answers) = 'object'),
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- opinion_id는 "응답 id:문항:순번"입니다. 주제를 직접 고친 값, 인터뷰 상태, 비고를 담습니다.
create table if not exists public.council_reviews (
  opinion_id text primary key check (length(opinion_id) between 8 and 120),
  topic text check (topic is null or topic in ('vision','people','work','food','welfare','office','council','other')),
  interview text check (interview is null or interview in ('candidate','need','none','done')),
  note text not null default '' check (length(note) <= 2000),
  updated_at timestamptz not null default now()
);

create table if not exists public.council_push_subscriptions (
  endpoint text primary key check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) <= 200),
  auth text not null check (length(auth) <= 100),
  label text not null default '' check (length(label) <= 120),
  created_at timestamptz not null default now()
);

-- 웹훅 비밀값의 해시 하나만 둡니다. 비밀값 자체는 Apps Script와 이 SQL을 실행한 사람만 압니다.
create table if not exists public.council_settings (
  id text primary key default 'default' check (id = 'default'),
  webhook_secret_hash text not null
);

alter table public.council_responses enable row level security;
alter table public.council_reviews enable row level security;
alter table public.council_push_subscriptions enable row level security;
alter table public.council_settings enable row level security;

drop policy if exists council_responses_owner on public.council_responses;
create policy council_responses_owner on public.council_responses
for select to authenticated using ((select public.is_site_owner()));

drop policy if exists council_reviews_owner on public.council_reviews;
create policy council_reviews_owner on public.council_reviews
for all to authenticated
using ((select public.is_site_owner()))
with check ((select public.is_site_owner()));

drop policy if exists council_push_owner on public.council_push_subscriptions;
create policy council_push_owner on public.council_push_subscriptions
for all to authenticated
using ((select public.is_site_owner()))
with check ((select public.is_site_owner()));
-- council_settings has no policy: nobody reads it through the API.

revoke all on public.council_responses, public.council_reviews, public.council_push_subscriptions, public.council_settings from anon;
grant select on public.council_responses to authenticated;
grant select, insert, update, delete on public.council_reviews, public.council_push_subscriptions to authenticated;

-- Apps Script가 보낸 응답을 넣거나 고칩니다. 비밀값이 맞을 때만 동작하고,
-- 새로 들어온 응답 수와 알림을 보낼 기기 목록을 돌려줍니다.
create or replace function public.council_ingest(p_secret text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  expected text;
  inserted integer := 0;
  item jsonb;
  is_new boolean;
begin
  select webhook_secret_hash into expected from public.council_settings where id = 'default';
  if expected is null or p_secret is null or length(p_secret) < 24
     or encode(extensions.digest(p_secret, 'sha256'), 'hex') <> expected then
    raise exception 'invalid secret' using errcode = '28000';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'invalid rows' using errcode = '22023';
  end if;
  for item in select * from jsonb_array_elements(p_rows) loop
    insert into public.council_responses as r (id, submitted_at, email, answers)
    values (item->>'id', (item->>'submittedAt')::timestamptz, coalesce(item->>'email', ''), item->'values')
    on conflict (id) do update set answers = excluded.answers, email = excluded.email,
      submitted_at = excluded.submitted_at, updated_at = now()
    returning (xmax = 0) into is_new;
    if is_new then inserted := inserted + 1; end if;
  end loop;
  return jsonb_build_object(
    'inserted', inserted,
    'total', (select count(*) from public.council_responses),
    'subscriptions', coalesce((select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'keys', jsonb_build_object('p256dh', p256dh, 'auth', auth)))
      from public.council_push_subscriptions), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.council_ingest(text, jsonb) from public;
grant execute on function public.council_ingest(text, jsonb) to anon, authenticated;

-- 만료된 알림 구독을 지웁니다 (푸시 서버가 404나 410을 돌려준 주소).
create or replace function public.council_forget_subscription(p_secret text, p_endpoint text)
returns void language plpgsql security definer set search_path = ''
as $$
declare expected text;
begin
  select webhook_secret_hash into expected from public.council_settings where id = 'default';
  if expected is null or encode(extensions.digest(coalesce(p_secret, ''), 'sha256'), 'hex') <> expected then
    raise exception 'invalid secret' using errcode = '28000';
  end if;
  delete from public.council_push_subscriptions where endpoint = p_endpoint;
end;
$$;
revoke all on function public.council_forget_subscription(text, text) from public;
grant execute on function public.council_forget_subscription(text, text) to anon, authenticated;

commit;

-- 비밀값 정하기 (한 번만, SQL Editor에서). 아래 '여기에-긴-비밀값'을 바꾼 뒤 실행하고,
-- 같은 값을 Apps Script의 COUNCIL_SECRET에 넣습니다. 24자 이상이어야 합니다.
-- insert into public.council_settings (id, webhook_secret_hash)
-- values ('default', encode(extensions.digest('여기에-긴-비밀값', 'sha256'), 'hex'))
-- on conflict (id) do update set webhook_secret_hash = excluded.webhook_secret_hash;
