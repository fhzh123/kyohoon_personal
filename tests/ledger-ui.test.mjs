import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import * as core from '../public/ledger/ledger-core.js';
import {mountLedger, NOT_READY_MESSAGE} from '../public/ledger/app.js';
import {evalAmount} from '../public/ledger/state.js';
import {
  validateTxForm,
  filterTransactions,
  validateSplits,
  sortTransactions,
  mergeDuplicates,
  repeatMonthly,
  MAX_RECEIPTS,
} from '../public/ledger/tab-transactions.js';
import {TAB_LABELS} from '../public/ledger/tabs.js';
import {inspectBackup, restoreBody, MAX_BACKUP_BYTES} from '../public/ledger/tab-settings.js';
import {bar, money} from '../public/ledger/ui.js';
import {safeUrl} from '../public/ledger/tab-bills.js';
import {scrubAnswer, providerInfo, createAiRenderer} from '../public/ledger/tab-ai.js';
import {readFileSync} from 'node:fs';
import {ledgerPage} from '../views/ledger.mjs';
import {personalPage, accessDeniedPage} from '../views/pages.mjs';
import {demoLedger} from '../server/ledger/seed.mjs';

const TODAY = '2026-12-08';
const OWNER = {mode: 'local', role: 'editor', userId: 'localhost', token: ''};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const esc = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
  );
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

// A small book: one cash account, one card, food (with a child) and salary.
function smallBook() {
  return {
    version: 1,
    accounts: [
      {
        id: 'cash',
        name: '월급통장',
        kind: 'cash',
        currency: 'KRW',
        openingBalance: 1000000,
        openingDate: '2026-01-01',
        archived: false,
        order: 0,
      },
      {
        id: 'card',
        name: '신용카드',
        kind: 'credit_card',
        currency: 'KRW',
        openingBalance: 0,
        openingDate: '2026-01-01',
        archived: false,
        order: 1,
        dueDay: 14,
      },
    ],
    categories: [
      {id: 'food', name: '식비', parentId: null, kind: 'expense', color: '#e07a2f', icon: '🍚'},
      {id: 'cafe', name: '카페', parentId: 'food', kind: 'expense', color: '#e07a2f', icon: ''},
      {id: 'pay', name: '급여', parentId: null, kind: 'income', color: '#2f9e6f', icon: '💼'},
    ],
    budgets: {},
    bills: [],
    goals: [],
    prices: {},
    rules: [],
    settings: {payday: 25, monthStartDay: 1, classifier: {minSamples: 20, threshold: 0.7}},
    dismissedInsights: [],
  };
}
const tx = (id, fields) => ({
  id,
  date: TODAY,
  kind: 'expense',
  amount: 1000,
  accountId: 'cash',
  toAccountId: null,
  name: '',
  merchant: '',
  categoryId: null,
  tags: [],
  memo: '',
  splits: [],
  trade: null,
  excluded: false,
  locked: false,
  source: 'manual',
  ...fields,
});

/** Mounts the screen with a fake API that records every call. */
async function mount({
  ready = true,
  book = smallBook(),
  transactions = [],
  llm = null,
  handle = null,
} = {}) {
  const dom = new JSDOM(ledgerPage(OWNER), {url: 'http://127.0.0.1/personal/ledger'});
  const calls = [];
  let revision = '00000000-0000-4000-8000-000000000001';
  const next = () => (revision = revision.replace(/\d$/, d => String((Number(d) + 1) % 10)));
  const fetchJson = async (url, {method = 'GET', body} = {}) => {
    calls.push({url, method, body});
    // A test can answer a request itself; undefined falls through to the defaults below.
    const own = handle ? await handle({url, method, body, revision, next}) : undefined;
    if (own !== undefined) return own;
    if (url === '/api/ledger')
      return ready
        ? {ready: true, book, revision, transactions, today: TODAY, llm}
        : {ready: false, book: null, revision: null, transactions: [], llm};
    if (url === '/api/ledger/transactions' && method === 'POST')
      return {items: body.items.map(i => ({...i, createdAt: 'now'})), skipped: 0, revision: next()};
    if (url === '/api/ledger/book') return {revision: next(), moved: 0};
    if (url === '/api/ledger/transactions/bulk') return {count: body.ids.length, revision: next()};
    throw Object.assign(new Error('unexpected ' + url), {status: 500});
  };
  const root = dom.window.document.querySelector('[data-lg-app]');
  const app = mountLedger(root, {core, fetchJson, esc, today: TODAY, win: dom.window});
  await app.ready;
  return {dom, root, calls, app, doc: dom.window.document, window: dom.window};
}
const submit = (window, form) =>
  form.dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}));

test('the page frame has the ten tabs, one panel and loads the module', () => {
  const doc = new JSDOM(ledgerPage(OWNER)).window.document;
  const tabs = [...doc.querySelectorAll('[role="tab"]')];
  assert.deepEqual(
    tabs.map(t => t.textContent),
    TAB_LABELS.map(([, label]) => label),
  );
  assert.equal(tabs.filter(t => t.getAttribute('aria-selected') === 'true').length, 1);
  assert.ok(tabs.every(t => t.getAttribute('aria-controls') === 'lg-panel'));
  assert.equal(doc.querySelector('[role="tabpanel"]').id, 'lg-panel');
  assert.ok(doc.querySelector('script[type="module"][src="/ledger/ledger.js"]'));
  assert.ok(doc.querySelector('link[href="/ledger/ledger.css"]'));
  assert.ok(doc.querySelector('.site-bar'), 'site header');
});

test('every visitor sees the ledger card on the Personal hub; only the owner gets in', () => {
  const card = access =>
    new JSDOM(personalPage(access)).window.document.querySelector(
      'a.space-card[href="/personal/ledger"]',
    );
  assert.match(card(OWNER).textContent, /거래 · 예산/);
  // Signed out or another account: the card stays, marked as the owner's.
  for (const access of [null, {mode: 'supabase', role: 'editor', isOwner: false}])
    assert.match(card(access)?.textContent ?? '', /Owner 전용/);
  assert.match(accessDeniedPage({ledger: true}), /가계부는 사이트 소유자만/);
});

test('without the ledger tables the screen asks for supabase/ledger.sql', async () => {
  const {root} = await mount({ready: false});
  const notice = root.querySelector('[data-lg-notice]');
  assert.equal(notice.hidden, false);
  assert.ok(notice.textContent.includes(NOT_READY_MESSAGE));
  assert.ok([...root.querySelectorAll('[role="tab"]')].every(t => t.disabled));
});

test('tabs switch by click and by arrow keys, and the panel follows', async () => {
  const {root, window} = await mount({transactions: [tx('a', {name: '점심', categoryId: 'food'})]});
  const panel = root.querySelector('[data-lg-panel]');
  assert.ok(panel.textContent.includes('순자산'));
  root.querySelector('#lg-tab-budget').click();
  assert.equal(root.querySelector('#lg-tab-budget').getAttribute('aria-selected'), 'true');
  assert.equal(panel.getAttribute('aria-labelledby'), 'lg-tab-budget');
  assert.ok(panel.textContent.includes('카테고리별 예산'));
  assert.equal(window.location.hash, '#budget');

  const tab = root.querySelector('#lg-tab-budget');
  tab.focus();
  tab.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
  assert.equal(root.dataset.tab, 'bills');
  assert.equal(window.document.activeElement.id, 'lg-tab-bills');
  assert.equal(root.querySelector('#lg-tab-budget').tabIndex, -1);
  window.document.activeElement.dispatchEvent(
    new window.KeyboardEvent('keydown', {key: 'Home', bubbles: true}),
  );
  assert.equal(root.dataset.tab, 'overview');

  // Every tab draws without an error on the demo ledger.
  const demo = demoLedger(TODAY);
  const big = await mount({book: demo.book, transactions: demo.transactions});
  for (const [id] of TAB_LABELS) {
    big.root.querySelector('#lg-tab-' + id).click();
    const text = big.root.querySelector('[data-lg-panel]').textContent;
    assert.ok(!/화면을 그리지 못했습니다|NaN|undefined/.test(text), id);
  }
});

