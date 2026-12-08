// What the ledger AI sees: totals only, built on the server from ledger-core (SPEC 8장 6번).
// Category names are the only labels sent. Transaction names, memos, merchants, account names and
// bill or goal names never leave the server.
import {
  cashflow,
  budgetStatus,
  billSchedule,
  billYearlyCost,
  goalProgress,
  netWorth,
  spendingVsNormal,
  insights,
  addMonths,
  dateInMonth,
  monthOf,
} from '../../public/ledger/ledger-core.js';

export const HISTORY_LIMIT = 10;
export const MESSAGE_LIMIT = 2000;

const monthRange = month => [`${month}-01`, dateInMonth(month, 31)];

/** Totals for the AI. `month` is the month in focus (default: the month of `today`). */
export function ledgerSummary(book, txs, today, month = monthOf(today)) {
  const names = new Map((book.categories || []).map(c => [c.id, c.name]));
  const label = id => names.get(id) || '미분류';
  const end = month === monthOf(today) ? today : dateInMonth(month, 31);
  const [from] = monthRange(month);
  const flow = cashflow(book, txs, from, end);
  const recent = [];
  for (let i = 5; i >= 0; i -= 1) {
    const m = addMonths(month, -i);
    const [a, b] = monthRange(m);
    const f = cashflow(book, txs, a, b > today ? today : b);
    recent.push({month: m, income: f.income, expense: f.expense, savingsRate: f.savingsRate});
  }
  const budget = budgetStatus(book, txs, month, today);
  const [billFrom, billTo] = monthRange(month);
  const bills = billSchedule(book, billFrom, billTo, today);
  const activeBills = (book.bills || []).filter(
    b => !b.paused && (!b.endDate || b.endDate >= today),
  );
  const subscriptions = activeBills.filter(b => b.kind === 'subscription');
  const worth = netWorth(book, txs, end, {reportsOnly: true});
  return {
    today,
    month,
    monthIncomplete: month === monthOf(today),
    cashflow: {
      income: flow.income,
      expense: flow.expense,
      net: flow.net,
      savingsRate: flow.savingsRate,
      topCategories: flow.byCategory
        .slice(0, 10)
        .map(c => ({category: label(c.categoryId), amount: c.amount})),
      incomeCategories: flow.incomeByCategory
        .slice(0, 5)
        .map(c => ({category: label(c.categoryId), amount: c.amount})),
    },
    recentMonths: recent,
    budget: {
      total: budget.total,
      spent: budget.spent,
      remaining: budget.remaining,
      dailyAllowance: budget.dailyAllowance,
      lines: budget.lines.map(l => ({
        category: label(l.categoryId),
        budget: l.budget,
        carried: l.carried,
        spent: l.spent,
        remaining: l.remaining,
        pct: l.pct,
        status: l.status,
      })),
    },
    bills: {
      count: activeBills.length,
      monthTotal: bills.total,
      unpaid: bills.unpaid,
      overdue: bills.overdue,
      subscriptions: subscriptions.length,
      subscriptionsYearly: subscriptions.reduce((sum, b) => sum + billYearlyCost(b), 0),
    },
    goals: (book.goals || [])
      .filter(g => g.status === 'active' || g.status === 'paused')
      .map((g, i) => {
        const p = goalProgress(g, book, txs, today);
        return {
          goal: `목표 ${i + 1}`,
          pct: p.pct,
          status: p.status,
          monthlyNeeded: p.monthlyNeeded,
        };
      }),
    netWorth: {assets: worth.assets, liabilities: worth.liabilities, netWorth: worth.netWorth},
    spendingVsNormal: spendingVsNormal(book, txs, end)
      .slice(0, 6)
      .map(r => ({
        category: label(r.categoryId),
        current: r.current,
        normal: r.normal,
        changePct: r.changePct,
      })),
    insights: insights(book, txs, today).map(i => ({type: i.type, severity: i.severity})),
  };
}

const SYSTEM_ASSISTANT = [
  '당신은 한 사람의 개인 가계부를 함께 보는 재무 도우미입니다.',
  '아래 JSON은 서버가 만든 집계뿐입니다. 금액은 원 단위 정수, 비율은 퍼센트입니다.',
  '집계에 없는 개별 거래·가맹점·계좌는 알 수 없다고 말하고 추측하지 마세요.',
  '투자·대출 상품을 추천하지 말고, 숫자는 집계에서 그대로 인용하세요.',
  '한국어로 짧고 분명하게, 필요하면 마크다운 목록과 표를 써서 답하세요.',
].join('\n');

const SYSTEM_REPORT = [
  '당신은 한 사람의 월간 소비 리포트를 쓰는 재무 도우미입니다.',
  '아래 JSON은 서버가 만든 집계뿐입니다. 금액은 원 단위 정수, 비율은 퍼센트입니다.',
  '마크다운으로 쓰세요: ## 요약(3줄), ## 수입과 지출, ## 카테고리, ## 예산, ## 청구서·구독, ## 다음 달 제안.',
  '집계에 없는 내용은 지어내지 말고, 금액은 ₩1,234 형식으로 쓰세요. 투자 상품은 추천하지 마세요.',
].join('\n');

const clip = (value, max = MESSAGE_LIMIT) => String(value ?? '').slice(0, max);

/** {system, user} for providers.generate. History keeps the last 10 turns, 2,000 characters each. */
export function assistantPrompt(summary, question, history = []) {
  const turns = (Array.isArray(history) ? history : [])
    .filter(h => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
    .slice(-HISTORY_LIMIT)
    .map(h => `${h.role === 'user' ? '사용자' : '도우미'}: ${clip(h.text)}`);
  return {
    system: SYSTEM_ASSISTANT,
    user: [
      '## 가계부 집계',
      '```json',
      JSON.stringify(summary),
      '```',
      ...(turns.length ? ['## 이전 대화', ...turns] : []),
      '## 질문',
      clip(question),
    ].join('\n'),
  };
}

export function reportPrompt(summary) {
  return {
    system: SYSTEM_REPORT,
    user: [
      `## ${summary.month} 가계부 집계${summary.monthIncomplete ? ' (진행 중인 달)' : ''}`,
      '```json',
      JSON.stringify(summary),
      '```',
      '위 집계로 월간 소비 리포트를 써 주세요.',
    ].join('\n'),
  };
}
