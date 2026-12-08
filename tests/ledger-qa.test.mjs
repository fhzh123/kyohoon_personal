import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accountBalances,
  applyRules,
  billOccurrences,
  billSchedule,
  billYearlyCost,
  budgetStatus,
  cashflow,
  classify,
  copyBudget,
  dailyCumulativeSpend,
  detectRecurring,
  findDuplicates,
  formatWon,
  goalProgress,
  holdings,
  insights,
  loanSchedule,
  mapCsv,
  netWorth,
  netWorthSeries,
  parseCsv,
  paycheckPlan,
  sankey,
  spendingVsNormal,
  trainClassifier,
} from '../public/ledger/ledger-core.js';

const janStart = '2026-01-01';
const janEnd = '2026-01-31';
const timestamp = '2026-01-01T00:00:00+09:00';

function account(id, fields = {}) {
  return {
    id,
    name: id,
    kind: 'cash',
    institution: '',
    currency: 'KRW',
    openingBalance: 0,
    openingDate: janStart,
    archived: false,
    excludeFromReports: false,
    order: 0,
    creditLimit: null,
    statementDay: null,
    dueDay: null,
    loan: null,
    ...fields,
  };
}

function book(fields = {}) {
  return {
    version: 1,
    accounts: [account('cash')],
    categories: [
      {id: 'salary', name: '급여', parentId: null, kind: 'income', color: '#448844', icon: ''},
      {id: 'food', name: '식비', parentId: null, kind: 'expense', color: '#664488', icon: ''},
      {id: 'market', name: '장보기', parentId: 'food', kind: 'expense', color: '#664488', icon: ''},
      {id: 'fare', name: '교통', parentId: null, kind: 'expense', color: '#882244', icon: ''},
      {id: 'interest', name: '이자', parentId: null, kind: 'expense', color: '#882244', icon: ''},
    ],
    budgets: {},
    bills: [],
    goals: [],
    prices: {},
    rules: [],
    settings: {payday: 25, monthStartDay: 1, classifier: {minSamples: 20, threshold: 0.7}},
    dismissedInsights: [],
    ...fields,
  };
}

let nextId = 1;
function tx(date, kind, amount, fields = {}) {
  return {
    id: '00000000-0000-4000-8000-' + String(nextId++).padStart(12, '0'),
    date,
    kind,
    amount,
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
    createdAt: timestamp,
    updatedAt: timestamp,
    ...fields,
  };
}

function budget(lines, fields = {}) {
  return {expectedIncome: 0, total: 100_000, lines, rollover: {}, ...fields};
}

function bill(fields = {}) {
  return {
    id: 'internet',
    name: '인터넷',
    kind: 'bill',
    amount: 30_000,
    amountMin: null,
    amountMax: null,
    accountId: 'cash',
    categoryId: 'food',
    cadence: 'monthly',
    interval: 1,
    day: 31,
    startDate: janEnd,
    endDate: null,
    trialEnd: null,
    installmentsTotal: null,
    autopay: false,
    url: '',
    paused: false,
    memo: '',
    payments: {},
    ...fields,
  };
}

function goal(fields = {}) {
  return {
    id: 'emergency',
    name: '비상금',
    kind: 'one_time',
    target: 100_000,
    targetDate: '2026-12-31',
    allocations: [{accountId: 'cash', amount: null}],
    status: 'active',
    createdAt: timestamp,
    ...fields,
  };
}

function rule(id, conditions, actions, fields = {}) {
  return {
    id,
    name: id,
    enabled: true,
    order: 0,
    match: 'all',
    conditions,
    actions,
    stop: false,
    ...fields,
  };
}

function spendByCategory(report) {
  return Object.fromEntries(report.byCategory.map(({categoryId, amount}) => [categoryId, amount]));
}

function occurrenceDates(entry, from, to) {
  return billOccurrences(entry, from, to).map(({date}) => date);
}

