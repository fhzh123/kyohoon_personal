// The ledger as seen from other parts of the site (SPEC 6장): bill and card payment days in the
// Calendar, today's and tomorrow's bills in Today, and trip spending next to travel records.
// Everything here is for the owner only, and when the ledger cannot be read (no table yet, the
// store is down, nothing saved) the other pages simply leave it out.
import path from 'node:path';
import {
  billSchedule,
  accountBalances,
  addDays,
  addMonths,
  dateInMonth,
  monthOf,
  formatWon,
} from '../../public/ledger/ledger-core.js';
import {canManageHomeSettings} from '../policy.mjs';
import {supabaseStore, localStore} from './store.mjs';

export const LEDGER_LINK = '/personal/ledger#bills';
const ZONE_OFFSET = 9 * 36e5;
const kstDate = ms => new Date(ms + ZONE_OFFSET).toISOString().slice(0, 10);

/**
 * Reads the owner's ledger for other pages. `load(access)` gives {book, transactions} or null:
 * null for anyone but the owner, and null (never an error) when the ledger cannot be read.
 */
const deepFreeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
};

export function createLedgerReader({authFetch, bearer, rootDir = '.'}) {
  const local = localStore(path.join(rootDir, 'private/ledger/state.json'));
  // A page's fast first answer starts a read without waiting; its follow-up reuses that read while
  // it is still running instead of starting another. A finished read is not kept (no stale data).
  const running = new Map();
  // The last full read per signed-in owner, reused only while the ledger's revision (read again
  // with the visitor's own token on every request, so the database rechecks access each time) is
  // unchanged. Every ledger write gives a new revision in the same database call, so a kept read can
  // never be stale. One entry per user; nothing is kept when the revision cannot be read.
  const kept = new Map(); // userId -> {revision, data}
  async function read(access) {
    try {
      if (access.mode === 'local') {
        const data = await local.load();
        return data.revision ? {book: data.book, transactions: data.transactions} : null;
      }
      const store = supabaseStore({authFetch, bearer, token: access.token});
      if (!access.userId) {
        const data = await store.load(); // no user to keep it for
        return data.revision ? {book: data.book, transactions: data.transactions} : null;
      }
      const hit = kept.get(access.userId);
      // With nothing kept there is nothing to compare, so the full read starts at once.
      if (hit) {
        const revision = await store.revisionOnly();
        if (!revision) {
          kept.delete(access.userId);
          return null; // nothing saved any more, or this visitor may no longer read it
        }
        if (hit.revision === revision) return hit.data;
      }
      const data = await store.load();
      if (!data.revision) return null;
      // Frozen, since later requests get the same objects.
      const result = deepFreeze({book: data.book, transactions: data.transactions});
      kept.set(access.userId, {revision: data.revision, data: result});
      return result;
    } catch {
      kept.delete(access.userId);
      return null;
    }
  }
  return {
    /** Would `load` read anything for this visitor (the owner)? */
    available: access => Boolean(access && canManageHomeSettings(access)),
    async load(access) {
      if (!access || !canManageHomeSettings(access)) return null;
      const key = `${access.mode}:${access.userId || ''}`;
      if (running.has(key)) return running.get(key);
      const promise = read(access).finally(() => running.delete(key));
      running.set(key, promise);
      return promise;
    },
  };
}

/** Did transfers into the card between `after` (exclusive) and `until` (inclusive) cover `billed`? */
function cardPaid(txs, cardId, after, until) {
  let paid = 0;
  for (const tx of txs) {
    if (tx.kind === 'transfer' && tx.toAccountId === cardId && tx.date > after && tx.date <= until)
      paid += Math.round(Number(tx.amount) || 0);
  }
  return paid;
}

/**
 * Credit card payment days between `from` and `to` (YYYY-MM-DD). The amount is the statement
 * (the card balance on the closing day before it) less what was paid after closing; it is only
 * known once the statement has closed. Without a statementDay the card's current balance is used
 * for the next payment day only.
 */
