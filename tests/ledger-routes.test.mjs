import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, mkdir, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes, randomUUID} from 'node:crypto';
import {ledgerRoutes, ledgerCsv, csvCell} from '../server/ledger/routes.mjs';
import {
  validateBook,
  validateTransaction,
  validateBackup,
  defaultBook,
} from '../server/ledger/validate.mjs';
import {supabaseStore} from '../server/ledger/store.mjs';
import {ledgerSummary, assistantPrompt} from '../server/ledger/assistant.mjs';
import {pageRoutes} from '../server/page-routes.mjs';
import {holdings} from '../public/ledger/ledger-core.js';
import {demoLedger} from '../server/ledger/seed.mjs';
import {encryptKey} from '../server/paper/core.mjs';
import {safeLoginDestination} from '../server/policy.mjs';
import {createHandler} from '../server/app.mjs';

// 2026-12-08 12:00 KST.
const NOW = Date.parse('2026-12-08T03:00:00Z');
const LOCAL = {mode: 'local', role: 'editor', userId: 'localhost'};

function harness({access = LOCAL, demoSeed = false, fetcher, environment = {}, authFetch} = {}) {
  let rootDir;
  const ready = mkdtemp(path.join(tmpdir(), 'ledger-')).then(d => {
    rootDir = d;
  });
  let handle;
  const call = async (pathname, method = 'GET', payload) => {
    await ready;
    handle ??= ledgerRoutes({
      authorize: async () => access,
      rootDir,
      clock: () => NOW,
      demoSeed,
      environment,
      fetcher,
      authFetch,
      bearer: () => ({}),
      body: async (req, max) => {
        const raw = req.payload === undefined ? '' : JSON.stringify(req.payload);
        if (Buffer.byteLength(raw) > max) throw Object.assign(new Error('big'), {status: 413});
        return raw;
      },
      send: (res, status, value, type, extras) => {
        res.status = status;
        res.value = value;
        res.type = type;
        res.headers = extras;
      },
    });
    const res = {};
    const handled = await handle(
      {method, headers: {}, payload},
      res,
      new URL(pathname, 'http://local.invalid'),
    );
    return {handled, ...res};
  };
  return {
    call,
    root: async () => (await ready, rootDir),
    cleanup: async () => {
      await ready;
      await rm(rootDir, {recursive: true, force: true});
    },
  };
}

function sampleBook() {
  const book = defaultBook();
  book.accounts = [
    {
      id: 'bank',
      name: '월급통장',
      kind: 'cash',
      openingBalance: 1000000,
      openingDate: '2026-01-01',
    },
    {id: 'card', name: '카드', kind: 'credit_card', openingBalance: 0, openingDate: '2026-01-01'},
    {id: 'old', name: '옛 통장', kind: 'cash', openingBalance: 0, openingDate: '2026-01-01'},
  ];
  return book;
}
const food = () => defaultBook().categories.find(c => c.kind === 'expense' && !c.parentId).id;

async function setup(call) {
  const r = await call('/api/ledger/book', 'PUT', {book: sampleBook(), revision: null});
  assert.equal(r.status, 200, JSON.stringify(r.value));
  return r.value.revision;
}

test('ledger API: 비로그인 401, 주인이 아니면 403, 다른 주소는 넘김', async t => {
  for (const [access, status] of [
    [null, 401],
    [{mode: 'supabase', role: 'editor', isOwner: false}, 403],
    [{mode: 'supabase', role: 'selectstar_reader', isOwner: true}, 403],
  ]) {
    let touched = false;
    const h = harness({access, fetcher: () => (touched = true)});
    t.after(h.cleanup);
    for (const [p, m] of [
      ['/api/ledger', 'GET'],
      ['/api/ledger/book', 'PUT'],
      ['/api/ledger/transactions', 'POST'],
      ['/api/ledger/export.csv', 'GET'],
      ['/api/ledger/assistant', 'POST'],
    ]) {
      const r = await h.call(p, m, {});
      assert.equal(r.status, status, `${p} ${m}`);
    }
    assert.equal(touched, false);
  }
  const h = harness();
  t.after(h.cleanup);
  assert.equal((await h.call('/api/today')).handled, false);
  assert.equal((await h.call('/api/ledgerx')).handled, false);
  assert.equal(safeLoginDestination('/personal/ledger'), '/personal/ledger');
});

test('ledger 페이지: 비로그인은 로그인으로, 주인이 아니면 403, PATCH·DELETE 허용', async () => {
  const handler = createHandler({environment: {}, localPreview: false});
  const run = async (method, url) => {
    const res = {
      headers: {},
      writeHead(status, headers) {
        this.status = status;
        Object.assign(this.headers, headers);
      },
      end(body) {
        this.body = body;
      },
      setHeader() {},
    };
    await handler(
      {method, url, headers: {host: 'local.invalid', origin: 'http://local.invalid'}},
      res,
    );
    return res;
  };
  const page = await run('GET', '/personal/ledger');
  assert.equal(page.status, 303);
  assert.equal(page.headers.Location, '/login?next=%2Fpersonal%2Fledger');
  const api = await run('PATCH', '/api/ledger/transactions/' + randomUUID());
  assert.notEqual(api.status, 405);
});

