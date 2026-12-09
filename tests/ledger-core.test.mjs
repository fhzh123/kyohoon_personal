import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accountBalances,
  netWorth,
  netWorthSeries,
  cashflow,
  dailyCumulativeSpend,
  budgetStatus,
  copyBudget,
  billOccurrences,
  billSchedule,
  billYearlyCost,
  paycheckPlan,
  goalProgress,
  loanSchedule,
  holdings,
  sankey,
  spendingVsNormal,
  applyRules,
  trainClassifier,
  classify,
  detectRecurring,
  findDuplicates,
  insights,
  parseCsv,
  mapCsv,
  parseAmount,
  parseDate,
  formatWon,
  addMonths,
  dateInMonth,
  cardStatement,
} from '../public/ledger/ledger-core.js';
import {demoLedger} from '../server/ledger/seed.mjs';

let seq = 0;
const tx = (kind, date, amount, accountId, extra = {}) => ({
  id: `t${(seq += 1)}`,
  kind,
  date,
  amount,
  accountId,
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
  createdAt: `${date}T00:00:00Z`,
  ...extra,
});

const account = (id, kind, extra = {}) => ({
  id,
  name: id,
  kind,
  currency: 'KRW',
  openingBalance: 0,
  openingDate: '2026-01-01',
  archived: false,
  excludeFromReports: false,
  ...extra,
});

function baseBook(extra = {}) {
  return {
    version: 1,
    accounts: [
      account('bank', 'cash', {openingBalance: 1000000}),
      account('card', 'credit_card', {dueDay: 14}),
      account('loan', 'loan'),
      account('broker', 'investment'),
    ],
    categories: [
      {id: 'food', name: '식비', parentId: null, kind: 'expense'},
      {id: 'cafe', name: '카페', parentId: 'food', kind: 'expense'},
      {id: 'shop', name: '쇼핑', parentId: null, kind: 'expense'},
      {id: 'salary', name: '급여', parentId: null, kind: 'income'},
    ],
    budgets: {},
    bills: [],
    goals: [],
    prices: {},
    rules: [],
    settings: {payday: 25},
    dismissedInsights: [],
    ...extra,
  };
}

test('잔액: 부호표 (지출·수입·이체·카드대금)', () => {
  const book = baseBook();
  const txs = [
    tx('income', '2026-03-01', 3000000, 'bank', {categoryId: 'salary'}),
    tx('expense', '2026-03-02', 50000, 'card', {categoryId: 'food'}),
    tx('income', '2026-03-03', 10000, 'card', {categoryId: 'food'}), // 카드 환불
    tx('transfer', '2026-03-14', 40000, 'bank', {toAccountId: 'card'}), // 카드대금
    tx('expense', '2026-03-15', 20000, 'bank', {categoryId: 'shop'}),
  ];
  const b = accountBalances(book, txs, '2026-03-31');
  assert.equal(b.bank, 1000000 + 3000000 - 40000 - 20000);
  assert.equal(b.card, 50000 - 10000 - 40000);
  const nw = netWorth(book, txs, '2026-03-31');
  assert.equal(nw.netWorth, b.bank - b.card);
  // 카드대금 납부는 소비가 아니다
  const cf = cashflow(book, txs, '2026-03-01', '2026-03-31');
  assert.equal(cf.expense, 50000 - 10000 + 20000);
  assert.equal(cf.income, 3000000);
});

test('잔액: 부채 초과 납부는 음수 그대로, openingDate 전 거래는 무시', () => {
  const book = baseBook();
  const txs = [
    tx('expense', '2025-12-31', 999, 'bank'),
    tx('transfer', '2026-02-01', 10000, 'bank', {toAccountId: 'card'}),
  ];
  const b = accountBalances(book, txs, '2026-02-01');
  assert.equal(b.card, -10000);
  assert.equal(b.bank, 990000);
  assert.equal(accountBalances(book, txs, '2025-12-31').bank, 0);
});