test('the amount box does arithmetic', () => {
  assert.equal(evalAmount('12,000 + 3500*2'), 19000);
  assert.equal(evalAmount('(1000+500)/2'), 750);
  assert.equal(evalAmount('1.5만'), 15000);
  assert.equal(evalAmount('3,000원'), 3000);
  assert.ok(Number.isNaN(evalAmount('12+')));
  assert.ok(Number.isNaN(evalAmount('alert(1)')));
});

test('the entry form rejects bad input and makes a transaction with a client id', () => {
  const book = smallBook();
  const base = {kind: 'expense', date: TODAY, amount: '5000', accountId: 'cash', name: '점심'};
  assert.match(validateTxForm({...base, amount: ''}, book).error, /금액/);
  assert.match(validateTxForm({...base, amount: '0'}, book).error, /0보다/);
  assert.match(validateTxForm({...base, amount: '2000000000000'}, book).error, /1조/);
  assert.match(validateTxForm({...base, date: '2026-02-30'}, book).error, /날짜/);
  assert.match(validateTxForm({...base, accountId: 'nope'}, book).error, /계좌/);
  assert.match(validateTxForm({...base, kind: 'transfer'}, book).error, /받는 계좌/);
  assert.match(
    validateTxForm({...base, kind: 'transfer', toAccountId: 'cash'}, book).error,
    /같습니다/,
  );
  const {tx: transfer} = validateTxForm(
    {...base, kind: 'transfer', toAccountId: 'card', categoryId: 'food'},
    book,
  );
  assert.equal(transfer.categoryId, null, 'a transfer is not spending');
  const {tx: ok} = validateTxForm({...base, amount: '4000+1000', tags: '#점심, 회사 점심'}, book);
  assert.equal(ok.amount, 5000);
  assert.match(ok.id, UUID);
  assert.deepEqual(ok.tags, ['점심', '회사']);

  assert.deepEqual(validateSplits([], 10000), {splits: []});
  assert.match(
    validateSplits(
      [
        {amount: '3000', categoryId: 'food'},
        {amount: '6000', categoryId: 'cafe'},
      ],
      10000,
    ).error,
    /합/,
  );
  assert.equal(
    validateSplits(
      [
        {amount: '4000', categoryId: 'food'},
        {amount: '6000', categoryId: 'cafe'},
      ],
      10000,
    ).splits.length,
    2,
  );
});

test('quick entry shows the error in the form, then saves and keeps the new revision', async () => {
  const {root, calls, window, app} = await mount();
  root.querySelector('#lg-tab-transactions').click();
  const form = () => root.querySelector('[data-form="tx-add"]');
  submit(window, form());
  await tick();
  const error = root.querySelector('[data-quick-error]');
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /금액/);
  assert.equal(form().elements.amount.getAttribute('aria-invalid'), 'true');
  assert.ok(!calls.some(c => c.method === 'POST'));

  form().elements.amount.value = '12000+3500';
  form().elements.name.value = '점심';
  form().elements.categoryId.value = 'food';
  submit(window, form());
  await tick();
  await tick();
  const post = calls.find(c => c.url === '/api/ledger/transactions');
  assert.equal(post.body.items[0].amount, 15500);
  assert.equal(post.body.items[0].categoryId, 'food');
  assert.match(post.body.items[0].id, UUID);
  assert.ok(root.querySelector('.lg-tx-list').textContent.includes('점심'));

  // The transaction write's revision is tracked (spec 8-16), but a book save sends the revision
  // its book was read with (review 2); the server's 409 then decides.
  assert.notEqual(app.ctx.revision, '00000000-0000-4000-8000-000000000001');
  await app.ctx.saveBook(b => (b.settings.payday = 10));
  assert.equal(
    calls.find(c => c.url === '/api/ledger/book').body.revision,
    '00000000-0000-4000-8000-000000000001',
  );
});

