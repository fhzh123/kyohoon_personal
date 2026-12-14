// 가계부 공용 계산 모듈. 브라우저, Node 테스트, 서버(AI 요약)가 모두 import한다.
// 순수 함수만 둔다: DOM, fetch, Date.now()를 쓰지 않고 오늘 날짜는 인자로 받는다.
// 금액은 원 단위 정수, 날짜는 'YYYY-MM-DD', 월은 'YYYY-MM'. 비율(pct, savingsRate, roi, weight,
// changePct)은 모두 퍼센트 값(0~100, 소수 첫째 자리)이다.
// 계산 규칙은 docs/ledger/SPEC.md 2장을 따른다.

export const ASSET_KINDS = ['cash', 'investment', 'crypto', 'property', 'vehicle', 'other_asset'];
export const LIABILITY_KINDS = ['credit_card', 'loan', 'other_liability'];
export const TX_KINDS = ['expense', 'income', 'transfer', 'trade', 'valuation'];

const DAY_MS = 86400000;

// ---------------------------------------------------------------- 날짜

const pad2 = n => String(n).padStart(2, '0');

function toTime(date) {
  const [y, m, d] = String(date).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromTime(time) {
  return new Date(time).toISOString().slice(0, 10);
}

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return fromTime(toTime(value)) === value;
}

export function isMonth(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function addDays(date, n) {
  return fromTime(toTime(date) + n * DAY_MS);
}

export function daysBetween(from, to) {
  return Math.round((toTime(to) - toTime(from)) / DAY_MS);
}

export const monthOf = date => String(date).slice(0, 7);

export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const index = y * 12 + (m - 1) + n;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${pad2((index % 12) + 1)}`;
}

export function daysInMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** 그 달의 day일. 달이 짧으면 말일로 맞춘다 (31일 → 2월 28일). */
export function dateInMonth(month, day) {
  return `${month}-${pad2(Math.max(1, Math.min(Number(day) || 1, daysInMonth(month))))}`;
}

const monthEnd = month => dateInMonth(month, 31);
const dayOf = date => Number(String(date).slice(8, 10));
const weekdayOf = date => new Date(toTime(date)).getUTCDay();

/** 두 날짜 사이의 달 수 (같은 달이면 0). */
function monthsBetween(fromMonth, toMonth) {
  const [ay, am] = fromMonth.split('-').map(Number);
  const [by, bm] = toMonth.split('-').map(Number);
  return by * 12 + bm - (ay * 12 + am);
}

// ---------------------------------------------------------------- 숫자

const num = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const won = value => Math.round(num(value));
const round1 = value => Math.round(value * 10) / 10;
const pct = (part, whole) => (whole > 0 ? round1((part / whole) * 100) : 0);

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mostCommon(values) {
  const counts = new Map();
  let best = null;
  let bestCount = 0;
  for (const value of values) {
    if (value == null || value === '') continue;
    const count = (counts.get(value) || 0) + 1;
    counts.set(value, count);
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

export function formatWon(n) {
  const value = Math.round(num(n));
  const digits = String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${value < 0 ? '-' : ''}₩${digits}`;
}

// ---------------------------------------------------------------- 공통 도우미

export const isLiability = account => LIABILITY_KINDS.includes(account?.kind);

function context(book) {
  const accounts = new Map((book?.accounts || []).map(a => [a.id, a]));
  const categories = new Map((book?.categories || []).map(c => [c.id, c]));
  return {accounts, categories};
}

/** 카테고리의 맨 위 조상 id. 순환이 있어도 멈춘다. */
function rootCategory(categories, id) {
  let current = id;
  for (let i = 0; i < 10; i += 1) {
    const parent = categories.get(current)?.parentId;
    if (!parent || !categories.has(parent)) return current;
    current = parent;
  }
  return current;
}

function isUnder(categories, id, ancestorId) {
  let current = id;
  for (let i = 0; i < 10 && current; i += 1) {
    if (current === ancestorId) return true;
    current = categories.get(current)?.parentId || null;
  }
  return false;
}

const categoryName = (categories, id) => categories.get(id)?.name || '미분류';

/** 분할이 있으면 분할 조각, 없으면 거래 전체를 한 조각으로. */
function parts(tx) {
  if (Array.isArray(tx.splits) && tx.splits.length) {
    return tx.splits.map(s => ({amount: won(s.amount), categoryId: s.categoryId ?? null}));
  }
  return [{amount: won(tx.amount), categoryId: tx.categoryId ?? null}];
}

function reportable(ctx, tx) {
  if (tx.excluded) return false;
  return !ctx.accounts.get(tx.accountId)?.excludeFromReports;
}

const inRange = (date, from, to) => (!from || date >= from) && (!to || date <= to);

/**
 * 기간의 수입·지출 집계. 이체·매매·평가·제외 거래는 빠진다.
 * expense 카테고리가 붙은 income은 환불로 보고 그 카테고리 지출에서 뺀다.
 */
function flows(book, txs, from, to, ctx = context(book)) {
  let income = 0;
  let expense = 0;
  const byExpense = new Map();
  const byIncome = new Map();
  const add = (map, key, amount) => map.set(key, (map.get(key) || 0) + amount);
  for (const tx of txs || []) {
    if (tx.kind !== 'expense' && tx.kind !== 'income') continue;
    if (!inRange(tx.date, from, to) || !reportable(ctx, tx)) continue;
    for (const part of parts(tx)) {
      if (tx.kind === 'expense') {
        expense += part.amount;
        add(byExpense, part.categoryId, part.amount);
      } else if (ctx.categories.get(part.categoryId)?.kind === 'expense') {
        expense -= part.amount;
        add(byExpense, part.categoryId, -part.amount);
      } else {
        income += part.amount;
        add(byIncome, part.categoryId, part.amount);
      }
    }
  }
  return {income, expense, byExpense, byIncome};
}

const sortedEntries = map =>
  [...map]
    .filter(([, amount]) => amount !== 0)
    .map(([categoryId, amount]) => ({categoryId, amount}))
    .sort((a, b) => b.amount - a.amount);

// ---------------------------------------------------------------- 잔액·순자산

/**
 * 계좌별 잔액 (asOf 날짜가 끝났을 때). 자산 계좌는 가진 돈, 부채 계좌는 갚을 돈(양수). SPEC 8장 3번 부호표.
 * - openingBalance는 openingDate 일초 잔액. 그 전 거래는 이미 들어 있다고 보고 무시한다.
 * - valuation은 그 날짜 일말 잔액이다. 그 날짜까지의 거래는 이미 포함된 것으로 보고 다음 날부터 다시 쌓는다.
 * - trade(SPEC 8장 12번): 매수 −amount, 매도·배당 +amount가 계좌 현금에 반영되고,
 *   계좌 잔액 = 현금 + 보유 종목 평가액 (prices 기준, 없으면 평균 단가).
 *   valuation이 있는 투자 계좌는 그날 총액이 valuation이 되도록 현금을 맞춘다.
 * - 제외(excluded) 거래도 잔액에는 반영한다 (리포트에서만 빠짐). 부채 잔액이 음수여도 자르지 않는다.
 */