test('book 저장: revision 충돌은 409, 거래가 있는 계좌는 삭제 불가, 병합은 한 번에', async t => {
  const {call, cleanup} = harness();
  t.after(cleanup);
  let r = await call('/api/ledger');
  assert.equal(r.value.ready, true);
  assert.equal(r.value.revision, null);
  assert.ok(r.value.book.categories.length > 5);
  const revision = await setup(call);
  r = await call('/api/ledger/book', 'PUT', {book: sampleBook(), revision: null});
  assert.equal(r.status, 409);
  assert.equal(r.value.revision, revision);

  r = await call('/api/ledger/transactions', 'POST', {
    items: [
      {date: '2026-12-01', kind: 'expense', amount: 5000, accountId: 'old', categoryId: food()},
    ],
  });
  assert.equal(r.status, 200);
  const txRevision = r.value.revision;
  assert.notEqual(txRevision, revision, '거래가 바뀌면 revision도 바뀜');
  r = await call('/api/ledger/book', 'PUT', {book: sampleBook(), revision});
  assert.equal(r.status, 409, '거래 추가 뒤 옛 revision으로는 저장할 수 없음');

  const without = sampleBook();
  without.accounts = without.accounts.filter(a => a.id !== 'old');
  r = await call('/api/ledger/book', 'PUT', {book: without, revision: txRevision});
  assert.equal(r.status, 409);
  assert.match(r.value.error, /보관하거나/);
  r = await call('/api/ledger/book', 'PUT', {
    book: without,
    revision: txRevision,
    merge: {accounts: {old: 'bank'}},
  });
  assert.equal(r.status, 200, JSON.stringify(r.value));
  assert.equal(r.value.moved, 1);
  r = await call('/api/ledger');
  assert.equal(r.value.transactions[0].accountId, 'bank');
  assert.equal(r.value.revision, (await call('/api/ledger')).value.revision);

  const big = sampleBook();
  big.dismissedInsights = Array.from({length: 1000}, (_, i) => `${i}`.padEnd(190, 'x'));
  big.accounts[0].name = 'x'.repeat(61);
  r = await call('/api/ledger/book', 'PUT', {book: big, revision: r.value.revision});
  assert.equal(r.status, 400);
});

test('거래 검증: 금액·날짜·종류·이체·분할·uuid·참조', async t => {
  const {call, cleanup} = harness();
  t.after(cleanup);
  await setup(call);
  const base = {date: '2026-12-01', kind: 'expense', amount: 1000, accountId: 'bank'};
  const bad = [
    {...base, amount: -1},
    {...base, amount: 1.5},
    {...base, amount: 1e12 + 1},
    {...base, date: '2026-02-30'},
    {...base, kind: 'gift'},
    {...base, kind: 'transfer'},
    {...base, kind: 'transfer', toAccountId: 'bank'},
    {...base, id: 'not-a-uuid'},
    {...base, accountId: 'nope'},
    {...base, categoryId: 'nope'},
    {...base, name: 'x'.repeat(201)},
    {
      ...base,
      splits: [
        {amount: 400, categoryId: null},
        {amount: 500, categoryId: null},
      ],
    },
    {...base, kind: 'trade', trade: {symbol: 'AAA', side: 'hold', quantity: 1, price: 1}},
  ];
  for (const item of bad) {
    const r = await call('/api/ledger/transactions', 'POST', {items: [item]});
    assert.equal(r.status, 400, JSON.stringify(item));
    assert.ok(r.value.error);
  }
  const tooMany = Array.from({length: 2001}, () => base);
  assert.equal((await call('/api/ledger/transactions', 'POST', {items: tooMany})).status, 413);
  const ok = await call('/api/ledger/transactions', 'POST', {
    items: [
      {
        ...base,
        splits: [
          {amount: 400, categoryId: food()},
          {amount: 600, categoryId: null},
        ],
      },
      {...base, kind: 'transfer', toAccountId: 'card', categoryId: food()},
    ],
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.value));
  assert.equal(ok.value.items.length, 2);
  assert.equal(ok.value.items[1].categoryId, null, '이체에는 카테고리가 없음');
  assert.match(ok.value.items[0].id, /^[0-9a-f-]{36}$/);
});

test('거래: 같은 id는 건너뜀, 고치기·지우기·일괄, valuation은 계좌·날짜당 하나', async t => {
  const {call, cleanup, root} = harness();
  t.after(cleanup);
  await setup(call);
  const id = randomUUID();
  const item = {
    id,
    date: '2026-12-02',
    kind: 'expense',
    amount: 3000,
    accountId: 'bank',
    name: '커피',
  };
  let r = await call('/api/ledger/transactions', 'POST', {items: [item, item]});
  assert.equal(r.value.items.length, 1);
  r = await call('/api/ledger/transactions', 'POST', {items: [item]});
  assert.equal(r.value.items.length, 0);
  assert.equal(r.value.skipped, 1);

  r = await call(`/api/ledger/transactions/${id}`, 'PATCH', {amount: 3500, locked: true});
  assert.equal(r.status, 200);
  assert.equal(r.value.item.amount, 3500);
  assert.equal(r.value.item.locked, true);
  assert.equal(r.value.item.createdAt, new Date(NOW).toISOString());
  assert.equal(
    (await call(`/api/ledger/transactions/${id}`, 'PATCH', {id: randomUUID()})).status,
    400,
  );
  assert.equal((await call(`/api/ledger/transactions/${id}`, 'PATCH', {amount: -5})).status, 400);
  assert.equal(
    (await call(`/api/ledger/transactions/${randomUUID()}`, 'PATCH', {amount: 5})).status,
    404,
  );
  assert.equal((await call('/api/ledger/transactions/abc', 'DELETE')).status, 404);

  const val = {date: '2026-12-03', kind: 'valuation', amount: 0, accountId: 'bank'};
  assert.equal((await call('/api/ledger/transactions', 'POST', {items: [val]})).status, 200);
  r = await call('/api/ledger/transactions', 'POST', {items: [val]});
  assert.equal(r.status, 400);
  assert.match(r.value.error, /잔액 조정/);

  const other = randomUUID();
  await call('/api/ledger/transactions', 'POST', {items: [{...item, id: other}]});
  r = await call('/api/ledger/transactions/bulk', 'POST', {
    ids: [id, other],
    patch: {categoryId: food(), tags: ['여행']},
  });
  assert.equal(r.value.count, 2);
  assert.equal(
    (await call('/api/ledger/transactions/bulk', 'POST', {ids: [id], patch: {amount: 1}})).status,
    400,
  );
  r = await call('/api/ledger/transactions/bulk', 'POST', {ids: [other], delete: true});
  assert.equal(r.value.count, 1);
  r = await call(`/api/ledger/transactions/${id}`, 'DELETE');
  assert.deepEqual([r.status, r.value.ok], [200, true]);
  r = await call('/api/ledger');
  assert.equal(r.value.transactions.length, 1);
  const file = JSON.parse(
    await readFile(path.join(await root(), 'private/ledger/state.json'), 'utf8'),
  );
  assert.equal(file.revision, r.value.revision);
  assert.equal(file.transactions.length, 1);
});