test('잔액: valuation은 그날 일말 잔액, 이후 거래만 더함', () => {
  const book = baseBook();
  const txs = [
    tx('expense', '2026-04-01', 100000, 'bank'),
    tx('expense', '2026-04-10', 7000, 'bank'),
    tx('valuation', '2026-04-10', 500000, 'bank'),
    tx('income', '2026-04-11', 1000, 'bank'),
    tx('valuation', '2026-04-20', 0, 'loan'),
  ];
  assert.equal(accountBalances(book, txs, '2026-04-09').bank, 900000);
  assert.equal(accountBalances(book, txs, '2026-04-10').bank, 500000);
  assert.equal(accountBalances(book, txs, '2026-04-12').bank, 501000);
  assert.equal(accountBalances(book, txs, '2026-04-20').loan, 0);
});

test('투자 계좌: 잔액 = 현금 + 평가액, FIFO 원가', () => {
  const book = baseBook({prices: {AAA: {price: 1200, currency: 'KRW'}}});
  const txs = [
    tx('transfer', '2026-05-01', 100000, 'bank', {toAccountId: 'broker'}),
    tx('trade', '2026-05-02', 10010, 'broker', {
      trade: {symbol: 'AAA', side: 'buy', quantity: 10, price: 1000, fee: 10},
    }),
    tx('trade', '2026-05-03', 22000, 'broker', {
      trade: {symbol: 'AAA', side: 'buy', quantity: 10, price: 2200, fee: 0},
    }),
    tx('trade', '2026-05-04', 14990, 'broker', {
      trade: {symbol: 'AAA', side: 'sell', quantity: 10, price: 1500, fee: 10},
    }),
    tx('trade', '2026-05-05', 500, 'broker', {
      trade: {symbol: 'AAA', side: 'dividend', quantity: 10, price: 50, fee: 0},
    }),
  ];
  const h = holdings(book, txs);
  assert.equal(h.items.length, 1);
  const item = h.items[0];
  assert.equal(item.quantity, 10);
  assert.equal(item.costBasis, 22000); // 먼저 산 10주가 팔림
  assert.equal(item.value, 12000);
  assert.equal(item.pnl, -10000);
  assert.equal(item.weight, 100);
  assert.equal(h.total.realized, 14990 - 10010);
  assert.equal(h.total.dividends, 500);
  const cash = 100000 - 10010 - 22000 + 14990 + 500;
  assert.equal(accountBalances(book, txs, '2026-05-31').broker, cash + 12000);
  // 투자 계좌 valuation: 그날 총액을 맞추고 이후 시세 변화는 따라감
  const withVal = [...txs, tx('valuation', '2026-05-10', 90000, 'broker')];
  assert.equal(accountBalances(book, withVal, '2026-05-31').broker, 90000);
});

test('netWorthSeries: 월말 점과 마지막 날', () => {
  const book = baseBook();
  const txs = [tx('income', '2026-02-10', 100, 'bank')];
  const series = netWorthSeries(book, txs, '2026-01-15', '2026-03-10');
  assert.deepEqual(
    series.map(p => p.date),
    ['2026-01-15', '2026-01-31', '2026-02-28', '2026-03-10'],
  );
  assert.equal(series[3].netWorth, 1000100);
  assert.equal(netWorthSeries(book, txs, '2026-01-01', '2026-01-03', 'day').length, 3);
});

test('cashflow: 이체·제외·excludeFromReports 제외, 분할, 환불 차감', () => {
  const book = baseBook();
  book.accounts.push(account('hidden', 'cash', {excludeFromReports: true}));
  const txs = [
    tx('income', '2026-06-25', 1000000, 'bank', {categoryId: 'salary'}),
    tx('expense', '2026-06-01', 30000, 'bank', {
      splits: [
        {amount: 20000, categoryId: 'food', memo: ''},
        {amount: 10000, categoryId: 'shop', memo: ''},
      ],
    }),
    tx('income', '2026-06-02', 25000, 'bank', {categoryId: 'shop'}), // 환불 > 지출 → 음수
    tx('expense', '2026-06-03', 99999, 'bank', {excluded: true}),
    tx('expense', '2026-06-03', 88888, 'hidden'),
    tx('transfer', '2026-06-04', 500000, 'bank', {toAccountId: 'broker'}),
  ];
  const cf = cashflow(book, txs, '2026-06-01', '2026-06-30');
  assert.equal(cf.income, 1000000);
  assert.equal(cf.expense, 5000);
  assert.equal(cf.net, 995000);
  assert.equal(cf.savingsRate, 99.5);
  assert.deepEqual(cf.byCategory, [
    {categoryId: 'food', amount: 20000},
    {categoryId: 'shop', amount: -15000},
  ]);
});