export function accountBalances(book, txs, asOf) {
  const balances = {};
  const accounts = new Map();
  for (const account of book?.accounts || []) {
    accounts.set(account.id, account);
    const opened = !account.openingDate || account.openingDate <= asOf;
    balances[account.id] = opened ? won(account.openingBalance) : 0;
  }
  const counts = tx => {
    const account = accounts.get(tx.accountId);
    return account && !(account.openingDate && tx.date < account.openingDate);
  };
  const lastValuation = new Map();
  for (const tx of txs || []) {
    if (tx.kind !== 'valuation' || tx.date > asOf || !counts(tx)) continue;
    const current = lastValuation.get(tx.accountId);
    if (
      !current ||
      tx.date > current.date ||
      (tx.date === current.date && String(tx.createdAt || '') >= String(current.createdAt || ''))
    ) {
      lastValuation.set(tx.accountId, tx);
    }
  }
  for (const [id, tx] of lastValuation) balances[id] = won(tx.amount);

  // 보유 종목 평가액: 지금(asOf)과 valuation 날짜 기준.
  const tradesByAccount = new Map();
  for (const tx of txs || []) {
    if (tx.kind !== 'trade' || !tx.trade?.symbol || tx.date > asOf || !counts(tx)) continue;
    if (!tradesByAccount.has(tx.accountId)) tradesByAccount.set(tx.accountId, []);
    tradesByAccount.get(tx.accountId).push(tx);
  }
  for (const [accountId, trades] of tradesByAccount) {
    const valuation = lastValuation.get(accountId);
    const now = positionsValue(book, trades, asOf);
    const then = valuation ? positionsValue(book, trades, valuation.date) : 0;
    balances[accountId] += now - then;
  }

  // money: 그 계좌로 들어온 돈(+) / 나간 돈(-). 부채 계좌는 들어온 돈만큼 빚이 준다.
  const apply = (accountId, money, date) => {
    const account = accounts.get(accountId);
    if (!account) return;
    if (account.openingDate && date < account.openingDate) return;
    const valuation = lastValuation.get(accountId);
    if (valuation && date <= valuation.date) return;
    balances[accountId] += isLiability(account) ? -money : money;
  };
  for (const tx of txs || []) {
    if (tx.date > asOf) continue;
    const amount = won(tx.amount);
    if (tx.kind === 'expense') apply(tx.accountId, -amount, tx.date);
    else if (tx.kind === 'income') apply(tx.accountId, amount, tx.date);
    else if (tx.kind === 'transfer') {
      apply(tx.accountId, -amount, tx.date);
      apply(tx.toAccountId, amount, tx.date);
    } else if (tx.kind === 'trade') {
      apply(tx.accountId, tx.trade?.side === 'buy' ? -amount : amount, tx.date);
    }
  }
  return balances;
}

/**
 * 순자산 = 자산 계좌 합 - 부채 계좌 합. 보관(archived) 계좌도 포함한다.
 * 1차에서는 KRW 계좌만 합친다. options.reportsOnly면 excludeFromReports 계좌를 뺀다.
 */
export function netWorth(book, txs, asOf, {reportsOnly = false} = {}) {
  const balances = accountBalances(book, txs, asOf);
  let assets = 0;
  let liabilities = 0;
  const byKind = {};
  for (const account of book?.accounts || []) {
    if ((account.currency || 'KRW') !== 'KRW') continue;
    if (reportsOnly && account.excludeFromReports) continue;
    const balance = balances[account.id] || 0;
    byKind[account.kind] = (byKind[account.kind] || 0) + balance;
    if (isLiability(account)) liabilities += balance;
    else assets += balance;
  }
  return {assets, liabilities, netWorth: assets - liabilities, byKind};
}

/** step: 'day' | 'week' | 'month'. month는 각 달 말일(마지막은 to), 첫 점은 from. */
export function netWorthSeries(book, txs, from, to, step = 'month', options = {}) {
  const dates = [];
  if (from > to) return [];
  if (step === 'day' || step === 'week') {
    const size = step === 'day' ? 1 : 7;
    for (let d = from; d < to && dates.length < 5000; d = addDays(d, size)) dates.push(d);
  } else {
    dates.push(from);
    for (let m = monthOf(from); m <= monthOf(to) && dates.length < 5000; m = addMonths(m, 1)) {
      const end = monthEnd(m);
      if (end > from && end < to) dates.push(end);
    }
  }
  if (dates[dates.length - 1] !== to) dates.push(to);
  return dates.map(date => {
    const {assets, liabilities, netWorth: value} = netWorth(book, txs, date, options);
    return {date, assets, liabilities, netWorth: value};
  });
}

// ---------------------------------------------------------------- 현금흐름

/** 기간(from~to, 양 끝 포함) 현금흐름. expense는 환불을 뺀 순지출. */
export function cashflow(book, txs, from, to) {
  const {income, expense, byExpense, byIncome} = flows(book, txs, from, to);
  const net = income - expense;
  return {
    income,
    expense,
    net,
    savingsRate: pct(net, income),
    byCategory: sortedEntries(byExpense),
    incomeByCategory: sortedEntries(byIncome),
  };
}

/** 이번 달과 지난달의 일별 누적 순지출. */
export function dailyCumulativeSpend(book, txs, month) {
  const ctx = context(book);
  const series = target => {
    const days = daysInMonth(target);
    const perDay = new Array(days + 1).fill(0);
    for (const tx of txs || []) {
      if (monthOf(tx.date) !== target) continue;
      const {expense} = flows(book, [tx], null, null, ctx);
      perDay[dayOf(tx.date)] += expense;
    }
    const out = [];
    let running = 0;
    for (let day = 1; day <= days; day += 1) {
      running += perDay[day];
      out.push({day, amount: running});
    }
    return out;
  };
  return {current: series(month), previous: series(addMonths(month, -1))};
}

// ---------------------------------------------------------------- 예산

function emptyBudget() {
  return {expectedIncome: 0, total: 0, lines: {}, rollover: {}};
}

/**
 * 월 예산 현황. 하위 카테고리 지출은 상위 예산에 합산된다.
 * rollover가 켜진 카테고리는 지난달 남은 금액을 이어 받는다. 초과분(음수)은 넘기지 않는다 (SPEC 8장 15번).
 * status: 남은 돈이 음수면 over, 80% 이상 썼으면 warn.
 */
export function budgetStatus(book, txs, month, today) {
  const ctx = context(book);
  const budgets = book?.budgets || {};
  const spendCache = new Map();
  const spendOf = target => {
    if (!spendCache.has(target)) {
      spendCache.set(target, flows(book, txs, `${target}-01`, monthEnd(target), ctx));
    }
    return spendCache.get(target);
  };
  const spentIn = (target, categoryId) => {
    let total = 0;
    for (const [id, amount] of spendOf(target).byExpense) {
      if (id && isUnder(ctx.categories, id, categoryId)) total += amount;
    }
    return total;
  };
  const lineState = (target, categoryId, depth) => {
    const budget = budgets[target];
    if (!budget?.lines || !(categoryId in budget.lines)) return null;
    let carried = 0;
    if (budget.rollover?.[categoryId] && depth < 120) {
      carried = Math.max(
        0,
        lineState(addMonths(target, -1), categoryId, depth + 1)?.remaining || 0,
      );
    }
    const amount = won(budget.lines[categoryId]);
    const spent = spentIn(target, categoryId);
    return {budget: amount, carried, spent, remaining: amount + carried - spent};
  };

  const budget = budgets[month] || emptyBudget();
  const lines = Object.keys(budget.lines || {}).map(categoryId => {
    const state = lineState(month, categoryId, 0);
    const available = state.budget + state.carried;
    const used =
      available > 0 ? round1((state.spent / available) * 100) : state.spent > 0 ? 100 : 0;
    const status = state.remaining < 0 ? 'over' : used >= 80 ? 'warn' : 'ok';
    return {categoryId, ...state, pct: used, status};
  });
  const lineTotal = lines.reduce((sum, line) => sum + line.budget, 0);
  const total = won(budget.total) || lineTotal;
  const spent = spendOf(month).expense;
  const remaining = total - spent;
  const days = daysInMonth(month);
  let daysLeft = 0;
  if (monthOf(today) === month) daysLeft = days - dayOf(today) + 1;
  else if (today < `${month}-01`) daysLeft = days;
  return {
    month,
    expectedIncome: won(budget.expectedIncome),
    total,
    spent,
    remaining,
    dailyAllowance: daysLeft > 0 ? Math.max(0, Math.floor(remaining / daysLeft)) : 0,
    lines,
  };
}

/** fromMonth 예산을 복사한 새 예산 객체. book은 바꾸지 않는다. */
export function copyBudget(book, fromMonth, toMonth) {
  void toMonth;
  const source = book?.budgets?.[fromMonth] || emptyBudget();
  return {
    expectedIncome: won(source.expectedIncome),
    total: won(source.total),
    lines: {...(source.lines || {})},
    rollover: {...(source.rollover || {})},
  };
}

// ---------------------------------------------------------------- 청구서·구독