test('CSV 내보내기와 백업·복원 (미리보기, revision 409, 원자 교체)', async t => {
  const {call, cleanup} = harness();
  t.after(cleanup);
  await setup(call);
  await call('/api/ledger/transactions', 'POST', {
    items: [
      {
        date: '2026-12-02',
        kind: 'expense',
        amount: 3000,
        accountId: 'bank',
        name: '=HYPERLINK("x")',
        memo: '쉼표, "따옴표"',
      },
    ],
  });
  let r = await call('/api/ledger/export.csv');
  assert.equal(r.type, 'text/csv; charset=utf-8');
  assert.equal(r.headers['Content-Disposition'], 'attachment; filename="ledger-2026-12-08.csv"');
  assert.match(r.headers['Cache-Control'], /no-store/);
  assert.ok(r.value.startsWith('﻿날짜,'));
  assert.match(r.value, /'=HYPERLINK\(""x""\)/);
  assert.match(r.value, /"쉼표, ""따옴표"""/);
  assert.equal(csvCell('-3'), "'-3");
  assert.equal(csvCell(-3, {free: false}), '-3');

  r = await call('/api/ledger/backup.json');
  assert.equal(
    r.headers['Content-Disposition'],
    'attachment; filename="ledger-backup-2026-12-08.json"',
  );
  const backup = JSON.parse(r.value);
  assert.equal(backup.format, 'kyohoon-ledger');
  assert.equal(backup.formatVersion, 1);

  const {book, transactions} = demoLedger('2026-12-08');
  const incoming = {format: 'kyohoon-ledger', formatVersion: 1, book, transactions};
  r = await call('/api/ledger/restore', 'POST', {...incoming, dryRun: true});
  assert.equal(r.status, 200, JSON.stringify(r.value));
  assert.equal(r.value.preview.transactions, transactions.length);
  assert.equal(r.value.preview.currentTransactions, 1);
  assert.equal((await call('/api/ledger/restore', 'POST', incoming)).status, 400, 'revision 필수');
  r = await call('/api/ledger/restore', 'POST', {...incoming, revision: randomUUID()});
  assert.equal(r.status, 409);
  r = await call('/api/ledger/restore', 'POST', {...incoming, revision: backup.revision});
  assert.equal(r.status, 200);
  r = await call('/api/ledger');
  assert.equal(r.value.transactions.length, transactions.length);

  const dup = {
    ...incoming,
    transactions: [transactions[0], transactions[0]],
    revision: r.value.revision,
  };
  assert.match((await call('/api/ledger/restore', 'POST', dup)).value.error, /두 번/);
  const orphan = {
    ...incoming,
    transactions: [{...transactions[0], accountId: 'ghost'}],
    revision: r.value.revision,
  };
  assert.equal((await call('/api/ledger/restore', 'POST', orphan)).status, 400);
  assert.equal(
    (await call('/api/ledger/restore', 'POST', {...incoming, format: 'other', revision: null}))
      .status,
    400,
  );
});

test('로컬 개발: 비어 있으면 예시 가계부를 저장해 보여 줌', async t => {
  const {call, cleanup} = harness({demoSeed: true});
  t.after(cleanup);
  const r = await call('/api/ledger');
  assert.equal(r.value.ready, true);
  assert.ok(r.value.transactions.length > 100);
  assert.ok(r.value.revision);
  const again = await call('/api/ledger');
  assert.equal(again.value.revision, r.value.revision, '한 번 저장하면 그대로');
});

test('시드 데이터는 서버 검증을 통과한다', () => {
  const {book, transactions} = demoLedger('2026-12-08');
  const clean = validateBook(book);
  for (const tx of transactions) validateTransaction(tx, {book: clean});
  validateBackup({format: 'kyohoon-ledger', formatVersion: 1, book, transactions});
});

test('AI: 집계만 보내고, LLM이 없으면 안내', async t => {
  const {book, transactions} = demoLedger('2026-12-08');
  const summary = ledgerSummary(book, transactions, '2026-12-08');
  const json = JSON.stringify(summary);
  const secrets = [
    ...book.accounts.map(a => a.name),
    ...book.bills.map(b => b.name),
    ...book.goals.map(g => g.name),
    ...transactions.flatMap(tx => [tx.merchant, tx.memo]).filter(s => s && s.length > 3),
  ];
  const categoryNames = new Set(book.categories.map(c => c.name));
  for (const secret of new Set(secrets))
    if (![...categoryNames].some(n => n.includes(secret)))
      assert.ok(!json.includes(secret), `요약에 "${secret}"`);
  const prompt = assistantPrompt(
    summary,
    '이번 달 어때?',
    Array.from({length: 15}, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user',
      text: 'y'.repeat(3000),
    })),
  );
  assert.equal((prompt.user.match(/^사용자: |^도우미: /gm) || []).length, 10);
  assert.ok(!prompt.user.includes('y'.repeat(2001)));

  const missing = harness();
  t.after(missing.cleanup);
  const ok = {confirmedProvider: 'openai', confirmedModel: 'any'};
  let r = await missing.call('/api/ledger/assistant', 'POST', {question: '안녕', ...ok});
  assert.equal(r.status, 400);
  assert.match(r.value.error, /API 키/);
  assert.equal((await missing.call('/api/ledger/assistant', 'POST', {question: ''})).status, 400);
  assert.equal((await missing.call('/api/ledger/report', 'POST', {month: '2027-01'})).status, 400);

  const environment = {PAPER_ENCRYPTION_KEY: randomBytes(32).toString('base64')};
  const sent = [];
  const fetcher = async (url, options) => {
    sent.push(JSON.parse(options.body));
    return new Response(
      JSON.stringify({
        status: 'completed',
        output: [{content: [{type: 'output_text', text: '## 요약\n좋아요'}]}],
      }),
      {status: 200},
    );
  };
  const h = harness({fetcher, environment, demoSeed: true});
  t.after(h.cleanup);
  const root = await h.root();
  await mkdir(path.join(root, 'private/paper'), {recursive: true});
  await writeFile(
    path.join(root, 'private/paper/state.json'),
    JSON.stringify({
      projects: [],
      settings: {
        config: {provider: 'openai'},
        encrypted_keys: {openai: encryptKey('sk-test', 'localhost', 'openai', environment)},
      },
    }),
  );
  r = await h.call('/api/ledger');
  assert.deepEqual(r.value.llm, {provider: 'openai', model: r.value.llm.model, configured: true});
  const confirmed = {confirmedProvider: 'openai', confirmedModel: r.value.llm.model};
  // 최종 리뷰 A-8: 확인한 제공사·모델이 없으면 400, 실제 설정과 다르면 외부 전송 전에 409
  for (const [url, extra] of [
    ['/api/ledger/report', {month: '2026-11'}],
    ['/api/ledger/assistant', {question: '식비 어때?'}],
  ]) {
    assert.equal((await h.call(url, 'POST', extra)).status, 400);
    assert.equal((await h.call(url, 'POST', {...extra, confirmedProvider: 'openai'})).status, 400);
    for (const wrong of [
      {...confirmed, confirmedProvider: 'anthropic'},
      {...confirmed, confirmedModel: 'other-model'},
    ]) {
      const c = await h.call(url, 'POST', {...extra, ...wrong});
      assert.equal(c.status, 409, JSON.stringify(c.value));
      assert.equal(c.value.code, 'llm_changed');
      assert.deepEqual(c.value.llm, {provider: 'openai', model: confirmed.confirmedModel});
    }
  }
  assert.equal(sent.length, 0, '거절된 요청은 밖으로 나가지 않음');
  r = await h.call('/api/ledger/report', 'POST', {month: '2026-11', ...confirmed});
  assert.equal(r.status, 200, JSON.stringify(r.value));
  assert.equal(r.value.markdown, '## 요약\n좋아요');
  r = await h.call('/api/ledger/assistant', 'POST', {
    question: '식비 어때?',
    history: [{role: 'user', text: 'hi'}],
    ...confirmed,
  });
  assert.equal(r.value.answer, '## 요약\n좋아요');
  const body = JSON.stringify(sent);
  assert.ok(!body.includes('월급통장') && !body.includes('sk-test'));
});