test('dailyCumulativeSpend', () => {
  const book = baseBook();
  const txs = [
    tx('expense', '2026-06-02', 100, 'bank'),
    tx('expense', '2026-06-05', 50, 'bank'),
    tx('expense', '2026-05-31', 70, 'bank'),
  ];
  const r = dailyCumulativeSpend(book, txs, '2026-06');
  assert.equal(r.current.length, 30);
  assert.equal(r.current[0].amount, 0);
  assert.equal(r.current[4].amount, 150);
  assert.equal(r.previous.length, 31);
  assert.equal(r.previous[30].amount, 70);
});

test('budgetStatus: 하위 카테고리 합산, rollover, 일일 권장액', () => {
  const book = baseBook({
    budgets: {
      '2026-05': {expectedIncome: 0, total: 0, lines: {food: 100000}, rollover: {}},
      '2026-06': {
        expectedIncome: 3000000,
        total: 300000,
        lines: {food: 100000, shop: 50000},
        rollover: {food: true},
      },
    },
  });
  const txs = [
    tx('expense', '2026-05-10', 70000, 'bank', {categoryId: 'food'}),
    tx('expense', '2026-06-03', 60000, 'bank', {categoryId: 'cafe'}),
    tx('expense', '2026-06-04', 60000, 'bank', {categoryId: 'shop'}),
  ];
  const s = budgetStatus(book, txs, '2026-06', '2026-06-11');
  const food = s.lines.find(l => l.categoryId === 'food');
  assert.equal(food.carried, 30000);
  assert.equal(food.spent, 60000);
  assert.equal(food.remaining, 70000);
  assert.equal(food.status, 'ok');
  const shop = s.lines.find(l => l.categoryId === 'shop');
  assert.equal(shop.status, 'over');
  assert.equal(s.spent, 120000);
  assert.equal(s.remaining, 180000);
  assert.equal(s.dailyAllowance, 9000); // 180000 / 20일
  // 초과분은 다음 달로 넘기지 않는다
  book.budgets['2026-07'] = {
    expectedIncome: 0,
    total: 0,
    lines: {shop: 50000},
    rollover: {shop: true},
  };
  assert.equal(budgetStatus(book, txs, '2026-07', '2026-07-01').lines[0].carried, 0);
  const copy = copyBudget(book, '2026-06', '2026-07');
  copy.lines.food = 1;
  assert.equal(book.budgets['2026-06'].lines.food, 100000);
});

test('청구서: 월 말일 보정, 할부 회차, 체험 기간, 일정 상태', () => {
  const bill = {
    id: 'b1',
    name: '통신',
    kind: 'bill',
    amount: 50000,
    cadence: 'monthly',
    interval: 1,
    day: 31,
    startDate: '2026-01-10',
    payments: {'2026-01-31': {status: 'paid', amount: 48000}},
  };
  const occ = billOccurrences(bill, '2026-01-01', '2026-03-31');
  assert.deepEqual(
    occ.map(o => o.date),
    ['2026-01-31', '2026-02-28', '2026-03-31'],
  );
  assert.equal(occ[0].amount, 48000);
  const inst = {...bill, kind: 'installment', installmentsTotal: 2, payments: {}};
  assert.equal(billOccurrences(inst, '2026-01-01', '2026-12-31').length, 2);
  const trial = {...bill, trialEnd: '2026-03-01', payments: {}};
  assert.equal(billOccurrences(trial, '2026-01-01', '2026-03-31')[0].date, '2026-03-31');
  const weekly = {...bill, cadence: 'weekly', day: 1, startDate: '2026-12-01', payments: {}};
  assert.deepEqual(
    billOccurrences(weekly, '2026-12-01', '2026-12-15').map(o => o.date),
    ['2026-12-07', '2026-12-14'],
  );
  const yearly = {...bill, cadence: 'yearly', startDate: '2024-02-29', payments: {}};
  assert.deepEqual(
    billOccurrences(yearly, '2025-01-01', '2026-12-31').map(o => o.date),
    ['2025-02-28', '2026-02-28'],
  );
  const book = baseBook({bills: [bill, {...bill, id: 'b2', autopay: true, payments: {}}]});
  const sched = billSchedule(book, '2026-02-01', '2026-03-31', '2026-03-05');
  assert.equal(sched.items.length, 4);
  assert.equal(
    sched.items.find(i => i.billId === 'b1' && i.date === '2026-02-28').status,
    'overdue',
  );
  assert.equal(sched.items.find(i => i.billId === 'b2' && i.date === '2026-02-28').status, 'paid');
  assert.equal(sched.overdue, 50000);
  assert.equal(sched.unpaid, 150000);
  assert.equal(billYearlyCost({amount: 10000, cadence: 'monthly'}), 120000);
  assert.equal(billYearlyCost({amount: 120000, cadence: 'yearly', interval: 2}), 60000);
});

