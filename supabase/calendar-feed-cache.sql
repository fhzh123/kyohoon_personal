-- Calendar: the last Outlook events of each feed, so a new server instance can show them at once
-- (server/calendar/feed-copies.mjs). One row per feed ('work', 'paper', 'personal').
-- `body` is encrypted by the server with PAPER_ENCRYPTION_KEY and holds only what the calendar
-- draws (id, calendar, title, start, end, all-day); never places, notes, attendees or meeting links.
-- `source` is an HMAC of the feed address: a copy is used only while the address is the same.
-- Owner-only, like calendar_events. Run after calendar.sql. Until this runs, the site works as
-- before (the first answer of a new instance simply waits for Outlook's next fetch).
begin;

create table if not exists public.calendar_feed_cache (
  id text primary key check (id in ('work', 'paper', 'personal')),
  source text not null check (char_length(source) between 16 and 128),
  body jsonb not null check (jsonb_typeof(body) = 'object' and pg_column_size(body) <= 6000000),
  fetched_at timestamptz not null,
  updated_at timestamptz not null default now()
);

alter table public.calendar_feed_cache enable row level security;
revoke all on public.calendar_feed_cache from anon, authenticated;
grant select, insert, update on public.calendar_feed_cache to authenticated;
grant all on public.calendar_feed_cache to service_role;

drop policy if exists calendar_feed_cache_owner_only on public.calendar_feed_cache;
create policy calendar_feed_cache_owner_only on public.calendar_feed_cache
for all to authenticated
using ((select public.is_site_owner()))
with check ((select public.is_site_owner()));

-- Saves a copy only when it is newer than the one kept, so two instances cannot put an older
-- fetch back. Runs with the caller's rights: the policy above still decides who may write.
create or replace function public.calendar_feed_cache_put(
  p_id text,
  p_source text,
  p_body jsonb,
  p_fetched_at timestamptz
) returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.calendar_feed_cache as c (id, source, body, fetched_at, updated_at)
  values (p_id, p_source, p_body, p_fetched_at, now())
  on conflict (id) do update
    set source = excluded.source,
        body = excluded.body,
        fetched_at = excluded.fetched_at,
        updated_at = now()
    where c.fetched_at < excluded.fetched_at;
$$;

revoke all on function public.calendar_feed_cache_put(text, text, jsonb, timestamptz) from public, anon;
grant execute on function public.calendar_feed_cache_put(text, text, jsonb, timestamptz) to authenticated;

commit;
-- Let the API see the new table right away.
notify pgrst, 'reload schema';
