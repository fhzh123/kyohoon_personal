// /api/ledger: the owner's household book (docs/ledger/SPEC.md 4장, 8장).
// Every request is checked before the store is touched: signed out → 401, not the owner → 403.
import path from 'node:path';
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {canManageHomeSettings} from '../policy.mjs';
import {kstDay} from '../today/routes.mjs';
import {generate} from '../paper/providers.mjs';
import {readLlmSettings, llmSummary, llmChoice, withKey} from '../llm-settings.mjs';
import {isMonth} from '../../public/ledger/ledger-core.js';
import {demoLedger} from './seed.mjs';
import {tripSpending} from './links.mjs';
import {supabaseStore, localStore} from './store.mjs';
import {fetchQuotes} from './quotes.mjs';
import {
  RECEIPT_BUCKET,
  RECEIPT_TYPES,
  MAX_RECEIPT_BYTES,
  newReceiptPath,
  parseReceiptPath,
  receiptLink,
  receiptPathsIn,
  sniffReceipt,
} from './receipts.mjs';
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
  const receiptDir = path.join(rootDir, 'private/ledger/receipts');
  const receiptFile = receipt => path.join(receiptDir, ...receipt.path.split('/'));
  const supabaseUrl = () => String(environment.SUPABASE_URL || '').replace(/\/$/, '');

  // 예정 거래 (dated after today) are not money that moved yet: the AI sees what the screen counts.
  const settled = transactions => transactions.filter(t => t.date <= today());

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

      if (p === '/api/ledger/quotes') {
        only('POST');
        const input = await readJson(req, 64_000);
        const symbols = Array.isArray(input.symbols) ? input.symbols : [];
        const result = await fetchQuotes(symbols, {fetcher, now});
        send(res, 200, result);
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

      // ------------------------------------------------------------ receipts
      // Step 1: the server picks the file name and hands out a one-time upload address
      // (locally: just the name, and the bytes come to /api/ledger/receipts).
      const storage = (route, options = {}) =>
        authFetch('/storage/v1/' + route, {
          ...options,
          headers: {...bearer(access.token), ...options.headers},
        });
      const storageProblem = async response => {
        const details = await response.json().catch(() => ({}));
        if (/bucket not found/i.test(String(details.message || details.error || '')))
          return fail(
            '영수증 저장소가 아직 준비되지 않았습니다. supabase/ledger-receipts.sql을 먼저 실행해 주세요.',
            503,
            'receipts_missing',
          );
        if (response.status === 401) return fail('로그인이 필요합니다.', 401);
        if (response.status === 403) return fail('영수증을 다룰 권한이 없습니다.', 403);
        return fail('영수증 저장소에 연결하지 못했습니다.', 503);
      };
      if (p === '/api/ledger/receipts/upload') {
        only('POST');
        const input = await readJson(req, 2000);
        if (!RECEIPT_TYPES[input.type])
          throw fail('영수증은 사진(PNG, JPG, GIF, WebP)이나 PDF만 올릴 수 있습니다.', 415);
        if (!Number.isInteger(input.size) || input.size < 12) throw fail('파일을 읽지 못했습니다.');
        if (input.size > MAX_RECEIPT_BYTES) throw fail('영수증은 10MB까지 올릴 수 있습니다.', 413);
        const file = newReceiptPath(input.type, new Date(clock()));
        if (access.mode === 'local') {
          send(res, 200, {local: true, path: file, url: receiptLink(file)});
          return true;
        }
        const response = await storage('object/upload/sign/' + RECEIPT_BUCKET + '/' + file, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: '{}',
        });
        if (!response.ok) throw await storageProblem(response);
        const signed = await response.json();
        if (
          typeof signed.url !== 'string' ||
          !signed.url.startsWith('/object/upload/sign/' + RECEIPT_BUCKET + '/' + file + '?') ||
          !supabaseUrl()
        )
          throw fail('영수증 올리기를 준비하지 못했습니다.', 503);
        send(res, 200, {
          path: file,
          url: receiptLink(file),
          uploadUrl: supabaseUrl() + '/storage/v1' + signed.url,
        });
        return true;
      }
      if (p === '/api/ledger/receipts') {
        // Local preview only: the browser sends the bytes here instead of to Supabase.
        if (method !== 'POST' || access.mode !== 'local')
          throw fail('허용되지 않은 요청입니다.', 405);
        const input = await readJson(req, Math.ceil(MAX_RECEIPT_BYTES / 3) * 4 + 4096);
        const receipt = parseReceiptPath(input.path);
        if (!receipt) throw fail('영수증 경로가 올바르지 않습니다.');
        if (typeof input.base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64))
          throw fail('파일을 읽지 못했습니다.');
        const bytes = Buffer.from(input.base64, 'base64');
        if (bytes.length > MAX_RECEIPT_BYTES)
          throw fail('영수증은 10MB까지 올릴 수 있습니다.', 413);
        if (sniffReceipt(bytes) !== receipt.type)
          throw fail('영수증은 사진(PNG, JPG, GIF, WebP)이나 PDF만 올릴 수 있습니다.', 415);
        await mkdir(path.dirname(receiptFile(receipt)), {recursive: true});
        await writeFile(receiptFile(receipt), bytes, {mode: 0o600, flag: 'wx'});
        send(res, 200, {path: receipt.path, url: receiptLink(receipt.path)});
        return true;
      }
      if (p.startsWith('/api/ledger/receipts/')) {
        let receipt = null;
        try {
          receipt = parseReceiptPath(decodeURIComponent(p.slice('/api/ledger/receipts/'.length)));
        } catch {}
        if (!receipt) throw fail('영수증을 찾을 수 없습니다.', 404);
        if (method === 'DELETE') {
          // Only a file no transaction points at any more can go, so a stale page cannot
          // take away a receipt another transaction still shows.
          const {transactions} = await store.load();
          if (receiptPathsIn(transactions).has(receipt.path))
            throw fail('아직 거래에 붙어 있는 영수증입니다.', 409);
          if (access.mode === 'local') await rm(receiptFile(receipt), {force: true});
          else {
            const response = await storage('object/' + RECEIPT_BUCKET, {
              method: 'DELETE',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({prefixes: [receipt.path]}),
            });
            if (!response.ok) throw await storageProblem(response);
          }
          send(res, 200, {ok: true});
          return true;
        }
        only('GET');
        if (access.mode === 'local') {
          const bytes = await readFile(receiptFile(receipt)).catch(() => {
            throw fail('영수증을 찾을 수 없습니다.', 404);
          });
          const type = sniffReceipt(bytes);
          if (type !== receipt.type) throw fail('영수증을 찾을 수 없습니다.', 404);
          send(res, 200, req.method === 'HEAD' ? '' : bytes, type, {
            'Cache-Control': 'private, max-age=31536000, immutable',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'X-Content-Type-Options': 'nosniff',
          });
          return true;
        }
        // The bytes come straight from Supabase through a private address that lasts five
        // minutes, so a large photo never passes through this function.
        const response = await storage('object/sign/' + RECEIPT_BUCKET + '/' + receipt.path, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({expiresIn: 300}),
        });
        if (!response.ok) {
          if (response.status === 400 || response.status === 404)
            throw fail('영수증을 찾을 수 없습니다.', 404);
          throw await storageProblem(response);
        }
        const signed = await response.json();
        const relative = signed.signedURL || signed.signedUrl;
        if (
          typeof relative !== 'string' ||
          !relative.startsWith('/object/sign/' + RECEIPT_BUCKET + '/' + receipt.path + '?') ||
          !supabaseUrl()
        )
          throw fail('영수증을 불러오지 못했습니다.', 503);
        send(res, 302, '', 'text/plain; charset=utf-8', {
          Location: supabaseUrl() + '/storage/v1' + relative,
          'Cache-Control': 'private, max-age=240',
        });
        return true;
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
          const summary = ledgerSummary(book, settled(transactions), today());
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
          const summary = ledgerSummary(book, settled(transactions), today(), input.month);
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
