import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {
  ledgerCalendarEvents,
  upcomingBills,
  tripSpending,
  cardDueDates,
  createLedgerReader,
  LEDGER_LINK,
} from '../server/ledger/links.mjs';
import {calendarRoutes} from '../server/calendar/routes.mjs';
import {todayRoutes} from '../server/today/routes.mjs';
import {ledgerRoutes} from '../server/ledger/routes.mjs';
import {todayPage} from '../views/today.mjs';
import {defaultBook} from '../server/ledger/validate.mjs';

const TODAY = '2026-12-08';
// 2026-12-08 12:00 KST
const NOW = Date.parse('2026-12-08T03:00:00Z');
const OWNER = {mode: 'local', role: 'editor', userId: 'localhost'};

function sample() {
  const book = defaultBook();
  book.accounts = [
    {
      id: 'bank',
      name: '월급통장',
      kind: 'cash',
      openingBalance: 1000000,
      openingDate: '2026-01-01',
    },
    {
      id: 'card',
      name: '메인 카드',
      kind: 'credit_card',
      openingBalance: 0,
      openingDate: '2026-01-01',
      statementDay: 30,
      dueDay: 9,
    },
  ];
  const food = book.categories.find(c => c.kind === 'expense').id;
  book.bills = [
    {
      id: 'phone',
      name: '통신비',
      kind: 'bill',
      amount: 50000,
      cadence: 'monthly',
      interval: 1,
      day: 8,
      startDate: '2026-01-01',
      accountId: 'bank',
      autopay: false,
      payments: {'2026-11-08': {status: 'paid', amount: 50000, transactionId: null}},
    },
    {
      id: 'netflix',
      name: '넷플릭스',
      kind: 'subscription',
      amount: 17000,
      cadence: 'monthly',
      interval: 1,
      day: 9,
      startDate: '2026-01-01',
      accountId: 'card',
      autopay: true,
      payments: {},
    },
  ];
  const tx = (id, extra) => ({
    id,
    date: '2026-11-20',
    kind: 'expense',
    amount: 30000,
    accountId: 'card',
    categoryId: food,
    tags: [],
    splits: [],
    ...extra,
  });
  const transactions = [
    tx('a', {tags: ['trip:JP-13']}),
    tx('b', {amount: 20000, tags: ['trip:JP-13', 'food']}),
    tx('c', {kind: 'income', amount: 5000, tags: ['trip:JP-13']}), // 환불
    tx('d', {amount: 99999, tags: ['trip:JP-13'], excluded: true}),
    tx('e', {amount: 7000, tags: ['trip:KR-11']}),
  ];
  return {book, transactions, food};
}

test('캘린더 일정: 청구서 회차와 카드 결제일, 납부 표시와 가계부 링크', () => {
  const data = sample();
  const events = ledgerCalendarEvents(data, {
    from: Date.parse('2026-11-01T00:00:00+09:00'),
    to: Date.parse('2026-12-31T00:00:00+09:00'),
    today: TODAY,
  });
  const byId = new Map(events.map(e => [e.id, e]));
  const paid = byId.get('ledger:bill:phone:2026-11-08');
  assert.equal(paid.title, '✓ 통신비 ₩50,000');
  assert.equal(paid.ledger.status, 'paid');
  assert.equal(paid.ledger.link, LEDGER_LINK);
  assert.deepEqual(
    [paid.cal, paid.origin, paid.editable, paid.allDay],
    ['personal', 'ledger', false, true],
  );
  assert.deepEqual([paid.start, paid.end], ['2026-11-08', '2026-11-09']);
  assert.equal(byId.get('ledger:bill:phone:2026-12-08').ledger.status, 'due');
  assert.equal(
    byId.get('ledger:bill:netflix:2026-11-09').ledger.status,
    'paid',
    '자동이체는 지나면 납부로 봄',
  );
  const card = byId.get('ledger:card:card:2026-12-09');
  assert.equal(
    card.ledger.amount,
    30000 + 20000 + 99999 + 7000 - 5000,
    '11월 30일 마감 잔액 (환불 반영, 제외 거래도 잔액엔 포함)',
  );
  assert.equal(card.title, '메인 카드 결제 ₩151,999');
  assert.deepEqual(ledgerCalendarEvents(null, {from: 0, to: 1, today: TODAY}), []);
});