/** 청구서의 모든 납부 예정일 (startDate부터 순서대로, trialEnd 이전은 건너뜀). */
function* billDates(bill, until) {
  const start = bill?.startDate;
  if (!isDate(start)) return;
  const interval = Math.max(1, Math.floor(num(bill.interval)) || 1);
  const end = bill.endDate && isDate(bill.endDate) && bill.endDate < until ? bill.endDate : until;
  const limit = bill.kind === 'installment' && num(bill.installmentsTotal) > 0;
  let count = 0;
  for (let k = 0; k < 20000; k += 1) {
    let date;
    if (bill.cadence === 'yearly') {
      const year = Number(start.slice(0, 4)) + k * interval;
      date = dateInMonth(`${String(year).padStart(4, '0')}-${start.slice(5, 7)}`, dayOf(start));
    } else if (bill.cadence === 'weekly') {
      const weekday =
        bill.day == null ? weekdayOf(start) : ((Math.floor(num(bill.day)) % 7) + 7) % 7;
      const first = addDays(start, (weekday - weekdayOf(start) + 7) % 7);
      date = addDays(first, k * 7 * interval);
    } else if (bill.cadence === 'every_n_days') {
      date = addDays(start, k * interval);
    } else {
      date = dateInMonth(addMonths(monthOf(start), k * interval), bill.day ?? dayOf(start));
      if (date < start) continue;
    }
    if (date > end) return;
    if (bill.trialEnd && date < bill.trialEnd) continue;
    count += 1;
    if (limit && count > num(bill.installmentsTotal)) return;
    yield date;
  }
}

/**
 * from~to 사이의 납부 회차. status는 납부 기록이 있으면 그 값, 없으면 'due'.
 * 연체(overdue) 판단은 오늘 날짜가 필요하므로 billSchedule에서 한다.
 * 일시정지(paused)한 청구서는 납부 기록이 있는 회차만 돌려준다.
 */
export function billOccurrences(bill, from, to) {
  const out = [];
  for (const date of billDates(bill, to)) {
    if (date < from) continue;
    const payment = bill.payments?.[date] || null;
    if (bill.paused && !payment) continue;
    const status = payment?.status || 'due';
    const amount =
      status === 'paid' && payment.amount != null ? won(payment.amount) : won(bill.amount);
    out.push({date, amount, status, payment});
  }
  return out;
}

/**
 * 모든 청구서의 일정. 오늘보다 앞선 'due'는 overdue, 단 자동이체(autopay)는 paid로 본다.
 * total: 건너뛴 회차를 뺀 합, unpaid: 아직 안 낸 금액(부분 납부는 남은 금액), overdue: 연체 합.
 */
export function billSchedule(book, from, to, today) {
  const items = [];
  let total = 0;
  let unpaid = 0;
  let overdue = 0;
  for (const bill of book?.bills || []) {
    for (const occurrence of billOccurrences(bill, from, to)) {
      let status = occurrence.status;
      if (status === 'due' && occurrence.date < today) status = bill.autopay ? 'paid' : 'overdue';
      const amount = occurrence.amount;
      if (status !== 'skipped') total += amount;
      if (status === 'due' || status === 'overdue') unpaid += amount;
      if (status === 'partial') unpaid += Math.max(0, amount - won(occurrence.payment?.amount));
      if (status === 'overdue') overdue += amount;
      items.push({
        billId: bill.id,
        name: bill.name,
        kind: bill.kind,
        date: occurrence.date,
        amount,
        status,
        autopay: Boolean(bill.autopay),
        accountId: bill.accountId ?? null,
        categoryId: bill.categoryId ?? null,
      });
    }
  }
  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return {items, total, unpaid, overdue};
}

/** 1년 환산 금액. */
export function billYearlyCost(bill) {
  const interval = Math.max(1, Math.floor(num(bill?.interval)) || 1);
  const amount = num(bill?.amount);
  const perYear = {
    monthly: 12 / interval,
    yearly: 1 / interval,
    weekly: 365 / 7 / interval,
    every_n_days: 365 / interval,
  };
  return Math.round(amount * (perYear[bill?.cadence] ?? 12));
}

// ---------------------------------------------------------------- 급여일 계획

function nextPayday(today, payday) {
  const day = Math.max(1, Math.min(31, Math.floor(num(payday)) || 25));
  const thisMonth = dateInMonth(monthOf(today), day);
  return thisMonth > today ? thisMonth : dateInMonth(addMonths(monthOf(today), 1), day);
}

/** 목표에 배정한 금액. amount가 null이면 계좌 잔액 전체. */
function goalSaved(goal, balances) {
  let saved = 0;
  for (const allocation of goal?.allocations || []) {
    const balance = Math.max(0, balances[allocation.accountId] || 0);
    saved += allocation.amount == null ? balance : Math.min(won(allocation.amount), balance);
  }
  return saved;
}

/**
 * 신용카드의 다음 결제 예정 (추정, SPEC 8장 7번).
 * dueDate: today 이후(당일 포함) 첫 결제일. closeDate: 그 결제의 명세서 마감일(결제일 전 마지막 statementDay).
 * amount: 마감일 기준 카드 잔액에서 마감 뒤 오늘까지 카드로 들어온 납부(이체)를 뺀 금액.
 * 마감일이 아직 안 왔으면 지금 잔액으로 추정한다. statementDay가 없으면 지금 잔액 전체.
 */
export function cardStatement(book, txs, account, today) {
  let dueDate = dateInMonth(monthOf(today), account.dueDay || 1);
  if (dueDate < today) dueDate = dateInMonth(addMonths(monthOf(today), 1), account.dueDay || 1);
  if (!account.statementDay) {
    const balance = accountBalances(book, txs, today)[account.id] || 0;
    return {dueDate, closeDate: null, amount: Math.max(0, balance)};
  }
  let closeDate = dateInMonth(monthOf(dueDate), account.statementDay);
  if (closeDate >= dueDate)
    closeDate = dateInMonth(addMonths(monthOf(dueDate), -1), account.statementDay);
  if (closeDate > today) {
    const balance = accountBalances(book, txs, today)[account.id] || 0;
    return {dueDate, closeDate, amount: Math.max(0, balance)};
  }
  const billed = accountBalances(book, txs, closeDate)[account.id] || 0;
  let paid = 0;
  for (const tx of txs || []) {
    if (
      tx.kind === 'transfer' &&
      tx.toAccountId === account.id &&
      tx.date > closeDate &&
      tx.date <= today
    )
      paid += won(tx.amount);
  }
  return {dueDate, closeDate, amount: Math.max(0, billed - paid)};
}

/**
 * 다음 급여일까지 쓸 수 있는 돈.
 * cash: 보관하지 않은 현금 계좌 합, billsUntilPayday: 오늘~급여일 전날 미납 청구서,
 * cardsDue: 그 사이 결제일이 오는 신용카드 명세서 금액(cardStatement), reserve: 진행 중인 목표가 현금 계좌에 배정한 금액.
 */
export function paycheckPlan(book, txs, today) {
  const payday = nextPayday(today, book?.settings?.payday);
  const balances = accountBalances(book, txs, today);
  const accounts = (book?.accounts || []).filter(
    a => !a.archived && (a.currency || 'KRW') === 'KRW',
  );
  const cashIds = new Set(accounts.filter(a => a.kind === 'cash').map(a => a.id));
  const cash = [...cashIds].reduce((sum, id) => sum + (balances[id] || 0), 0);
  const billsUntilPayday = billSchedule(book, today, addDays(payday, -1), today).unpaid;
  let cardsDue = 0;
  for (const account of accounts) {
    if (account.kind !== 'credit_card' || !account.dueDay) continue;
    const statement = cardStatement(book, txs, account, today);
    if (statement.dueDate < payday) cardsDue += statement.amount;
  }
  const cashBalances = Object.fromEntries([...cashIds].map(id => [id, balances[id] || 0]));
  const reserve = (book?.goals || [])
    .filter(goal => goal.status === 'active')
    .reduce((sum, goal) => sum + goalSaved(goal, cashBalances), 0);
  return {
    nextPayday: payday,
    cash,
    billsUntilPayday,
    cardsDue,
    reserve,
    available: cash - billsUntilPayday - cardsDue - reserve,
  };
}

// ---------------------------------------------------------------- 목표

/**
 * 목표 진행 상황. pace90d는 최근 90일 동안 모은 속도를 한 달 기준으로 환산한 값.
 * eta는 그 속도로 목표에 닿는 날짜 (속도가 0 이하이면 null).
 */