for (const {name, from, to, sourceDelta, destinationDelta} of [
  {
    name: '현금 계좌 사이 이체',
    from: 'cash',
    to: 'reserve',
    sourceDelta: -40_000,
    destinationDelta: 40_000,
  },
  {
    name: '카드대금 납부',
    from: 'cash',
    to: 'card',
    sourceDelta: -40_000,
    destinationDelta: -40_000,
  },
  {
    name: '대출 원금 상환',
    from: 'cash',
    to: 'loan',
    sourceDelta: -40_000,
    destinationDelta: -40_000,
  },
  {
    name: '카드 현금서비스',
    from: 'card',
    to: 'cash',
    sourceDelta: 40_000,
    destinationDelta: 40_000,
  },
]) {
  test(name + ' 처리 후 잔액 부호와 현금흐름·예산·순자산을 확인한다', () => {
    const input = book({
      accounts: [
        account('cash', {openingBalance: 250_000}),
        account('reserve', {openingBalance: 5000}),
        account('card', {kind: 'credit_card'}),
        account('loan', {kind: 'loan', openingBalance: 90_000}),
      ],
      budgets: {'2026-01': budget({food: 100_000})},
    });
    const baseline = [
      tx(janStart, 'income', 300_000, {categoryId: 'salary'}),
      tx('2026-01-04', 'expense', 30_000, {accountId: 'card', categoryId: 'food'}),
    ];
    const withTransfer = [
      ...baseline,
      tx('2026-01-10', 'transfer', 40_000, {accountId: from, toAccountId: to, categoryId: 'food'}),
    ];
    const balances = accountBalances(input, baseline, janEnd);
    assert.equal(balances.card, 30_000);
    assert.deepEqual(accountBalances(input, withTransfer, janEnd), {
      ...balances,
      [from]: balances[from] + sourceDelta,
      [to]: balances[to] + destinationDelta,
    });

    const before = cashflow(input, baseline, janStart, janEnd);
    assert.deepEqual(
      {income: before.income, expense: before.expense, net: before.net},
      {
        income: 300_000,
        expense: 30_000,
        net: 270_000,
      },
    );
    assert.equal(before.savingsRate, 90);
    assert.deepEqual(cashflow(input, withTransfer, janStart, janEnd), before);
    const beforeBudget = budgetStatus(input, baseline, '2026-01', janEnd);
    assert.equal(beforeBudget.spent, 30_000);
    assert.equal(beforeBudget.lines.find(({categoryId}) => categoryId === 'food').spent, 30_000);
    assert.deepEqual(budgetStatus(input, withTransfer, '2026-01', janEnd), beforeBudget);

    assert.equal(netWorth(input, baseline, janEnd).netWorth, 435_000);
    assert.equal(netWorth(input, withTransfer, janEnd).netWorth, 435_000);
  });
}

test('카드 환불은 카드 부채와 순지출을 줄이고 두 값이 음수여도 유지한다', () => {
  const input = book({accounts: [account('cash'), account('card', {kind: 'credit_card'})]});
  const transactions = [
    tx('2026-01-03', 'income', 100_000, {categoryId: 'salary'}),
    tx('2026-01-04', 'expense', 16_000, {accountId: 'card', categoryId: 'food'}),
    tx('2026-01-05', 'income', 22_000, {accountId: 'card', categoryId: 'food'}),
    tx('2026-01-06', 'expense', 2000, {categoryId: 'fare', excluded: true}),
  ];

  assert.deepEqual(accountBalances(input, transactions, janEnd), {cash: 98_000, card: -6000});
  const report = cashflow(input, transactions, janStart, janEnd);
  assert.equal(report.income, 100_000);
  assert.equal(report.expense, -6000);
  assert.equal(report.net, 106_000);
  assert.equal(spendByCategory(report).food, -6000);
  assert.equal(spendByCategory(report).fare, undefined);
  assert.equal(netWorth(input, transactions, janEnd).netWorth, 104_000);
});

test('대출 납입에서 원금 이체 외에 이자 거래만 지출과 예산에 반영된다', () => {
  const input = book({
    accounts: [
      account('cash', {openingBalance: 100_000}),
      account('loan', {kind: 'loan', openingBalance: 80_000}),
    ],
    budgets: {'2026-01': budget({interest: 10_000})},
  });
  const transactions = [
    tx('2026-01-15', 'transfer', 20_000, {toAccountId: 'loan'}),
    tx('2026-01-15', 'expense', 3000, {categoryId: 'interest'}),
  ];

  assert.deepEqual(accountBalances(input, transactions, janEnd), {cash: 77_000, loan: 60_000});
  assert.equal(netWorth(input, transactions, janEnd).netWorth, 17_000);
  assert.equal(cashflow(input, transactions, janStart, janEnd).expense, 3000);
  assert.equal(budgetStatus(input, transactions, '2026-01', janEnd).spent, 3000);
});

test('분할 지출은 각 분할 카테고리에 한 번씩 배분된다', () => {
  const input = book();
  const report = cashflow(
    input,
    [
      tx('2026-01-10', 'expense', 21_000, {
        categoryId: 'food',
        splits: [
          {amount: 12_000, categoryId: 'market', memo: ''},
          {amount: 9000, categoryId: 'fare', memo: ''},
        ],
      }),
    ],
    janStart,
    janEnd,
  );

  assert.equal(report.expense, 21_000);
  assert.deepEqual(spendByCategory(report), {market: 12_000, fare: 9000});
});