test('paycheckPlan', () => {
  const book = baseBook({
    bills: [
      {id: 'b', name: 'x', amount: 100000, cadence: 'monthly', day: 20, startDate: '2026-01-01'},
    ],
    goals: [
      {
        id: 'g',
        name: 'g',
        status: 'active',
        target: 1,
        allocations: [{accountId: 'bank', amount: 200000}],
      },
    ],
  });
  const txs = [tx('expense', '2026-06-01', 30000, 'card')];
  const plan = paycheckPlan(book, txs, '2026-06-10');
  assert.equal(plan.nextPayday, '2026-06-25');
  assert.equal(plan.cash, 1000000);
  assert.equal(plan.billsUntilPayday, 100000);
  assert.equal(plan.cardsDue, 30000);
  assert.equal(plan.reserve, 200000);
  assert.equal(plan.available, 670000);
  assert.equal(paycheckPlan(book, txs, '2026-06-25').nextPayday, '2026-07-25');
});

test('goalProgress', () => {
  const book = baseBook();
  const goal = {
    id: 'g',
    name: '여행',
    kind: 'one_time',
    target: 3000000,
    targetDate: '2026-12-31',
    allocations: [{accountId: 'bank', amount: null}],
    status: 'active',
  };
  const txs = [tx('income', '2026-08-01', 900000, 'bank')];
  const p = goalProgress(goal, book, txs, '2026-10-01');
  assert.equal(p.saved, 1900000);
  assert.equal(p.pace90d, 300000);
  assert.equal(p.monthlyNeeded, Math.ceil(1100000 / 3));
  assert.equal(p.status, 'behind');
  assert.equal(
    goalProgress({...goal, target: 1000000}, book, txs, '2026-10-01').status,
    'achieved',
  );
  assert.equal(goalProgress({...goal, status: 'paused'}, book, txs, '2026-10-01').status, 'paused');
  assert.equal(
    goalProgress({...goal, targetDate: null}, book, txs, '2026-10-01').status,
    'no_deadline',
  );
});

test('loanSchedule: 원리금균등·원금균등·만기일시', () => {
  const loan = {
    principal: 12000000,
    rate: 6,
    termMonths: 12,
    startDate: '2026-01-15',
    paymentDay: 15,
  };
  const annuity = loanSchedule({loan: {...loan, method: 'annuity'}}, '2026-03-15');
  assert.equal(annuity.rows.length, 12);
  assert.equal(annuity.rows[0].date, '2026-02-15');
  assert.equal(annuity.rows[0].interest, 60000);
  assert.equal(annuity.rows[11].balance, 0);
  assert.equal(annuity.payoffDate, '2027-01-15');
  assert.ok(Math.abs(annuity.rows[0].payment - 1032797) <= 1);
  assert.equal(annuity.currentBalance, annuity.rows[1].balance);
  const equal = loanSchedule({loan: {...loan, method: 'equal_principal'}}, '2026-01-01');
  assert.equal(equal.rows[0].principal, 1000000);
  assert.equal(equal.rows[11].balance, 0);
  const bullet = loanSchedule({loan: {...loan, method: 'bullet'}}, '2026-01-01');
  assert.equal(bullet.rows[0].principal, 0);
  assert.equal(bullet.rows[11].principal, 12000000);
  assert.equal(bullet.totalInterest, 720000);
});

