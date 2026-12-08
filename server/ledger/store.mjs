// Where the ledger lives: Supabase (supabase/ledger.sql) for a signed-in owner, or
// private/ledger/state.json on the local dev server (access.mode === 'local', like Today).
// Both stores have the same methods. `revision` is the revision of the whole ledger: every change
// to the book or to a transaction gives it a new value (SPEC 8장 5번).
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fail, defaultBook} from './validate.mjs';

const PAGE = 1000;
const CHUNK = 500;
const ID_CHUNK = 150;

const chunks = (list, size) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

const toRow = tx => ({
  id: tx.id,
  date: tx.date,
  kind: tx.kind,
  account_id: tx.accountId,
  to_account_id: tx.toAccountId || null,
  amount: tx.amount,
  data: tx,
  updated_at: tx.updatedAt,
});

const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1);

// ---------------------------------------------------------------- Supabase
export function supabaseStore({authFetch, bearer, token}) {
  const call = async (p, options = {}) => {
    const response = await authFetch(p, {
      ...options,
      headers: {...bearer(token), ...options.headers},
    });
    if (response.status === 404 || response.status === 400) {
      const detail = await response
        .clone()
        .json()
        .catch(() => ({}));
      if (detail.code === 'PGRST205' || detail.code === '42P01' || detail.code === 'PGRST202')
        throw fail('가계부 저장소가 아직 준비되지 않았습니다.', 503, 'store_missing');
    }
    if (response.status === 409) {
      const detail = await response
        .clone()
        .json()
        .catch(() => ({}));
      throw fail(
        /valuation/.test(detail.message || '')
          ? '한 계좌에 같은 날짜의 잔액 조정은 하나만 둘 수 있습니다.'
          : '이미 저장된 내용입니다.',
        409,
        'conflict',
      );
    }
    if (!response.ok) throw fail('가계부 저장소에 연결하지 못했습니다.', 503);
    return response;
  };
  const json = {'Content-Type': 'application/json', Prefer: 'return=representation'};
  const minimal = {'Content-Type': 'application/json', Prefer: 'return=minimal'};

  async function bookRow() {
    return (
      (await (await call('/rest/v1/ledger_book?id=eq.site&select=book,revision')).json())[0] || null
    );
  }
  async function bump() {
    const revision = randomUUID();
    const stamp = new Date().toISOString();
    const rows = await (
      await call('/rest/v1/ledger_book?id=eq.site', {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify({revision, updated_at: stamp}),
      })
    ).json();
    if (rows.length) return revision;
    try {
      await call('/rest/v1/ledger_book', {
        method: 'POST',
        headers: minimal,
        body: JSON.stringify({id: 'site', book: defaultBook(), revision, updated_at: stamp}),
      });
      return revision;
    } catch (error) {
      if (error.code === 'conflict') return bump();
      throw error;
    }
  }
  async function getMany(ids) {
    const out = [];
    for (const part of chunks(ids, ID_CHUNK)) {
      const rows = await (
        await call(`/rest/v1/ledger_transactions?select=data&id=in.(${part.join(',')})`)
      ).json();
      out.push(...rows.map(r => r.data));
    }
    return out;
  }

  return {
    async load() {
      const row = await bookRow();
      const transactions = [];
      for (let offset = 0; ; offset += PAGE) {
        const rows = await (
          await call(
            `/rest/v1/ledger_transactions?select=data&order=date.asc,id.asc&limit=${PAGE}&offset=${offset}`,
          )
        ).json();
        transactions.push(...rows.map(r => r.data));
        if (rows.length < PAGE) break;
      }
      return {book: row?.book || defaultBook(), revision: row?.revision || null, transactions};
    },
    async revision() {
      return (await bookRow())?.revision || null;
    },
    async book() {
      return (await bookRow())?.book || defaultBook();
    },
    async saveBook(book, expected) {
      const revision = randomUUID();
      const stamp = new Date().toISOString();
      if (!expected) {
        try {
          await call('/rest/v1/ledger_book', {
            method: 'POST',
            headers: minimal,
            body: JSON.stringify({id: 'site', book, revision, updated_at: stamp}),
          });
          return revision;
        } catch (error) {
          if (error.code === 'conflict') return null;
          throw error;
        }
      }
      const rows = await (
        await call(`/rest/v1/ledger_book?id=eq.site&revision=eq.${expected}`, {
          method: 'PATCH',
          headers: json,
          body: JSON.stringify({book, revision, updated_at: stamp}),
        })
      ).json();
      return rows.length ? revision : null;
    },
    async valuations() {
      const rows = await (
        await call('/rest/v1/ledger_transactions?select=id,date,account_id&kind=eq.valuation')
      ).json();
      return rows.map(r => ({id: r.id, date: r.date, accountId: r.account_id, kind: 'valuation'}));
    },
    getMany,
    async get(id) {
      return (await getMany([id]))[0] || null;
    },
    /** Inserts new transactions; ids that already exist are skipped. Returns the inserted ones. */
    async insert(items) {
      const inserted = [];
      for (const part of chunks(items, CHUNK)) {
        const rows = await (
          await call('/rest/v1/ledger_transactions?on_conflict=id&select=data', {
            method: 'POST',
            headers: {...json, Prefer: 'resolution=ignore-duplicates,return=representation'},
            body: JSON.stringify(part.map(toRow)),
          })
        ).json();
        inserted.push(...rows.map(r => r.data));
      }
      return {inserted, revision: inserted.length ? await bump() : await this.revision()};
    },
    async update(tx) {
      const rows = await (
        await call(`/rest/v1/ledger_transactions?id=eq.${tx.id}&select=data`, {
          method: 'PATCH',
          headers: json,
          body: JSON.stringify(toRow(tx)),
        })
      ).json();
      return rows.length ? {item: rows[0].data, revision: await bump()} : null;
    },
    async updateMany(txs) {
      for (const part of chunks(txs, CHUNK)) {
        await call('/rest/v1/ledger_transactions?on_conflict=id', {
          method: 'POST',
          headers: {...minimal, Prefer: 'resolution=merge-duplicates,return=minimal'},
          body: JSON.stringify(part.map(toRow)),
        });
      }
      return {count: txs.length, revision: txs.length ? await bump() : await this.revision()};
    },
    async remove(id) {
      return this.removeMany([id]);
    },
    async removeMany(ids) {
      let count = 0;
      for (const part of chunks(ids, ID_CHUNK)) {
        const rows = await (
          await call(`/rest/v1/ledger_transactions?id=in.(${part.join(',')})&select=id`, {
            method: 'DELETE',
            headers: json,
          })
        ).json();
        count += rows.length;
      }
      return {count, revision: count ? await bump() : await this.revision()};
    },
    async restore(book, transactions, expected) {
      const revision = randomUUID();
      const result = await (
        await call('/rest/v1/rpc/ledger_restore', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            p_book: book,
            p_transactions: transactions,
            p_expected: expected || null,
            p_revision: revision,
          }),
        })
      ).json();
      return result || null;
    },
  };
}