test('카드 결제일: 마감 뒤 납부를 반영해 완료·일부 표시', () => {
  const {book} = sample();
  const txs = [
    {id: 'x', date: '2026-10-25', kind: 'expense', amount: 10000, accountId: 'card'},
    {
      id: 'y',
      date: '2026-11-05',
      kind: 'transfer',
      amount: 10000,
      accountId: 'bank',
      toAccountId: 'card',
    },
    {id: 'z', date: '2026-11-20', kind: 'expense', amount: 4000, accountId: 'card'},
    {
      id: 'w',
      date: '2026-12-02',
      kind: 'transfer',
      amount: 1000,
      accountId: 'bank',
      toAccountId: 'card',
    },
  ];
  const dues = cardDueDates(book, txs, '2026-11-01', '2026-12-31', TODAY);
  const by = Object.fromEntries(dues.map(d => [d.date, d]));
  assert.deepEqual([by['2026-11-09'].status, by['2026-11-09'].amount], ['paid', 10000]);
  assert.deepEqual([by['2026-12-09'].status, by['2026-12-09'].amount], ['partial', 3000]);
});

test('Today 한 줄: 오늘·내일 미납 청구서와 카드 결제, 최근 연체 포함', () => {
  const data = sample();
  data.book.bills.push({
    ...data.book.bills[0],
    id: 'gym',
    name: '헬스장',
    day: 5,
    payments: {},
  });
  const out = upcomingBills(data, TODAY);
  assert.deepEqual(
    out.items.map(i => [i.date, i.name, i.status]),
    [
      ['2026-12-05', '헬스장', 'overdue'],
      ['2026-12-08', '통신비', 'due'],
      ['2026-12-09', '넷플릭스', 'due'],
      ['2026-12-09', '메인 카드 결제', 'due'],
    ],
  );
  assert.equal(out.link, LEDGER_LINK);
  assert.equal(upcomingBills(null, TODAY), null);
});

test('여행 지출: trip 태그별 지출 - 환불, 제외 거래 빠짐', () => {
  const {book, transactions} = sample();
  assert.deepEqual(tripSpending(book, transactions), {
    'JP-13': {amount: 30000 + 20000 - 5000, count: 3},
    'KR-11': {amount: 7000, count: 1},
  });
});

test('읽기 도우미: 주인이 아니거나, 저장 전이거나, 저장소가 없으면 조용히 null', async t => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'ledger-links-'));
  t.after(() => rm(rootDir, {recursive: true, force: true}));
  const missing = async () => Response.json({code: 'PGRST205'}, {status: 404});
  const reader = createLedgerReader({authFetch: missing, bearer: () => ({}), rootDir});
  assert.equal(await reader.load(null), null);
  assert.equal(await reader.load({mode: 'supabase', role: 'editor', isOwner: false}), null);
  assert.equal(
    await reader.load({mode: 'supabase', role: 'editor', isOwner: true, token: 't'}),
    null,
  );
  assert.equal(
    await reader.load(OWNER),
    null,
    '로컬 파일이 없으면 null (예시 데이터를 만들지 않음)',
  );
  const {book, transactions} = sample();
  await mkdir(path.join(rootDir, 'private/ledger'), {recursive: true});
  await writeFile(
    path.join(rootDir, 'private/ledger/state.json'),
    JSON.stringify({book, transactions, revision: 'r1'}),
  );
  assert.equal((await reader.load(OWNER)).transactions.length, transactions.length);
});