test('sankey: 수입 → 지출(상위 카테고리) + 저축', () => {
  const book = baseBook();
  const txs = [
    tx('income', '2026-06-25', 1000, 'bank', {categoryId: 'salary'}),
    tx('expense', '2026-06-02', 300, 'bank', {categoryId: 'cafe'}),
    tx('expense', '2026-06-02', 100, 'bank', {categoryId: 'food'}),
  ];
  const s = sankey(book, txs, '2026-06-01', '2026-06-30');
  assert.deepEqual(s.links, [
    {source: 'in:salary', target: 'income', value: 1000},
    {source: 'income', target: 'out:food', value: 400},
    {source: 'income', target: 'savings', value: 600},
  ]);
});

test('sankey: 수입이 없으면 지출 전부가 모아둔 돈에서 나간 흐름이 된다', () => {
  const book = baseBook();
  const s = sankey(
    book,
    [tx('expense', '2026-12-08', 12000, 'bank', {categoryId: 'cafe'})],
    '2026-12-01',
    '2026-12-31',
  );
  assert.equal(s.income, 0);
  assert.equal(s.expense, 12000);
  assert.deepEqual(s.links, [
    {source: 'deficit', target: 'income', value: 12000},
    {source: 'income', target: 'out:food', value: 12000},
  ]);
  assert.equal(s.nodes.find(n => n.id === 'deficit').label, '모아둔 돈에서');
  assert.equal(s.nodes.find(n => n.id === 'out:food').role, 'expense');
});

test('sankey: 지출 카테고리가 많으면 작은 것들을 그 밖의 지출로 묶는다', () => {
  const cats = Array.from({length: 10}, (_, i) => ({
    id: `c${i}`,
    name: `항목${i}`,
    parentId: null,
    kind: 'expense',
  }));
  const book = baseBook({
    categories: [...cats, {id: 'salary', name: '급여', parentId: null, kind: 'income'}],
  });
  const txs = cats.map((c, i) =>
    tx('expense', '2026-06-02', (i + 1) * 100, 'bank', {categoryId: c.id}),
  );
  const s = sankey(book, txs, '2026-06-01', '2026-06-30', {maxTargets: 4});
  const out = s.links.filter(l => l.source === 'income');
  assert.equal(out.length, 4);
  assert.deepEqual(out.at(-1), {
    source: 'income',
    target: 'out:rest',
    value: 100 + 200 + 300 + 400 + 500 + 600 + 700,
  });
  assert.equal(
    out.reduce((sum, l) => sum + l.value, 0),
    5500,
  );
});

test('spendingVsNormal: 과거 달의 같은 날짜까지와 비교', () => {
  const book = baseBook();
  const txs = [
    tx('expense', '2026-04-05', 10000, 'bank', {categoryId: 'cafe'}),
    tx('expense', '2026-04-20', 99999, 'bank', {categoryId: 'food'}),
    tx('expense', '2026-05-05', 30000, 'bank', {categoryId: 'food'}),
    tx('expense', '2026-06-03', 40000, 'bank', {categoryId: 'food'}),
  ];
  const [row] = spendingVsNormal(book, txs, '2026-06-10');
  assert.equal(row.categoryId, 'food');
  assert.equal(row.current, 40000);
  assert.equal(row.normal, 20000);
  assert.equal(row.changePct, 100);
});

test('applyRules: 순서, stop, locked, 태그', () => {
  const rules = [
    {
      id: 'r2',
      enabled: true,
      order: 2,
      match: 'all',
      conditions: [{field: 'name', op: 'contains', value: '스타'}],
      actions: [{type: 'tag', value: 'coffee'}],
    },
    {
      id: 'r1',
      enabled: true,
      order: 1,
      match: 'any',
      conditions: [
        {field: 'merchant', op: 'equals', value: 'nope'},
        {field: 'amount', op: 'gt', value: 1000},
      ],
      actions: [
        {type: 'category', value: 'cafe'},
        {type: 'merchant', value: '스타벅스'},
      ],
      stop: false,
    },
    {id: 'off', enabled: false, order: 0, conditions: [{field: 'name', op: 'empty'}], actions: []},
  ];
  const base = tx('expense', '2026-06-01', 5000, 'bank', {name: '스타벅스 강남'});
  const {tx: out, matched} = applyRules(rules, base);
  assert.deepEqual(matched, ['r1', 'r2']);
  assert.equal(out.categoryId, 'cafe');
  assert.deepEqual(out.tags, ['coffee']);
  assert.deepEqual(base.tags, []);
  rules[1].stop = true;
  assert.deepEqual(applyRules(rules, base).matched, ['r1']);
  const locked = {...base, locked: true};
  assert.equal(applyRules(rules, locked).tx, locked);
  assert.deepEqual(
    applyRules(
      [{id: 'x', conditions: [{field: 'name', op: 'regex', value: '('}], actions: []}],
      base,
    ).matched,
    [],
  );
});