export function goalProgress(goal, book, txs, today) {
  const target = won(goal?.target);
  const saved = goalSaved(goal, accountBalances(book, txs, today));
  const before = goalSaved(goal, accountBalances(book, txs, addDays(today, -90)));
  const pace90d = Math.round(((saved - before) * 30) / 90);
  const left = Math.max(0, target - saved);
  let monthlyNeeded = null;
  if (goal?.targetDate && isDate(goal.targetDate)) {
    const months = Math.max(1, Math.round(daysBetween(today, goal.targetDate) / 30.44));
    monthlyNeeded = Math.ceil(left / months);
  }
  let eta = null;
  if (left === 0) eta = today;
  else if (pace90d > 0) eta = addDays(today, Math.ceil((left / pace90d) * 30));
  let status;
  if (goal?.status === 'paused' || goal?.status === 'archived') status = 'paused';
  else if (target > 0 && saved >= target) status = 'achieved';
  else if (monthlyNeeded == null) status = 'no_deadline';
  else if (goal.targetDate < today) status = 'behind';
  else status = pace90d >= monthlyNeeded ? 'on_track' : 'behind';
  return {
    saved,
    target,
    pct: target > 0 ? Math.min(100, pct(saved, target)) : 0,
    monthlyNeeded,
    pace90d,
    eta,
    status,
  };
}

// ---------------------------------------------------------------- 대출

/**
 * 대출 상환표. method: annuity(원리금균등) | equal_principal(원금균등) | bullet(만기일시).
 * 회차 n의 납부일은 startDate 다음 달부터 paymentDay. 마지막 회차가 남은 원금을 정리한다.
 * 행의 paid는 납부일이 today 이하인지, currentBalance는 today 기준 남은 원금.
 */
export function loanSchedule(account, today) {
  const loan = account?.loan;
  const rows = [];
  if (!loan || !isDate(loan.startDate)) {
    return {rows, payoffDate: null, totalInterest: 0, currentBalance: 0};
  }
  const principal = won(loan.principal);
  const n = Math.max(1, Math.floor(num(loan.termMonths)) || 1);
  const r = num(loan.rate) / 100 / 12;
  const day = loan.paymentDay || dayOf(loan.startDate);
  const annuity =
    r > 0 ? Math.round((principal * r) / (1 - (1 + r) ** -n)) : Math.round(principal / n);
  const flatPrincipal = Math.round(principal / n);
  let balance = principal;
  let totalInterest = 0;
  let currentBalance = principal;
  for (let i = 1; i <= n; i += 1) {
    const date = dateInMonth(addMonths(monthOf(loan.startDate), i), day);
    const interest = Math.round(balance * r);
    let principalPart;
    if (i === n) principalPart = balance;
    else if (loan.method === 'equal_principal') principalPart = Math.min(balance, flatPrincipal);
    else if (loan.method === 'bullet') principalPart = 0;
    else principalPart = Math.min(balance, Math.max(0, annuity - interest));
    balance -= principalPart;
    totalInterest += interest;
    const paid = date <= today;
    if (paid) currentBalance = balance;
    rows.push({
      n: i,
      date,
      payment: principalPart + interest,
      principal: principalPart,
      interest,
      balance,
      paid,
    });
  }
  return {rows, payoffDate: rows[rows.length - 1].date, totalInterest, currentBalance};
}

// ---------------------------------------------------------------- 투자

/** 같은 날 거래의 순서: 서버가 저장한 seq (없는 거래는 뒤로, 그다음은 배열 순서). */
function sameDayOrder(a, b) {
  const x = Number.isFinite(a.seq) ? a.seq : Infinity;
  const y = Number.isFinite(b.seq) ? b.seq : Infinity;
  return x === y ? 0 : x < y ? -1 : 1;
}

/** 매매 거래를 날짜순으로 FIFO 처리한 계좌·종목별 포지션 (asOf까지, null이면 전체). */
function buildPositions(txs, asOf) {
  const trades = (txs || [])
    .filter(tx => tx.kind === 'trade' && tx.trade?.symbol && (!asOf || tx.date <= asOf))
    .map((tx, index) => ({tx, index}))
    .sort(
      (a, b) =>
        (a.tx.date < b.tx.date ? -1 : a.tx.date > b.tx.date ? 1 : 0) ||
        sameDayOrder(a.tx, b.tx) ||
        a.index - b.index,
    )
    .map(({tx}) => tx);
  const positions = new Map();
  for (const tx of trades) {
    const symbol = String(tx.trade.symbol).trim().toUpperCase();
    const key = `${tx.accountId}\u0000${symbol}`;
    if (!positions.has(key)) {
      positions.set(key, {
        accountId: tx.accountId,
        symbol,
        lots: [],
        realized: 0,
        dividends: 0,
        currency: 'KRW',
        lastFxRate: 1,
        nativeCostSum: 0,
        nativeQtySum: 0,
      });
    }
    const position = positions.get(key);
    const quantity = num(tx.trade.quantity);
    const price = num(tx.trade.price);
    const fee = num(tx.trade.fee);
    const currency = tx.trade.currency === 'USD' ? 'USD' : 'KRW';
    if (currency === 'USD') {
      position.currency = 'USD';
      if (num(tx.trade.fxRate) > 0) position.lastFxRate = num(tx.trade.fxRate);
    }
    if (tx.trade.side === 'dividend') {
      position.dividends += won(tx.amount);
      continue;
    }
    if (quantity <= 0) continue;
    if (tx.trade.side === 'buy') {
      const fx = currency === 'USD' ? num(tx.trade.fxRate) || position.lastFxRate || 1 : 1;
      const total = won(tx.amount) || (quantity * price + fee) * fx;
      const nativeTotal = quantity * price + fee;
      position.lots.push({quantity, cost: total / quantity, nativeCost: nativeTotal / quantity});
    } else if (tx.trade.side === 'sell') {
      let left = quantity;
      let cost = 0;
      while (left > 1e-12 && position.lots.length) {
        const lot = position.lots[0];
        const used = Math.min(lot.quantity, left);
        cost += used * lot.cost;
        lot.quantity -= used;
        left -= used;
        if (lot.quantity <= 1e-12) position.lots.shift();
      }
      const fx = currency === 'USD' ? num(tx.trade.fxRate) || position.lastFxRate || 1 : 1;
      const proceeds = won(tx.amount) || (quantity * price - fee) * fx;
      position.realized += (proceeds * (quantity - left)) / quantity - cost;
    }
  }
  for (const position of positions.values()) {
    position.quantity = position.lots.reduce((sum, lot) => sum + lot.quantity, 0);
    position.costBasis = position.lots.reduce((sum, lot) => sum + lot.quantity * lot.cost, 0);
    position.nativeCostBasis = position.lots.reduce(
      (sum, lot) => sum + lot.quantity * (lot.nativeCost ?? lot.cost),
      0,
    );
  }
  return positions;
}

function positionPricing(book, position) {
  const entry = book?.prices?.[position.symbol];
  const currency = entry?.currency === 'USD' || position.currency === 'USD' ? 'USD' : 'KRW';
  const fxRate = currency === 'USD' ? num(book?.fx?.USDKRW) || position.lastFxRate || 1400 : 1;
  const entryPrice = num(entry?.price);
  if (entryPrice > 0) {
    const entryFx = entry?.currency === 'USD' ? fxRate : 1;
    return {
      currency,
      fxRate,
      nativePrice:
        entry?.currency === 'USD'
          ? entryPrice
          : currency === 'USD'
            ? entryPrice / fxRate
            : entryPrice,
      krwPrice: entryPrice * entryFx,
    };
  }
  const avgKrw = position.quantity > 0 ? position.costBasis / position.quantity : 0;
  const avgNative = position.quantity > 0 ? position.nativeCostBasis / position.quantity : 0;
  return {
    currency,
    fxRate,
    nativePrice: currency === 'USD' ? avgNative : avgKrw,
    krwPrice: avgKrw,
  };
}

const positionPrice = (book, position) => positionPricing(book, position).krwPrice;

/** asOf 기준 보유 종목 평가액 합 (시세는 현재 prices, 없으면 평균 단가). */
function positionsValue(book, txs, asOf) {
  let value = 0;
  for (const position of buildPositions(txs, asOf).values()) {
    if (position.quantity > 1e-9) value += position.quantity * positionPrice(book, position);
  }
  return Math.round(value);
}

/**
 * 보유 종목 (FIFO 원가). 매수 원가 = 매수 amount(수량×가격+수수료). 시세가 없으면 평균 단가로 평가.
 * 반환: {items: [{accountId, symbol, quantity, avgCost, costBasis, price, value, pnl, roi, weight,
 *                 realized, dividends, currency, fxRate, nativeAvgCost, nativePrice}], total: ...}
 */
