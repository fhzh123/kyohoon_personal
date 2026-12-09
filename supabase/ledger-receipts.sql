-- 가계부 거래에 붙이는 영수증(사진, PDF). ledger.sql 다음에 한 번 실행합니다.
-- 비공개 버킷 ledger-receipts에 달마다 폴더 하나를 두고(<yyyymm>/<yyyymmdd>-<무작위>.<확장자>) 저장합니다.
-- 공개 주소는 없습니다. 사이트 서버가 주인인지 확인한 뒤 5분짜리 비공개 주소로만 보여 줍니다.
-- 읽기, 올리기, 지우기 모두 가계부 표와 같이 사이트 주인(public.is_site_owner())만 할 수 있습니다.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('ledger-receipts','ledger-receipts',false,10000000,
  array['image/png','image/jpeg','image/gif','image/webp','application/pdf'])
 on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists ledger_receipts_owner_read on storage.objects;
create policy ledger_receipts_owner_read on storage.objects for select to authenticated
 using(bucket_id='ledger-receipts' and (select public.is_site_owner()));

drop policy if exists ledger_receipts_owner_insert on storage.objects;
create policy ledger_receipts_owner_insert on storage.objects for insert to authenticated
 with check(bucket_id='ledger-receipts' and (select public.is_site_owner()));

drop policy if exists ledger_receipts_owner_delete on storage.objects;
create policy ledger_receipts_owner_delete on storage.objects for delete to authenticated
 using(bucket_id='ledger-receipts' and (select public.is_site_owner()));
