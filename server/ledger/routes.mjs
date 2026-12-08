// /api/ledger: the owner's household book (docs/ledger/SPEC.md 4장, 8장).
// Every request is checked before the store is touched: signed out → 401, not the owner → 403.
import path from 'node:path';
import {canManageHomeSettings} from '../policy.mjs';
import {kstDay} from '../today/routes.mjs';
import {generate} from '../paper/providers.mjs';
import {readLlmSettings, llmSummary, llmChoice, withKey} from '../llm-settings.mjs';
import {isMonth} from '../../public/ledger/ledger-core.js';
import {demoLedger} from './seed.mjs';
import {tripSpending} from './links.mjs';
import {supabaseStore, localStore} from './store.mjs';
import {ledgerSummary, assistantPrompt, reportPrompt, MESSAGE_LIMIT} from './assistant.mjs';
import {
  fail,
  UUID,
  MAX_BOOK_BYTES,
  MAX_ITEMS,
  MAX_BULK,
  BULK_PATCHABLE,
  validateBook,
  validateTransaction,
  validateBackup,
  patchFields,
  checkValuations,
} from './validate.mjs';

const BODY_LIMIT = 4_400_000; // under Vercel's 4.5MB request limit
const LLM_MISSING = 'AI 기능을 쓰려면 설정 › LLM에서 제공사와 API 키를 먼저 저장해 주세요.';
const CONFLICT = '다른 창에서 가계부를 바꿨습니다. 새로고침 후 다시 해 주세요.';

// ---------------------------------------------------------------- CSV export
const CSV_HEADER = [
  '날짜',
  '유형',
  '금액',
  '계좌',
  '받는 계좌',
  '거래명',
  '가맹점',
  '카테고리',
  '태그',
  '메모',
  '리포트 제외',
];
const KIND_LABELS = {
  expense: '지출',
  income: '수입',
  transfer: '이체',
  trade: '매매',
  valuation: '잔액 조정',
};