// ---------------------------------------------------------------- local file
/**
 * `seed()` gives the demo ledger ({book, transactions}) or null. It fills the file the first time
 * the local dev server opens an empty ledger, so the page has something to show.
 */
export function localStore(file, {seed = () => null} = {}) {
  let writes = Promise.resolve();
  const read = async () => {
    try {
      const state = JSON.parse(await readFile(file, 'utf8'));
      return {
        book: state.book || null,
        revision: state.revision || null,
        transactions: state.transactions || [],
      };
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      const demo = seed();
      return demo
        ? {book: demo.book, revision: randomUUID(), transactions: demo.transactions, seeded: true}
        : {book: null, revision: null, transactions: []};
    }
  };
  const write = async state => {
    await mkdir(path.dirname(file), {recursive: true});
    const {seeded, ...rest} = state;
    void seeded;
    await writeFile(file + '.tmp', JSON.stringify(rest), {mode: 0o600});
    await rename(file + '.tmp', file);
  };
  // Every change runs in one queue: read, change, write to a temporary file, rename.
  const change = fn => {
    const r = writes.then(async () => {
      const state = await read();
      const out = fn(state);
      if (out?.unchanged) return out.value;
      await write(state);
      return out;
    });
    writes = r.catch(() => {});
    return r;
  };
  const bump = state => (state.revision = randomUUID());
  const ensureBook = state => {
    if (!state.book) state.book = defaultBook();
  };
  const persistSeed = async () => {
    const state = await read();
    if (state.seeded) await change(() => ({unchanged: false}));
    return state.seeded ? read() : state;
  };

  return {
    async load() {
      await writes;
      const state = await persistSeed();
      return {
        book: state.book || defaultBook(),
        revision: state.revision,
        transactions: [...state.transactions].sort(byDate),
      };
    },
    async revision() {
      return (await read()).revision;
    },
    async book() {
      return (await read()).book || defaultBook();
    },
    saveBook: (book, expected) =>
      change(state => {
        if ((state.revision ?? null) !== (expected ?? null)) return {unchanged: true, value: null};
        state.book = book;
        return bump(state);
      }),
    async valuations() {
      return (await read()).transactions.filter(tx => tx.kind === 'valuation');
    },
    async getMany(ids) {
      const wanted = new Set(ids);
      return (await read()).transactions.filter(tx => wanted.has(tx.id));
    },
    async get(id) {
      return (await read()).transactions.find(tx => tx.id === id) || null;
    },
    insert: items =>
      change(state => {
        const have = new Set(state.transactions.map(tx => tx.id));
        const inserted = items.filter(tx => !have.has(tx.id));
        if (!inserted.length) return {unchanged: true, value: {inserted, revision: state.revision}};
        ensureBook(state);
        state.transactions.push(...inserted);
        return {inserted, revision: bump(state)};
      }),
    update: tx =>
      change(state => {
        const index = state.transactions.findIndex(t => t.id === tx.id);
        if (index < 0) return {unchanged: true, value: null};
        ensureBook(state);
        state.transactions[index] = tx;
        return {item: tx, revision: bump(state)};
      }),
    updateMany: txs =>
      change(state => {
        const next = new Map(txs.map(tx => [tx.id, tx]));
        let count = 0;
        state.transactions = state.transactions.map(tx => {
          if (!next.has(tx.id)) return tx;
          count += 1;
          return next.get(tx.id);
        });
        if (!count) return {unchanged: true, value: {count, revision: state.revision}};
        ensureBook(state);
        return {count, revision: bump(state)};
      }),
    remove(id) {
      return this.removeMany([id]);
    },
    removeMany: ids =>
      change(state => {
        const gone = new Set(ids);
        const before = state.transactions.length;
        state.transactions = state.transactions.filter(tx => !gone.has(tx.id));
        const count = before - state.transactions.length;
        if (!count) return {unchanged: true, value: {count, revision: state.revision}};
        ensureBook(state);
        return {count, revision: bump(state)};
      }),
    restore: (book, transactions, expected) =>
      change(state => {
        if ((state.revision ?? null) !== (expected ?? null)) return {unchanged: true, value: null};
        state.book = book;
        state.transactions = transactions;
        return bump(state);
      }),
  };
}