test('Supabase 저장소: 테이블이 없으면 ready:false, 그 밖의 오류는 503, 1,000건씩 끝까지 조회', async () => {
  const rows = Array.from({length: 2300}, (_, i) => ({data: {id: `id${i}`, date: '2026-01-01'}}));
  const calls = [];
  const fake =
    mode =>
    async (p, options = {}) => {
      calls.push([p, options.method || 'GET']);
      if (mode === 'missing')
        return new Response(JSON.stringify({code: 'PGRST205'}), {status: 404});
      if (mode === 'down') return new Response('{}', {status: 500});
      if (p.startsWith('/rest/v1/ledger_book'))
        return new Response(JSON.stringify([{book: {version: 1}, revision: 'r1'}]));
      const offset = Number(new URL(p, 'http://x').searchParams.get('offset'));
      return new Response(JSON.stringify(rows.slice(offset, offset + 1000)));
    };
  const store = supabaseStore({authFetch: fake('ok'), bearer: () => ({}), token: 't'});
  const data = await store.load();
  assert.equal(data.transactions.length, 2300);
  assert.equal(data.revision, 'r1');

  const owner = {mode: 'supabase', role: 'editor', isOwner: true, userId: 'u', token: 't'};
  for (const [mode, status, ready] of [
    ['missing', 200, false],
    ['down', 503, undefined],
  ]) {
    const handle = ledgerRoutes({
      authorize: async () => owner,
      authFetch: fake(mode),
      bearer: () => ({}),
      clock: () => NOW,
      body: async () => '',
      send: (res, s, value) => Object.assign(res, {status: s, value}),
    });
    const res = {};
    await handle({method: 'GET', headers: {}}, res, new URL('http://x/api/ledger'));
    assert.equal(res.status, status);
    assert.equal(res.value.ready, ready);
  }
});

test('ledgerCsv는 계좌·카테고리 이름을 씀', () => {
  const book = sampleBook();
  const csv = ledgerCsv(book, [
    {
      date: '2026-12-01',
      kind: 'transfer',
      amount: 10,
      accountId: 'bank',
      toAccountId: 'card',
      tags: ['a', 'b'],
    },
  ]);
  assert.match(csv, /2026-12-01,이체,10,월급통장,카드,,,,a b,,/);
});

