-- Storage usage for the settings page (Owner only).
-- One read-only function that returns the database size, the size of every public table and
-- the bytes and object count of every Storage bucket. It runs as its owner (security definer)
-- because pg_total_relation_size and storage.objects are not readable by ordinary members, so
-- it checks the caller itself first: only the active site owner gets an answer.
-- Safe to apply before or after the matching server code is deployed; nothing else calls it.
-- Run after selectstar-access.sql (it adds workspace_members.is_owner).
begin;

create or replace function public.site_storage_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.workspace_members
    where user_id = (select auth.uid()) and active and role = 'editor' and is_owner
  ) then
    raise exception 'site owner only' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'database_bytes', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'tables', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', c.relname,
        'bytes', pg_catalog.pg_total_relation_size(c.oid),
        'rows', greatest(c.reltuples, 0)::bigint
      ) order by c.relname)
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
    ), '[]'::jsonb),
    'buckets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id,
        'public', b.public,
        'bytes', coalesce(o.bytes, 0),
        'objects', coalesce(o.objects, 0)
      ) order by b.id)
      from storage.buckets b
      left join (
        select bucket_id,
               sum(coalesce((metadata->>'size')::bigint, 0)) as bytes,
               count(*) as objects
        from storage.objects
        group by bucket_id
      ) o on o.bucket_id = b.id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.site_storage_usage() from public, anon;
grant execute on function public.site_storage_usage() to authenticated;

commit;
