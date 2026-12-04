-- 마크다운 에디터에 붙여넣거나 끌어다 놓은 이미지. markdown.sql 다음에 한 번 실행합니다.
-- 비공개 버킷 markdown-images에 문서마다 폴더 하나를 두고(<문서 ID>/<날짜>-<무작위>.<확장자>) 저장합니다.
-- 공개 주소는 없습니다. 사이트 서버가 주인인지 확인한 뒤 5분짜리 비공개 주소로만 보여 줍니다.
-- 읽기와 쓰기 규칙은 markdown_documents 표와 같습니다(활성 멤버 읽기, 편집자 쓰기).
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('markdown-images','markdown-images',false,10000000,array['image/png','image/jpeg','image/gif','image/webp'])
 on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists markdown_images_member_read on storage.objects;
create policy markdown_images_member_read on storage.objects for select to authenticated
 using(bucket_id='markdown-images'
 and exists(select 1 from public.workspace_members m where m.user_id=(select auth.uid()) and m.active));

-- 새 이미지는 실제로 있는 문서의 폴더에만 올릴 수 있습니다.
drop policy if exists markdown_images_editor_insert on storage.objects;
create policy markdown_images_editor_insert on storage.objects for insert to authenticated
 with check(bucket_id='markdown-images'
 and exists(select 1 from public.workspace_members m where m.user_id=(select auth.uid()) and m.active and m.role='editor')
 and exists(select 1 from public.markdown_documents d where d.id::text=(storage.foldername(name))[1]));

drop policy if exists markdown_images_editor_delete on storage.objects;
create policy markdown_images_editor_delete on storage.objects for delete to authenticated
 using(bucket_id='markdown-images'
 and exists(select 1 from public.workspace_members m where m.user_id=(select auth.uid()) and m.active and m.role='editor'));