test('개설일은 일초 잔액부터, 평가일은 같은 날 거래가 포함된 일말 잔액부터 계산한다', () => {
  const input = book({
    accounts: [
      account('cash', {openingBalance: 100_000, openingDate: '2026-01-03'}),
      account('card', {kind: 'credit_card', openingBalance: 40_000, openingDate: '2026-01-03'}),
      account('reserve'),
    ],
  });
  const transactions = [
    tx('2026-01-03', 'expense', 5000),
    tx('2026-01-03', 'expense', 11_000, {accountId: 'card'}),
    tx('2026-01-10', 'expense', 20_000, {seq: 1}),
    tx('2026-01-10', 'valuation', 70_000, {seq: 2}),
    tx('2026-01-10', 'valuation', 0, {accountId: 'card', seq: 3}),
    tx('2026-01-10', 'transfer', 6000, {toAccountId: 'card', seq: 4}),
    tx('2026-01-10', 'transfer', 4000, {toAccountId: 'reserve', seq: 5}),
    tx('2026-01-11', 'income', 3000),
    tx('2026-01-11', 'expense', 1000, {accountId: 'card'}),
  ];

  assert.deepEqual(accountBalances(input, transactions, '2026-01-03'), {
    cash: 95_000,
    card: 51_000,
    reserve: 0,
  });
  assert.deepEqual(accountBalances(input, transactions, '2026-01-09'), {
    cash: 95_000,
    card: 51_000,
    reserve: 0,
  });
  assert.deepEqual(accountBalances(input, transactions, '2026-01-10'), {
    cash: 70_000,
    card: 0,
    reserve: 4000,
  });
  assert.deepEqual(accountBalances(input, transactions, '2026-01-11'), {
    cash: 73_000,
    card: 1000,
    reserve: 4000,
  });
  assert.deepEqual(accountBalances(input, [...transactions].reverse(), '2026-01-11'), {
    cash: 73_000,
    card: 1000,
    reserve: 4000,
  });
});

test('월별 순자산 추이에는 해당 월의 잔액이 반영된다', () => {
  const input = book({
    accounts: [
      account('cash', {openingBalance: 100_000, archived: true}),
      account('loan', {kind: 'loan', openingBalance: 40_000}),
    ],
  });
  const series = netWorthSeries(
    input,
    [tx('2026-02-01', 'income', 20_000)],
    janStart,
    '2026-02-28',
  );

  assert.deepEqual([...new Set(series.map(({date}) => date.slice(0, 7)))], ['2026-01', '2026-02']);
  for (const point of series) {
    assert.equal(point.assets, point.date.startsWith('2026-01') ? 100_000 : 120_000);
    assert.equal(point.liabilities, 40_000);
    assert.equal(point.netWorth, point.assets - point.liabilities);
  }
});

test('일별 누적 지출은 이번 달과 직전 달을 각각 누적한다', () => {
  const result = dailyCumulativeSpend(
    book(),
    [
      tx('2026-02-01', 'expense', 1000, {categoryId: 'food'}),
      tx('2026-02-28', 'expense', 4000, {categoryId: 'food'}),
      tx('2026-03-02', 'expense', 2000, {categoryId: 'food'}),
      tx('2026-03-31', 'expense', 9000, {categoryId: 'food'}),
    ],
    '2026-03',
  );

  assert.equal(result.current.find(({day}) => day === 1).amount, 0);
  assert.equal(result.current.find(({day}) => day === 2).amount, 2000);
  assert.equal(result.current.find(({day}) => day === 3).amount, 2000);
  assert.equal(result.current.find(({day}) => day === 31).amount, 11_000);
  assert.equal(result.previous.find(({day}) => day === 28).amount, 5000);
});

test('지난달 미사용액을 이월하고 상위 예산에 직속·하위 지출을 더한다', () => {
  const input = book({
    budgets: {
      '2026-01': budget({food: 10_000, fare: 8000}, {rollover: {food: true}}),
      '2026-02': budget({food: 20_000, fare: 8000}, {rollover: {food: true}}),
    },
  });
  const status = budgetStatus(
    input,
    [
      tx(janEnd, 'expense', 8000, {categoryId: 'market'}),
      tx(janEnd, 'expense', 1000, {categoryId: 'fare'}),
      tx('2026-02-01', 'expense', 9000, {categoryId: 'food'}),
      tx('2026-02-04', 'expense', 4000, {categoryId: 'market'}),
    ],
    '2026-02',
    '2026-02-04',
  );

  const food = status.lines.find(({categoryId}) => categoryId === 'food');
  const fare = status.lines.find(({categoryId}) => categoryId === 'fare');
  assert.equal(food.carried, 2000);
  assert.equal(food.spent, 13_000);
  assert.equal(food.remaining, 9000);
  assert.equal(fare.carried, 0);
  assert.equal(status.spent, 13_000);
});

