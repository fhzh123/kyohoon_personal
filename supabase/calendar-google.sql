-- Calendar: the Google Calendar connection (server/calendar/google.mjs).
-- One row: the owner's Google refresh token, encrypted by the server with PAPER_ENCRYPTION_KEY,
-- the Google account, the id of the "kyohoon.app" calendar the site writes to, what to send and
-- which Google calendars to read, and how the last sync went. Owner-only, like calendar_events.
-- Run after calendar.sql. Until this runs, the site works as before and Settings says to run it.
begin;

create table if not exists public.calendar_google (
  id text primary key default 'site' check (id = 'site'),
  token jsonb not null check (jsonb_typeof(token) = 'object'),
  account text not null default '' check (char_length(account) <= 320),
  calendar_id text not null check (char_length(calendar_id) between 1 and 400),
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object'),
  status jsonb,
  revision uuid not null,
  updated_at timestamptz not null default now()
);

alter table public.calendar_google enable row level security;
revoke all on public.calendar_google from anon, authenticated;
grant select, insert, update, delete on public.calendar_google to authenticated;
grant all on public.calendar_google to service_role;

drop policy if exists calendar_google_owner_only on public.calendar_google;
create policy calendar_google_owner_only on public.calendar_google
for all to authenticated
using ((select public.is_site_owner()))
with check ((select public.is_site_owner()));

commit;
-- Let the API see the new table right away.
notify pgrst, 'reload schema';