// A cell a spreadsheet could read as a formula: it starts (after any spaces) with = + - @ or
// their full-width forms (＝ ＋ － ＠, which Excel and Sheets also accept), or with a tab, CR or LF.
const FORMULA_START = /^(?:[\t\r\n]|[ \u3000]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/;

/** A free-text cell: formula-looking text gets a leading ', then RFC 4180 quoting. */
export function csvCell(value, {free = true} = {}) {
  let out = String(value ?? '');
  if (free && FORMULA_START.test(out)) out = "'" + out;
  return /[",\r\n]/.test(out) || /^\s|\s$/.test(out) ? `"${out.replace(/"/g, '""')}"` : out;
}

export function ledgerCsv(book, transactions) {
  const accounts = new Map((book.accounts || []).map(a => [a.id, a.name]));
  const categories = new Map((book.categories || []).map(c => [c.id, c.name]));
  const lines = [CSV_HEADER.map(h => csvCell(h)).join(',')];
  for (const tx of transactions) {
    lines.push(
      [
        csvCell(tx.date, {free: false}),
        csvCell(KIND_LABELS[tx.kind] || tx.kind, {free: false}),
        csvCell(tx.amount, {free: false}),
        csvCell(accounts.get(tx.accountId) || tx.accountId),
        csvCell(tx.toAccountId ? accounts.get(tx.toAccountId) || tx.toAccountId : ''),
        csvCell(tx.name),
        csvCell(tx.merchant),
        csvCell(tx.categoryId ? categories.get(tx.categoryId) || '' : ''),
        csvCell((tx.tags || []).join(' ')),
        csvCell(tx.memo),
        csvCell(tx.excluded ? 'Y' : '', {free: false}),
      ].join(','),
    );
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- routes
export function ledgerRoutes({
  authorize,
  send,
  body,
  authFetch,
  bearer,
  rootDir = '.',
  environment = process.env,
  fetcher = fetch,
  clock = () => Date.now(),
  demoSeed = true,
}) {
  const today = () => kstDay(clock());
  const local = localStore(path.join(rootDir, 'private/ledger/state.json'), {
    seed: () => (demoSeed ? demoLedger(today()) : null),
  });
  const active = new Set();

  const readJson = async (req, max) => {
    let raw;
    try {
      raw = await body(req, max);
    } catch (error) {
      throw fail(
        error.status === 413 ? '요청이 너무 큽니다.' : '요청 내용을 읽지 못했습니다.',
        error.status === 413 ? 413 : 400,
      );
    }
    try {
      const value = JSON.parse(raw || '{}');
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
      return value;
    } catch {
      throw fail('요청 내용을 읽지 못했습니다.');
    }
  };

  /** Every transaction must point at accounts and categories that exist (or are being merged away). */
  function checkReferences(book, transactions, merge = {accounts: {}, categories: {}}) {
    const accounts = new Set(book.accounts.map(a => a.id));
    const categories = new Set(book.categories.map(c => c.id));
    for (const tx of transactions) {
      for (const id of [tx.accountId, tx.toAccountId]) {
        if (id && !accounts.has(id) && !accounts.has(merge.accounts[id]))
          throw fail(
            '거래가 있는 계좌는 삭제할 수 없습니다. 보관하거나 다른 계좌로 병합해 주세요.',
            409,
          );
      }
      for (const id of [tx.categoryId, ...(tx.splits || []).map(s => s.categoryId)]) {
        if (id && !categories.has(id) && !categories.has(merge.categories[id]))
          throw fail(
            '거래가 있는 카테고리는 삭제할 수 없습니다. 다른 카테고리로 병합해 주세요.',
            409,
          );
      }
    }
  }

  function readMerge(input, book) {
    const merge = {accounts: {}, categories: {}};
    if (input == null) return merge;
    if (typeof input !== 'object') throw fail('병합 내용을 확인해 주세요.');
    const accounts = new Set(book.accounts.map(a => a.id));
    const categories = new Set(book.categories.map(c => c.id));
    for (const [key, set] of [
      ['accounts', accounts],
      ['categories', categories],
    ]) {
      for (const [from, to] of Object.entries(input[key] || {})) {
        if (typeof to !== 'string' || !set.has(to) || set.has(from) || from === to)
          throw fail('병합할 대상을 확인해 주세요.');
        merge[key][from] = to;
      }
    }
    return merge;
  }

  function applyMerge(tx, merge, now) {
    let changed = false;
    const next = {...tx, splits: (tx.splits || []).map(s => ({...s}))};
    const move = (map, value) => (value && map[value] ? ((changed = true), map[value]) : value);
    next.accountId = move(merge.accounts, next.accountId);
    next.toAccountId = move(merge.accounts, next.toAccountId);
    next.categoryId = move(merge.categories, next.categoryId);
    for (const s of next.splits) s.categoryId = move(merge.categories, s.categoryId);
    if (next.kind === 'transfer' && next.accountId === next.toAccountId)
      throw fail('병합하면 보내는 계좌와 받는 계좌가 같아지는 이체가 있습니다.');
    return changed ? {...next, updatedAt: now} : null;
  }

  // The provider and model the user agreed to send to, as the page showed them. Required.
  function confirmedLlm(input) {
    const provider = input.confirmedProvider;
    const model = input.confirmedModel;
    if (typeof provider !== 'string' || !provider || typeof model !== 'string' || !model)
      throw fail('보낼 AI 제공사와 모델을 확인한 뒤 다시 보내 주세요.');
    return {provider, model};
  }

  // Sends only to the provider and model the user confirmed: if the settings changed since,
  // nothing leaves the server (409, with the current choice so the page can ask again).
  async function llmCall(access, prompt, confirmed) {
    const settings = await readLlmSettings({access, authFetch, bearer, rootDir});
    const choice = llmChoice(settings, environment, LLM_MISSING);
    if (choice.provider !== confirmed.provider || choice.model !== confirmed.model)
      throw Object.assign(
        fail(
          'AI 설정이 바뀌었습니다. 보낼 제공사와 모델을 다시 확인해 주세요.',
          409,
          'llm_changed',
        ),
        {llm: {provider: choice.provider, model: choice.model}},
      );
    return generate({...withKey(choice, access.userId, environment), ...prompt}, fetcher);
  }

  async function withLlmSlot(access, fn) {
    const key = access.userId || 'local';
    if (active.has(key)) throw fail('진행 중인 AI 요청이 끝난 뒤 다시 해 주세요.', 429);
    active.add(key);
    try {
      return await fn();
    } finally {
      active.delete(key);
    }
  }

  return async (req, res, url) => {
    const p = url.pathname;
    if (p !== '/api/ledger' && !p.startsWith('/api/ledger/')) return false;
    try {
      // A sign-in service outage throws (5xx); only a real visitor without a session gets 401.
      const access = await authorize(req, res);
      if (!access) throw fail('로그인 후 볼 수 있습니다.', 401);
      if (!canManageHomeSettings(access)) throw fail('가계부는 소유자만 볼 수 있습니다.', 403);
      const store =
        access.mode === 'local' ? local : supabaseStore({authFetch, bearer, token: access.token});
      const now = new Date(clock()).toISOString();
      const method = req.method === 'HEAD' ? 'GET' : req.method;
      const only = allowed => {
        if (method !== allowed) throw fail('허용되지 않은 요청입니다.', 405);
      };

      if (p === '/api/ledger') {
        only('GET');
        const llm = await readLlmSettings({access, authFetch, bearer, rootDir})
          .then(row => llmSummary(row, environment))
          .catch(() => null);
        let data;
        try {
          data = await store.load();
        } catch (error) {
          if (error.code !== 'store_missing') throw error;
          send(res, 200, {
            ready: false,
            message: error.ledgerMessage,
            book: null,
            revision: null,
            transactions: [],
            llm,
          });
          return true;
        }
        // Always the whole ledger: balances need every transaction (SPEC 8장 4번).
        send(res, 200, {
          ready: true,
          book: data.book,
          revision: data.revision,
          transactions: data.transactions,
          today: today(),
          llm,
        });
        return true;
      }

      if (p === '/api/ledger/book') {
        only('PUT');
        const input = await readJson(req, MAX_BOOK_BYTES + 200_000);
        if (Buffer.byteLength(JSON.stringify(input.book ?? null)) > MAX_BOOK_BYTES)
          throw fail(
            '가계부 설정이 1MB를 넘습니다. 오래된 납부 기록이나 숨긴 인사이트를 정리해 주세요.',
            413,
          );
        if (
          input.revision != null &&
          (typeof input.revision !== 'string' || !UUID.test(input.revision))
        )
          throw fail('revision을 확인해 주세요.');
        const book = validateBook(input.book);
        const merge = readMerge(input.merge, book);
        const current = await store.load();
        if ((current.revision ?? null) !== (input.revision ?? null))
          return (send(res, 409, {error: CONFLICT, revision: current.revision}), true);
        checkReferences(book, current.transactions, merge);
        const moved = [];
        for (const tx of current.transactions) {
          const next = applyMerge(tx, merge, now);
          if (next) moved.push(next);
        }
        // Check what the merge leads to before anything is written, then write it all at once.
        if (moved.length) {
          const movedIds = new Set(moved.map(tx => tx.id));
          checkValuations(
            moved,
            current.transactions.filter(tx => !movedIds.has(tx.id)),
            '병합하면 한 계좌에 같은 날짜의 잔액 조정이 두 개가 됩니다. 하나를 먼저 지워 주세요.',
          );
        }
        const revision = await store.saveBook(book, input.revision ?? null, moved);
        if (!revision)
          return (send(res, 409, {error: CONFLICT, revision: await store.revision()}), true);
        send(res, 200, {revision, moved: moved.length});
        return true;
      }

      if (p === '/api/ledger/transactions') {
        only('POST');
        const input = await readJson(req, BODY_LIMIT);
        if (!Array.isArray(input.items) || !input.items.length)
          throw fail('저장할 거래가 없습니다.');
        if (input.items.length > MAX_ITEMS)
          throw fail(`거래는 한 번에 ${MAX_ITEMS}건까지 저장할 수 있습니다.`, 413);
        const book = await store.book();
        const seen = new Set();
        const items = [];
        input.items.forEach((raw, index) => {
          let tx;
          try {
            tx = validateTransaction(raw, {book, now});
          } catch (error) {
            throw fail(
              input.items.length > 1
                ? `${index + 1}번째 거래: ${error.ledgerMessage}`
                : error.ledgerMessage,
            );
          }
          if (seen.has(tx.id)) return; // the same id twice in one request: keep the first
          seen.add(tx.id);
          tx.createdAt = now;
          // 같은 날 거래의 순서(매매 FIFO)는 저장소가 쓰기 잠금 안에서 매긴다: 보낸 값은 쓰지 않는다.
          delete tx.seq;
          items.push(tx);
        });
        if (items.some(tx => tx.kind === 'valuation'))
          checkValuations(items, await store.valuations());
        const {inserted, revision} = await store.insert(items);
        send(res, 200, {items: inserted, skipped: items.length - inserted.length, revision});
        return true;
      }

      if (p === '/api/ledger/transactions/bulk') {
        only('POST');
        const input = await readJson(req, 400_000);
        if (!Array.isArray(input.ids) || !input.ids.length) throw fail('고를 거래가 없습니다.');
        if (input.ids.length > MAX_BULK)
          throw fail(`한 번에 ${MAX_BULK}건까지 고칠 수 있습니다.`, 413);
        if (input.ids.some(id => typeof id !== 'string' || !UUID.test(id)))
          throw fail('거래 id를 확인해 주세요.');
        const ids = [...new Set(input.ids.map(id => id.toLowerCase()))];
        if (input.delete === true) {
          const {count, revision} = await store.removeMany(ids);
          send(res, 200, {count, revision});
          return true;
        }
        const patch = patchFields(input.patch, BULK_PATCHABLE);
        const book = await store.book();
        const next = (await store.getMany(ids)).map(tx => {
          const merged = validateTransaction({...tx, ...patch}, {book, now});
          merged.createdAt = tx.createdAt;
          return merged;
        });
        const {count, revision} = await store.updateMany(next);
        send(res, 200, {count, revision});
        return true;
      }

      if (p.startsWith('/api/ledger/transactions/')) {
        const id = p.slice('/api/ledger/transactions/'.length).toLowerCase();
        if (!UUID.test(id)) throw fail('거래를 찾을 수 없습니다.', 404);
        if (method === 'PATCH') {
          const fields = patchFields(await readJson(req, 100_000));
          const existing = await store.get(id);
          if (!existing) throw fail('거래를 찾을 수 없습니다.', 404);
          const book = await store.book();
          const tx = validateTransaction({...existing, ...fields, id}, {book, now});
          tx.createdAt = existing.createdAt;
          tx.seq = existing.seq ?? null;
          if (tx.kind === 'valuation') checkValuations([tx], await store.valuations());
          const result = await store.update(tx);
          if (!result) throw fail('거래를 찾을 수 없습니다.', 404);
          send(res, 200, result);
          return true;
        }
        if (method === 'DELETE') {
          const {count, revision} = await store.remove(id);
          if (!count) throw fail('거래를 찾을 수 없습니다.', 404);
          send(res, 200, {ok: true, revision});
          return true;
        }
        throw fail('허용되지 않은 요청입니다.', 405);
      }

      if (p === '/api/ledger/export.csv') {
        only('GET');
        const {book, transactions} = await store.load();
        send(
          res,
          200,
          req.method === 'HEAD' ? '' : ledgerCsv(book, transactions),
          'text/csv; charset=utf-8',
          {
            'Content-Disposition': `attachment; filename="ledger-${today()}.csv"`,
            'Cache-Control': 'private, no-store',
          },
        );
        return true;
      }

      if (p === '/api/ledger/backup.json') {
        only('GET');
        const {book, revision, transactions} = await store.load();
        const backup = {
          format: 'kyohoon-ledger',
          formatVersion: 1,
          exportedAt: now,
          revision,
          book,
          transactions,
        };
        send(
          res,
          200,
          req.method === 'HEAD' ? '' : JSON.stringify(backup),
          'application/json; charset=utf-8',
          {
            'Content-Disposition': `attachment; filename="ledger-backup-${today()}.json"`,
            'Cache-Control': 'private, no-store',
          },
        );
        return true;
      }

      if (p === '/api/ledger/restore') {
        only('POST');
        const input = await readJson(req, BODY_LIMIT);
        const {book, transactions, unlinked} = validateBackup(input);
        if (input.dryRun === true) {
          const current = await store.load();
          send(res, 200, {
            preview: {
              accounts: book.accounts.length,
              categories: book.categories.length,
              transactions: transactions.length,
              currentAccounts: current.book.accounts.length,
              currentTransactions: current.transactions.length,
              unlinkedPayments: unlinked,
            },
            revision: current.revision,
          });
          return true;
        }
        if (
          !('revision' in input) ||
          (input.revision !== null &&
            (typeof input.revision !== 'string' || !UUID.test(input.revision)))
        )
          throw fail('복원하려면 지금 가계부의 revision이 필요합니다.');
        const revision = await store.restore(book, transactions, input.revision);
        if (!revision)
          return (send(res, 409, {error: CONFLICT, revision: await store.revision()}), true);
        send(res, 200, {revision, transactions: transactions.length});
        return true;
      }

      if (p === '/api/ledger/assistant') {
        only('POST');
        const input = await readJson(req, 40_000);
        const question = typeof input.question === 'string' ? input.question.trim() : '';
        if (!question) throw fail('질문을 입력해 주세요.');
        if (question.length > MESSAGE_LIMIT)
          throw fail(`질문은 ${MESSAGE_LIMIT}자까지 쓸 수 있습니다.`);
        const confirmed = confirmedLlm(input);
        const result = await withLlmSlot(access, async () => {
          const {book, transactions} = await store.load();
          const summary = ledgerSummary(book, transactions, today());
          return llmCall(access, assistantPrompt(summary, question, input.history), confirmed);
        });
        send(res, 200, {answer: result.text, provider: result.provider, model: result.model});
        return true;
      }

      if (p === '/api/ledger/report') {
        only('POST');
        const input = await readJson(req, 2000);
        if (!isMonth(input.month) || input.month > today().slice(0, 7))
          throw fail('리포트를 만들 달을 확인해 주세요.');
        const confirmed = confirmedLlm(input);
        const result = await withLlmSlot(access, async () => {
          const {book, transactions} = await store.load();
          const summary = ledgerSummary(book, transactions, today(), input.month);
          return llmCall(access, reportPrompt(summary), confirmed);
        });
        send(res, 200, {markdown: result.text, provider: result.provider, model: result.model});
        return true;
      }

      // Spending per travel region (transactions tagged trip:<region_id>), for the travel page.
      // Without the ledger table it answers with nothing rather than an error.
      if (p === '/api/ledger/trips') {
        only('GET');
        let data;
        try {
          data = await store.load();
        } catch (error) {
          if (error.code !== 'store_missing') throw error;
          send(res, 200, {trips: {}});
          return true;
        }
        send(res, 200, {trips: tripSpending(data.book, data.transactions)});
        return true;
      }

      throw fail('찾을 수 없습니다.', 404);
    } catch (error) {
      const message = error.ledgerMessage || error.paperMessage;
      // 예상하지 못한 오류는 오류 코드와 작업명만 남긴다 (메시지에 응답 본문이 섞일 수 있음).
      if (!message)
        console.error('ledger route failed', {
          operation: `${req.method} ${p.replace(/[0-9a-f-]{36}/gi, ':id')}`,
          code:
            [error?.code, error?.name].find(v => typeof v === 'string' && /^\w{1,40}$/.test(v)) ||
            'Error',
        });
      send(res, error.status || 503, {
        error: message || '가계부 요청을 처리하지 못했습니다.',
        ...(error.code ? {code: error.code} : {}),
        ...(error.llm ? {llm: error.llm} : {}),
      });
      return true;
    }
  };
}
