-- Paper > 논문 아카이브. 논문 한 편이 한 행이고, 대표 그림은 비공개 버킷 paper-figures에 둡니다.
-- 그림은 사이트 서버가 로그인을 확인한 뒤 내보냅니다. paper.sql 다음에 실행합니다.
create table if not exists public.paper_library (
 id uuid primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 data jsonb not null default '{}'::jsonb,
 revision uuid not null,
 updated_at timestamptz not null default now()
);
create index if not exists paper_library_owner_updated on public.paper_library(user_id,updated_at desc);
alter table public.paper_library enable row level security;
revoke all on public.paper_library from anon;
grant select,insert,update,delete on public.paper_library to authenticated;

drop policy if exists paper_library_owner_read on public.paper_library;
create policy paper_library_owner_read on public.paper_library for select to authenticated
 using ((select auth.uid())=user_id and exists(select 1 from public.workspace_members m where m.user_id=(select auth.uid()) and m.active));
drop policy if exists paper_library_owner_write on public.paper_library;
create policy paper_library_owner_write on public.paper_library for all to authenticated
 using ((select auth.uid())=user_id and exists(select 1 from public.workspace_members m where m.user_id=(select auth.uid()) and m.active and m.role='editor'))
 with check ((select auth.uid())=user_id and exists(select 1 from public.workspace_members m where m.user_id=(select auth.uid()) and m.active and m.role='editor'));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('paper-figures','paper-figures',false,5000000,array['image/webp','image/png','image/jpeg'])
 on conflict(id) do nothing;

drop policy if exists paper_figures_owner_read on storage.objects;
create policy paper_figures_owner_read on storage.objects for select to authenticated
 using(bucket_id='paper-figures' and (storage.foldername(name))[1]=(select auth.uid())::text
 and exists(select 1 from public.workspace_members m where m.user_id=(select auth.uid()) and m.active));
drop policy if exists paper_figures_owner_insert on storage.objects;
create policy paper_figures_owner_insert on storage.objects for insert to authenticated
 with check(bucket_id='paper-figures' and (storage.foldername(name))[1]=(select auth.uid())::text
 and exists(select 1 from public.workspace_members m where m.user_id=(select auth.uid()) and m.active and m.role='editor'));
drop policy if exists paper_figures_owner_delete on storage.objects;
create policy paper_figures_owner_delete on storage.objects for delete to authenticated
 using(bucket_id='paper-figures' and (storage.foldername(name))[1]=(select auth.uid())::text
 and exists(select 1 from public.workspace_members m where m.user_id=(select auth.uid()) and m.active and m.role='editor'));