test('지난달 예산 초과액은 이번 달 예산에서 차감하지 않는다', () => {
  const monthly = budget({food: 10_000}, {total: 10_000, rollover: {food: true}});
  const input = book({budgets: {'2026-01': monthly, '2026-02': structuredClone(monthly)}});
  const status = budgetStatus(
    input,
    [tx(janEnd, 'expense', 11_000, {categoryId: 'food'})],
    '2026-02',
    '2026-02-01',
  );
  const food = status.lines.find(({categoryId}) => categoryId === 'food');
  assert.equal(food.carried, 0);
  assert.equal(food.remaining, 10_000);
});

for (const {today, lastDay, daysRemaining} of [
  {today: '2026-02-27', lastDay: '2026-02-28', daysRemaining: 2},
  {today: '2026-02-28', lastDay: '2026-02-28', daysRemaining: 1},
  {today: '2028-02-28', lastDay: '2028-02-29', daysRemaining: 2},
  {today: '2026-03-31', lastDay: '2026-03-31', daysRemaining: 1},
]) {
  test(today + ' 일일 권장액은 오늘부터 실제 말일까지 나눈다', () => {
    const month = today.slice(0, 7);
    const input = book({budgets: {[month]: budget({food: 24_000}, {total: 24_000})}});
    const transactions = [tx(month + '-01', 'expense', 4000, {categoryId: 'food'})];
    const result = budgetStatus(input, transactions, month, today);

    assert.equal(result.remaining, 20_000);
    assert.equal(result.dailyAllowance, 20_000 / daysRemaining);
    assert.equal(budgetStatus(input, transactions, month, lastDay).dailyAllowance, 20_000);
  });
}

test('예산 복사는 금액과 이월 설정을 새 객체로 반환한다', () => {
  const january = budget({food: 40_000}, {expectedIncome: 250_000, rollover: {food: true}});
  const input = book({budgets: {'2026-01': january}});
  const before = structuredClone(input);
  const copied = copyBudget(input, '2026-01', '2026-02');

  assert.deepEqual(copied, january);
  copied.lines.food = 65_000;
  copied.rollover.food = false;
  assert.deepEqual(input, before);
});

test('매월 31일 청구서는 짧은 달에 말일로 당기고 다음 달에는 31일로 돌아온다', () => {
  assert.deepEqual(occurrenceDates(bill(), janStart, '2026-04-30'), [
    janEnd,
    '2026-02-28',
    '2026-03-31',
    '2026-04-30',
  ]);
  assert.deepEqual(occurrenceDates(bill({startDate: '2028-01-31'}), '2028-02-01', '2028-03-01'), [
    '2028-02-29',
  ]);
});

test('연간 반복은 시작일의 월과 일을 따른다', () => {
  const annual = bill({cadence: 'yearly', startDate: '2025-09-17'});
  assert.deepEqual(occurrenceDates(annual, janStart, '2027-09-17'), ['2026-09-17', '2027-09-17']);
});

test('주간 반복의 일요일은 0이고 시작일 전에는 청구하지 않는다', () => {
  const weekly = bill({cadence: 'weekly', day: 0, startDate: '2026-01-05'});
  assert.deepEqual(occurrenceDates(weekly, janStart, '2026-01-18'), ['2026-01-11', '2026-01-18']);
});

test('N일 반복은 조회 시작일과 무관하게 청구서 시작일을 기준으로 한다', () => {
  const everyTenDays = bill({cadence: 'every_n_days', interval: 10, startDate: '2026-01-27'});
  assert.deepEqual(occurrenceDates(everyTenDays, '2026-02-01', '2026-02-16'), [
    '2026-02-06',
    '2026-02-16',
  ]);
});

test('건너뛰기와 부분납부는 각 청구 회차에 보존된다', () => {
  const skipped = {status: 'skipped', amount: 0, transactionId: null};
  const partial = {status: 'partial', amount: 8000, transactionId: null};
  const entry = bill({payments: {[janEnd]: skipped, '2026-02-28': partial}});
  const occurrences = billOccurrences(entry, janStart, '2026-03-31');
  assert.deepEqual(
    occurrences.map(({date, status}) => ({date, status})),
    [
      {date: janEnd, status: 'skipped'},
      {date: '2026-02-28', status: 'partial'},
      {date: '2026-03-31', status: 'due'},
    ],
  );
  assert.deepEqual(occurrences[0].payment, skipped);
  assert.deepEqual(occurrences[1].payment, partial);
});

test('할부는 시작일부터 정해진 회차에만 나타나며 기간을 잘라 조회해도 연장되지 않는다', () => {
  const entry = bill({kind: 'installment', installmentsTotal: 3});
  assert.deepEqual(occurrenceDates(entry, janStart, '2026-06-30'), [
    janEnd,
    '2026-02-28',
    '2026-03-31',
  ]);
  assert.deepEqual(occurrenceDates(entry, '2026-02-01', '2026-06-30'), [
    '2026-02-28',
    '2026-03-31',
  ]);
});