test('classifier: 20건 미만이면 null, 학습 후 분류', () => {
  const samples = [];
  for (let i = 0; i < 12; i += 1) {
    samples.push(
      tx('expense', '2026-06-01', 4500, 'bank', {name: `스타벅스 ${i}호점`, categoryId: 'cafe'}),
    );
    samples.push(
      tx('expense', '2026-06-01', 45000, 'bank', {name: '쿠팡 주문', categoryId: 'shop'}),
    );
  }
  assert.equal(trainClassifier(samples.slice(0, 10)), null);
  const model = trainClassifier(samples);
  assert.ok(model);
  const guess = classify(JSON.parse(JSON.stringify(model)), {
    kind: 'expense',
    name: '스타벅스 역삼',
    amount: 5000,
  });
  assert.equal(guess.categoryId, 'cafe');
  assert.ok(guess.confidence > 0.7);
  assert.equal(classify(model, {kind: 'income', name: '스타벅스', amount: 1}), null);
  assert.equal(classify(null, {kind: 'expense', name: 'x'}), null);
});

test('detectRecurring와 findDuplicates', () => {
  const txs = [];
  for (const m of ['2026-08', '2026-09', '2026-10', '2026-11']) {
    txs.push(tx('expense', `${m}-15`, 17000, 'card', {name: '넷플릭스', merchant: 'NETFLIX'}));
  }
  txs.push(tx('expense', '2026-11-02', 3000, 'card', {name: '편의점'}));
  const [found] = detectRecurring(txs, '2026-12-08');
  assert.equal(found.cadence, 'monthly');
  assert.equal(found.nextDate, '2026-12-15');
  assert.equal(found.amount, 17000);
  assert.equal(found.count, 4);
  assert.equal(detectRecurring(txs, '2027-06-01').length, 0);

  const a = tx('expense', '2026-06-01', 5000, 'bank', {name: '스타벅스'});
  const b = tx('expense', '2026-06-01', 5000, 'bank', {name: '스타벅스 강남점'});
  const c = tx('expense', '2026-06-01', 5000, 'bank', {name: '쿠팡'});
  assert.deepEqual(findDuplicates([a, b, c]), [[a.id, b.id]]);
});

test('insights: 예산 초과, 숨긴 인사이트 제외', () => {
  const book = baseBook({
    budgets: {'2026-06': {expectedIncome: 0, total: 0, lines: {shop: 10000}, rollover: {}}},
  });
  const txs = [tx('expense', '2026-06-02', 20000, 'bank', {categoryId: 'shop'})];
  const list = insights(book, txs, '2026-06-10');
  const over = list.find(i => i.type === 'budget_at_risk');
  assert.equal(over.severity, 'alert');
  assert.equal(over.link, '#budget');
  book.dismissedInsights = [over.key];
  assert.ok(!insights(book, txs, '2026-06-10').some(i => i.key === over.key));
});