test('리뷰 2: 불완전한 백업은 복원하지 않음', async t => {
  const {call, cleanup} = harness();
  t.after(cleanup);
  const revision = await setup(call);
  const {book, transactions} = demoLedger('2026-12-08');
  const full = {format: 'kyohoon-ledger', formatVersion: 1, book, transactions, revision};
  const cases = [
    {format: 'kyohoon-ledger', formatVersion: 1, book: {}, transactions: [], revision},
    {book, transactions, revision},
    {...full, formatVersion: undefined},
    {...full, transactions: undefined},
    {...full, book: {...book, accounts: undefined}},
    {...full, book: {...book, accounts: null}},
  ];
  // 없는 거래를 가리키는 납부 기록은 거절하지 않고 연결만 지운다 (재리뷰 3).
  for (const input of cases) {
    const r = await call('/api/ledger/restore', 'POST', input);
    assert.equal(r.status, 400, JSON.stringify(r.value));
  }
  assert.equal((await call('/api/ledger')).value.revision, revision, '아무것도 바뀌지 않음');
  assert.equal((await call('/api/ledger/restore', 'POST', full)).status, 200);
});

test('리뷰 4: 병합 결과가 충돌하면 아무것도 쓰지 않음', async t => {
  const {call, cleanup} = harness();
  t.after(cleanup);
  await setup(call);
  await call('/api/ledger/transactions', 'POST', {
    items: [
      {date: '2026-12-01', kind: 'valuation', amount: 10, accountId: 'old'},
      {date: '2026-12-01', kind: 'valuation', amount: 20, accountId: 'bank'},
    ],
  });
  const before = (await call('/api/ledger')).value;
  const without = sampleBook();
  without.accounts = without.accounts.filter(a => a.id !== 'old');
  const r = await call('/api/ledger/book', 'PUT', {
    book: without,
    revision: before.revision,
    merge: {accounts: {old: 'bank'}},
  });
  assert.equal(r.status, 400);
  assert.match(r.value.error, /잔액 조정/);
  const after = (await call('/api/ledger')).value;
  assert.equal(after.revision, before.revision);
  assert.ok(after.book.accounts.some(a => a.id === 'old'));
});

test('리뷰 5: 같은 날 매수→매도 순서가 저장되고, 매매 금액은 서버 산식', async t => {
  const {call, cleanup} = harness();
  t.after(cleanup);
  const book = sampleBook();
  book.accounts.push({
    id: 'broker',
    name: '증권',
    kind: 'investment',
    openingBalance: 0,
    openingDate: '2026-01-01',
  });
  await call('/api/ledger/book', 'PUT', {book, revision: null});
  const trade = (side, quantity, price, fee, id) => ({
    id,
    date: '2026-12-02',
    kind: 'trade',
    amount: 1, // 무시되고 산식으로 바뀜
    accountId: 'broker',
    trade: {symbol: 'aaa', side, quantity, price, fee},
  });
  // 매도의 uuid가 더 작아서 날짜·id 순으로 읽으면 매도가 먼저 온다.
  const r = await call('/api/ledger/transactions', 'POST', {
    items: [
      trade('buy', 3, 1000.4, 10, 'ffffffff-ffff-4fff-bfff-ffffffffffff'),
      trade('sell', 3, 1200, 15, '00000000-0000-4000-8000-000000000000'),
    ],
  });
  assert.equal(r.status, 200, JSON.stringify(r.value));
  assert.deepEqual(
    r.value.items.map(tx => tx.amount),
    [3011, 3585],
  );
  assert.ok(r.value.items[0].seq < r.value.items[1].seq);
  const loaded = (await call('/api/ledger')).value;
  assert.equal(loaded.transactions[0].trade.side, 'sell');
  assert.equal(holdings(loaded.book, loaded.transactions).items.length, 0);
  const bad = await call('/api/ledger/transactions', 'POST', {
    items: [trade('sell', 1, 10, 20, randomUUID())],
  });
  assert.equal(bad.status, 400);
});

test('재리뷰 4: 따로 온 요청(같은 밀리초)도 순번이 겹치지 않고, 보낸 seq는 무시, 복원 시 정규화', async t => {
  const {call, cleanup} = harness(); // clock이 고정이라 모든 요청이 같은 밀리초
  t.after(cleanup);
  const book = sampleBook();
  book.accounts.push({
    id: 'broker',
    name: '증권',
    kind: 'investment',
    openingBalance: 0,
    openingDate: '2026-01-01',
  });
  await call('/api/ledger/book', 'PUT', {book, revision: null});
  const trade = (side, id, seq) => ({
    id,
    date: '2026-12-02',
    kind: 'trade',
    amount: 0,
    accountId: 'broker',
    seq,
    trade: {symbol: 'AAA', side, quantity: 1, price: 100, fee: 0},
  });
  const [buy, sell] = await Promise.all([
    call('/api/ledger/transactions', 'POST', {
      items: [trade('buy', 'ffffffff-ffff-4fff-bfff-ffffffffffff', 9e15)],
    }),
    call('/api/ledger/transactions', 'POST', {
      items: [trade('sell', '00000000-0000-4000-8000-000000000000', 0)],
    }),
  ]);
  assert.equal(buy.status, 200, JSON.stringify(buy.value));
  assert.equal(sell.status, 200, JSON.stringify(sell.value));
  assert.ok(buy.value.items[0].seq < sell.value.items[0].seq, '도착 순서대로, 보낸 seq 무시');
  let loaded = (await call('/api/ledger')).value;
  assert.equal(holdings(loaded.book, loaded.transactions).items.length, 0, '전량 매도 후 0주');
  // PATCH로 seq를 바꿀 수 없다
  const id = buy.value.items[0].id;
  assert.equal((await call('/api/ledger/transactions/' + id, 'PATCH', {seq: 999})).status, 400);
  const r = await call('/api/ledger/transactions/' + id, 'PATCH', {memo: 'm'});
  assert.equal(r.status, 200, JSON.stringify(r.value));
  loaded = (await call('/api/ledger')).value;
  assert.equal(loaded.transactions.find(tx => tx.id === id).seq, buy.value.items[0].seq);
  // 복원: 큰 seq와 없는 seq가 섞여도 1부터 순서대로
  const backup = JSON.parse((await call('/api/ledger/backup.json')).value);
  backup.transactions = backup.transactions.map((tx, i) => ({...tx, seq: i ? undefined : 8e15}));
  const done = await call('/api/ledger/restore', 'POST', {...backup});
  assert.equal(done.status, 200, JSON.stringify(done.value));
  loaded = (await call('/api/ledger')).value;
  assert.deepEqual(loaded.transactions.map(tx => tx.seq).sort(), [1, 2]);
});

