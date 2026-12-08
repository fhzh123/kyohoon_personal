import assert from 'node:assert/strict';
import test from 'node:test';
import {DEFAULT_CATEGORIES, demoLedger} from '../server/ledger/seed.mjs';

const TODAY = '2026-12-08';
const KINDS = new Set(['expense', 'income', 'transfer', 'trade', 'valuation']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

test('기본 카테고리: id가 겹치지 않고 parentId가 실제로 있다', () => {
  const ids = DEFAULT_CATEGORIES.map(c => c.id);
  assert.equal(new Set(ids).size, ids.length);
  const byId = new Map(DEFAULT_CATEGORIES.map(c => [c.id, c]));
  for (const c of DEFAULT_CATEGORIES) {
    assert.match(c.id, /^cat-[a-z0-9-]+$/);
    assert.match(c.color, /^#[0-9a-f]{6}$/);
    assert.ok(c.name);
    assert.ok(c.kind === 'expense' || c.kind === 'income');
    if (c.parentId !== null) {
      const parent = byId.get(c.parentId);
      assert.ok(parent, `${c.id}의 부모 ${c.parentId}가 없음`);
      assert.equal(parent.parentId, null, '하위 카테고리는 한 단계만');
      assert.equal(parent.kind, c.kind);
    }
  }
  const names = DEFAULT_CATEGORIES.map(c => c.name);
  for (const expected of [
    '식비',
    '주거·통신',
    '교통',
    '생활',
    '쇼핑',
    '구독',
    '여가',
    '교육',
    '경조사·선물',
    '금융',
    '기타',
    '급여',
    '상여',
    '이자·배당',
    '부수입',
    '환급',
    '기타수입',
  ]) {
    assert.ok(names.includes(expected), `${expected} 카테고리가 없음`);
  }
});

test('예시 데이터: 거래의 계좌·카테고리가 실제로 있고 모양이 스펙과 같다', () => {
  const {book, transactions} = demoLedger(TODAY);
  const accounts = new Map(book.accounts.map(a => [a.id, a]));
  const categories = new Map(book.categories.map(c => [c.id, c]));
  assert.equal(accounts.size, book.accounts.length);
  assert.ok(transactions.length > 200);

  const ids = new Set();
  for (const tx of transactions) {
    assert.match(tx.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(!ids.has(tx.id), '거래 id 중복');
    ids.add(tx.id);
    assert.match(tx.date, DATE);
    assert.ok(tx.date <= TODAY, `미래 거래: ${tx.date}`);
    assert.ok(KINDS.has(tx.kind), tx.kind);
    assert.ok(Number.isInteger(tx.amount) && tx.amount > 0, `${tx.name} 금액 ${tx.amount}`);
    assert.ok(accounts.has(tx.accountId), `${tx.name}: 계좌 ${tx.accountId} 없음`);
    if (tx.categoryId !== null)
      assert.ok(categories.has(tx.categoryId), `${tx.name}: 카테고리 ${tx.categoryId} 없음`);
    if (tx.kind === 'expense')
      assert.equal(categories.get(tx.categoryId)?.kind, 'expense', `${tx.name}`);
    if (tx.kind === 'transfer') {
      assert.ok(accounts.has(tx.toAccountId), `${tx.name}: toAccountId 없음`);
      assert.notEqual(tx.toAccountId, tx.accountId);
    } else {
      assert.equal(tx.toAccountId, null);
    }
    if (tx.kind === 'trade') {
      assert.ok(tx.trade && tx.trade.symbol && ['buy', 'sell', 'dividend'].includes(tx.trade.side));
    } else {
      assert.equal(tx.trade, null);
    }
    if (tx.splits.length) {
      assert.equal(
        tx.splits.reduce((sum, s) => sum + s.amount, 0),
        tx.amount,
      );
      for (const s of tx.splits) assert.ok(categories.has(s.categoryId));
    }
  }

  // 거래는 날짜순
  const dates = transactions.map(t => t.date);
  assert.deepEqual(dates, [...dates].sort());
});

test('예시 데이터: book의 참조가 모두 실제 id를 가리킨다', () => {
  const {book, transactions} = demoLedger(TODAY);
  const accountIds = new Set(book.accounts.map(a => a.id));
  const categoryIds = new Set(book.categories.map(c => c.id));
  const txIds = new Set(transactions.map(t => t.id));

  const kinds = new Set(book.accounts.map(a => a.kind));
  for (const kind of ['cash', 'investment', 'credit_card', 'other_asset', 'vehicle', 'loan']) {
    assert.ok(kinds.has(kind), `${kind} 계좌가 없음`);
  }
  assert.equal(book.accounts.filter(a => a.kind === 'credit_card').length, 2);
  for (const a of book.accounts) {
    assert.match(a.openingDate, DATE);
    assert.ok(Number.isInteger(a.openingBalance) && a.openingBalance >= 0);
    if (a.kind === 'loan') assert.ok(a.loan && a.loan.principal > 0 && a.loan.method === 'annuity');
  }

  for (const bill of book.bills) {
    assert.ok(accountIds.has(bill.accountId));
    assert.ok(categoryIds.has(bill.categoryId));
    for (const [date, payment] of Object.entries(bill.payments)) {
      assert.match(date, DATE);
      if (payment.transactionId) assert.ok(txIds.has(payment.transactionId));
    }
  }
  assert.deepEqual(
    book.bills.map(b => b.name),
    ['월세', '통신비', '넷플릭스', 'ChatGPT', '헬스장', '실손보험'],
  );

  assert.equal(book.goals.length, 3);
  assert.ok(book.goals.some(g => g.kind === 'maintain'));
  for (const goal of book.goals)
    for (const alloc of goal.allocations) assert.ok(accountIds.has(alloc.accountId));

  assert.equal(book.rules.length, 3);
  for (const rule of book.rules)
    for (const action of rule.actions)
      if (action.type === 'category') assert.ok(categoryIds.has(action.value));

  assert.equal(Object.keys(book.budgets).length, 2);
  for (const budget of Object.values(book.budgets)) {
    for (const id of Object.keys(budget.lines)) assert.ok(categoryIds.has(id));
    assert.equal(
      Object.values(budget.lines).reduce((a, b) => a + b, 0),
      budget.total,
    );
  }

  for (const symbol of ['VOO', 'QQQ', '005930']) assert.ok(book.prices[symbol].price > 0);
  const traded = new Set(transactions.filter(t => t.kind === 'trade').map(t => t.trade.symbol));
  assert.deepEqual([...traded].sort(), ['005930', 'QQQ', 'VOO']);
  assert.equal(book.settings.payday, 25);
});

test('예시 데이터: 현실적인 흐름 (월급, 이체, 월급통장 잔액)', () => {
  const {book, transactions} = demoLedger(TODAY);
  const salaries = transactions.filter(t => t.categoryId === 'cat-income-salary');
  // 오늘(12-08)은 이번 달 25일 전이라 지난 5개월치만 있다.
  assert.equal(salaries.length, 5);
  assert.ok(salaries.every(t => t.date.endsWith('-25')));
  assert.ok(
    transactions.some(t => t.kind === 'transfer' && t.toAccountId === 'acc-card-main'),
    '카드대금 이체',
  );
  assert.ok(
    transactions.some(t => t.kind === 'transfer' && t.toAccountId === 'acc-emergency'),
    '적금 이체',
  );
  assert.ok(transactions.some(t => t.kind === 'valuation'));

  // 월급통장이 한 번도 마이너스가 되지 않는다 (단순 합산).
  const opening = book.accounts.find(a => a.id === 'acc-salary').openingBalance;
  let balance = opening;
  for (const tx of transactions) {
    if (tx.kind === 'income' && tx.accountId === 'acc-salary') balance += tx.amount;
    if (tx.kind === 'expense' && tx.accountId === 'acc-salary') balance -= tx.amount;
    if (tx.kind === 'transfer' && tx.accountId === 'acc-salary') balance -= tx.amount;
    assert.ok(balance >= 0, `${tx.date} ${tx.name} 이후 월급통장 ${balance}`);
  }
});

test('같은 today는 같은 결과, 다른 today는 다른 결과', () => {
  assert.deepEqual(demoLedger(TODAY), demoLedger(TODAY));
  assert.notDeepEqual(demoLedger(TODAY).transactions, demoLedger('2026-11-20').transactions);
});

test('today가 달 중간·월초여도 미래 거래가 없고 참조가 유지된다', () => {
  for (const today of ['2026-12-01', '2027-01-31', '2028-02-29', '2026-03-03']) {
    const {book, transactions} = demoLedger(today);
    const accountIds = new Set(book.accounts.map(a => a.id));
    assert.ok(transactions.length > 100, today);
    for (const tx of transactions) {
      assert.ok(tx.date <= today, `${today}: ${tx.date}`);
      assert.ok(accountIds.has(tx.accountId));
      assert.ok(Number.isInteger(tx.amount) && tx.amount > 0);
    }
  }
});

test('today 형식이 틀리면 오류', () => {
  assert.throws(() => demoLedger('2026/12/08'));
  assert.throws(() => demoLedger(undefined));
});