test('Calendar API: 일정 화면에만 가계부 일정, Today·홈 일정에는 없음', async t => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'ledger-cal-'));
  t.after(() => rm(rootDir, {recursive: true, force: true}));
  const data = sample();
  const loads = [];
  const routes = calendarRoutes({
    authorize: async () => OWNER,
    send: (res, status, value) => Object.assign(res, {status, body: value}),
    body: async () => '',
    environment: {},
    rootDir,
    clock: () => NOW,
    readDeadlines: async () => null,
    ledger: {load: async access => (loads.push(access), data)},
  });
  const res = {};
  await routes(
    Object.assign(Readable.from([]), {method: 'GET', headers: {}}),
    res,
    new URL('https://x.invalid/api/calendar/events'),
  );
  assert.equal(res.status, 200);
  const ledgerEvents = res.body.events.filter(e => e.origin === 'ledger');
  assert.ok(ledgerEvents.some(e => e.id === 'ledger:bill:phone:2026-12-08'));
  const plain = await routes.eventsBetween(OWNER, NOW, NOW + 864e5 * 2);
  assert.equal(plain.events.filter(e => e.origin === 'ledger').length, 0);
  assert.equal(loads.length, 1);

  // 가계부를 읽지 못해도 캘린더는 그대로
  const broken = calendarRoutes({
    authorize: async () => OWNER,
    send: (r, status, value) => Object.assign(r, {status, body: value}),
    body: async () => '',
    environment: {},
    rootDir,
    clock: () => NOW,
    readDeadlines: async () => null,
    ledger: {load: async () => null},
  });
  const res2 = {};
  await broken(
    Object.assign(Readable.from([]), {method: 'GET', headers: {}}),
    res2,
    new URL('https://x.invalid/api/calendar/events'),
  );
  assert.equal(res2.status, 200);
  assert.equal(res2.body.events.filter(e => e.origin === 'ledger').length, 0);
});

test('Today API: bills 필드, 가계부가 없으면 null', async t => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'ledger-today-'));
  t.after(() => rm(rootDir, {recursive: true, force: true}));
  const make = ledger =>
    todayRoutes({
      authorize: async () => OWNER,
      rootDir,
      clock: () => NOW,
      body: async () => '',
      send: (res, status, value) => Object.assign(res, {status, value}),
      readDeadlines: async () => null,
      calendar: null,
      ledger,
    });
  const res = {};
  await make({load: async () => sample()})(
    {method: 'GET', headers: {}},
    res,
    new URL('http://x/api/today'),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(
    res.value.bills.items.map(i => i.name),
    ['통신비', '넷플릭스', '메인 카드 결제'],
  );
  const none = {};
  await make({load: async () => null})(
    {method: 'GET', headers: {}},
    none,
    new URL('http://x/api/today'),
  );
  assert.equal(none.value.bills, null);
  assert.match(todayPage(OWNER), /data-td-bills hidden/);
});

test('여행 API: 주인만, 테이블이 없으면 빈 결과', async t => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'ledger-trips-'));
  t.after(() => rm(rootDir, {recursive: true, force: true}));
  const {book, transactions} = sample();
  await mkdir(path.join(rootDir, 'private/ledger'), {recursive: true});
  await writeFile(
    path.join(rootDir, 'private/ledger/state.json'),
    JSON.stringify({book, transactions, revision: 'r1'}),
  );
  const call = async (access, authFetch) => {
    const handle = ledgerRoutes({
      authorize: async () => access,
      rootDir,
      authFetch,
      bearer: () => ({}),
      clock: () => NOW,
      demoSeed: false,
      body: async () => '',
      send: (res, status, value) => Object.assign(res, {status, value}),
    });
    const res = {};
    await handle({method: 'GET', headers: {}}, res, new URL('http://x/api/ledger/trips'));
    return res;
  };
  let r = await call(OWNER);
  assert.equal(r.value.trips['JP-13'].amount, 45000);
  assert.equal((await call(null)).status, 401);
  assert.equal((await call({mode: 'supabase', role: 'editor', isOwner: false})).status, 403);
  r = await call({mode: 'supabase', role: 'editor', isOwner: true, token: 't'}, async () =>
    Response.json({code: 'PGRST205'}, {status: 404}),
  );
  assert.deepEqual([r.status, r.value], [200, {trips: {}}]);
});

