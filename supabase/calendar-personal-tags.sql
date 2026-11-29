-- Calendar: Personal categories. Each Personal event keeps which of the three categories it is in
-- ('t1', 't2', 't3'; names and colours live in calendar_settings.config.personalTags).
-- Paper events keep ''. Events saved before this ran read as 't1'.
-- Until this runs, the site keeps working and simply saves events without a category.
begin;
alter table public.calendar_events
  add column if not exists tag text not null default ''
  check (tag in ('', 't1', 't2', 't3'));
commit;
-- Let the API see the new column right away.
notify pgrst, 'reload schema';