export function holdings(book, txs) {
  const items = [];
  let realized = 0;
  let dividends = 0;
  for (const position of buildPositions(txs, null).values()) {
    realized += position.realized;
    dividends += position.dividends;
    const quantity = position.quantity;
    if (quantity <= 1e-9) continue;
    const costBasis = Math.round(position.costBasis);
    const pricing = positionPricing(book, position);
    const value = Math.round(quantity * pricing.krwPrice);
    const nativeAvg =
      pricing.currency === 'USD'
        ? Math.round((position.nativeCostBasis / quantity) * 100) / 100
        : Math.round(costBasis / quantity);
    items.push({
      accountId: position.accountId,
      symbol: position.symbol,
      currency: pricing.currency,
      fxRate: pricing.fxRate,
      quantity: Math.round(quantity * 1e8) / 1e8,
      avgCost: Math.round(costBasis / quantity),
      nativeAvgCost: nativeAvg,
      costBasis,
      price: Math.round(pricing.krwPrice * 100) / 100,
      nativePrice: Math.round(pricing.nativePrice * 100) / 100,
      value,
      pnl: value - costBasis,
      roi: costBasis > 0 ? round1(((value - costBasis) / costBasis) * 100) : 0,
      realized: Math.round(position.realized),
      dividends: position.dividends,
    });
  }
  const totalValue = items.reduce((sum, item) => sum + item.value, 0);
  const totalCost = items.reduce((sum, item) => sum + item.costBasis, 0);
  for (const item of items) item.weight = pct(item.value, totalValue);
  items.sort((a, b) => b.value - a.value);
  return {
    items,
    total: {
      costBasis: totalCost,
      value: totalValue,
      pnl: totalValue - totalCost,
      roi: totalCost > 0 ? round1(((totalValue - totalCost) / totalCost) * 100) : 0,
      realized: Math.round(realized),
      dividends,
    },
  };
}

// ---------------------------------------------------------------- 리포트

/**
 * 수입 카테고리 → 가운데 합계('income') → 지출 카테고리(맨 위 카테고리로 묶음) + 저축.
 * 지출이 수입보다 크면 모자란 만큼 '모아둔 돈에서'(deficit) 노드가 가운데로 들어간다.
 * 지출 카테고리가 maxTargets개보다 많으면 작은 것들은 '그 밖의 지출'로 묶는다.
 * 노드에는 화면이 쓸 색(color, 카테고리 색)과 역할(role: source·total·expense·savings·deficit)이 붙고,
 * income·expense 합계도 함께 돌려준다.
 */
export function sankey(book, txs, from, to, {maxTargets = 8, pinTargets = []} = {}) {
  const ctx = context(book);
  const {income, expense, byExpense, byIncome} = flows(book, txs, from, to, ctx);
  const color = id => ctx.categories.get(id)?.color || null;
  const nodes = [{id: 'income', label: '합계', role: 'total'}];
  const links = [];
  for (const {categoryId, amount} of sortedEntries(byIncome)) {
    if (amount <= 0) continue;
    const id = `in:${categoryId ?? 'none'}`;
    nodes.push({
      id,
      label: categoryName(ctx.categories, categoryId),
      role: 'source',
      color: color(categoryId),
    });
    links.push({source: id, target: 'income', value: amount});
  }
  if (expense > income) {
    nodes.push({id: 'deficit', label: '모아둔 돈에서', role: 'deficit'});
    links.push({source: 'deficit', target: 'income', value: expense - income});
  }
  const grouped = new Map();
  for (const [categoryId, amount] of byExpense) {
    const root = categoryId ? rootCategory(ctx.categories, categoryId) : null;
    grouped.set(root, (grouped.get(root) || 0) + amount);
  }
  const targets = sortedEntries(grouped).filter(e => e.amount > 0);
  let keep = targets;
  let overflow = [];
  if (targets.length > maxTargets) {
    const pinned = new Set(pinTargets);
    keep = targets.slice(0, maxTargets - 1);
    overflow = targets.slice(maxTargets - 1);
    const keepIds = new Set(keep.map(e => e.categoryId));
    const pulled = overflow.filter(e => pinned.has(e.categoryId) && !keepIds.has(e.categoryId));
    if (pulled.length) {
      const pulledIds = new Set(pulled.map(e => e.categoryId));
      keep = [...keep, ...pulled];
      overflow = overflow.filter(e => !pulledIds.has(e.categoryId));
    }
  }
  const rest = overflow.reduce((sum, e) => sum + e.amount, 0);
  for (const {categoryId, amount} of keep) {
    const id = `out:${categoryId ?? 'none'}`;
    nodes.push({
      id,
      label: categoryName(ctx.categories, categoryId),
      role: 'expense',
      color: color(categoryId),
    });
    links.push({source: 'income', target: id, value: amount});
  }
  if (rest > 0) {
    nodes.push({id: 'out:rest', label: '그 밖의 지출', role: 'expense'});
    links.push({source: 'income', target: 'out:rest', value: rest});
  }
  if (income > expense) {
    nodes.push({id: 'savings', label: '저축·남은 돈', role: 'savings'});
    links.push({source: 'income', target: 'savings', value: income - expense});
  }
  return {nodes, links, income, expense: Math.max(0, expense)};
}

/**
 * 맨 위 카테고리별 이번 달 소비를 평소와 비교. 평소 = 지난 months개월 중 거래가 있던 달부터의
 * 같은 날짜까지 소비 평균. changePct는 평소가 0이면 null. 차이가 큰 순.
 */
export function spendingVsNormal(book, txs, today, months = 12) {
  const ctx = context(book);
  const month = monthOf(today);
  const day = dayOf(today);
  const byRoot = map => {
    const out = new Map();
    for (const [categoryId, amount] of map) {
      const root = categoryId ? rootCategory(ctx.categories, categoryId) : null;
      out.set(root, (out.get(root) || 0) + amount);
    }
    return out;
  };
  const current = byRoot(flows(book, txs, `${month}-01`, today, ctx).byExpense);
  let earliest = null;
  for (const tx of txs || []) if (!earliest || tx.date < earliest) earliest = tx.date;
  const sums = new Map();
  let counted = 0;
  for (let i = 1; i <= months; i += 1) {
    const past = addMonths(month, -i);
    if (!earliest || past < monthOf(earliest)) break;
    counted += 1;
    const until = dateInMonth(past, day);
    for (const [id, amount] of byRoot(flows(book, txs, `${past}-01`, until, ctx).byExpense)) {
      sums.set(id, (sums.get(id) || 0) + amount);
    }
  }
  const ids = new Set([...current.keys(), ...sums.keys()]);
  const rows = [];
  for (const categoryId of ids) {
    const now = current.get(categoryId) || 0;
    const normal = counted ? Math.round((sums.get(categoryId) || 0) / counted) : 0;
    if (now <= 0 && normal <= 0) continue;
    rows.push({
      categoryId,
      current: now,
      normal,
      changePct: normal > 0 ? round1(((now - normal) / normal) * 100) : null,
    });
  }
  rows.sort((a, b) => Math.abs(b.current - b.normal) - Math.abs(a.current - a.normal));
  return rows;
}

// ---------------------------------------------------------------- 규칙

function conditionMatches(condition, tx) {
  const raw = tx[condition.field];
  const value = condition.value;
  if (condition.op === 'empty') return raw == null || raw === '';
  if (condition.op === 'gt' || condition.op === 'lt') {
    const left = Number(raw);
    const right = Number(value);
    if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
    return condition.op === 'gt' ? left > right : left < right;
  }
  const text = String(raw ?? '').toLowerCase();
  const needle = String(value ?? '').toLowerCase();
  switch (condition.op) {
    case 'contains':
      return needle !== '' && text.includes(needle);
    case 'equals':
      return text === needle;
    case 'starts':
      return needle !== '' && text.startsWith(needle);
    case 'ends':
      return needle !== '' && text.endsWith(needle);
    case 'regex':
      try {
        return (
          String(value).length <= 200 && new RegExp(String(value), 'i').test(String(raw ?? ''))
        );
      } catch {
        return false;
      }
    default:
      return false;
  }
}