export function cardDueDates(book, txs, from, to, today) {
  const out = [];
  for (const account of book.accounts || []) {
    if (account.kind !== 'credit_card' || !account.dueDay || account.archived) continue;
    for (let m = monthOf(from); m <= monthOf(to); m = addMonths(m, 1)) {
      const date = dateInMonth(m, account.dueDay);
      if (date < from || date > to) continue;
      let amount = null;
      let status = date < today ? 'overdue' : 'due';
      if (account.statementDay) {
        let close = dateInMonth(m, account.statementDay);
        if (close >= date) close = dateInMonth(addMonths(m, -1), account.statementDay);
        if (close <= today) {
          const billed = Math.max(0, accountBalances(book, txs, close)[account.id] || 0);
          if (!billed) continue; // nothing to pay that month
          const paid = cardPaid(txs, account.id, close, date < today ? date : today);
          amount = Math.max(0, billed - paid);
          status = paid >= billed ? 'paid' : paid > 0 ? 'partial' : status;
          if (status === 'paid') amount = billed;
        }
      } else if (
        date >= today &&
        date <= dateInMonth(addMonths(monthOf(today), 1), account.dueDay)
      ) {
        // The next payment day only: the current balance is the best guess.
        const balance = Math.max(0, accountBalances(book, txs, today)[account.id] || 0);
        if (!balance) continue;
        amount = balance;
      } else if (date < today) continue; // past, and nothing to say about it
      out.push({accountId: account.id, name: account.name, date, amount, status});
    }
  }
  return out;
}

const STATUS_WORD = {
  paid: '납부 완료',
  partial: '일부 납부',
  skipped: '건너뜀',
  due: '납부 예정',
  overdue: '미납',
};

/**
 * Calendar events (all-day, in Personal) for bills and card payment days overlapping `from`..`to`
 * (milliseconds). Read-only; a click opens the ledger's bills tab.
 */
export function ledgerCalendarEvents(data, {from, to, today}) {
  if (!data) return [];
  const {book, transactions} = data;
  const first = kstDate(from);
  const last = kstDate(to);
  const event = (id, kind, date, name, amount, status, extra = {}) => ({
    id,
    cal: 'personal',
    origin: 'ledger',
    editable: false,
    allDay: true,
    title: `${status === 'paid' ? '✓ ' : ''}${name}${amount != null ? ' ' + formatWon(amount) : ''}`,
    start: date,
    end: addDays(date, 1),
    ledger: {
      kind,
      name,
      amount,
      status,
      statusLabel: STATUS_WORD[status] || status,
      link: LEDGER_LINK,
      ...extra,
    },
  });
  const out = [];
  for (const item of billSchedule(book, first, last, today).items) {
    out.push(
      event(
        `ledger:bill:${item.billId}:${item.date}`,
        'bill',
        item.date,
        item.name,
        item.amount,
        item.status,
        {autopay: item.autopay, billKind: item.kind},
      ),
    );
  }
  for (const due of cardDueDates(book, transactions, first, last, today)) {
    out.push(
      event(
        `ledger:card:${due.accountId}:${due.date}`,
        'card',
        due.date,
        `${due.name} 결제`,
        due.amount,
        due.status,
      ),
    );
  }
  return out;
}

/**
 * Bills and card payments due today and tomorrow that are not paid yet, for Today's one line.
 * Overdue bills from the last 7 days come along so they are not forgotten.
 */
export function upcomingBills(data, today) {
  if (!data) return null;
  const {book, transactions} = data;
  const tomorrow = addDays(today, 1);
  const items = [];
  for (const item of billSchedule(book, addDays(today, -7), tomorrow, today).items) {
    if (item.status !== 'due' && item.status !== 'overdue' && item.status !== 'partial') continue;
    items.push({
      kind: 'bill',
      name: item.name,
      date: item.date,
      amount: item.amount,
      status: item.status,
      autopay: item.autopay,
    });
  }
  for (const due of cardDueDates(book, transactions, today, tomorrow, today)) {
    if (due.status === 'paid') continue;
    items.push({
      kind: 'card',
      name: `${due.name} 결제`,
      date: due.date,
      amount: due.amount,
      status: due.status,
      autopay: false,
    });
  }
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return {
    items,
    total: items.reduce((sum, item) => sum + (item.amount || 0), 0),
    link: LEDGER_LINK,
  };
}

export const TRIP_TAG = /^trip:(.{1,60})$/;

/**
 * Spending per travel region from transactions tagged `trip:<region_id>`: expenses less refunds
 * (income with an expense category). Excluded transactions are left out, like in reports.
 * Returns {[regionId]: {amount, count}}.
 */
export function tripSpending(book, txs) {
  const expenseCategories = new Set(
    (book?.categories || []).filter(c => c.kind === 'expense').map(c => c.id),
  );
  const out = {};
  for (const tx of txs || []) {
    if (tx.excluded || !Array.isArray(tx.tags)) continue;
    let sign = 0;
    if (tx.kind === 'expense') sign = 1;
    else if (tx.kind === 'income' && expenseCategories.has(tx.categoryId)) sign = -1;
    if (!sign) continue;
    for (const tag of new Set(tx.tags)) {
      const match = TRIP_TAG.exec(tag);
      if (!match) continue;
      const entry = (out[match[1]] ||= {amount: 0, count: 0});
      entry.amount += sign * Math.round(Number(tx.amount) || 0);
      entry.count += 1;
    }
  }
  return out;
}
