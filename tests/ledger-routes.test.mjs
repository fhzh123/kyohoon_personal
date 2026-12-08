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
import {demoLedger} from '../server/ledger/seed.mjs';
import {encryptKey} from '../server/paper/core.mjs';
import {safeLoginDestination} from '../server/policy.mjs';
import {createHandler} from '../server/app.mjs';

// 2026-12-08 12:00 KST.
const NOW = Date.parse('2026-12-08T03:00:00Z');
const LOCAL = {mode: 'local', role: 'editor', userId: 'localhost'};

function harness({access = LOCAL, demoSeed = false, fetcher, environment = {}} = {}) {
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
  validateBackup({book, transactions});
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
  let r = await missing.call('/api/ledger/assistant', 'POST', {question: '안녕'});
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
  r = await h.call('/api/ledger/report', 'POST', {month: '2026-11'});
  assert.equal(r.status, 200, JSON.stringify(r.value));
  assert.equal(r.value.markdown, '## 요약\n좋아요');
  r = await h.call('/api/ledger/assistant', 'POST', {
    question: '식비 어때?',
    history: [{role: 'user', text: 'hi'}],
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
