// Where the ledger lives: Supabase (supabase/ledger.sql) for a signed-in owner, or
// private/ledger/state.json on the local dev server (access.mode === 'local', like Today).
// Both stores have the same methods. `revision` is the revision of the whole ledger: every change
// to the book or to a transaction gives it a new value in the same write (SPEC 8장 5번).
// Supabase: the owner can only read the tables; every write is one call to a database function
// that locks the ledger row, so a change and its new revision are committed together.
// Local: every write is one step of a single queue (read, change, write a temporary file, rename).
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fail, defaultBook, unlinkPayments} from './validate.mjs';

const PAGE = 1000;
const ID_CHUNK = 150;
const SNAPSHOT_TRIES = 3;

const chunks = (list, size) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1);

// ---------------------------------------------------------------- Supabase
export function supabaseStore({authFetch, bearer, token}) {
  const call = async (p, options = {}) => {
    const response = await authFetch(p, {
      ...options,
      headers: {...bearer(token), ...options.headers},
    });
    if (response.ok) return response;
    const detail = await response
      .clone()
      .json()
      .catch(() => ({}));
    if (
      (response.status === 404 || response.status === 400) &&
      ['PGRST205', '42P01', 'PGRST202', '42883'].includes(detail.code)
    )
      throw fail('가계부 저장소가 아직 준비되지 않았습니다.', 503, 'store_missing');
    if (detail.code === '23505')
      throw fail('한 계좌에 같은 날짜의 잔액 조정은 하나만 둘 수 있습니다.', 409, 'conflict');
    if (detail.code === '23503')
      throw fail('없는 계좌나 카테고리를 가리키는 거래가 있습니다.', 409, 'conflict');
    if (detail.code === '42501' || response.status === 401 || response.status === 403)
      throw fail('가계부는 소유자만 바꿀 수 있습니다.', 403);
    throw fail('가계부 저장소에 연결하지 못했습니다.', 503);
  };
  const rpc = async (name, args) =>
    (
      await call(`/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(args),
      })
    ).json();

  async function bookRow() {
    return (
      (await (await call('/rest/v1/ledger_book?id=eq.site&select=book,revision')).json())[0] || null
    );
  }
  /** The ledger's revision alone (a few bytes), read with the visitor's own token. */
  async function revisionOnly() {
    const rows = await (await call('/rest/v1/ledger_book?id=eq.site&select=revision')).json();
    return (Array.isArray(rows) && rows[0]?.revision) || null;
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
  const write = args => rpc('ledger_write', {p_insert: [], p_update: [], p_delete: [], ...args});

  return {
    /**
     * The book and every transaction as of one revision. The pages are read between two reads of
     * the revision; if a write landed in between, it reads again.
     */
    async load() {
      for (let attempt = 0; attempt < SNAPSHOT_TRIES; attempt += 1) {
        const before = await bookRow();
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
        const after = await bookRow();
        if ((before?.revision || null) === (after?.revision || null))
          return {
            book: after?.book || defaultBook(),
            revision: after?.revision || null,
            transactions,
          };
      }
      throw fail('가계부가 바뀌는 중이라 읽지 못했습니다. 잠시 후 다시 해 주세요.', 503);
    },
    async revision() {
      return (await bookRow())?.revision || null;
    },
    revisionOnly,
    async book() {
      return (await bookRow())?.book || defaultBook();
    },
    /** Saves the book (and the transactions a merge moved) if `expected` is still the revision. */
    async saveBook(book, expected, moves = []) {
      return (
        (await rpc('ledger_save_book', {
          p_book: book,
          p_expected: expected || null,
          p_moves: moves,
        })) || null
      );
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
    /** Inserts new transactions; ids that already exist are skipped. */
    async insert(items) {
      const result = await write({p_insert: items});
      const seqs = result.seqs || {};
      const ids = new Set(result.inserted || []);
      const inserted = items
        .filter(tx => ids.has(tx.id))
        .map(tx => ({...tx, seq: tx.id in seqs ? Number(seqs[tx.id]) : null}));
      return {inserted, revision: result.revision};
    },
    async update(tx) {
      const result = await write({p_update: [tx]});
      return result.updated ? {item: tx, revision: result.revision} : null;
    },
    async updateMany(txs) {
      const result = await write({p_update: txs});
      return {count: result.updated, revision: result.revision};
    },
    async remove(id) {
      return this.removeMany([id]);
    },
    async removeMany(ids) {
      const result = await write({p_delete: ids});
      return {count: result.deleted, revision: result.revision};
    },
    async restore(book, transactions, expected) {
      return (
        (await rpc('ledger_restore', {
          p_book: book,
          p_transactions: transactions,
          p_expected: expected || null,
        })) || null
      );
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
  const save = async state => {
    await mkdir(path.dirname(file), {recursive: true});
    const {book, revision, transactions} = state;
    await writeFile(file + '.tmp', JSON.stringify({book, revision, transactions}), {mode: 0o600});
    await rename(file + '.tmp', file);
  };
  // Every change is one step of this queue. `fn` returns {value} to keep the file as it is.
  const change = fn => {
    const r = writes.then(async () => {
      const state = await read();
      const out = fn(state);
      if (out && typeof out === 'object' && 'value' in out && out.keep) return out.value;
      await save(state);
      return out;
    });
    writes = r.catch(() => {});
    return r;
  };
  const keep = value => ({keep: true, value});
  const bump = state => (state.revision = randomUUID());
  const ensureBook = state => {
    if (!state.book) state.book = defaultBook();
  };
  /** Reads inside the queue, so a read never sees half of a write. */
  const snapshot = () => {
    const r = writes.then(read);
    writes = r.catch(() => {});
    return r;
  };

  return {
    async load() {
      let state = await snapshot();
      if (state.seeded) state = await change(s => (delete s.seeded, s));
      return {
        book: state.book || defaultBook(),
        revision: state.revision,
        transactions: [...state.transactions].sort(byDate),
      };
    },
    async revision() {
      return (await snapshot()).revision;
    },
    async book() {
      return (await snapshot()).book || defaultBook();
    },
    saveBook: (book, expected, moves = []) =>
      change(state => {
        if ((state.revision ?? null) !== (expected ?? null)) return keep(null);
        const moved = new Map(moves.map(tx => [tx.id, tx]));
        state.transactions = state.transactions.map(tx =>
          moved.has(tx.id) ? {...moved.get(tx.id), seq: tx.seq ?? null} : tx,
        );
        state.book = book;
        return bump(state);
      }),
    async valuations() {
      return (await snapshot()).transactions.filter(tx => tx.kind === 'valuation');
    },
    async getMany(ids) {
      const wanted = new Set(ids);
      return (await snapshot()).transactions.filter(tx => wanted.has(tx.id));
    },
    async get(id) {
      return (await snapshot()).transactions.find(tx => tx.id === id) || null;
    },
    insert: items =>
      change(state => {
        const have = new Set(state.transactions.map(tx => tx.id));
        const fresh = items.filter(tx => !have.has(tx.id));
        if (!fresh.length) return keep({inserted: fresh, revision: state.revision});
        ensureBook(state);
        // Same-day order: numbered here, inside the queue, after the largest one so far.
        let seq = state.transactions.reduce(
          (max, tx) => (Number.isSafeInteger(tx.seq) && tx.seq > max ? tx.seq : max),
          0,
        );
        const inserted = fresh.map(tx => ({...tx, seq: ++seq}));
        state.transactions.push(...inserted);
        return {inserted, revision: bump(state)};
      }),
    update: tx =>
      change(state => {
        const index = state.transactions.findIndex(t => t.id === tx.id);
        if (index < 0) return keep(null);
        ensureBook(state);
        tx = {...tx, seq: state.transactions[index].seq ?? null};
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
          return {...next.get(tx.id), seq: tx.seq ?? null};
        });
        if (!count) return keep({count, revision: state.revision});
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
        if (!count) return keep({count, revision: state.revision});
        ensureBook(state);
        unlinkPayments(state.book, id => gone.has(String(id).toLowerCase()));
        return {count, revision: bump(state)};
      }),
    restore: (book, transactions, expected) =>
      change(state => {
        if ((state.revision ?? null) !== (expected ?? null)) return keep(null);
        state.book = book;
        state.transactions = transactions;
        return bump(state);
      }),
  };
}
