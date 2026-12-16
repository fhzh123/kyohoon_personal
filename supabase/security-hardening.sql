-- 화면(서버)에서 이미 막는 것을 데이터베이스에서도 똑같이 막습니다.
-- ledger.sql, card-ledger.sql, markdown-images.sql, selectstar-access.sql 다음에 프로젝트 주인으로
-- 한 번 실행합니다. 여러 번 실행해도 됩니다.
begin;

-- 품의 사용내역: 읽기는 Selectstar, Editor, Owner (policy.mjs canViewExpenses), 쓰기는 Owner만 (canEditWork).
drop policy if exists ledger_members_read on public.card_ledger_months;
create policy ledger_members_read on public.card_ledger_months for select to authenticated
 using (exists (select 1 from public.workspace_members m where m.user_id = (select auth.uid())
   and m.active and m.role in ('editor', 'selectstar_reader')));
drop policy if exists ledger_settings_members_read on public.card_ledger_settings;
create policy ledger_settings_members_read on public.card_ledger_settings for select to authenticated
 using (exists (select 1 from public.workspace_members m where m.user_id = (select auth.uid())
   and m.active and m.role in ('editor', 'selectstar_reader')));
drop policy if exists ledger_editors_insert on public.card_ledger_months;
create policy ledger_editors_insert on public.card_ledger_months for insert to authenticated
 with check ((select public.is_site_owner()));
drop policy if exists ledger_editors_update on public.card_ledger_months;
create policy ledger_editors_update on public.card_ledger_months for update to authenticated
 using ((select public.is_site_owner())) with check ((select public.is_site_owner()));
drop policy if exists ledger_settings_editors_insert on public.card_ledger_settings;
create policy ledger_settings_editors_insert on public.card_ledger_settings for insert to authenticated
 with check ((select public.is_site_owner()));
drop policy if exists ledger_settings_editors_update on public.card_ledger_settings;
create policy ledger_settings_editors_update on public.card_ledger_settings for update to authenticated
 using ((select public.is_site_owner())) with check ((select public.is_site_owner()));

-- 마크다운 이미지: 문서와 같이 Owner만.
drop policy if exists markdown_images_member_read on storage.objects;
create policy markdown_images_member_read on storage.objects for select to authenticated
 using (bucket_id = 'markdown-images' and (select public.is_site_owner()));
drop policy if exists markdown_images_editor_insert on storage.objects;
create policy markdown_images_editor_insert on storage.objects for insert to authenticated
 with check (bucket_id = 'markdown-images' and (select public.is_site_owner())
   and exists (select 1 from public.markdown_documents d where d.id::text = (storage.foldername(name))[1]));
drop policy if exists markdown_images_editor_delete on storage.objects;
create policy markdown_images_editor_delete on storage.objects for delete to authenticated
 using (bucket_id = 'markdown-images' and (select public.is_site_owner()));

-- 연구 로드맵과 첨부: 고치는 것은 Owner만. 읽기 규칙은 그대로입니다.
drop policy if exists research_editors_update on public.workspaces;
create policy research_editors_update on public.workspaces for update to authenticated
 using (id = 'research' and (select public.is_site_owner()))
 with check (id = 'research' and (select public.is_site_owner()));
drop policy if exists research_files_editors_insert on storage.objects;
create policy research_files_editors_insert on storage.objects for insert to authenticated
 with check (bucket_id = 'work-attachments' and (storage.foldername(name))[1] = 'research'
   and (select public.is_site_owner()));
drop policy if exists research_files_editors_update on storage.objects;
create policy research_files_editors_update on storage.objects for update to authenticated
 using (bucket_id = 'work-attachments' and (storage.foldername(name))[1] = 'research'
   and (select public.is_site_owner()))
 with check (bucket_id = 'work-attachments' and (storage.foldername(name))[1] = 'research'
   and (select public.is_site_owner()));
drop policy if exists research_files_editors_delete on storage.objects;
create policy research_files_editors_delete on storage.objects for delete to authenticated
 using (bucket_id = 'work-attachments' and (storage.foldername(name))[1] = 'research'
   and (select public.is_site_owner()));

commit;
