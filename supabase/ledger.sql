-- Ledger (Personal › 가계부): the owner's household book. Run after calendar.sql
-- (it adds public.is_site_owner()).
-- ledger_book          one row: accounts, categories, budgets, bills, goals, prices, rules, settings
--                      (book jsonb, null until the first save). `revision` is the revision of the
--                      whole ledger: it changes in the same database transaction as any change to
--                      the book or to a transaction.
-- ledger_transactions  one row per transaction. `data` is the whole transaction as the API sends it;
--                      the other columns are copied from it by the write functions, for indexes.
-- The signed-in owner may only read the tables. Every write goes through the functions below:
-- each one checks the owner, locks the ledger row, changes the data, checks that transactions
-- point at accounts and categories in the book and gives the ledger a new revision, all at once.
--   ledger_save_book(book, expected, moves)  replaces the book (and moves merged transactions)
--   ledger_write(insert, update, delete)      adds, changes and removes transactions
--   ledger_restore(book, transactions, expected)  replaces everything with a backup
-- Until this runs, the ledger page says the store is not ready.
begin;

create table if not exists public.ledger_book (
  id text primary key default 'site' check (id = 'site'),
  book jsonb check (book is null or (jsonb_typeof(book) = 'object' and pg_column_size(book) <= 1048576)),
  revision uuid,
  updated_at timestamptz not null default now()
);
alter table public.ledger_book alter column book drop not null;
alter table public.ledger_book alter column revision drop not null;
-- The row exists from the start, so the very first write can lock it too.
insert into public.ledger_book (id, book, revision) values ('site', null, null)
on conflict (id) do nothing;

create table if not exists public.ledger_transactions (
  id uuid primary key,
  date date not null,
  kind text not null check (kind in ('expense', 'income', 'transfer', 'trade', 'valuation')),
  account_id text not null check (char_length(account_id) between 1 and 64),
  to_account_id text check (to_account_id is null or char_length(to_account_id) between 1 and 64),
  amount bigint not null check (amount between 0 and 1000000000000),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 65536),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ledger_transactions_date_idx on public.ledger_transactions (date, id);
create index if not exists ledger_transactions_account_idx
  on public.ledger_transactions (account_id, date);
create index if not exists ledger_transactions_to_account_idx
  on public.ledger_transactions (to_account_id, date) where to_account_id is not null;
-- One balance adjustment per account and day.
create unique index if not exists ledger_transactions_valuation_once
  on public.ledger_transactions (account_id, date) where kind = 'valuation';

alter table public.ledger_book enable row level security;
alter table public.ledger_transactions enable row level security;
revoke all on public.ledger_book, public.ledger_transactions from anon, authenticated;
grant select on public.ledger_book, public.ledger_transactions to authenticated;
grant all on public.ledger_book, public.ledger_transactions to service_role;

drop policy if exists ledger_book_owner_only on public.ledger_book;
create policy ledger_book_owner_only on public.ledger_book
for select to authenticated
using ((select public.is_site_owner()));

drop policy if exists ledger_transactions_owner_only on public.ledger_transactions;
create policy ledger_transactions_owner_only on public.ledger_transactions
for select to authenticated
using ((select public.is_site_owner()));

-- Checks the owner, makes sure the ledger row exists and locks it until the transaction ends.
create or replace function public.ledger_lock()
returns public.ledger_book language plpgsql security definer set search_path = ''
as $$
declare
  current_row public.ledger_book;