test('endDate 당일은 포함되고 일시정지 청구서는 납부 기록이 있는 회차만 남긴다', () => {
  const entry = bill({endDate: '2026-02-28'});
  assert.deepEqual(occurrenceDates(entry, janStart, '2026-04-30'), [janEnd, '2026-02-28']);
  const paused = {
    ...entry,
    paused: true,
    payments: {[janEnd]: {status: 'paid', amount: 30_000, transactionId: null}},
  };
  assert.deepEqual(occurrenceDates(paused, janStart, '2026-04-30'), [janEnd]);
});

test('청구 일정은 오늘보다 앞선 미납만 연체로 표시한다', () => {
  const result = billSchedule(book({bills: [bill()]}), janStart, '2026-03-31', '2026-02-28');
  assert.deepEqual(
    result.items.map(({billId, date, status}) => ({billId, date, status})),
    [
      {billId: 'internet', date: janEnd, status: 'overdue'},
      {billId: 'internet', date: '2026-02-28', status: 'due'},
      {billId: 'internet', date: '2026-03-31', status: 'due'},
    ],
  );
  assert.equal(result.total, 90_000);
  assert.equal(result.unpaid, 90_000);
  assert.equal(result.overdue, 30_000);
  assert.equal(billYearlyCost(bill()), 360_000);

  const autopay = billSchedule(
    book({bills: [bill({autopay: true})]}),
    janStart,
    janEnd,
    '2026-02-01',
  );
  assert.equal(autopay.items[0].status, 'paid');
  assert.equal(autopay.overdue, 0);
});

test('급여 계획은 다음 급여일 이전에 낼 청구서와 현재 현금을 집계한다', () => {
  const input = book({
    accounts: [account('cash', {openingBalance: 200_000})],
    bills: [
      bill({id: 'before', day: 24, startDate: '2026-01-24'}),
      bill({id: 'after', day: 26, startDate: '2026-01-26'}),
    ],
  });
  const plan = paycheckPlan(input, [], '2026-01-23');
  assert.equal(plan.nextPayday, '2026-01-25');
  assert.equal(plan.cash, 200_000);
  assert.equal(plan.billsUntilPayday, 30_000);
});

test('유지 목표는 잔액이 목표에 도달한 뒤 인출되면 다시 진행 상태를 평가한다', () => {
  const input = book({accounts: [account('cash', {openingBalance: 120_000})]});
  const reserve = goal({kind: 'maintain'});
  const transactions = [tx('2026-03-02', 'expense', 30_000)];
  const ahead = goalProgress(reserve, input, transactions, '2026-03-01');
  const behind = goalProgress(reserve, input, transactions, '2026-03-02');

  assert.equal(ahead.saved, 120_000);
  assert.equal(ahead.monthlyNeeded, 0);
  assert.ok(['achieved', 'on_track'].includes(ahead.status));
  assert.equal(behind.saved, 90_000);
  assert.ok(behind.pct < ahead.pct);
  assert.ok(behind.monthlyNeeded > 0);
  assert.ok(['on_track', 'behind'].includes(behind.status));
});

test('기한이 지난 미달 목표는 behind 상태다', () => {
  const input = book({accounts: [account('cash', {openingBalance: 10_000})]});
  const progress = goalProgress(goal({targetDate: '2026-01-15'}), input, [], '2026-01-16');
  assert.equal(progress.saved, 10_000);
  assert.equal(progress.status, 'behind');
});

test('고정 배정금은 배정된 계좌에서 실제로 쓸 수 있는 잔액까지 인정된다', () => {
  const input = book({accounts: [account('cash', {openingBalance: 35_000})]});
  const allocated = goal({allocations: [{accountId: 'cash', amount: 90_000}]});
  assert.equal(goalProgress(allocated, input, [], janEnd).saved, 35_000);
});

for (const {rate, principal} of [
  {rate: 5.25, principal: 1_000_003},
  {rate: 0, principal: 120_000},
]) {
  test('연 ' + rate + '% 원리금균등 상환의 원금 합과 마지막 잔액이 일치한다', () => {
    const loan = account('loan', {
      kind: 'loan',
      openingBalance: principal,
      loan: {
        principal,
        rate,
        termMonths: 12,
        startDate: janStart,
        paymentDay: 15,
        method: 'annuity',
      },
    });
    const schedule = loanSchedule(loan, janStart);
    assert.equal(schedule.rows.length, 12);
    let balance = principal;
    let interest = 0;
    for (const [index, row] of schedule.rows.entries()) {
      assert.equal(row.n, index + 1);
      assert.ok(
        [row.payment, row.principal, row.interest, row.balance].every(Number.isSafeInteger),
      );
      assert.ok(row.principal > 0 && row.interest >= 0 && row.balance >= 0);
      assert.equal(row.payment, row.principal + row.interest);
      balance -= row.principal;
      interest += row.interest;
      assert.equal(row.balance, balance);
    }
    assert.equal(balance, 0);
    assert.equal(schedule.totalInterest, interest);
    assert.equal(schedule.payoffDate, schedule.rows.at(-1).date);
    if (rate === 0) {
      assert.equal(interest, 0);
      assert.ok(schedule.rows.every(({payment}) => payment === 10_000));
    } else {
      assert.ok(interest > 0);
      const regularPayments = schedule.rows.slice(0, -1).map(({payment}) => payment);
      assert.ok(Math.max(...regularPayments) - Math.min(...regularPayments) <= 1);
    }
  });
}