test('리뷰 6: from 필터 없이 항상 전체 거래', async t => {
  const {call, cleanup} = harness();
  t.after(cleanup);
  await setup(call);
  await call('/api/ledger/transactions', 'POST', {
    items: [{date: '2026-01-05', kind: 'income', amount: 10, accountId: 'bank'}],
  });
  const r = await call('/api/ledger?from=2026-12-01');
  assert.equal(r.value.transactions.length, 1);
});

test('리뷰 7: AI 집계는 스펙 8장 6·17번의 항목만', () => {
  const {book, transactions} = demoLedger('2026-12-08');
  const summary = ledgerSummary(book, transactions, '2026-12-08');
  assert.deepEqual(Object.keys(summary).sort(), [
    'bills',
    'budget',
    'cashflow',
    'goals',
    'insights',
    'month',
    'monthIncomplete',
    'netWorth',
    'recentMonths',
    'spendingVsNormal',
    'today',
  ]);
  assert.deepEqual(Object.keys(summary.netWorth).sort(), ['assets', 'liabilities', 'netWorth']);
  for (const goal of summary.goals) {
    assert.match(goal.goal, /^목표 \d+$/);
    assert.deepEqual(Object.keys(goal).sort(), ['goal', 'monthlyNeeded', 'pct', 'status']);
  }
  for (const item of summary.insights)
    assert.deepEqual(Object.keys(item).sort(), ['severity', 'type']);
});

test('리뷰 10: 로그인 서비스 장애는 401이 아니라 5xx', async () => {
  const outage = async () => {
    throw Object.assign(new Error('auth down'), {status: 503});
  };
  const handle = ledgerRoutes({
    authorize: outage,
    clock: () => NOW,
    body: async () => '',
    send: (res, status, value) => Object.assign(res, {status, value}),
  });
  const res = {};
  await handle({method: 'GET', headers: {}}, res, new URL('http://x/api/ledger'));
  assert.equal(res.status, 503);
  const pages = pageRoutes({
    authorize: outage,
    send: () => {},
    redirect: () => assert.fail('로그인으로 보내면 안 됨'),
    page: () => assert.fail('페이지를 그리면 안 됨'),
    environment: {},
    clock: () => NOW,
  });
  await assert.rejects(
    pages({method: 'GET', headers: {}}, {}, new URL('http://x/personal/ledger')),
    e => e.status === 503,
  );
});

