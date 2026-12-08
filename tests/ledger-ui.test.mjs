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
} from '../public/ledger/tab-transactions.js';
import {TAB_LABELS} from '../public/ledger/tabs.js';
import {inspectBackup} from '../public/ledger/tab-settings.js';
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
async function mount({ready = true, book = smallBook(), transactions = [], llm = null} = {}) {
  const dom = new JSDOM(ledgerPage(OWNER), {url: 'http://127.0.0.1/personal/ledger'});
  const calls = [];
  let revision = '00000000-0000-4000-8000-000000000001';
  const next = () => (revision = revision.replace(/\d$/, d => String((Number(d) + 1) % 10)));
  const fetchJson = async (url, {method = 'GET', body} = {}) => {
    calls.push({url, method, body});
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

test('only the owner sees the ledger card on the Personal hub', () => {
  const cards = access =>
    [...new JSDOM(personalPage(access)).window.document.querySelectorAll('.space-card')].map(a =>
      a.getAttribute('href'),
    );
  assert.ok(cards(OWNER).includes('/personal/ledger'));
  assert.ok(
    !cards({mode: 'supabase', role: 'editor', isOwner: false}).includes('/personal/ledger'),
  );
  assert.ok(!cards(null).includes('/personal/ledger'));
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

  // The next book save carries the revision the transaction write returned (spec 8-16).
  const afterTx = app.ctx.revision;
  assert.notEqual(afterTx, '00000000-0000-4000-8000-000000000001');
  await app.ctx.saveBook(b => (b.settings.payday = 10));
  assert.equal(calls.find(c => c.url === '/api/ledger/book').body.revision, afterTx);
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