function trade(date, side, quantity, price) {
  return tx(date, 'trade', quantity * price, {
    accountId: 'invest',
    trade: {symbol: 'TEST', side, quantity, price, fee: 0},
  });
}

function investmentBook() {
  return book({
    accounts: [account('invest', {kind: 'investment'})],
    prices: {TEST: {price: 300, currency: 'KRW', updatedAt: timestamp}},
  });
}

test('일부 매도는 오래된 매수분부터 제거하고 배당 후에도 수량과 원가를 유지한다', () => {
  const input = investmentBook();
  const transactions = [
    trade('2026-01-02', 'buy', 10, 100),
    trade('2026-01-03', 'buy', 6, 200),
    trade('2026-01-04', 'sell', 12, 250),
  ];
  const {
    items: [position],
  } = holdings(input, transactions);
  assert.equal(position.accountId, 'invest');
  assert.equal(position.symbol, 'TEST');
  assert.equal(position.quantity, 4);
  assert.equal(position.costBasis, 800);
  assert.equal(position.avgCost, 200);
  assert.equal(position.value, 1200);
  assert.equal(position.realized, 1600);

  const dividendTransactions = [...transactions, trade('2026-01-05', 'dividend', 4, 125)];
  const {
    items: [withDividend],
    total,
  } = holdings(input, dividendTransactions);
  assert.equal(withDividend.quantity, 4);
  assert.equal(withDividend.costBasis, 800);
  assert.equal(withDividend.avgCost, 200);
  assert.equal(withDividend.dividends, 500);
  assert.equal(total.dividends, 500);
  assert.deepEqual(accountBalances(input, dividendTransactions, janEnd), {invest: 2500});
});

test('전량 매도 뒤 재매수에는 이전 매수분의 원가가 남지 않는다', () => {
  const input = investmentBook();
  const sold = [trade(janStart, 'buy', 10, 100), trade('2026-01-03', 'sell', 10, 250)];
  assert.ok(
    holdings(input, sold).items.every(({quantity, costBasis}) => quantity === 0 && costBasis === 0),
  );

  const {
    items: [position],
  } = holdings(input, [...sold, trade('2026-01-04', 'buy', 3, 220)]);
  assert.equal(position.quantity, 3);
  assert.equal(position.costBasis, 660);
  assert.equal(position.avgCost, 220);
});

test('현금흐름 Sankey는 지출과 잔여 자금에 대한 흐름을 연결한다', () => {
  const result = sankey(
    book(),
    [
      tx(janStart, 'income', 100_000, {categoryId: 'salary'}),
      tx(janEnd, 'expense', 25_000, {categoryId: 'food'}),
    ],
    janStart,
    janEnd,
  );
  const nodes = new Set(result.nodes.map(({id}) => id));
  assert.ok(
    result.links.every(
      ({source, target, value}) => nodes.has(source) && nodes.has(target) && value > 0,
    ),
  );
  assert.ok(result.links.some(({value}) => value === 25_000));
  assert.ok(result.links.some(({value}) => value === 75_000));
});

test('진행 중인 달은 과거 각 달의 같은 날짜까지 지출과 비교한다', () => {
  const result = spendingVsNormal(
    book(),
    [
      tx('2026-03-10', 'expense', 10_000, {categoryId: 'food'}),
      tx('2026-03-11', 'expense', 90_000, {categoryId: 'food'}),
      tx('2026-04-10', 'expense', 30_000, {categoryId: 'food'}),
      tx('2026-04-30', 'expense', 90_000, {categoryId: 'food'}),
      tx('2026-05-10', 'expense', 40_000, {categoryId: 'food'}),
    ],
    '2026-05-10',
    2,
  );
  const food = result.find(({categoryId}) => categoryId === 'food');
  assert.equal(food.current, 40_000);
  assert.equal(food.normal, 20_000);
  assert.equal(food.changePct, 100);
});

const marketCondition = {field: 'name', op: 'contains', value: '마트'};
const highAmount = {field: 'amount', op: 'gt', value: 50_000};
const foodAction = {type: 'category', value: 'food'};