test('CSV: 한국 은행·카드 형식', () => {
  const text =
    '﻿거래일시,적요,출금액,입금액,메모\r\n' +
    '2026.12.08 13:45,"스타벅스, 강남",4500,-,\r\n' +
    '2026.12.07,급여,-,"3,000,000",월급\r\n' +
    '잘못된날,x,1,,\r\n';
  const rows = parseCsv(text);
  assert.equal(rows.length, 4);
  assert.equal(rows[1][1], '스타벅스, 강남');
  const {items, errors} = mapCsv(
    rows,
    {date: '거래일시', name: '적요', withdrawal: '출금액', deposit: '입금액', memo: 4},
    {accountId: 'bank'},
  );
  assert.equal(items.length, 2);
  assert.deepEqual(
    [items[0].date, items[0].kind, items[0].amount, items[0].accountId],
    ['2026-12-08', 'expense', 4500, 'bank'],
  );
  assert.deepEqual([items[1].kind, items[1].amount, items[1].memo], ['income', 3000000, '월급']);
  assert.deepEqual(errors, [{row: 4, message: '날짜를 읽을 수 없습니다.'}]);

  const card = mapCsv(
    parseCsv('일자\t가맹점\t금액\n20261201\t쿠팡\t12,300\n2026-12-02\t환불\t-2,000\n'),
    {date: 0, merchant: 1, amount: 2, sign: 'positive_expense'},
  );
  assert.deepEqual(
    card.items.map(i => [i.kind, i.amount, i.name]),
    [
      ['expense', 12300, '쿠팡'],
      ['income', 2000, '환불'],
    ],
  );
  assert.equal(parseAmount('(1,000)'), -1000);
  assert.equal(parseAmount('1,000원-'), -1000);
  assert.equal(parseAmount('-'), null);
  assert.equal(parseDate('2026년 2월 3일'), '2026-02-03');
  assert.equal(parseDate('26.02.03'), '2026-02-03');
  assert.equal(parseDate('2026.02.30'), null);
});

test('formatWon과 날짜 도우미', () => {
  assert.equal(formatWon(1234000), '₩1,234,000');
  assert.equal(formatWon(-500), '-₩500');
  assert.equal(formatWon(0), '₩0');
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(dateInMonth('2026-02', 31), '2026-02-28');
});

test('통합: demoLedger 시드가 이상한 잔액·순자산을 만들지 않는다', () => {
  const today = '2026-12-08';
  const {book, transactions} = demoLedger(today);
  const balances = accountBalances(book, transactions, today);
  for (const a of book.accounts) {
    assert.ok(Number.isInteger(balances[a.id]), `${a.id} 잔액이 정수가 아님`);
    if (!isLiabilityKind(a.kind))
      assert.ok(balances[a.id] >= 0, `${a.name} 잔액 음수: ${balances[a.id]}`);
  }
  const nw = netWorth(book, transactions, today);
  assert.ok(nw.assets > 0);
  assert.ok(Number.isFinite(nw.netWorth));
  const month = today.slice(0, 7);
  const prev = addMonths(month, -1);
  const cf = cashflow(book, transactions, `${prev}-01`, dateInMonth(prev, 31));
  assert.ok(cf.income > 0 && cf.expense > 0);
  assert.ok(cf.expense < cf.income * 3, '이체가 지출에 섞이지 않았는지');
  const h = holdings(book, transactions);
  assert.ok(h.items.length > 0);
  for (const item of h.items) assert.ok(item.quantity > 0 && item.costBasis > 0);
  const series = netWorthSeries(book, transactions, `${addMonths(month, -5)}-01`, today);
  assert.ok(series.every(p => Number.isFinite(p.netWorth)));
  // 다른 함수들이 시드에서 예외 없이 돈다
  budgetStatus(book, transactions, month, today);
  billSchedule(book, `${month}-01`, dateInMonth(month, 31), today);
  paycheckPlan(book, transactions, today);
  for (const goal of book.goals) goalProgress(goal, book, transactions, today);
  for (const a of book.accounts) if (a.loan) loanSchedule(a, today);
  sankey(book, transactions, `${prev}-01`, dateInMonth(prev, 31));
  spendingVsNormal(book, transactions, today);
  detectRecurring(transactions, today);
  findDuplicates(transactions);
  const list = insights(book, transactions, today);
  for (const item of list) assert.ok(item.key && item.title && item.body);
});

const isLiabilityKind = kind => ['credit_card', 'loan', 'other_liability'].includes(kind);