/**
 * 규칙을 order 순으로 적용한다. 반환: {tx: 고친 거래(새 객체), matched: [ruleId]}.
 * locked 거래는 그대로 돌려준다. 조건이 없는 규칙은 맞지 않는 것으로 본다.
 */
export function applyRules(rules, tx) {
  if (!tx || tx.locked) return {tx, matched: []};
  const next = {...tx, tags: [...(tx.tags || [])]};
  const matched = [];
  const ordered = (rules || [])
    .filter(rule => rule && rule.enabled !== false)
    .map((rule, index) => ({rule, index}))
    .sort((a, b) => num(a.rule.order) - num(b.rule.order) || a.index - b.index)
    .map(({rule}) => rule);
  for (const rule of ordered) {
    const conditions = rule.conditions || [];
    if (!conditions.length) continue;
    const test = condition => conditionMatches(condition, next);
    const ok = rule.match === 'any' ? conditions.some(test) : conditions.every(test);
    if (!ok) continue;
    matched.push(rule.id);
    for (const action of rule.actions || []) {
      if (action.type === 'category') next.categoryId = action.value || null;
      else if (action.type === 'merchant') next.merchant = String(action.value ?? '');
      else if (action.type === 'tag') {
        const tag = String(action.value ?? '').trim();
        if (tag && !next.tags.includes(tag)) next.tags.push(tag);
      } else if (action.type === 'exclude') next.excluded = action.value !== false;
    }
    if (rule.stop) break;
  }
  return {tx: next, matched};
}

// ---------------------------------------------------------------- 자동 분류 (Naive Bayes)

function classifierTokens(tx) {
  const text = `${tx.merchant || ''} ${tx.name || ''}`.toLowerCase();
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(word => word && !/^\d+$/.test(word));
  const tokens = [];
  for (const word of words) {
    tokens.push(`w:${word}`);
    if (word.length > 2)
      for (let i = 0; i < word.length - 1; i += 1) tokens.push(`b:${word.slice(i, i + 2)}`);
  }
  if (!tokens.length) return tokens;
  tokens.push(`a:${Math.floor(Math.log10(won(tx.amount) + 1) * 2)}`);
  return tokens;
}

/**
 * 카테고리가 붙은 수입·지출(분할 없는 것)로 모델을 만든다.
 * minSamples건 이상, 카테고리 2개 이상일 때만 모델을 돌려주고 아니면 null. 모델은 JSON으로 저장할 수 있다.
 */
export function trainClassifier(txs, {minSamples = 20, threshold = 0.7} = {}) {
  const samples = (txs || []).filter(
    tx =>
      (tx.kind === 'expense' || tx.kind === 'income') &&
      tx.categoryId &&
      !(tx.splits && tx.splits.length),
  );
  const categories = {};
  const vocab = new Set();
  let n = 0;
  for (const tx of samples) {
    const tokens = classifierTokens(tx);
    if (!tokens.length) continue;
    n += 1;
    const entry = (categories[tx.categoryId] ||= {docs: 0, total: 0, kinds: {}, tokens: {}});
    entry.docs += 1;
    entry.kinds[tx.kind] = (entry.kinds[tx.kind] || 0) + 1;
    for (const token of tokens) {
      entry.tokens[token] = (entry.tokens[token] || 0) + 1;
      entry.total += 1;
      vocab.add(token);
    }
  }
  if (n < minSamples || Object.keys(categories).length < 2) return null;
  return {version: 1, n, vocabSize: vocab.size, categories, threshold};
}

/**
 * {categoryId, confidence(0~1)} 또는 null. 같은 kind로 쓰인 카테고리만 후보.
 * 신뢰도가 기준(옵션 → 모델에 담긴 값 → 0.7) 미만이면 null.
 */
export function classify(model, tx, {threshold = model?.threshold ?? 0.7} = {}) {
  if (!model?.categories || !tx) return null;
  const tokens = classifierTokens(tx);
  if (!tokens.length) return null;
  const scores = [];
  for (const [categoryId, entry] of Object.entries(model.categories)) {
    if (tx.kind && !entry.kinds?.[tx.kind]) continue;
    let score = Math.log(entry.docs / model.n);
    for (const token of tokens) {
      score += Math.log(((entry.tokens[token] || 0) + 1) / (entry.total + model.vocabSize));
    }
    scores.push({categoryId, score});
  }
  if (!scores.length) return null;
  const best = scores.reduce((a, b) => (b.score > a.score ? b : a));
  const sum = scores.reduce((total, s) => total + Math.exp(s.score - best.score), 0);
  // 기준은 반올림 전 값으로 비교한다 (0.6999가 0.7 기준을 넘지 않도록). 표시값만 반올림.
  const raw = 1 / sum;
  if (raw < threshold) return null;
  return {categoryId: best.categoryId, confidence: Math.round(raw * 1000) / 1000};
}

// ---------------------------------------------------------------- 반복·중복 탐지

const normalizeName = text =>
  String(text || '')
    .toLowerCase()
    .replace(/[\d\s\p{P}\p{S}]+/gu, '');

const CADENCES = [
  {cadence: 'weekly', min: 5, max: 9, days: 7, minCount: 3},
  {cadence: 'monthly', min: 25, max: 35, days: 30, minCount: 3},
  {cadence: 'yearly', min: 350, max: 380, days: 365, minCount: 2},
];

/** 같은 이름으로 일정한 간격(주/월/년)마다 되풀이되는 수입·지출 후보. 최근에도 이어지는 것만. */
export function detectRecurring(txs, today) {
  const groups = new Map();
  for (const tx of txs || []) {
    if (tx.kind !== 'expense' && tx.kind !== 'income') continue;
    if (tx.date > today) continue;
    const key = normalizeName(tx.merchant || tx.name);
    if (!key) continue;
    const groupKey = `${tx.kind}\u0000${key}`;
    if (!groups.has(groupKey)) groups.set(groupKey, []);
    groups.get(groupKey).push(tx);
  }
  const out = [];
  for (const list of groups.values()) {
    const byDate = new Map();
    for (const tx of list) if (!byDate.has(tx.date)) byDate.set(tx.date, tx);
    const items = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
    if (items.length < 2) continue;
    const gaps = items.slice(1).map((tx, i) => daysBetween(items[i].date, tx.date));
    const gap = median(gaps);
    const rule = CADENCES.find(c => gap >= c.min && gap <= c.max);
    if (!rule || items.length < rule.minCount) continue;
    const fit = gaps.filter(g => g >= rule.min && g <= rule.max).length / gaps.length;
    if (fit < 0.75) continue;
    const last = items[items.length - 1];
    if (daysBetween(last.date, today) > rule.days * 1.5 + 7) continue;
    let nextDate = last.date;
    for (let i = 0; i < 1000 && nextDate <= last.date; i += 1) {
      if (rule.cadence === 'weekly') nextDate = addDays(nextDate, 7);
      else
        nextDate = dateInMonth(
          addMonths(monthOf(nextDate), rule.cadence === 'yearly' ? 12 : 1),
          dayOf(last.date),
        );
    }
    for (let i = 0; i < 1000 && nextDate < today; i += 1) {
      if (rule.cadence === 'weekly') nextDate = addDays(nextDate, 7);
      else
        nextDate = dateInMonth(
          addMonths(monthOf(nextDate), rule.cadence === 'yearly' ? 12 : 1),
          dayOf(last.date),
        );
    }
    out.push({
      name: last.name || last.merchant || '',
      merchant: last.merchant || '',
      amount: Math.round(median(items.map(tx => won(tx.amount)))),
      cadence: rule.cadence,
      nextDate,
      count: items.length,
      kind: last.kind,
      accountId: mostCommon(items.map(tx => tx.accountId)),
      categoryId: mostCommon(items.map(tx => tx.categoryId)),
      lastDate: last.date,
    });
  }
  out.sort((a, b) => b.count - a.count || b.amount - a.amount);
  return out;
}