test('filters combine: search, period, amount, kind, account, category with children, tags, uncategorized', () => {
  const book = smallBook();
  const list = [
    tx('a', {
      date: '2026-12-01',
      name: '스타벅스',
      categoryId: 'cafe',
      amount: 6000,
      tags: ['커피'],
    }),
    tx('b', {
      date: '2026-12-03',
      name: '김밥',
      categoryId: 'food',
      amount: 4000,
      accountId: 'card',
    }),
    tx('c', {date: '2026-11-25', name: '월급', kind: 'income', categoryId: 'pay', amount: 3000000}),
    tx('d', {date: '2026-12-05', name: '편의점', amount: 2500}),
    tx('e', {
      date: '2026-12-06',
      kind: 'transfer',
      accountId: 'cash',
      toAccountId: 'card',
      amount: 50000,
    }),
  ];
  const ids = f => filterTransactions(list, f, book).map(t => t.id);
  assert.deepEqual(ids({}), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(ids({q: '스타'}), ['a']);
  assert.deepEqual(ids({q: '커피'}), ['a'], 'tags are searched');
  assert.deepEqual(ids({from: '2026-12-01', to: '2026-12-04'}), ['a', 'b']);
  assert.deepEqual(ids({min: '5,000', max: '1만'}), ['a']);
  assert.deepEqual(ids({kind: 'income'}), ['c']);
  assert.deepEqual(ids({accountId: 'card'}), ['b', 'e'], 'a transfer into the card counts');
  assert.deepEqual(ids({categoryId: 'food'}), ['a', 'b'], 'children are included');
  assert.deepEqual(ids({tag: '#커피'}), ['a']);
  assert.deepEqual(ids({uncategorized: true}), ['d']);
  assert.deepEqual(ids({categoryId: 'food', from: '2026-12-02'}), ['b']);
});

test('typing Hangul in the search box keeps the same box, so the IME can compose', async () => {
  const {root, window} = await mount({
    transactions: [tx('a', {name: '디즈니플러스'}), tx('b', {name: '김밥'})],
  });
  root.querySelector('#lg-tab-transactions').click();
  const search = root.querySelector('#lg-f-q');
  search.focus();
  const names = () => [...root.querySelectorAll('.lg-tx-main strong')].map(s => s.textContent);
  // A Korean IME sends input events while a syllable is still being composed ('디' then '디ㅈ'...).
  // Replacing the box between them ends the composition and leaves ㄷㅣㅈㅡㄴㅣ behind.
  search.dispatchEvent(new window.CompositionEvent('compositionstart', {bubbles: true}));
  for (const value of ['ㄷ', '디', '디ㅈ', '디즈', '디즈ㄴ', '디즈니']) {
    search.value = value;
    search.dispatchEvent(new window.InputEvent('input', {bubbles: true, isComposing: true}));
    assert.equal(root.querySelector('#lg-f-q'), search, `the box survives "${value}"`);
  }
  assert.deepEqual(names(), ['디즈니플러스'], 'the list follows the text still being composed');
  assert.equal(window.document.activeElement, search);

  // Any other redraw asked for mid-composition waits until the syllable is done.
  root.querySelector('[data-act="tx-filters-toggle"]').click();
  search.focus();
  root.querySelector('[data-act="tx-filters-toggle"]').click();
  search.focus();
  search.dispatchEvent(new window.CompositionEvent('compositionstart', {bubbles: true}));
  root.querySelector('[data-act="tx-filters-toggle"]').click();
  assert.equal(root.querySelector('#lg-f-q'), search, 'no redraw while composing');
  search.dispatchEvent(new window.CompositionEvent('compositionend', {bubbles: true}));
  await tick();
  assert.notEqual(root.querySelector('#lg-f-q'), search, 'the waiting redraw runs afterwards');
  assert.equal(root.querySelector('#lg-f-q').value, '디즈니');
});

test('search matches Hangul stored as separate jamo (NFD)', () => {
  const list = [tx('a', {name: '디즈니'.normalize('NFD')}), tx('b', {name: '김밥'})];
  assert.deepEqual(
    filterTransactions(list, {q: '디즈니'}).map(t => t.id),
    ['a'],
  );
  assert.deepEqual(
    filterTransactions([tx('c', {name: '디즈니'})], {q: '디즈'.normalize('NFD')}).map(t => t.id),
    ['c'],
  );
});

test('the filter bar narrows the list and bulk edit sends one request', async () => {
  const {root, calls, window} = await mount({
    transactions: [
      tx('a', {name: '스타벅스', categoryId: 'cafe'}),
      tx('b', {name: '김밥'}),
      tx('c', {name: '편의점'}),
    ],
  });
  root.querySelector('#lg-tab-transactions').click();
  const search = root.querySelector('#lg-f-q');
  search.focus();
  search.value = '김밥';
  search.dispatchEvent(new window.Event('input', {bubbles: true}));
  const names = () => [...root.querySelectorAll('.lg-tx-main strong')].map(s => s.textContent);
  assert.deepEqual(names(), ['김밥']);
  assert.equal(window.document.activeElement.id, 'lg-f-q', 'typing keeps focus');

  root.querySelector('[data-act="tx-filter-clear"]').click();
  root.querySelector('[data-act="tx-filters-toggle"]').click();
  const unc = root.querySelector('[name="uncategorized"]');
  unc.checked = true;
  unc.dispatchEvent(new window.Event('change', {bubbles: true}));
  assert.deepEqual(names().sort(), ['김밥', '편의점']);

  const all = root.querySelector('[data-change="tx-select-all"]');
  all.checked = true;
  all.dispatchEvent(new window.Event('change', {bubbles: true}));
  assert.ok(root.querySelector('.lg-bulk').textContent.includes('2건 선택'));
  root.querySelector('[data-bulk-cat]').value = 'food';
  root.querySelector('[data-act="tx-bulk-cat"]').click();
  await tick();
  await tick();
  const bulk = calls.find(c => c.url === '/api/ledger/transactions/bulk');
  assert.deepEqual(bulk.body.ids.sort(), ['b', 'c']);
  assert.deepEqual(bulk.body.patch, {categoryId: 'food', locked: true});
});

test('a loan payment is one request with a principal transfer and an interest expense', async () => {
  const book = smallBook();
  book.accounts.push({
    id: 'loan',
    name: '전세대출',
    kind: 'loan',
    currency: 'KRW',
    openingBalance: 12000000,
    openingDate: '2026-01-01',
    archived: false,
    order: 2,
    loan: {
      principal: 12000000,
      rate: 4,
      termMonths: 24,
      startDate: '2026-01-01',
      paymentDay: 1,
      method: 'annuity',
    },
  });
  book.categories.push({
    id: 'interest',
    name: '이자',
    parentId: null,
    kind: 'expense',
    color: '#888888',
    icon: '🏦',
  });
  const {root, calls, window} = await mount({book});
  root.querySelector('#lg-tab-accounts').click();
  root.querySelector('[data-act="loan-pay"][data-id="loan"]').click();
  const form = root.querySelector('[data-form="loan-pay-save"]');
  assert.equal(form.elements.categoryId.value, 'interest');
  form.elements.principal.value = '480000';
  form.elements.interest.value = '40000';
  submit(window, form);
  await tick();
  await tick();
  const posts = calls.filter(c => c.url === '/api/ledger/transactions');
  assert.equal(posts.length, 1);
  const [principal, interest] = posts[0].body.items;
  assert.deepEqual(
    [principal.kind, principal.accountId, principal.toAccountId, principal.amount],
    ['transfer', 'cash', 'loan', 480000],
  );
  assert.deepEqual(
    [interest.kind, interest.accountId, interest.categoryId, interest.amount],
    ['expense', 'cash', 'interest', 40000],
  );
});

test('the AI tab says which provider gets only totals before anything is sent', async () => {
  const {root, calls} = await mount({
    llm: {provider: 'anthropic', model: 'claude-x', configured: true},
  });
  root.querySelector('#lg-tab-ai').click();
  const note = root.querySelector('.lg-ai-notice').textContent;
  assert.match(note, /Anthropic/);
  assert.match(note, /집계만/);
  assert.match(note, /거래명·메모·가맹점·계좌 이름은 보내지 않습니다/);
  assert.match(note, /질문과 최근 대화도 함께 전송/);
  assert.ok(!calls.some(c => c.url.startsWith('/api/ledger/assistant')));
});

test('a restore file is checked before anything is sent', () => {
  assert.match(inspectBackup({}).error, /가계부 백업/);
  assert.match(inspectBackup({format: 'kyohoon-ledger', formatVersion: 2}).error, /버전/);
  const dup = {
    format: 'kyohoon-ledger',
    formatVersion: 1,
    book: smallBook(),
    transactions: [tx('a', {}), tx('a', {})],
  };
  assert.match(inspectBackup(dup).error, /같은 id/);
  const ok = inspectBackup({...dup, transactions: [tx('a', {})]});
  assert.equal(ok.counts.transactions, 1);
  assert.equal(ok.counts.accounts, 2);
});

test("a CSV over 5,000 rows shows the core's message in the dialog and sends nothing", async () => {
  const {root, calls, window} = await mount();
  root.querySelector('#lg-tab-transactions').click();
  root.querySelector('[data-act="csv-open"]').click();
  const form = root.ownerDocument.querySelector('[data-form="csv-read"]');
  form.elements.text.value = 'date,name,amount\n' + '2026-12-01,a,1000\n'.repeat(5001);
  form.elements.accountId.value = 'cash';
  submit(window, form);
  await tick();
  await tick();
  const error = root.ownerDocument.querySelector('[data-lg-dialog] [role="alert"]');
  assert.match(error.textContent, /5,?000/);
  assert.ok(!calls.some(c => c.method === 'POST'));
});

test("transactions of one day keep the server's seq order, newest first", () => {
  const list = [
    tx('a', {seq: 1}),
    tx('b', {seq: 3}),
    tx('c', {seq: 2}),
    tx('d', {date: '2026-12-07', seq: 9}),
  ];
  assert.deepEqual(
    sortTransactions(list).map(t => t.id),
    ['b', 'c', 'a', 'd'],
  );
});

/* ---------------------------------------------------------------- frontend review 1 */

test('review 1: a category name with quotes cannot break out of the progress bar label', async () => {
  const html = bar(0.5, 'ok', '"><img src=x onerror=alert(1)> 예산');
  const doc = new JSDOM(`<div>${html}</div>`).window.document;
  assert.equal(doc.querySelector('img'), null);
  assert.equal(
    doc.querySelector('[role="progressbar"]').getAttribute('aria-label'),
    '"><img src=x onerror=alert(1)> 예산',
  );
  // And on the budget screen itself.
  const book = smallBook();
  book.categories[0].name = '식비 "외식" <b>';
  book.budgets = {
    '2026-12': {expectedIncome: 0, total: null, lines: {food: {amount: 100000, rollover: false}}},
  };
  const {root} = await mount({book, transactions: [tx('a', {categoryId: 'food', amount: 5000})]});
  root.querySelector('#lg-tab-budget').click();
  assert.equal(root.querySelector('[data-lg-panel] b'), null);
  assert.ok(
    [...root.querySelectorAll('[role="progressbar"]')].some(el =>
      el.getAttribute('aria-label').startsWith('식비 "외식" <b>'),
    ),
  );
});

test('review 2: a book save after a transaction write uses the revision read with the book', async () => {
  const first = '00000000-0000-4000-8000-000000000001';
  const sent = [];
  const {app, calls} = await mount({
    handle: ({url, method, body}) => {
      if (url === '/api/ledger/book') {
        sent.push(body.revision);
        // The server's revision moved on with the transaction write: the stale one conflicts.
        if (body.revision === first)
          return Promise.reject(Object.assign(new Error('충돌'), {status: 409}));
      }
      return undefined;
    },
  });
  await app.ctx.tx.create([tx('n', {name: '점심'})]);
  await app.ctx.saveBook(b => (b.settings.monthStartDay = 5));
  // First try with the book's own revision, then (book unchanged on the server) once more.
  assert.equal(sent[0], first);
  assert.equal(sent.length, 2);
  assert.notEqual(sent[1], first);
  assert.equal(app.ctx.book.settings.monthStartDay, 5);
  assert.equal(calls.filter(c => c.url === '/api/ledger').length, 2, 'reloaded once');
});

test('review 2: when another window changed the book, the save stops and shows the new book', async () => {
  const theirs = smallBook();
  theirs.settings.payday = 10;
  let loads = 0;
  const puts = [];
  const {app} = await mount({
    handle: ({url, body}) => {
      if (url === '/api/ledger' && ++loads > 1)
        return {
          ready: true,
          book: theirs,
          revision: '00000000-0000-4000-8000-000000000009',
          transactions: [],
          today: TODAY,
          llm: null,
        };
      if (url === '/api/ledger/book') {
        puts.push(body);
        return Promise.reject(Object.assign(new Error('충돌'), {status: 409}));
      }
      return undefined;
    },
  });
  await assert.rejects(
    app.ctx.saveBook(b => (b.settings.monthStartDay = 5)),
    /다른 창/,
  );
  assert.equal(puts.length, 1, 'not retried over a changed book');
  assert.equal(app.ctx.book.settings.payday, 10, 'their change is on screen');
  assert.equal(app.ctx.book.settings.monthStartDay, 1);
});

function backupFile() {
  return {
    format: 'kyohoon-ledger',
    formatVersion: 1,
    exportedAt: '2026-12-01',
    dryRun: true,
    extra: 'x',
    book: smallBook(),
    transactions: [tx('r1', {})],
  };
}
async function restoreFlow(handle, file = backupFile()) {
  const ui = await mount({handle});
  ui.root.querySelector('#lg-tab-settings').click();
  const input = ui.root.querySelector('[data-change="restore-file"]');
  const data = JSON.stringify(file);
  Object.defineProperty(input, 'files', {
    value: [{name: 'backup.json', size: data.length, text: async () => data}],
    configurable: true,
  });
  input.dispatchEvent(new ui.window.Event('change', {bubbles: true}));
  for (let i = 0; i < 6; i++) await tick();
  return ui;
}

test('review 3: restore confirm keeps the preview revision and sends only the allowed fields', async () => {
  const previewRevision = '00000000-0000-4000-8000-0000000000aa';
  const ui = await restoreFlow(({url, body}) => {
    if (url !== '/api/ledger/restore') return undefined;
    if (body.dryRun)
      return {
        preview: {
          accounts: 2,
          categories: 3,
          transactions: 1,
          currentAccounts: 7,
          currentTransactions: 40,
          unlinkedPayments: 2,
        },
        revision: previewRevision,
      };
    return {revision: '00000000-0000-4000-8000-0000000000bb', transactions: 1};
  });
  const region = ui.root.querySelector('.lg-restore');
  assert.ok(region, 'preview shown');
  assert.match(region.textContent, /연결이 끊긴 납부 기록 2건/);
  assert.match(region.querySelector('tbody').textContent, /40/, 'current count from the preview');
  assert.equal(ui.root.querySelector('#lg-restore-title').getAttribute('tabindex'), '-1');
  ui.app.ctx.revision = '00000000-0000-4000-8000-0000000000cc'; // a later write elsewhere
  ui.root.querySelector('[data-act="restore-confirm"]').click();
  for (let i = 0; i < 6; i++) await tick();
  const confirm = ui.calls.filter(c => c.url === '/api/ledger/restore')[1];
  assert.deepEqual(Object.keys(confirm.body).sort(), [
    'book',
    'format',
    'formatVersion',
    'revision',
    'transactions',
  ]);
  assert.equal(confirm.body.revision, previewRevision);
  assert.deepEqual(restoreBody(backupFile(), 'r').dryRun, undefined);
});

test('review 3: a 409 on confirm throws the preview away', async () => {
  const ui = await restoreFlow(({url, body}) => {
    if (url !== '/api/ledger/restore') return undefined;
    if (body.dryRun)
      return {
        preview: {accounts: 2, transactions: 1},
        revision: '00000000-0000-4000-8000-0000000000aa',
      };
    return Promise.reject(Object.assign(new Error('충돌'), {status: 409}));
  });
  ui.root.querySelector('[data-act="restore-confirm"]').click();
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(ui.app.ctx.ui.settings.restore, null);
  assert.equal(ui.root.querySelector('.lg-restore'), null);
  assert.match(
    ui.doc.querySelector('[data-lg-toast]')?.textContent || ui.doc.body.textContent,
    /다시 골라/,
  );
});

test('review 3: a dry-run answer to the confirm is not reported as a restore', async () => {
  const ui = await restoreFlow(({url}) =>
    url === '/api/ledger/restore'
      ? {preview: {accounts: 2, transactions: 1}, revision: '00000000-0000-4000-8000-0000000000aa'}
      : undefined,
  );
  ui.root.querySelector('[data-act="restore-confirm"]').click();
  for (let i = 0; i < 6; i++) await tick();
  assert.doesNotMatch(ui.doc.body.textContent, /백업에서 복원했습니다/);
});

test('review 4: saving the same CSV preview twice sends the same ids, one request at a time', async () => {
  let fail = true;
  const ui = await mount({
    handle: ({url, method}) => {
      if (url === '/api/ledger/transactions' && method === 'POST' && fail) {
        fail = false;
        return Promise.reject(Object.assign(new Error('연결이 끊겼습니다'), {status: 502}));
      }
      return undefined;
    },
  });
  ui.root.querySelector('#lg-tab-transactions').click();
  ui.root.querySelector('[data-act="csv-open"]').click();
  const read = ui.doc.querySelector('[data-form="csv-read"]');
  read.elements.text.value = 'date,name,amount\n2026-12-01,a,1000\nbad,b,2\n2026-12-02,c,3000\n';
  read.elements.accountId.value = 'cash';
  submit(ui.window, read);
  for (let i = 0; i < 4; i++) await tick();
  const save = ui.doc.querySelector('[data-form="csv-save"]');
  const button = save.querySelector('button[type="submit"]');
  submit(ui.window, save);
  assert.equal(button.disabled, true, 'locked while saving');
  submit(ui.window, save); // a second press while the first is in flight does nothing
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(button.disabled, false);
  submit(ui.window, save);
  for (let i = 0; i < 4; i++) await tick();
  const posts = ui.calls.filter(c => c.url === '/api/ledger/transactions');
  assert.equal(posts.length, 2);
  assert.deepEqual(
    posts[0].body.items.map(i => i.id),
    posts[1].body.items.map(i => i.id),
  );
  assert.equal(posts[0].body.items.length, 2);
});

test('review 5: one shrinkable column and grids that fit 320px', () => {
  const css = readFileSync(new URL('../public/ledger/ledger.css', import.meta.url), 'utf8');
  const rule = sel => css.slice(css.indexOf(sel + ' {'), css.indexOf('}', css.indexOf(sel + ' {')));
  assert.match(rule('.lg-app'), /grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(rule('.lg-panel'), /grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(rule('.lg-tabs'), /overflow-x: auto/);
  assert.match(rule('.lg-goals'), /minmax\(min\(320px, 100%\), 1fr\)/);
  assert.match(rule('.lg-msg'), /overflow-wrap: anywhere/);
  // No fixed minimum wider than a 320px screen left anywhere.
  for (const m of css.matchAll(/minmax\((\d+)px/g)) assert.ok(Number(m[1]) <= 160, m[0]);
});

test('narrow money-flow list: clickable rows span the row and names stay on one line', () => {
  const css = readFileSync(new URL('../public/ledger/ledger.css', import.meta.url), 'utf8');
  const rule = sel => css.slice(css.indexOf(sel + ' {'), css.indexOf('}', css.indexOf(sel + ' {')));
  // The button sits inside a grid row: without spanning it, it got the narrow first column and
  // names broke a letter or two per line on phones.
  assert.match(rule('.lg-sankey-legend-btn'), /grid-column: 1 \/ -1/);
  // Button rows and plain rows (저축·남은 돈) share one column layout, so amounts line up.
  const cols = /grid-template-columns: ([^;]+);/;
  assert.equal(
    rule('.lg-sankey-legend-btn').match(cols)[1],
    rule('.lg-sankey-legend li').match(cols)[1],
  );
  assert.match(rule('.lg-sankey-legend-btn > span:first-of-type'), /white-space: nowrap/);
  assert.match(rule('.lg-sankey-legend li > span:first-of-type'), /white-space: nowrap/);
});

test('review 6: only http(s) addresses become links', async () => {
  assert.equal(safeUrl('javascript:alert(1)'), '');
  assert.equal(safeUrl(' JAVASCRIPT:alert(1)'), '');
  assert.equal(safeUrl('data:text/html,x'), '');
  assert.equal(safeUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  const book = smallBook();
  book.bills = [
    {
      id: 'b1',
      name: '넷플릭스',
      kind: 'subscription',
      amount: 17000,
      cadence: 'monthly',
      day: 7,
      startDate: '2026-01-07',
      accountId: 'card',
      categoryId: null,
      autopay: true,
      url: 'javascript:alert(1)',
      paused: false,
      payments: {},
    },
  ];
  const {root} = await mount({book});
  root.querySelector('#lg-tab-bills').click();
  assert.ok(
    ![...root.querySelectorAll('a')].some(a => /^javascript:/i.test(a.getAttribute('href'))),
  );
});

test('review 7: model output loses app attributes and remote images, and cannot run actions', async () => {
  const doc = new JSDOM('').window.document;
  const box = doc.createElement('div');
  box.innerHTML =
    '<p data-act="tx-delete" data-id="a">지우기</p><img src="https://evil.example/t.png" alt="그래프"><a href="https://x.example" data-tab="settings">링크</a>';
  scrubAnswer(box);
  assert.equal(box.querySelector('[data-act],[data-id],[data-tab]'), null);
  assert.equal(box.querySelector('img'), null);
  assert.match(box.textContent, /\[이미지: 그래프\]/);
  assert.equal(box.querySelector('a').getAttribute('rel'), 'noopener noreferrer nofollow');

  // Even an answer drawn without scrubbing cannot reach the ledger's actions.
  const ui = await mount({llm: {provider: 'openai', model: 'm', configured: true}});
  ui.root.querySelector('#lg-tab-ai').click();
  const holder = ui.doc.createElement('div');
  holder.setAttribute('data-lg-untrusted', '');
  holder.innerHTML = '<button data-act="ai-clear">x</button>';
  ui.root.querySelector('[data-lg-panel]').appendChild(holder);
  ui.app.ctx.ui.ai.history = [{role: 'user', text: 'q'}];
  holder.querySelector('button').click();
  await tick();
  assert.equal(ui.app.ctx.ui.ai.history.length, 1);
});

test('review 8: the notice follows ctx.llm, and a provider change stops the send', async () => {
  assert.equal(providerInfo({provider: 'gemini', model: 'g'}).name, 'Google Gemini');
  let provider = 'openai';
  const ui = await mount({
    llm: {provider: 'openai', model: 'gpt', configured: true},
    handle: ({url}) =>
      url === '/api/settings/llm'
        ? {settings: {provider, models: {[provider]: 'x'}, keys: {[provider]: {configured: true}}}}
        : url === '/api/ledger/assistant'
          ? {answer: '답'}
          : undefined,
  });
  ui.root.querySelector('#lg-tab-ai').click();
  assert.match(ui.root.querySelector('.lg-ai-notice').textContent, /OpenAI/);
  ui.app.ctx.llm = {provider: 'anthropic', model: 'c', configured: true};
  ui.app.ctx.render();
  assert.match(
    ui.root.querySelector('.lg-ai-notice').textContent,
    /Anthropic/,
    'redrawn from ctx.llm',
  );

  provider = 'gemini'; // changed in settings after the notice was drawn
  const form = ui.root.querySelector('[data-form="ai-ask"]');
  form.elements.question.value = '이번 달 식비?';
  submit(ui.window, form);
  for (let i = 0; i < 6; i++) await tick();
  assert.ok(!ui.calls.some(c => c.url === '/api/ledger/assistant'), 'not sent');
  assert.match(ui.root.querySelector('.lg-ai-notice').textContent, /Google Gemini/);
  assert.equal(ui.root.querySelector('#lg-ai-q').value, '이번 달 식비?');
  submit(ui.window, ui.root.querySelector('[data-form="ai-ask"]'));
  for (let i = 0; i < 6; i++) await tick();
  assert.ok(
    ui.calls.some(c => c.url === '/api/ledger/assistant'),
    'sent after the new notice',
  );
});

test('review 10: net spending keeps its sign, and totals show without holdings', async () => {
  const won = n => '₩' + n.toLocaleString('ko-KR');
  assert.match(money(won, -5000, {sign: 'out'}), /is-in">\+₩5,000/);
  assert.match(money(won, 5000, {sign: 'out'}), /is-out">−₩5,000/);
  assert.match(money(won, -100, {sign: 'in'}), /is-out">−₩100/);
  const book = smallBook();
  book.accounts.push({
    id: 'inv',
    name: '증권',
    kind: 'investment',
    currency: 'KRW',
    openingBalance: 0,
    openingDate: '2026-01-01',
    archived: false,
    order: 3,
  });
  const trade = (id, side, quantity, price, date) =>
    tx(id, {
      kind: 'trade',
      accountId: 'inv',
      date,
      amount: quantity * price,
      name: `AAA ${side}`,
      trade: {symbol: 'AAA', side, quantity, price, fee: 0},
    });
  const {root} = await mount({
    book,
    transactions: [
      trade('t1', 'buy', 10, 1000, '2026-11-01'),
      trade('t2', 'sell', 10, 1500, '2026-11-20'),
    ],
  });
  root.querySelector('#lg-tab-invest').click();
  const text = root.querySelector('[data-lg-panel]').textContent;
  assert.match(text, /실현 손익/);
  assert.match(text, /최근 매매/);
  assert.doesNotMatch(text, /보유 종목/);
});

test('review 11: focus comes back to an id-less button after a redraw, and the calendar says its state', async () => {
  const book = smallBook();
  book.bills = [
    {
      id: 'b1',
      name: '월세',
      kind: 'bill',
      amount: 500000,
      cadence: 'monthly',
      day: 1,
      startDate: '2026-01-01',
      accountId: 'cash',
      categoryId: null,
      autopay: false,
      url: '',
      paused: false,
      payments: {},
    },
  ];
  const {root, doc} = await mount({book});
  root.querySelector('#lg-tab-bills').click();
  const next = [...root.querySelectorAll('[data-lg-panel] button')].find(
    b => !b.id && /다음/.test(b.getAttribute('aria-label') || ''),
  );
  assert.ok(next, 'month arrow');
  next.focus();
  next.click();
  await tick();
  assert.equal(doc.activeElement.getAttribute('aria-label'), next.getAttribute('aria-label'));
  assert.notEqual(doc.activeElement, doc.body);
  // Back to this month: the overdue bill carries a "!" mark and a count, not colour alone.
  [...root.querySelectorAll('[data-lg-panel] button')]
    .find(b => /이전/.test(b.getAttribute('aria-label') || ''))
    .click();
  const cell = root.querySelector('.lg-cal-grid li.has-bills');
  assert.equal(cell.querySelector('.lg-cal-sum').textContent, '!1건');
  assert.match(cell.getAttribute('aria-label'), /월세/);
  const overdue = root.querySelector('.lg-cal-bill.is-overdue');
  assert.match(overdue.textContent, /^! 월세/);
});

test('classifier training passes the book threshold to the core', () => {
  const src = readFileSync(new URL('../public/ledger/state.js', import.meta.url), 'utf8');
  assert.match(src, /threshold: book\?\.settings\?\.classifier\?\.threshold \?\? 0\.7/);
});

/* ---------------------------------------------------------------- final review */

test("final A2: a reload during the save does not hide another window's change", async () => {
  const theirs = smallBook();
  theirs.accounts[0].name = '다른 창에서 바꾼 이름';
  let loads = 0;
  let ui;
  const puts = [];
  ui = await mount({
    handle: async ({url, body}) => {
      if (url === '/api/ledger' && ++loads > 1)
        return {
          ready: true,
          book: theirs,
          revision: '00000000-0000-4000-8000-000000000009',
          transactions: [],
          today: TODAY,
          llm: null,
        };
      if (url === '/api/ledger/book') {
        puts.push(body);
        // Another reload lands while this request is out, then the server answers 409.
        await ui.app.ctx.reload();
        throw Object.assign(new Error('충돌'), {status: 409});
      }
      return undefined;
    },
  });
  await assert.rejects(
    ui.app.ctx.saveBook(b => (b.accounts[0].name = '오래된 폼 값')),
    /다른 창/,
  );
  assert.equal(puts.length, 1, 'not sent again over their change');
  assert.equal(ui.app.ctx.book.accounts[0].name, '다른 창에서 바꾼 이름');
});

test('final A3: a null preview revision is sent as null, and a missing one blocks the confirm', async () => {
  const empty = await restoreFlow(({url, body}) => {
    if (url !== '/api/ledger/restore') return undefined;
    return body.dryRun
      ? {preview: {accounts: 2, transactions: 1}, revision: null}
      : {revision: '00000000-0000-4000-8000-0000000000bb', transactions: 1};
  });
  empty.app.ctx.revision = '00000000-0000-4000-8000-0000000000cc';
  empty.root.querySelector('[data-act="restore-confirm"]').click();
  for (let i = 0; i < 6; i++) await tick();
  const sent = empty.calls.filter(c => c.url === '/api/ledger/restore')[1];
  assert.equal(sent.body.revision, null);

  const missing = await restoreFlow(({url, body}) =>
    url === '/api/ledger/restore' && body.dryRun
      ? {preview: {accounts: 2, transactions: 1}}
      : undefined,
  );
  const button = missing.root.querySelector('[data-act="restore-confirm"]');
  assert.equal(button.disabled, true);
  assert.match(missing.root.querySelector('.lg-restore').textContent, /revision이 없어/);
  assert.equal(missing.calls.filter(c => c.url === '/api/ledger/restore').length, 1);
});

test('final A8: no send when the settings cannot be read, and the request names what was confirmed', async () => {
  let down = true;
  const ui = await mount({
    llm: {provider: 'openai', model: 'gpt', configured: true},
    handle: ({url}) => {
      if (url === '/api/settings/llm') {
        if (down) throw Object.assign(new Error('down'), {status: 503});
        return {
          settings: {
            provider: 'openai',
            models: {openai: 'gpt'},
            keys: {openai: {configured: true}},
          },
        };
      }
      if (url === '/api/ledger/assistant' || url === '/api/ledger/report')
        return {answer: '답', markdown: '# 리포트'};
      return undefined;
    },
  });
  ui.root.querySelector('#lg-tab-ai').click();
  const ask = () => {
    const form = ui.root.querySelector('[data-form="ai-ask"]');
    form.elements.question.value = '식비?';
    submit(ui.window, form);
  };
  ask();
  for (let i = 0; i < 6; i++) await tick();
  assert.ok(!ui.calls.some(c => c.url === '/api/ledger/assistant'), 'not sent');
  down = false;
  ask();
  for (let i = 0; i < 6; i++) await tick();
  const sent = ui.calls.find(c => c.url === '/api/ledger/assistant');
  assert.equal(sent.body.confirmedProvider, 'openai');
  assert.equal(sent.body.confirmedModel, 'gpt');
  submit(ui.window, ui.root.querySelector('[data-form="ai-report"]'));
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(ui.calls.find(c => c.url === '/api/ledger/report').body.confirmedProvider, 'openai');
});

test('final A7: the AI renderer keeps text and links, and drops images, media and SVG before the page sees them', () => {
  const dom = new JSDOM('<!doctype html><body></body>', {runScripts: 'outside-only'});
  for (const f of ['markdown-it-14.3.3.min.js', 'purify-3.4.17.min.js'])
    dom.window.eval(readFileSync(new URL(`../public/vendor/${f}`, import.meta.url), 'utf8'));
  const render = createAiRenderer(dom.window.markdownit, dom.window.DOMPurify, dom.window.document);
  const out = dom.window.document.createElement('div');
  out.appendChild(
    render(
      '## 요약\n\n**식비**가 늘었습니다. ![추적](https://evil.example/t.png)\n\n[자세히](https://example.com) [나쁜](javascript:alert(1))\n\n<svg><text>x</text></svg> <video src="v.mp4"></video> <img src=x onerror=alert(1)>',
    ),
  );
  assert.equal(out.querySelector('img, video, audio, svg, iframe, source'), null);
  assert.equal(out.querySelector('h2').textContent, '요약');
  assert.equal(out.querySelector('strong').textContent, '식비');
  const links = [...out.querySelectorAll('a')];
  assert.deepEqual(
    links.map(a => a.getAttribute('href')),
    ['https://example.com'],
  );
  assert.ok(links.every(a => a.getAttribute('rel').includes('noopener')));
  assert.equal(out.querySelector('[onerror], [data-act]'), null);
});

test('final C: restore checks the server limit of 4,400,000 bytes before sending', async () => {
  assert.equal(MAX_BACKUP_BYTES, 4_400_000);
  const big = backupFile();
  big.transactions = Array.from({length: 1}, () => tx('big', {memo: '가'.repeat(1_500_000)}));
  const ui = await restoreFlow(() => undefined, big);
  assert.equal(ui.calls.filter(c => c.url === '/api/ledger/restore').length, 0);
  assert.match(ui.doc.body.textContent, /4,400,000바이트/);
});

test('final A8: a 409 llm_changed redraws the notice for the new provider and keeps the question', async () => {
  let provider = 'openai';
  const ui = await mount({
    llm: {provider: 'openai', model: 'gpt', configured: true},
    handle: ({url}) => {
      if (url === '/api/settings/llm')
        return {
          settings: {provider, models: {[provider]: 'm'}, keys: {[provider]: {configured: true}}},
        };
      if (url === '/api/ledger/assistant') {
        provider = 'anthropic'; // changed on the server between the confirm and the call
        throw Object.assign(new Error('AI 설정이 바뀌었습니다.'), {
          status: 409,
          llm: {provider: 'anthropic', model: 'claude'},
        });
      }
      return undefined;
    },
  });
  ui.root.querySelector('#lg-tab-ai').click();
  ui.app.ctx.llm = {provider: 'openai', model: 'm', configured: true};
  ui.app.ctx.render();
  const form = ui.root.querySelector('[data-form="ai-ask"]');
  form.elements.question.value = '식비?';
  submit(ui.window, form);
  for (let i = 0; i < 8; i++) await tick();
  assert.match(ui.root.querySelector('.lg-ai-notice').textContent, /Anthropic \(claude\)/);
  assert.equal(ui.root.querySelector('#lg-ai-q').value, '식비?');
  assert.equal(ui.app.ctx.ui.ai.history.length, 0, 'not in the log');
  assert.doesNotMatch(ui.root.querySelector('.lg-chat-log').textContent, /AI 설정이 바뀌었습니다/);
});

test('final A8: with only a 409 status (as KH.fetchJson gives it), the notice is rebuilt from the settings', async () => {
  let provider = 'openai';
  const ui = await mount({
    llm: {provider: 'openai', model: 'm', configured: true},
    handle: ({url}) => {
      if (url === '/api/settings/llm')
        return {
          settings: {provider, models: {[provider]: 'm'}, keys: {[provider]: {configured: true}}},
        };
      if (url === '/api/ledger/report') {
        provider = 'gemini';
        throw Object.assign(new Error('AI 설정이 바뀌었습니다.'), {status: 409});
      }
      return undefined;
    },
  });
  ui.root.querySelector('#lg-tab-ai').click();
  submit(ui.window, ui.root.querySelector('[data-form="ai-report"]'));
  for (let i = 0; i < 8; i++) await tick();
  assert.match(ui.root.querySelector('.lg-ai-notice').textContent, /Google Gemini/);
  assert.equal(
    ui.calls.filter(c => c.url === '/api/ledger/report').length,
    1,
    'not resent by itself',
  );
});

test('final-2 A8: two requests sent back to back are each checked against what was on screen', async () => {
  let settingsReads = 0;
  const ui = await mount({
    llm: {provider: 'openai', model: 'm', configured: true},
    handle: async ({url}) => {
      if (url === '/api/settings/llm') {
        // The setting already changed to Anthropic; the second answer comes after the first
        // has redrawn the notice.
        const n = ++settingsReads;
        for (let i = 0; i < n * 2; i++) await tick();
        return {
          settings: {
            provider: 'anthropic',
            models: {anthropic: 'c'},
            keys: {anthropic: {configured: true}},
          },
        };
      }
      if (url === '/api/ledger/assistant') return {answer: '답'};
      if (url === '/api/ledger/report') return {markdown: '# 리포트'};
      return undefined;
    },
  });
  ui.root.querySelector('#lg-tab-ai').click();
  const form = ui.root.querySelector('[data-form="ai-ask"]');
  form.elements.question.value = '식비?';
  // Question, then report, both clicked while the notice still says OpenAI.
  submit(ui.window, form);
  submit(ui.window, ui.root.querySelector('[data-form="ai-report"]'));
  for (let i = 0; i < 16; i++) await tick();
  assert.equal(settingsReads, 2, 'each request checked on its own');
  assert.match(ui.root.querySelector('.lg-ai-notice').textContent, /Anthropic/);
  // Neither went out: both were asked for under the OpenAI notice.
  assert.ok(!ui.calls.some(c => c.url === '/api/ledger/assistant'));
  assert.ok(!ui.calls.some(c => c.url === '/api/ledger/report'));
});

test('final-2: the restore confirm body itself, with the preview revision, is held to the limit', async () => {
  // Fits for the preview, but the confirm body is measured on its own too.
  const ui = await restoreFlow(({url, body}) =>
    url === '/api/ledger/restore' && body.dryRun
      ? {preview: {accounts: 2, transactions: 1}, revision: '00000000-0000-4000-8000-0000000000aa'}
      : undefined,
  );
  const pending = ui.app.ctx.ui.settings.restore;
  pending.data = {...pending.data, transactions: [tx('big', {memo: '가'.repeat(1_500_000)})]};
  ui.root.querySelector('[data-act="restore-confirm"]').click();
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(ui.calls.filter(c => c.url === '/api/ledger/restore').length, 1, 'confirm not sent');
  assert.match(ui.doc.body.textContent, /4,400,000바이트/);
});

test('개요의 돈의 흐름: 기록이 없으면 무엇을 입력할지, 수입이 없으면 왜 모아둔 돈에서인지 알려 준다', async () => {
  const empty = await mount();
  const flow = () => empty.root.querySelector('section[aria-labelledby="lg-flow-title"]');
  assert.ok(flow().textContent.includes('이 기간에 기록된 수입과 지출이 없습니다'));
  assert.ok(flow().querySelector('[data-act="goto"][data-tab="transactions"]'));

  const spentOnly = await mount({transactions: [tx('a', {categoryId: 'cafe', amount: 6500})]});
  const section = spentOnly.root.querySelector('section[aria-labelledby="lg-flow-title"]');
  assert.ok(section.querySelector('.lg-sankey-wide svg'));
  assert.ok(section.querySelector('.lg-sankey-compact .lg-sankey-legend'));
  assert.ok(section.textContent.includes('모아둔 돈에서'));
  assert.ok(section.textContent.includes('기록된 수입이 아직 없어서'));

  const paid = await mount({
    transactions: [
      tx('p', {kind: 'income', categoryId: 'pay', amount: 3000000, date: '2026-11-25'}),
      tx('b', {categoryId: 'food', amount: 1000000, date: '2026-11-26'}),
    ],
  });
  paid.root.querySelector('[data-act="overview-flow"][data-flow="last-month"]').click();
  const last = paid.root.querySelector('section[aria-labelledby="lg-flow-title"]');
  assert.ok(last.textContent.includes('2026년 11월'));
  assert.ok(last.textContent.includes('저축·남은 돈'));
  assert.ok(!last.textContent.includes('모아둔 돈에서'));
});

/** The transaction API as the server answers it: PATCH merges, DELETE succeeds. */
const txApi =
  (log = []) =>
  async ({url, method, body, next}) => {
    log.push({url, method, body});
    if (url.startsWith('/api/ledger/transactions/') && url !== '/api/ledger/transactions/bulk') {
      if (method === 'PATCH') return {item: undefined, revision: next()};
      if (method === 'DELETE') return {revision: next()};
    }
    return undefined;
  };
const change = (window, el) => el.dispatchEvent(new window.Event('change', {bubbles: true}));

test('입력 편의: 태그 없는 것만 보기', async () => {
  const {root, window} = await mount({
    transactions: [tx('a', {name: '점심', tags: ['회사']}), tx('b', {name: '저녁'})],
  });
  root.querySelector('#lg-tab-transactions').click();
  const box = root.querySelector('input[name="untagged"]');
  box.checked = true;
  change(window, box);
  const names = [...root.querySelectorAll('.lg-tx-main strong')].map(s => s.textContent);
  assert.deepEqual(names, ['저녁']);
  assert.deepEqual(
    filterTransactions([tx('a', {tags: ['x']}), tx('b', {})], {untagged: true}).map(t => t.id),
    ['b'],
  );
});

test('입력 편의: 중복 합치기는 더 채워진 쪽을 남기고 빈 칸과 태그, 영수증을 옮긴다', async () => {
  const a = tx('a', {name: '스타벅스', amount: 6500});
  const b = tx('b', {
    name: '',
    merchant: '스타벅스 강남',
    amount: 6500,
    categoryId: 'cafe',
    tags: ['커피'],
    memo: '팀 커피',
    attachments: [
      {path: '202612/20261208-00000000-0000-4000-8000-000000000001.png', name: 'r.png'},
    ],
  });
  const merged = mergeDuplicates(a, b);
  assert.equal(merged.keep.id, 'b');
  assert.equal(merged.drop.id, 'a');
  assert.deepEqual(merged.patch, {name: '스타벅스'});

  const c = tx('c', {name: '점심', tags: ['회사'], attachments: [{path: 'p1.png', name: '1'}]});
  const d = tx('d', {
    categoryId: 'food',
    tags: ['동료'],
    attachments: [{path: 'p2.png', name: '2'}],
  });
  const m2 = mergeDuplicates(c, d);
  assert.deepEqual(m2.patch.tags.sort(), ['동료', '회사']);
  assert.equal(m2.patch.attachments.length, 2);

  const log = [];
  const {root, calls} = await mount({transactions: [a, b], handle: txApi(log)});
  root.querySelector('#lg-tab-transactions').click();
  const btn = root.querySelector('[data-act="tx-merge-pair"]');
  assert.ok(btn, 'merge button on the duplicate pair');
  btn.click();
  await tick();
  await tick();
  assert.deepEqual(
    calls.filter(c => c.url.startsWith('/api/ledger/transactions/')).map(c => [c.method, c.url]),
    [
      ['PATCH', '/api/ledger/transactions/b'],
      ['DELETE', '/api/ledger/transactions/a'],
    ],
  );
  assert.equal(root.querySelectorAll('.lg-tx-main').length, 1);
});

test('입력 편의: 목록에서 카테고리를 바로 고치면 잠금까지 함께 저장', async () => {
  const {root, window, calls} = await mount({
    transactions: [tx('a', {name: '점심'})],
    handle: txApi(),
  });
  root.querySelector('#lg-tab-transactions').click();
  const select = root.querySelector('select[data-change="tx-inline-cat"][data-id="a"]');
  assert.ok(select);
  assert.ok(![...select.options].some(o => o.value === 'pay'), 'income category is not offered');
  select.value = 'cafe';
  change(window, select);
  await tick();
  const sent = calls.find(c => c.method === 'PATCH');
  assert.deepEqual(sent.body, {categoryId: 'cafe', locked: true});
});

test('입력 편의: 예약 거래는 예정으로 따로 보이고 잔액과 합계에서 빠진다', async () => {
  const copies = repeatMonthly(tx('r', {date: '2026-01-31', amount: 50000}), 3);
  assert.deepEqual(
    copies.map(c => c.date),
    ['2026-01-31', '2026-02-28', '2026-03-31'],
  );
  assert.equal(new Set(copies.map(c => c.id)).size, 3);
  assert.ok(copies.every(c => UUID.test(c.id) || c.id === 'r'));

  const {root} = await mount({
    transactions: [
      tx('now', {name: '오늘 점심', amount: 10000}),
      tx('later', {name: '다음 달 보험료', amount: 90000, date: '2027-01-08'}),
    ],
  });
  const panel = root.querySelector('[data-lg-panel]');
  const netWorth = panel.textContent;
  assert.ok(netWorth.includes('990,000'), 'only the settled 10,000 is spent');
  assert.ok(!netWorth.includes('900,000'));
  root.querySelector('#lg-tab-transactions').click();
  const ahead = root.querySelector('.lg-ahead');
  assert.ok(ahead.textContent.includes('다음 달 보험료'));
  assert.ok(ahead.querySelector('.lg-chip.is-plan'));
  assert.ok(!ahead.textContent.includes('오늘 점심'));
});

test('입력 편의: 영수증을 올리면 거래에 붙고, 떼면 파일도 지운다', async () => {
  const PATH = '202612/20261208-00000000-0000-4000-8000-0000000000aa.png';
  let patched;
  const handle = async ({url, method, body, next}) => {
    if (url === '/api/ledger/receipts/upload') return {local: true, path: PATH, url: '/x'};
    if (url === '/api/ledger/receipts' && method === 'POST') return {path: PATH};
    if (url.startsWith('/api/ledger/receipts/') && method === 'DELETE') return {ok: true};
    if (url === '/api/ledger/transactions/a' && method === 'PATCH') {
      patched = body;
      return {item: {...tx('a', {name: '점심'}), ...body}, revision: next()};
    }
    return undefined;
  };
  const {root, doc, window, calls} = await mount({transactions: [tx('a', {name: '점심'})], handle});
  root.querySelector('#lg-tab-transactions').click();
  root.querySelector('[data-act="tx-edit"][data-id="a"]').click();
  const input = doc.querySelector('input[type="file"][data-change="receipt-add"]');
  assert.ok(input, 'file input in the edit dialog');
  const file = new window.File([new Uint8Array([137, 80, 78, 71])], '영수증.png', {
    type: 'image/png',
  });
  Object.defineProperty(input, 'files', {value: [file]});
  change(window, input);
  for (let i = 0; i < 10 && !patched; i++) await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(patched, {attachments: [{path: PATH, name: '영수증.png'}]});
  const upload = calls.find(c => c.url === '/api/ledger/receipts/upload');
  assert.deepEqual(upload.body, {type: 'image/png', size: 4});
  const sent = calls.find(c => c.url === '/api/ledger/receipts' && c.method === 'POST');
  assert.equal(sent.body.base64, 'iVBORw==');
  const shown = doc.querySelector('[data-receipts] img');
  assert.equal(shown.getAttribute('src'), '/api/ledger/receipts/' + PATH);

  window.confirm = () => true;
  doc.querySelector('[data-act="receipt-remove"]').click();
  for (let i = 0; i < 10 && patched.attachments.length; i++)
    await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(patched, {attachments: []});
  await tick();
  assert.ok(calls.some(c => c.method === 'DELETE' && c.url === '/api/ledger/receipts/' + PATH));
  assert.equal(MAX_RECEIPTS, 5);
});