test('잠근 거래는 일치하는 규칙의 변경을 받지 않는다', () => {
  const locked = tx(janStart, 'expense', 10_000, {
    name: '동네 마트',
    categoryId: 'fare',
    locked: true,
  });
  const {tx: unchanged, matched} = applyRules(
    [rule('food', [marketCondition], [foodAction])],
    locked,
  );
  assert.equal(unchanged, locked);
  assert.deepEqual(matched, []);
});

test('규칙은 order 순서로 실행하고 stop에서 이후 규칙을 건너뛴다', () => {
  const entry = tx(janStart, 'expense', 9000, {name: '동네 마트'});
  const rules = [
    rule('later', [marketCondition], [{type: 'category', value: 'fare'}], {order: 30}),
    rule('stop', [marketCondition], [foodAction], {order: 20, stop: true}),
    rule('first', [marketCondition], [{type: 'merchant', value: '동네상점'}], {order: 10}),
  ];

  const result = applyRules(rules, entry);
  assert.equal(result.tx.categoryId, 'food');
  assert.equal(result.tx.merchant, '동네상점');
  assert.deepEqual(result.matched, ['first', 'stop']);
  assert.notEqual(result.tx, entry);
});

test('any는 한 조건으로, all은 모든 조건으로 매치하고 잘못된 정규식은 실패로 처리한다', () => {
  const rules = [
    rule('all', [marketCondition, highAmount], [{type: 'tag', value: '고액'}], {order: 1}),
    rule('broken', [{field: 'name', op: 'regex', value: '['}], [{type: 'exclude', value: true}], {
      order: 2,
    }),
    rule('any', [marketCondition, highAmount], [foodAction], {match: 'any', order: 3}),
  ];
  const low = applyRules(rules, tx(janStart, 'expense', 20_000, {name: '동네 마트'}));
  const high = applyRules(rules, tx(janStart, 'expense', 60_000, {name: '동네 마트'}));

  assert.deepEqual(low.matched, ['any']);
  assert.equal(low.tx.categoryId, 'food');
  assert.equal(low.tx.excluded, false);
  assert.deepEqual(high.matched, ['all', 'any']);
  assert.ok(high.tx.tags.includes('고액'));
});

function trainingSet(foodCount, fareCount) {
  return [
    ...Array.from({length: foodCount}, () =>
      tx(janStart, 'expense', 10_000, {name: '정기 결제 마트 장보기 식재료', categoryId: 'food'}),
    ),
    ...Array.from({length: fareCount}, () =>
      tx(janStart, 'expense', 10_000, {name: '정기 결제 지하철 철도 승차권', categoryId: 'fare'}),
    ),
  ];
}

test('자동 분류는 학습 데이터가 20건 미만이거나 카테고리가 하나면 결과를 내지 않는다', () => {
  const query = tx(janEnd, 'expense', 10_000, {name: '마트 장보기 식재료'});
  for (const sample of [trainingSet(10, 9), trainingSet(20, 0)]) {
    const model = trainClassifier(sample);
    assert.equal(model === null ? null : classify(model, query), null);
  }
});

test('자동 분류는 강한 증거가 있는 카테고리만 최소 신뢰도 0.7로 제안한다', () => {
  const model = trainClassifier(trainingSet(10, 10));
  const clear = classify(model, tx(janEnd, 'expense', 10_000, {name: '마트 장보기 식재료'}));
  assert.equal(clear?.categoryId, 'food');
  assert.ok(clear.confidence >= 0.7 && clear.confidence <= 1);
  assert.equal(classify(model, tx(janEnd, 'expense', 10_000, {name: '정기 결제'})), null);
});

test('같은 가맹점의 반복 지출을 월간 청구 후보로 찾는다', () => {
  const transactions = [1, 2, 3, 4, 5].map(month =>
    tx('2026-0' + month + '-05', 'expense', 12_000, {name: '인터넷', merchant: '통신사'}),
  );
  const candidate = detectRecurring(transactions, '2026-05-12').find(
    ({merchant}) => merchant === '통신사',
  );
  assert.equal(candidate?.cadence, 'monthly');
  assert.equal(candidate.amount, 12_000);
  assert.equal(candidate.nextDate, '2026-06-05');
  assert.equal(candidate.count, 5);
});

test('중복 후보는 날짜·금액·계좌가 모두 같은 거래를 짝짓는다', () => {
  const first = tx(janStart, 'expense', 8000, {name: '중앙시장'});
  const second = tx(janStart, 'expense', 8000, {name: '중앙시장'});
  const transactions = [
    first,
    second,
    tx('2026-01-02', 'expense', 8000, {name: first.name}),
    tx(janStart, 'expense', 9000, {name: first.name}),
    tx(janStart, 'expense', 8000, {name: first.name, accountId: 'card'}),
  ];
  assert.deepEqual(
    findDuplicates(transactions).map(pair => [...pair].sort()),
    [[first.id, second.id]],
  );
});