test('카드 결제 예정액: 명세서 마감일까지 쓴 돈에서 마감 뒤 납부를 뺌 (리뷰 8)', () => {
  const book = baseBook();
  const card = {...book.accounts[1], statementDay: 31, dueDay: 14};
  book.accounts[1] = card;
  const txs = [
    tx('expense', '2026-11-20', 1000, 'card'), // 11월 명세서
    tx('expense', '2026-12-02', 3000, 'card'), // 마감 뒤: 다음 명세서
  ];
  let s = cardStatement(book, txs, card, '2026-12-05');
  assert.deepEqual(s, {dueDate: '2026-12-14', closeDate: '2026-11-30', amount: 1000});
  assert.equal(paycheckPlan(book, txs, '2026-12-05').cardsDue, 1000);
  // 마감 뒤에 일부를 냈으면 남은 금액만
  const paid = [...txs, tx('transfer', '2026-12-03', 400, 'bank', {toAccountId: 'card'})];
  assert.equal(cardStatement(book, paid, card, '2026-12-05').amount, 600);
  // 마감일이 결제일보다 앞선 달 안에 있는 카드 (15일 마감, 25일 결제)
  const mid = {...card, statementDay: 15, dueDay: 25};
  s = cardStatement(
    book,
    [tx('expense', '2026-12-10', 500, 'card'), tx('expense', '2026-12-16', 700, 'card')],
    mid,
    '2026-12-20',
  );
  assert.deepEqual(s, {dueDate: '2026-12-25', closeDate: '2026-12-15', amount: 500});
});

test('같은 날 매매는 저장된 seq 순서로 FIFO 처리 (리뷰 5)', () => {
  const book = baseBook();
  const buy = tx('trade', '2026-05-02', 10000, 'broker', {
    id: 'ffffffff-0000-4000-8000-000000000000',
    seq: 1,
    trade: {symbol: 'AAA', side: 'buy', quantity: 10, price: 1000, fee: 0},
  });
  const sell = tx('trade', '2026-05-02', 12000, 'broker', {
    id: '00000000-0000-4000-8000-000000000000',
    seq: 2,
    trade: {symbol: 'AAA', side: 'sell', quantity: 10, price: 1200, fee: 0},
  });
  // 저장소는 날짜·id 순으로 돌려주므로 매도가 먼저 와도 seq를 따른다.
  const h = holdings(book, [sell, buy]);
  assert.equal(h.items.length, 0);
  assert.equal(h.total.realized, 2000);
});

test('CSV 가져오기 제한: 2MB, 머리글 빼고 5,000행 (리뷰 11)', () => {
  const rows = ['날짜,금액', ...Array.from({length: 5000}, () => '2026-12-01,1')].join('\n');
  assert.equal(parseCsv(rows).length, 5001);
  assert.throws(() => parseCsv(rows + '\n2026-12-01,1'), /5,000행/);
  assert.throws(() => parseCsv('가'.repeat(700000)), /2MB/);
});

test('재리뷰 5: 머리글 없는 CSV도 거래 5,000행까지', () => {
  const line = '2026-12-01,커피,-4500\n';
  const rows5000 = line.repeat(5000);
  assert.equal(parseCsv(rows5000, {header: false}).length, 5000);
  assert.throws(() => parseCsv(line.repeat(5001), {header: false}), /5,000행/);
  assert.equal(parseCsv('날짜,내용,금액\n' + rows5000).length, 5001, '머리글은 세지 않음');
  const rows = parseCsv(line.repeat(5001), {header: false, maxRows: 6000});
  assert.throws(() => mapCsv(rows, {header: false, date: 0, amount: 2}), /5,000행/);
  assert.throws(() => mapCsv([['날짜'], ...rows], {date: '날짜'}), /5,000행/);
  assert.equal(
    mapCsv(rows.slice(0, 5000), {header: false, date: 0, memo: 1, amount: 2}).items.length,
    5000,
  );
});

test('최종 리뷰 B: 분류 기준은 반올림 전 신뢰도로 비교', () => {
  const entry = docs => ({docs, total: 0, tokens: {}, kinds: {expense: docs}});
  const model = {version: 1, n: 10000, vocabSize: 1, categories: {a: entry(6999), b: entry(3001)}};
  const tx = {kind: 'expense', name: '커피 원두', amount: 1};
  assert.equal(classify(model, tx), null, '0.6999는 0.7 기준 미달 (표시값은 0.7이어도)');
  assert.deepEqual(classify(model, tx, {threshold: 0.69}), {categoryId: 'a', confidence: 0.7});
});