begin
  if not (select public.is_site_owner()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into public.ledger_book (id, book, revision) values ('site', null, null)
  on conflict (id) do nothing;
  select * into current_row from public.ledger_book where id = 'site' for update;
  return current_row;
end;
$$;

-- Fails when a transaction (all of them, or only `p_ids`) points at an account or a category that
-- the book does not have.
create or replace function public.ledger_check_refs(p_book jsonb, p_ids uuid[] default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  account_ids text[] := array(
    select a->>'id' from jsonb_array_elements(coalesce(p_book->'accounts', '[]'::jsonb)) a
  );
  category_ids text[] := array(
    select c->>'id' from jsonb_array_elements(coalesce(p_book->'categories', '[]'::jsonb)) c
  );
begin
  if exists (
    select 1 from public.ledger_transactions t
    where (p_ids is null or t.id = any(p_ids))
      and (
        not (t.account_id = any(account_ids))
        or (t.to_account_id is not null and not (t.to_account_id = any(account_ids)))
        or (nullif(t.data->>'categoryId', '') is not null
            and not ((t.data->>'categoryId') = any(category_ids)))
        or exists (
          select 1 from jsonb_array_elements(coalesce(t.data->'splits', '[]'::jsonb)) s
          where nullif(s->>'categoryId', '') is not null
            and not ((s->>'categoryId') = any(category_ids))
        )
      )
  ) then
    raise exception 'ledger reference: a transaction points at a missing account or category'
      using errcode = '23503';
  end if;
end;
$$;

-- Fails unless the book has every part with the right type, the way the server writes it (an
-- empty or partial book would wipe the ledger), and every bill payment that names a transaction
-- names one that exists.
create or replace function public.ledger_check_book(p_book jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if jsonb_typeof(p_book) is distinct from 'object'
     or (p_book->>'version') is distinct from '1'
     or jsonb_typeof(p_book->'accounts') is distinct from 'array'
     or jsonb_typeof(p_book->'categories') is distinct from 'array'
     or jsonb_typeof(p_book->'bills') is distinct from 'array'
     or jsonb_typeof(p_book->'goals') is distinct from 'array'
     or jsonb_typeof(p_book->'rules') is distinct from 'array'
     or jsonb_typeof(p_book->'budgets') is distinct from 'object'
     or jsonb_typeof(p_book->'prices') is distinct from 'object'
     or jsonb_typeof(p_book->'settings') is distinct from 'object' then
    raise exception 'invalid book' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_book->'bills') b,
         jsonb_each(case when jsonb_typeof(b->'payments') = 'object' then b->'payments' else '{}'::jsonb end) p
    where nullif(p.value->>'transactionId', '') is not null
      and not exists (
        select 1 from public.ledger_transactions t where t.id::text = lower(p.value->>'transactionId')
      )
  ) then
    raise exception 'ledger reference: a bill payment points at a missing transaction'
      using errcode = '23503';
  end if;
end;
$$;

-- Replaces the book when `p_expected` is still the ledger's revision. `p_moves` are transactions
-- (whole objects) that a merge moved to another account or category; they change in the same
-- transaction. Returns the new revision, or null when someone else changed the ledger.
create or replace function public.ledger_save_book(p_book jsonb, p_expected uuid, p_moves jsonb default '[]')
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  current_row public.ledger_book := public.ledger_lock();
  next_revision uuid := gen_random_uuid();
begin
  -- `is distinct from`, not `<>`: a SQL NULL argument must be refused, not slip through.
  if jsonb_typeof(p_book) is distinct from 'object'
     or jsonb_typeof(p_moves) is distinct from 'array' then
    raise exception 'invalid book' using errcode = '22023';
  end if;
  if current_row.revision is distinct from p_expected then
    return null;
  end if;
  update public.ledger_transactions t
  set date = (m->>'date')::date,
      kind = m->>'kind',
      account_id = m->>'accountId',
      to_account_id = nullif(m->>'toAccountId', ''),
      amount = (m->>'amount')::bigint,
      data = m || jsonb_build_object('seq', t.data->'seq'),
      updated_at = now()
  from jsonb_array_elements(coalesce(p_moves, '[]'::jsonb)) m
  where t.id = (m->>'id')::uuid;
  update public.ledger_book
  set book = p_book, revision = next_revision, updated_at = now()
  where id = 'site';
  perform public.ledger_check_refs(p_book);
  perform public.ledger_check_book(p_book);
  return next_revision;
end;
$$;

-- Adds (`p_insert`, ids that exist already are skipped), changes (`p_update`, by id) and removes
-- (`p_delete`) transactions. Returns {revision, inserted: [ids], updated, deleted}.
create or replace function public.ledger_write(
  p_insert jsonb default '[]',
  p_update jsonb default '[]',
  p_delete uuid[] default '{}'
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  current_row public.ledger_book := public.ledger_lock();
  inserted uuid[];
  seqs jsonb;
  -- Same-day order (trade FIFO): numbered here, under the ledger lock, after the largest so far.
  -- A seq sent by the caller is not used.
  last_seq bigint := coalesce(
    (select max((data->>'seq')::bigint) from public.ledger_transactions
     where jsonb_typeof(data->'seq') = 'number'), 0);
  updated uuid[];
  deleted_ids text[];
  deleted_count integer;
  next_revision uuid := current_row.revision;
begin
  if jsonb_typeof(p_insert) is distinct from 'array'
     or jsonb_typeof(p_update) is distinct from 'array'
     or p_delete is null then
    raise exception 'invalid transactions' using errcode = '22023';
  end if;
  with rows as (
    insert into public.ledger_transactions
      (id, date, kind, account_id, to_account_id, amount, data, created_at, updated_at)
    select (t->>'id')::uuid, (t->>'date')::date, t->>'kind', t->>'accountId',
           nullif(t->>'toAccountId', ''), (t->>'amount')::bigint,
           t || jsonb_build_object('seq', last_seq + n), now(), now()
    from jsonb_array_elements(coalesce(p_insert, '[]'::jsonb)) with ordinality as x(t, n)
    on conflict (id) do nothing
    returning id, data->'seq' as seq
  )
  select coalesce(array_agg(id), '{}'), coalesce(jsonb_object_agg(id::text, seq), '{}'::jsonb)
  into inserted, seqs from rows;
  with rows as (
    update public.ledger_transactions t
    set date = (u->>'date')::date,
        kind = u->>'kind',
        account_id = u->>'accountId',
        to_account_id = nullif(u->>'toAccountId', ''),
        amount = (u->>'amount')::bigint,
        data = u || jsonb_build_object('seq', t.data->'seq'),
        updated_at = now()
    from jsonb_array_elements(coalesce(p_update, '[]'::jsonb)) u
    where t.id = (u->>'id')::uuid
    returning t.id
  )
  select coalesce(array_agg(id), '{}') into updated from rows;
  with rows as (
    delete from public.ledger_transactions where id = any(coalesce(p_delete, '{}')) returning id
  )
  select coalesce(array_agg(id::text), '{}') into deleted_ids from rows;
  deleted_count := cardinality(deleted_ids);
  -- A bill payment recorded with a deleted transaction keeps its status but loses the link,
  -- in this same transaction, so the book never names a transaction that is gone.
  if deleted_count > 0 and jsonb_typeof(current_row.book->'bills') = 'array' then
    update public.ledger_book
    set book = jsonb_set(book, '{bills}', (
      select coalesce(jsonb_agg(
        case when jsonb_typeof(b->'payments') = 'object' then jsonb_set(b, '{payments}', (
          select coalesce(jsonb_object_agg(k, case
            when lower(v->>'transactionId') = any(deleted_ids) then jsonb_set(v, '{transactionId}', 'null')
            else v end), '{}'::jsonb)
          from jsonb_each(b->'payments') as p(k, v)))
        else b end order by n), '[]'::jsonb)
      from jsonb_array_elements(book->'bills') with ordinality as x(b, n)))
    where id = 'site';
  end if;
  perform public.ledger_check_refs(coalesce(current_row.book, '{}'::jsonb), inserted || updated);
  if cardinality(inserted) + cardinality(updated) + deleted_count > 0 then
    next_revision := gen_random_uuid();
    update public.ledger_book set revision = next_revision, updated_at = now() where id = 'site';
  end if;
  return jsonb_build_object(
    'revision', next_revision,
    'inserted', to_jsonb(inserted),
    'seqs', seqs,
    'updated', cardinality(updated),
    'deleted', deleted_count
  );
end;
$$;

-- Replaces the whole ledger with a checked backup. The server validates the backup first; this
-- checks the owner, the revision and the references, then swaps everything at once. Returns the
-- new revision, or null when someone else changed the ledger since `p_expected` (the server answers 409).
drop function if exists public.ledger_restore(jsonb, jsonb, uuid, uuid);
create or replace function public.ledger_restore(p_book jsonb, p_transactions jsonb, p_expected uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  current_row public.ledger_book := public.ledger_lock();
  next_revision uuid := gen_random_uuid();
begin
  if jsonb_typeof(p_book) is distinct from 'object'
     or jsonb_typeof(p_transactions) is distinct from 'array' then
    raise exception 'invalid backup' using errcode = '22023';
  end if;
  if current_row.revision is distinct from p_expected then
    return null;
  end if;
  delete from public.ledger_transactions where true;
  insert into public.ledger_transactions
    (id, date, kind, account_id, to_account_id, amount, data, created_at, updated_at)
  -- seq is numbered again from 1, keeping the order the backup gives (by seq, then position).
  select (t->>'id')::uuid, (t->>'date')::date, t->>'kind', t->>'accountId',
         nullif(t->>'toAccountId', ''), (t->>'amount')::bigint,
         t || jsonb_build_object('seq', row_number() over (
           order by case when jsonb_typeof(t->'seq') = 'number' then (t->>'seq')::numeric end
             nulls last, n)),
         now(), now()
  from jsonb_array_elements(p_transactions) with ordinality as x(t, n);
  update public.ledger_book
  set book = p_book, revision = next_revision, updated_at = now()
  where id = 'site';
  perform public.ledger_check_refs(p_book);
  perform public.ledger_check_book(p_book);
  return next_revision;
end;
$$;

revoke all on function public.ledger_lock() from public, anon, authenticated;
revoke all on function public.ledger_check_refs(jsonb, uuid[]) from public, anon, authenticated;
revoke all on function public.ledger_check_book(jsonb) from public, anon, authenticated;
revoke all on function public.ledger_save_book(jsonb, uuid, jsonb) from public, anon;
revoke all on function public.ledger_write(jsonb, jsonb, uuid[]) from public, anon;
revoke all on function public.ledger_restore(jsonb, jsonb, uuid) from public, anon;
grant execute on function public.ledger_save_book(jsonb, uuid, jsonb) to authenticated, service_role;
grant execute on function public.ledger_write(jsonb, jsonb, uuid[]) to authenticated, service_role;
grant execute on function public.ledger_restore(jsonb, jsonb, uuid) to authenticated, service_role;

commit;
notify pgrst, 'reload schema';