test('최종 리뷰 C: fast 첫 응답은 느린 가계부를 기다리지 않고, 후속 조회에서 합친다', async t => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'ledger-fast-'));
  t.after(() => rm(rootDir, {recursive: true, force: true}));
  const data = sample();
  let loads = 0;
  const slow = {
    available: () => true,
    load: () => (loads++, new Promise(resolve => setTimeout(resolve, 300, data))),
  };
  const send = (res, status, value) => Object.assign(res, {status, body: value, value});
  const cal = calendarRoutes({
    authorize: async () => OWNER,
    send,
    body: async () => '',
    environment: {},
    rootDir,
    clock: () => NOW,
    readDeadlines: async () => null,
    ledger: slow,
  });
  const get = async (handler, href) => {
    const res = {};
    const started = Date.now();
    await handler(
      Object.assign(Readable.from([]), {method: 'GET', headers: {}}),
      res,
      new URL(href),
    );
    return {res, ms: Date.now() - started};
  };
  let {res, ms} = await get(cal, 'https://x.invalid/api/calendar/events?fast=1');
  assert.ok(ms < 250, `fast 응답이 ${ms}ms 걸림`);
  assert.equal(res.body.refreshing, true);
  assert.equal(res.body.events.filter(e => e.origin === 'ledger').length, 0);
  ({res} = await get(cal, 'https://x.invalid/api/calendar/events'));
  assert.ok(res.body.events.some(e => e.origin === 'ledger'));

  const today = todayRoutes({
    authorize: async () => OWNER,
    rootDir,
    clock: () => NOW,
    body: async () => '',
    send,
    readDeadlines: async () => null,
    calendar: null,
    ledger: slow,
  });
  ({res, ms} = await get(today, 'http://x/api/today?fast=1'));
  assert.ok(ms < 250, `Today fast 응답이 ${ms}ms 걸림`);
  assert.deepEqual([res.value.bills, res.value.billsPending], [null, true]);
  ({res} = await get(today, 'http://x/api/today'));
  assert.equal(res.value.billsPending, undefined);
  assert.ok(res.value.bills.items.length > 0);
  assert.equal(loads, 4, '가짜 리더는 캐시가 없어 매번 읽음');
});

test('읽기 도우미: fast 직후의 후속 조회는 진행 중인 읽기를 다시 쓴다', async t => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'ledger-reuse-'));
  t.after(() => rm(rootDir, {recursive: true, force: true}));
  let calls = 0;
  const authFetch = async () => (calls++, Response.json({code: 'PGRST205'}, {status: 404}));
  const reader = createLedgerReader({authFetch, bearer: () => ({}), rootDir});
  const owner = {mode: 'supabase', role: 'editor', isOwner: true, token: 't', userId: 'u'};
  const [a, b] = await Promise.all([reader.load(owner), reader.load(owner)]);
  assert.deepEqual([a, b], [null, null]);
  assert.equal(calls, 1);
  assert.equal(reader.available(owner), true);
  assert.equal(reader.available({mode: 'supabase', role: 'editor', isOwner: false}), false);
});

// The ledger reader keeps one read per owner and hands the same, deep-frozen objects to every
// later request (server/ledger/links.mjs), so nothing that reads it may change it.
test('청구일·결제일 계산은 고정된(frozen) 가계부 자료에서도 같은 답을 낸다', () => {
  const freeze = value => {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.freeze(value);
      Object.values(value).forEach(freeze);
    }
    return value;
  };
  const withTransfer = () => {
    const data = sample();
    data.transactions.push({
      id: 'pay',
      date: '2026-12-01',
      kind: 'transfer',
      amount: 40000,
      accountId: 'bank',
      toAccountId: 'card',
      tags: [],
      splits: [],
    });
    return data;
  };
  const range = {
    from: Date.parse('2026-10-01T00:00:00+09:00'),
    to: Date.parse('2027-03-01T00:00:00+09:00'),
    today: TODAY,
  };
  const plain = withTransfer(),
    frozen = freeze(withTransfer());
  assert.deepEqual(ledgerCalendarEvents(frozen, range), ledgerCalendarEvents(plain, range));
  assert.deepEqual(upcomingBills(frozen, TODAY), upcomingBills(plain, TODAY));
  assert.ok(ledgerCalendarEvents(frozen, range).length > 0);
});