test('월초 예산 초과에서 예산 위험 인사이트를 찾는다', () => {
  const input = book({budgets: {'2026-01': budget({food: 100_000})}});
  const result = insights(
    input,
    [tx(janStart, 'expense', 150_000, {categoryId: 'food'})],
    '2026-01-02',
  );
  const risk = result.find(({type}) => type === 'budget_at_risk');
  assert.ok(risk?.key);
  assert.ok(risk.title && risk.body);
  assert.ok(['info', 'warn', 'alert'].includes(risk.severity));
  assert.ok(risk.link.startsWith('#'));
});

const csvHeader = '거래일,금액,거래명';
const csvMapping = {date: '거래일', amount: '금액', name: '거래명'};

function csvCandidates(text, mapping = csvMapping) {
  return mapCsv(parseCsv(text), mapping, {accountId: 'cash'});
}

test('CSV 가져오기는 BOM, 쉼표 금액, 출금 부호, 점 날짜와 인용된 쉼표를 처리한다', () => {
  const {items, errors} = csvCandidates(
    '\uFEFF' +
      csvHeader +
      '\r\n2026.12.08,"12,300","급여, 정산"\r\n2026.12.09,"-5,000","카페 ""봄"", 지점"\r\n',
  );

  assert.deepEqual(
    items.map(({date, kind, amount, name, accountId}) => ({date, kind, amount, name, accountId})),
    [
      {date: '2026-12-08', kind: 'income', amount: 12_300, name: '급여, 정산', accountId: 'cash'},
      {
        date: '2026-12-09',
        kind: 'expense',
        amount: 5000,
        name: '카페 "봄", 지점',
        accountId: 'cash',
      },
    ],
  );
  assert.deepEqual(errors, []);
});

test('카드 CSV에서는 양수 지출과 음수 환불 방향을 선택할 수 있다', () => {
  const {items, errors} = csvCandidates(
    csvHeader + '\n2026.12.08,"12,300",카드 승인\n2026.12.09,"-5,000",카드 취소\n',
    {...csvMapping, sign: 'positive_expense'},
  );
  assert.deepEqual(
    items.map(({kind, amount}) => ({kind, amount})),
    [
      {kind: 'expense', amount: 12_300},
      {kind: 'income', amount: 5000},
    ],
  );
  assert.deepEqual(errors, []);
});

test('CSV는 실제 윤일을 허용하고 존재하지 않는 날짜는 오류로 돌려준다', () => {
  const {items, errors} = csvCandidates(
    [
      csvHeader,
      '2028.02.29,1000,유효',
      '2026.02.29,1000,없는 윤일',
      '2026.04.31,1000,없는 말일',
    ].join('\n'),
  );

  assert.deepEqual(
    items.map(({date}) => date),
    ['2028-02-29'],
  );
  assert.equal(errors.length, 2);
  assert.ok(errors.every(({row, message}) => Number.isInteger(row) && message.length > 0));
});

test('CSV 거래는 1조 원까지 허용하고 1조 1원은 오류로 돌려준다', () => {
  const {items, errors} = csvCandidates(
    [
      csvHeader,
      '2026.12.08,"1,000,000,000,000",한도 금액',
      '2026.12.08,"1,000,000,000,001",금액 초과',
    ].join('\n'),
  );
  assert.deepEqual(
    items.map(({amount}) => amount),
    [1_000_000_000_000],
  );
  assert.equal(errors.length, 1);
});

test('CSV 5,000개 데이터 행은 허용하고 5,001개는 거부한다', () => {
  const row = '2026.12.08,1000,입금\n';
  const text = csvHeader + '\n' + row.repeat(5000);
  const {items, errors} = csvCandidates(text);
  assert.equal(items.length, 5000);
  assert.deepEqual(errors, []);
  assert.throws(
    () => parseCsv(text + row),
    error => error instanceof Error && /[가-힣]/.test(error.message),
  );
});

test('CSV 행 수가 한도 미만이어도 UTF-8 크기가 2MB를 넘으면 거부한다', () => {
  const header = csvHeader + ',메모\n';
  const row = '2026.12.08,1000,' + '가'.repeat(80) + ',' + '나'.repeat(80) + '\n';
  const text = header + row.repeat(4500);
  assert.equal(csvCandidates(header + row).items.length, 1);
  assert.ok(Buffer.byteLength(text, 'utf8') > 2 * 1024 * 1024);
  assert.ok(text.length < 2_000_000);
  assert.throws(
    () => parseCsv(text),
    error => error instanceof Error && /[가-힣]/.test(error.message),
  );
});

test('원화 표기는 숫자에 통화 기호와 천 단위 구분을 붙인다', () => {
  assert.equal(formatWon(1_234_000), '₩1,234,000');
});