test('리뷰 11: 전각 수식 문자, 앞 공백, LF로 시작하는 셀도 막음', () => {
  for (const value of ['＝1+1', '＋1', '－1', '＠SUM(A1)', '  =1', '\n=1', '\r=1', '\t=1', '　=1'])
    assert.ok(csvCell(value).replace(/^"/, '').startsWith("'"), JSON.stringify(value));
  assert.equal(csvCell('a\nb'), '"a\nb"');
  assert.equal(csvCell('평범한 메모'), '평범한 메모');
});

test('리뷰 1·3·4: Supabase 쓰기는 모두 잠금 함수(RPC) 한 번, 테이블 직접 쓰기 없음', async () => {
  const calls = [];
  let revision = 'r1';
  const authFetch = async (p, options = {}) => {
    const method = options.method || 'GET';
    calls.push({p, method, body: options.body ? JSON.parse(options.body) : null});
    if (p.startsWith('/rest/v1/rpc/ledger_write'))
      return Response.json({
        revision: 'r2',
        inserted: [calls.at(-1).body.p_insert[0]?.id].filter(Boolean),
        updated: 0,
        deleted: 0,
      });
    if (p.startsWith('/rest/v1/rpc/')) return Response.json('r3');
    if (p.startsWith('/rest/v1/ledger_book')) {
      const out = Response.json([{book: {version: 1}, revision}]);
      return out;
    }
    return Response.json([]);
  };
  const store = supabaseStore({authFetch, bearer: () => ({}), token: 't'});
  const tx = {id: randomUUID(), date: '2026-12-01', kind: 'expense', amount: 1, accountId: 'bank'};
  assert.equal((await store.insert([tx])).revision, 'r2');
  await store.updateMany([tx]);
  await store.removeMany([tx.id]);
  assert.equal(await store.saveBook({version: 1}, 'r1', [tx]), 'r3');
  assert.equal(await store.restore({version: 1}, [tx], 'r1'), 'r3');
  const writes = calls.filter(c => c.method !== 'GET');
  assert.ok(
    writes.every(c => c.p.startsWith('/rest/v1/rpc/')),
    JSON.stringify(writes.map(c => c.p)),
  );
  const save = writes.find(c => c.p.endsWith('ledger_save_book'));
  assert.deepEqual(save.body.p_moves, [tx]);

  // 조회 중에 revision이 바뀌면 다시 읽는다 (일관된 스냅샷).
  let reads = 0;
  const shifting = async p => {
    if (p.startsWith('/rest/v1/ledger_book')) {
      reads += 1;
      return Response.json([{book: {version: 1}, revision: reads === 2 ? 'moved' : 'same'}]);
    }
    return Response.json([]);
  };
  const data = await supabaseStore({authFetch: shifting, bearer: () => ({}), token: 't'}).load();
  assert.equal(data.revision, 'same');
  assert.equal(reads, 4);
});

test('재리뷰 1: 복원 필수 값이 null이거나 형식이 틀리면 거절', () => {
  const {book, transactions} = demoLedger('2026-12-08');
  const backup = patch => ({
    format: 'kyohoon-ledger',
    formatVersion: 1,
    book: {...book, ...patch},
    transactions,
  });
  for (const [patch, pattern] of [
    [{accounts: null}, /accounts가 없습니다/],
    [{categories: null}, /categories가 없습니다/],
    [{bills: {}}, /bills의 형식/],
    [{budgets: []}, /budgets의 형식/],
    [{settings: 'x'}, /settings의 형식/],
  ])
    assert.throws(
      () => validateBackup(backup(patch)),
      e => pattern.test(e.ledgerMessage),
    );
  validateBackup(backup({}));
});

test('재리뷰 3: 납부 거래를 지우면 청구서 연결도 함께 정리되고, 내보낸 백업이 다시 복원된다', async t => {
  const h = harness();
  t.after(h.cleanup);
  const {call} = h;
  let revision = await setup(call);
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const tx = id => ({
    id,
    date: '2026-12-01',
    kind: 'expense',
    amount: 1000,
    accountId: 'bank',
    categoryId: food(),
  });
  let r = await call('/api/ledger/transactions', 'POST', {items: ids.map(tx)});
  assert.equal(r.status, 200, JSON.stringify(r.value));
  revision = r.value.revision;
  const book = (await call('/api/ledger')).value.book;
  const paid = id => ({status: 'paid', amount: 1000, transactionId: id});
  book.bills = [
    {
      id: 'phone',
      name: '통신비',
      kind: 'bill',
      amount: 1000,
      cadence: 'monthly',
      interval: 1,
      day: 1,
      startDate: '2026-01-01',
      accountId: 'bank',
      autopay: false,
      payments: {
        '2026-10-01': paid(ids[0]),
        '2026-11-01': paid(ids[1]),
        '2026-12-01': paid(ids[2]),
      },
    },
  ];
  r = await call('/api/ledger/book', 'PUT', {book, revision});
  assert.equal(r.status, 200, JSON.stringify(r.value));
  assert.equal((await call('/api/ledger/transactions/' + ids[0], 'DELETE')).status, 200);
  r = await call('/api/ledger/transactions/bulk', 'POST', {ids: [ids[1]], delete: true});
  assert.equal(r.status, 200);
  const payments = (await call('/api/ledger')).value.book.bills[0].payments;
  assert.equal(payments['2026-10-01'].transactionId, null);
  assert.equal(payments['2026-10-01'].status, 'paid', '납부 상태는 유지');
  assert.equal(payments['2026-11-01'].transactionId, null);
  assert.equal(payments['2026-12-01'].transactionId, ids[2]);

  const backup = JSON.parse((await call('/api/ledger/backup.json')).value);
  r = await call('/api/ledger/restore', 'POST', {...backup, dryRun: true});
  assert.equal(r.status, 200, JSON.stringify(r.value));
  assert.equal(r.value.preview.unlinkedPayments, 0);
  r = await call('/api/ledger/restore', 'POST', {...backup, revision: r.value.revision});
  assert.equal(r.status, 200, JSON.stringify(r.value));

  // 수정 전에 내보낸 백업(지워진 거래를 가리키는 납부 기록)도 연결만 지우고 복원
  const old = structuredClone(backup);
  old.book.bills[0].payments['2026-10-01'].transactionId = ids[0];
  r = await call('/api/ledger/restore', 'POST', {...old, dryRun: true});
  assert.equal(r.status, 200, JSON.stringify(r.value));
  assert.equal(r.value.preview.unlinkedPayments, 1);
});

test('프론트 리뷰 6: 청구서 url은 http(s)만 (저장·복원)', () => {
  const {book, transactions} = demoLedger('2026-12-08');
  const withUrl = url => ({...book, bills: [{...book.bills[0], url}]});
  for (const url of [
    'javascript:alert(1)',
    'data:text/html,x',
    '//evil.test',
    ' JAVASCRIPT:x',
    'https://',
    'http:// ',
    'ftp://a.b',
  ]) {
    assert.throws(() => validateBook(withUrl(url)), /http/);
    assert.throws(
      () =>
        validateBackup({
          format: 'kyohoon-ledger',
          formatVersion: 1,
          book: withUrl(url),
          transactions,
        }),
      e => /http/.test(e.ledgerMessage),
    );
  }
  for (const url of ['https:example.com', 'http:a.b/c', 'https://a b.com', 'https://a.com/"x'])
    assert.throws(() => validateBook(withUrl(url)), /http/, url);
  for (const [url, href] of [
    ['https://pay.example.com/x', 'https://pay.example.com/x'],
    ['HTTP://A.b', 'http://a.b/'],
    ['https://예시.한국/요금', 'https://xn--vv4b11d.xn--3e0b707e/%EC%9A%94%EA%B8%88'],
    ['', ''],
  ]) {
    assert.equal(validateBook(withUrl(url)).bills[0].url, href);
    const restored = validateBackup({
      format: 'kyohoon-ledger',
      formatVersion: 1,
      book: withUrl(url),
      transactions,
    });
    assert.equal(restored.book.bills[0].url, href);
  }
});

test('최종 리뷰 C: 예상 못 한 오류 로그에는 오류 코드와 작업명만', async t => {
  const logs = [];
  const original = console.error;
  console.error = (...args) => logs.push(args);
  t.after(() => (console.error = original));
  const secret = 'body-secret-월급통장';
  const handle = ledgerRoutes({
    authorize: async () => ({mode: 'supabase', role: 'editor', isOwner: true, token: 't'}),
    authFetch: async () => new Response('{"oops": "' + secret, {status: 200}),
    bearer: () => ({}),
    rootDir: '.',
    clock: () => NOW,
    body: async () => '',
    send: (res, status, value) => Object.assign(res, {status, value}),
  });
  const res = {};
  await handle({method: 'GET', headers: {}}, res, new URL('http://x/api/ledger'));
  assert.equal(res.status, 503);
  assert.equal(logs.length, 1);
  const text = JSON.stringify(logs);
  assert.ok(!text.includes(secret) && !text.includes('oops'), text);
  assert.deepEqual(logs[0][1], {operation: 'GET /api/ledger', code: 'SyntaxError'});
});

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

test('영수증 (로컬): 이름은 서버가 정하고, 내용이 형식과 맞아야 저장, 붙은 파일은 못 지움', async t => {
  const {call, cleanup, root} = harness();
  t.after(cleanup);
  await setup(call);
  assert.equal(
    (await call('/api/ledger/receipts/upload', 'POST', {type: 'text/html', size: 100})).status,
    415,
  );
  assert.equal(
    (await call('/api/ledger/receipts/upload', 'POST', {type: 'image/png', size: 20_000_000}))
      .status,
    413,
  );
  let r = await call('/api/ledger/receipts/upload', 'POST', {type: 'image/png', size: PNG.length});
  assert.equal(r.status, 200);
  assert.equal(r.value.local, true);
  const file = r.value.path;
  assert.match(file, /^202612\/20261208-[0-9a-f-]{36}\.png$/);

  // 다른 형식의 내용, 잘못된 경로는 거절
  const pdf = Buffer.from('%PDF-1.7\n').toString('base64');
  assert.equal((await call('/api/ledger/receipts', 'POST', {path: file, base64: pdf})).status, 415);
  assert.equal(
    (await call('/api/ledger/receipts', 'POST', {path: '../state.json', base64: pdf})).status,
    400,
  );
  r = await call('/api/ledger/receipts', 'POST', {path: file, base64: PNG.toString('base64')});
  assert.equal(r.status, 200);
  const saved = await readFile(path.join(await root(), 'private/ledger/receipts', file));
  assert.deepEqual(saved, PNG);

  r = await call('/api/ledger/receipts/' + file);
  assert.equal(r.status, 200);
  assert.equal(r.type, 'image/png');
  assert.match(r.headers['Content-Security-Policy'], /sandbox/);
  assert.equal((await call('/api/ledger/receipts/' + encodeURIComponent('../x.png'))).status, 404);

  // 거래에 붙이기: 경로 검사, 다섯 개까지
  const id = randomUUID();
  const item = {id, date: '2026-12-02', kind: 'expense', amount: 3000, accountId: 'bank'};
  r = await call('/api/ledger/transactions', 'POST', {
    items: [{...item, attachments: [{path: file, name: '영수증.png'}]}],
  });
  assert.deepEqual(r.value.items[0].attachments, [{path: file, name: '영수증.png'}]);
  assert.equal(
    (
      await call(`/api/ledger/transactions/${id}`, 'PATCH', {
        attachments: [{path: 'https://evil.example/a.png', name: 'x'}],
      })
    ).status,
    400,
  );
  const six = Array.from({length: 6}, (_, i) => ({
    path: `202612/20261208-00000000-0000-4000-8000-00000000000${i}.png`,
    name: String(i),
  }));
  assert.equal(
    (await call(`/api/ledger/transactions/${id}`, 'PATCH', {attachments: six})).status,
    400,
  );

  assert.equal((await call('/api/ledger/receipts/' + file, 'DELETE')).status, 409);
  r = await call(`/api/ledger/transactions/${id}`, 'PATCH', {attachments: []});
  assert.equal(r.status, 200);
  assert.equal((await call('/api/ledger/receipts/' + file, 'DELETE')).status, 200);
  assert.equal((await call('/api/ledger/receipts/' + file)).status, 404);
});

test('영수증 (Supabase): 한 번 쓰는 주소를 넘기고, 버킷이 없으면 SQL 안내', async t => {
  const access = {mode: 'supabase', role: 'editor', userId: 'u', isOwner: true, token: 't'};
  const seen = [];
  let bucket = true;
  const authFetch = async (p, options = {}) => {
    seen.push({p, method: options.method || 'GET'});
    if (p.startsWith('/storage/v1/object/upload/sign/ledger-receipts/')) {
      if (!bucket) return Response.json({message: 'Bucket not found'}, {status: 400});
      return Response.json({url: p.slice('/storage/v1'.length) + '?token=abc'});
    }
    if (p.startsWith('/storage/v1/object/sign/ledger-receipts/'))
      return Response.json({signedURL: p.slice('/storage/v1'.length) + '?token=read'});
    if (p.startsWith('/rest/v1/ledger_book')) return Response.json([]);
    return Response.json([]);
  };
  const {call, cleanup} = harness({
    access,
    authFetch,
    environment: {SUPABASE_URL: 'https://proj.supabase.co/'},
  });
  t.after(cleanup);
  let r = await call('/api/ledger/receipts/upload', 'POST', {type: 'image/jpeg', size: 5000});
  assert.equal(r.status, 200, JSON.stringify(r.value));
  assert.equal(r.value.local, undefined);
  assert.ok(
    r.value.uploadUrl.startsWith(
      'https://proj.supabase.co/storage/v1/object/upload/sign/ledger-receipts/' +
        r.value.path +
        '?',
    ),
  );
  r = await call('/api/ledger/receipts/' + r.value.path);
  assert.equal(r.status, 302);
  assert.match(r.headers.Location, /^https:\/\/proj\.supabase\.co\/storage\/v1\/object\/sign\//);
  assert.equal(
    (await call('/api/ledger/receipts', 'POST', {path: 'x', base64: 'AA=='})).status,
    405,
  );

  bucket = false;
  r = await call('/api/ledger/receipts/upload', 'POST', {type: 'image/png', size: 5000});
  assert.equal(r.status, 503);
  assert.match(r.value.error, /ledger-receipts\.sql/);
});
