-- Ledger (Personal › 가계부): the owner's household book. Run after calendar.sql
-- (it adds public.is_site_owner()).
-- ledger_book          one row: accounts, categories, budgets, bills, goals, prices, rules, settings
--                      (book jsonb). `revision` is the revision of the whole ledger: it changes
--                      when the book or any transaction changes.
-- ledger_transactions  one row per transaction. `data` is the whole transaction as the API sends it;
--                      date, kind and the accounts are copied out for indexes.
-- ledger_restore()     replaces the book and every transaction in one database transaction.
-- Until this runs, the ledger page says the store is not ready.
begin;

create table if not exists public.ledger_book (
  id text primary key default 'site' check (id = 'site'),
  book jsonb not null check (jsonb_typeof(book) = 'object' and pg_column_size(book) <= 1048576),
  revision uuid not null,
  updated_at timestamptz not null default now()
);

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
grant select, insert, update on public.ledger_book to authenticated;
grant select, insert, update, delete on public.ledger_transactions to authenticated;
grant all on public.ledger_book, public.ledger_transactions to service_role;

drop policy if exists ledger_book_owner_only on public.ledger_book;
create policy ledger_book_owner_only on public.ledger_book
for all to authenticated
using ((select public.is_site_owner()))
with check ((select public.is_site_owner()));

drop policy if exists ledger_transactions_owner_only on public.ledger_transactions;
create policy ledger_transactions_owner_only on public.ledger_transactions
for all to authenticated
using ((select public.is_site_owner()))
with check ((select public.is_site_owner()));

-- Replaces the whole ledger with a checked backup. The server validates the backup first; this
-- only checks the owner and the revision, then swaps everything at once. Returns the new revision,
-- or null when someone else changed the ledger since `expected` (the server answers 409).
create or replace function public.ledger_restore(
  p_book jsonb,
  p_transactions jsonb,
  p_expected uuid,
  p_revision uuid
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  current_revision uuid;
begin
  if not (select public.is_site_owner()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(p_book) <> 'object' or jsonb_typeof(p_transactions) <> 'array' then
    raise exception 'invalid backup' using errcode = '22023';
  end if;
  select revision into current_revision from public.ledger_book where id = 'site' for update;
  if current_revision is distinct from p_expected then
    return null;
  end if;
  delete from public.ledger_transactions where true;
  insert into public.ledger_transactions
    (id, date, kind, account_id, to_account_id, amount, data, created_at, updated_at)
  select
    (t->>'id')::uuid,
    (t->>'date')::date,
    t->>'kind',
    t->>'accountId',
    nullif(t->>'toAccountId', ''),
    (t->>'amount')::bigint,
    t,
    now(),
    now()
  from jsonb_array_elements(p_transactions) as t;
  insert into public.ledger_book (id, book, revision, updated_at)
  values ('site', p_book, p_revision, now())
  on conflict (id) do update set book = excluded.book, revision = excluded.revision,
    updated_at = excluded.updated_at;
  return p_revision;
end;
$$;
revoke all on function public.ledger_restore(jsonb, jsonb, uuid, uuid) from public, anon;
grant execute on function public.ledger_restore(jsonb, jsonb, uuid, uuid) to authenticated, service_role;

commit;
notify pgrst, 'reload schema';