/** 같은 날짜·금액·계좌·종류에 이름이 비슷한(같거나 한쪽이 다른 쪽을 포함) 거래 쌍. */
export function findDuplicates(txs) {
  const groups = new Map();
  for (const tx of txs || []) {
    if (!tx?.id || tx.kind === 'valuation') continue;
    const key = `${tx.date}|${won(tx.amount)}|${tx.accountId}|${tx.kind}|${tx.toAccountId || ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tx);
  }
  const pairs = [];
  for (const list of groups.values()) {
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = normalizeName(`${list[i].merchant || ''}${list[i].name || ''}`);
        const b = normalizeName(`${list[j].merchant || ''}${list[j].name || ''}`);
        if (a === b || (a && b && (a.includes(b) || b.includes(a))))
          pairs.push([list[i].id, list[j].id]);
      }
    }
  }
  return pairs;
}

// ---------------------------------------------------------------- 인사이트

const SEVERITY_ORDER = {alert: 0, warn: 1, info: 2};

/**
 * 템플릿 문장으로 만든 인사이트 카드. dismissedInsights에 있는 key는 빠진다.
 * link는 화면 탭 해시 (#overview, #transactions, #assets, #budget, #bills, #goals, #investments, #reports).
 */
export function insights(book, txs, today) {
  const ctx = context(book);
  const month = monthOf(today);
  const day = dayOf(today);
  const days = daysInMonth(month);
  const out = [];
  const push = item => out.push(item);
  const name = id => categoryName(ctx.categories, id);

  // spending_anomaly
  for (const row of spendingVsNormal(book, txs, today, 6)) {
    if (row.normal > 0 && row.changePct >= 50 && row.current - row.normal >= 30000) {
      push({
        key: `spending_anomaly:${month}:${row.categoryId ?? 'none'}`,
        type: 'spending_anomaly',
        severity: 'warn',
        title: `${name(row.categoryId)} 지출이 평소보다 많아요`,
        body: `이번 달 ${day}일까지 ${formatWon(row.current)}을 썼어요. 평소 이맘때는 ${formatWon(row.normal)} 정도였어요 (${row.changePct}% 많음).`,
        link: '#reports',
      });
    }
  }

  // cash_flow_warning
  const plan = paycheckPlan(book, txs, today);
  if ((book?.accounts || []).some(a => a.kind === 'cash') && plan.available < 0) {
    push({
      key: `cash_flow_warning:${plan.nextPayday}`,
      type: 'cash_flow_warning',
      severity: 'alert',
      title: '급여일 전에 돈이 모자랄 수 있어요',
      body: `${plan.nextPayday} 급여일까지 낼 돈과 목표 배정액을 빼면 ${formatWon(plan.available)}이에요.`,
      link: '#bills',
    });
  }

  // net_worth_milestone
  const now = netWorth(book, txs, today).netWorth;
  const before = netWorth(book, txs, addDays(`${month}-01`, -1)).netWorth;
  const step = Math.max(Math.abs(now), Math.abs(before)) >= 1e8 ? 1e8 : 1e7;
  if (now > 0 && Math.floor(now / step) > Math.floor(before / step)) {
    const milestone = Math.floor(now / step) * step;
    push({
      key: `net_worth_milestone:${milestone}`,
      type: 'net_worth_milestone',
      severity: 'info',
      title: `순자산 ${formatWon(milestone)} 돌파`,
      body: `이번 달 순자산이 ${formatWon(now)}이 되었어요. 지난달 말보다 ${formatWon(now - before)} 늘었어요.`,
      link: '#overview',
    });
  }

  // subscription_audit
  const subscriptions = (book?.bills || []).filter(
    bill =>
      bill.kind === 'subscription' && !bill.paused && (!bill.endDate || bill.endDate >= today),
  );
  if (subscriptions.length >= 3) {
    const yearly = subscriptions.reduce((sum, bill) => sum + billYearlyCost(bill), 0);
    push({
      key: `subscription_audit:${month}`,
      type: 'subscription_audit',
      severity: 'info',
      title: `구독 ${subscriptions.length}개, 1년에 ${formatWon(yearly)}`,
      body: '요즘 안 쓰는 구독이 있는지 한 번 살펴보세요.',
      link: '#bills',
    });
  }

  // savings_rate_change
  const last = addMonths(month, -1);
  const prior = addMonths(month, -2);
  const lastFlow = cashflow(book, txs, `${last}-01`, monthEnd(last));
  const priorFlow = cashflow(book, txs, `${prior}-01`, monthEnd(prior));
  if (lastFlow.income > 0 && priorFlow.income > 0) {
    const diff = round1(lastFlow.savingsRate - priorFlow.savingsRate);
    if (Math.abs(diff) >= 10) {
      push({
        key: `savings_rate_change:${last}`,
        type: 'savings_rate_change',
        severity: diff < 0 ? 'warn' : 'info',
        title: `지난달 저축률이 ${Math.abs(diff)}%p ${diff < 0 ? '떨어졌어요' : '올랐어요'}`,
        body: `${prior} ${priorFlow.savingsRate}% → ${last} ${lastFlow.savingsRate}%`,
        link: '#reports',
      });
    }
  }

  // idle_cash
  let spent3 = 0;
  let income3 = 0;
  let months3 = 0;
  for (let i = 1; i <= 3; i += 1) {
    const m = addMonths(month, -i);
    const flow = cashflow(book, txs, `${m}-01`, monthEnd(m));
    if (flow.expense > 0 || flow.income > 0) months3 += 1;
    spent3 += flow.expense;
    income3 += flow.income;
  }
  const avgSpend = months3 ? spent3 / months3 : 0;
  const avgIncome = months3 ? income3 / months3 : 0;
  if (avgSpend > 0 && plan.cash > avgSpend * 6) {
    push({
      key: `idle_cash:${month}`,
      type: 'idle_cash',
      severity: 'info',
      title: '쉬고 있는 현금이 많아요',
      body: `현금 계좌에 ${formatWon(plan.cash)}이 있어요. 한 달 평균 지출의 ${Math.floor(plan.cash / avgSpend)}배예요.`,
      link: '#assets',
    });
  }

  // budget_at_risk / budget_on_track
  const budget = budgetStatus(book, txs, month, today);
  const elapsed = (day / days) * 100;
  let risky = 0;
  for (const line of budget.lines) {
    if (line.status === 'over') {
      risky += 1;
      push({
        key: `budget_at_risk:${month}:${line.categoryId}`,
        type: 'budget_at_risk',
        severity: 'alert',
        title: `${name(line.categoryId)} 예산을 넘었어요`,
        body: `예산 ${formatWon(line.budget + line.carried)} 중 ${formatWon(line.spent)}을 썼어요.`,
        link: '#budget',
      });
    } else if (line.pct >= 50 && line.pct >= elapsed + 15) {
      risky += 1;
      push({
        key: `budget_at_risk:${month}:${line.categoryId}`,
        type: 'budget_at_risk',
        severity: 'warn',
        title: `${name(line.categoryId)} 예산이 빠르게 줄고 있어요`,
        body: `한 달의 ${Math.round(elapsed)}%가 지났는데 예산의 ${line.pct}%를 썼어요.`,
        link: '#budget',
      });
    }
  }
  if (budget.lines.length && !risky && day >= 15) {
    push({
      key: `budget_on_track:${month}`,
      type: 'budget_on_track',
      severity: 'info',
      title: '예산을 잘 지키고 있어요',
      body: `남은 ${days - day + 1}일 동안 하루 ${formatWon(budget.dailyAllowance)}씩 쓸 수 있어요.`,
      link: '#budget',
    });
  }

  // goal_depleted
  const balancesNow = accountBalances(book, txs, today);
  const balancesBefore = accountBalances(book, txs, addDays(today, -30));
  for (const goal of book?.goals || []) {
    if (goal.status !== 'active') continue;
    const savedNow = goalSaved(goal, balancesNow);
    const savedBefore = goalSaved(goal, balancesBefore);
    if (savedNow < savedBefore && savedNow < won(goal.target)) {
      push({
        key: `goal_depleted:${goal.id}:${month}`,
        type: 'goal_depleted',
        severity: 'warn',
        title: `'${goal.name}' 목표 금액이 줄었어요`,
        body: `30일 전 ${formatWon(savedBefore)} → 지금 ${formatWon(savedNow)}`,
        link: '#goals',
      });
    }
  }

  // bill_coverage: 2주 안에 낼 청구서가 출금 계좌 잔액보다 많을 때
  const upcoming = billSchedule(book, today, addDays(today, 13), today).items.filter(
    item => item.status === 'due' || item.status === 'overdue',
  );
  const needByAccount = new Map();
  for (const item of upcoming) {
    if (!item.accountId || ctx.accounts.get(item.accountId)?.kind !== 'cash') continue;
    needByAccount.set(item.accountId, (needByAccount.get(item.accountId) || 0) + item.amount);
  }
  for (const [accountId, need] of needByAccount) {
    const balance = balancesNow[accountId] || 0;
    if (need > balance) {
      push({
        key: `bill_coverage:${accountId}:${today}`,
        type: 'bill_coverage',
        severity: 'alert',
        title: `${ctx.accounts.get(accountId).name} 잔액이 청구서보다 적어요`,
        body: `2주 안에 ${formatWon(need)}이 나가는데 잔액은 ${formatWon(balance)}이에요.`,
        link: '#bills',
      });
    }
  }

  // fixed_commitments
  const fixedMonthly = Math.round(
    (book?.bills || [])
      .filter(bill => !bill.paused && (!bill.endDate || bill.endDate >= today))
      .reduce((sum, bill) => sum + billYearlyCost(bill), 0) / 12,
  );
  if (avgIncome > 0 && fixedMonthly / avgIncome >= 0.5) {
    push({
      key: `fixed_commitments:${month}`,
      type: 'fixed_commitments',
      severity: 'warn',
      title: '고정 지출이 수입의 절반을 넘어요',
      body: `한 달 고정 지출 ${formatWon(fixedMonthly)}, 최근 평균 수입 ${formatWon(avgIncome)} (${pct(fixedMonthly, avgIncome)}%).`,
      link: '#bills',
    });
  }

  const dismissed = new Set(book?.dismissedInsights || []);
  return out
    .filter(item => !dismissed.has(item.key))
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

// ---------------------------------------------------------------- CSV

/**
 * CSV 텍스트 → 행 배열 (문자열 배열). 따옴표, BOM, CRLF, 탭/세미콜론 구분자를 처리한다.
 * 2MB·5,000행(머리글 제외)을 넘으면 한국어 메시지의 Error를 던진다 (SPEC 8장 9번).
 */
export const CSV_LIMITS = {bytes: 2 * 1024 * 1024, rows: 5000};

export function parseCsv(
  text,
  {maxBytes = CSV_LIMITS.bytes, maxRows = CSV_LIMITS.rows, header = true} = {},
) {
  const raw = String(text || '');
  if (raw.length > maxBytes || new TextEncoder().encode(raw).length > maxBytes)
    throw new Error(`CSV 파일은 ${Math.round(maxBytes / 1024 / 1024)}MB까지 가져올 수 있습니다.`);
  const source = raw.replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] || '';
  const count = ch => firstLine.split(ch).length - 1;
  const delimiter = [',', '\t', ';'].reduce(
    (best, ch) => (count(ch) > count(best) ? ch : best),
    ',',
  );
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const out = rows.map(r => r.map(c => c.trim())).filter(r => r.some(c => c !== ''));
  // 머리글이 있으면 그 한 줄은 세지 않는다 (header: false면 모든 줄이 거래).
  if (out.length - (header ? 1 : 0) > maxRows)
    throw new Error(`CSV는 ${maxRows.toLocaleString('en-US')}행까지 가져올 수 있습니다.`);
  return out;
}

/** '12,300', '-12,300', '₩12,300', '12,300원', '(12,300)', '12,300-' → 숫자. 빈칸·'-'는 null. */
export function parseAmount(value) {
  let text = String(value ?? '')
    .trim()
    .replace(/[₩원,\s+]/g, '');
  if (text === '' || text === '-') return null;
  let sign = 1;
  if (/^\(.*\)$/.test(text)) {
    sign = -1;
    text = text.slice(1, -1);
  }
  if (text.endsWith('-')) {
    sign = -sign;
    text = text.slice(0, -1);
  }
  if (text.startsWith('-')) {
    sign = -sign;
    text = text.slice(1);
  }
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  return sign * Math.round(Number(text));
}

/** '2026.12.08', '2026-12-08', '2026/12/08 13:45', '20261208', '2026년 12월 8일', '26.12.08' → 'YYYY-MM-DD'. */
export function parseDate(value) {
  const text = String(value ?? '').trim();
  let match = text.match(/^(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  if (!match) match = text.match(/^(\d{4})(\d{2})(\d{2})(?!\d)/);
  if (!match) {
    const short = text.match(/^(\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})(?!\d)/);
    if (short) match = [short[0], `20${short[1]}`, short[2], short[3]];
  }
  if (!match) return null;
  const date = `${match[1]}-${pad2(Number(match[2]))}-${pad2(Number(match[3]))}`;
  return isDate(date) ? date : null;
}

/**
 * parseCsv 결과를 거래 후보로 바꾼다.
 * mapping: {header=true, date, amount | withdrawal+deposit, name, merchant, memo, category,
 *           sign: 'negative_expense'(기본: 음수가 출금, 은행) | 'positive_expense'(양수가 결제, 카드)}
 *   열은 0부터 세는 번호나 머리글 이름.
 * defaults: {accountId, categoryId, tags}
 * 반환: {items: [거래 후보 (+ row, categoryName)], errors: [{row, message}]}. row는 1부터 센 줄 번호.
 */
/** 거래 한 건의 최대 금액 (서버·DB와 같은 1조 원). */
export const MAX_AMOUNT = 1e12;

export function mapCsv(rows, mapping = {}, defaults = {}) {
  const list = rows || [];
  const header = mapping.header !== false;
  const names = header && list[0] ? list[0].map(h => h.trim()) : [];
  const column = ref => {
    if (ref == null || ref === '') return -1;
    if (typeof ref === 'number') return ref;
    const index = names.indexOf(String(ref).trim());
    return index >= 0 ? index : /^\d+$/.test(String(ref)) ? Number(ref) : -1;
  };
  const cols = {};
  for (const key of [
    'date',
    'amount',
    'withdrawal',
    'deposit',
    'name',
    'merchant',
    'memo',
    'category',
  ]) {
    cols[key] = column(mapping[key]);
  }
  const cell = (row, key) => (cols[key] >= 0 ? String(row[cols[key]] ?? '').trim() : '');
  // 머리글 유무와 상관없이 거래 행은 CSV_LIMITS.rows까지 (parseCsv를 거치지 않은 행 목록도).
  const maxRows = mapping.maxRows ?? CSV_LIMITS.rows;
  if (list.length - (header ? 1 : 0) > maxRows)
    throw new Error(`CSV는 ${maxRows.toLocaleString('en-US')}행까지 가져올 수 있습니다.`);
  const items = [];
  const errors = [];
  for (let i = header ? 1 : 0; i < list.length; i += 1) {
    const row = list[i];
    const line = i + 1;
    const date = parseDate(cell(row, 'date'));
    if (!date) {
      errors.push({row: line, message: '날짜를 읽을 수 없습니다.'});
      continue;
    }
    let kind;
    let amount;
    if (cols.withdrawal >= 0 || cols.deposit >= 0) {
      const out = parseAmount(cell(row, 'withdrawal')) || 0;
      const into = parseAmount(cell(row, 'deposit')) || 0;
      if (Math.abs(out) > 0) [kind, amount] = ['expense', Math.abs(out)];
      else if (Math.abs(into) > 0) [kind, amount] = ['income', Math.abs(into)];
    } else {
      const value = parseAmount(cell(row, 'amount'));
      if (value) {
        const positiveIsExpense = mapping.sign === 'positive_expense';
        kind = value > 0 === positiveIsExpense ? 'expense' : 'income';
        amount = Math.abs(value);
      }
    }
    if (!kind) {
      errors.push({row: line, message: '금액을 읽을 수 없습니다.'});
      continue;
    }
    if (amount > MAX_AMOUNT) {
      errors.push({row: line, message: '금액은 1조 원까지 넣을 수 있습니다.'});
      continue;
    }
    const name = cell(row, 'name') || cell(row, 'merchant');
    const item = {
      date,
      kind,
      amount,
      accountId: defaults.accountId ?? null,
      toAccountId: null,
      name,
      merchant: cell(row, 'merchant'),
      categoryId: defaults.categoryId ?? null,
      tags: [...(defaults.tags || [])],
      memo: cell(row, 'memo'),
      splits: [],
      trade: null,
      excluded: false,
      locked: false,
      source: 'csv',
      row: line,
    };
    const categoryLabel = cell(row, 'category');
    if (categoryLabel) item.categoryName = categoryLabel;
    items.push(item);
  }
  return {items, errors};
}
