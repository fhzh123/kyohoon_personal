// 개요: net worth and its trend, this month's cash flow, spending pace against last month, top
// categories, where this month's (or last month's) money went (Sankey), account balances, insights (dismissable) and bills due this week.
import {dates, formatDay, formatMonth} from './state.js';
import {card, stat, pct, bar, emptyState, KIND_LABELS, isLiability, icon} from './ui.js';
import {lineChart, ring, compactWon} from './charts.js';
import {flowBody, reportRange} from './tab-reports.js';

const RANGES = [
  ['1M', '1개월', -1, 'day'],
  ['3M', '3개월', -3, 'week'],
  ['1Y', '1년', -12, 'month'],
  ['5Y', '5년', -60, 'month'],
  ['ALL', '전체', null, 'month'],
];

/** Earliest day the ledger knows about: an opening date or a transaction. */
export function firstDay(book, txs, fallback) {
  let first = fallback;
  for (const a of book.accounts || [])
    if (a.openingDate && a.openingDate < first) first = a.openingDate;
  for (const t of txs) if (t.date < first) first = t.date;
  return first;
}

function netWorthCard(ctx) {
  const {esc, calc, today, book, txs} = ctx;
  const nw = calc.netWorth(today);
  const range = ctx.ui.overview.range || '1Y';
  const [, , months, step] = RANGES.find(r => r[0] === range);
  const from = months == null ? firstDay(book, txs, today) : dates.addMonths(today, months);
  const series = calc.netWorthSeries(from, today, step) || [];
  const points = series.map(p => ({
    // Month steps read as 'YY.MM', day and week steps as 'MM.DD'.
    x: (step === 'month' ? p.date.slice(2, 7) : p.date.slice(5)).replace('-', '.'),
    y: p.netWorth,
  }));
  const first = series[0]?.netWorth;
  const change = series.length > 1 ? nw?.netWorth - first : null;
  const rangeButtons = RANGES.map(
    ([id, label]) =>
      `<button type="button" class="lg-seg-btn" data-act="overview-range" data-range="${id}" aria-pressed="${id === range}">${id === 'ALL' ? label : id}<span class="sr-only"> ${label}</span></button>`,
  ).join('');
  return `<section class="lg-card lg-networth" aria-labelledby="lg-nw-title">
    <div class="lg-networth-top">
      <div>
        <h2 id="lg-nw-title" class="lg-eyebrow">순자산</h2>
        <p class="lg-hero-num">${nw ? ctx.money(nw.netWorth, {sign: nw.netWorth < 0 ? 'auto' : ''}) : '–'}</p>
        ${change == null ? '' : `<p class="lg-muted">${esc(RANGES.find(r => r[0] === range)[1])} 동안 ${ctx.money(change, {sign: 'auto'})}</p>`}
      </div>
      <div class="lg-networth-split">
        ${stat('총자산', nw ? ctx.money(nw.assets) : '–')}
        ${stat('총부채', nw ? ctx.money(nw.liabilities) : '–', '갚을 돈')}
      </div>
    </div>
    <div class="lg-seg" role="group" aria-label="추이 기간">${rangeButtons}</div>
    ${lineChart(esc, [{label: '순자산', points}], {
      width: 640,
      height: 240,
      ariaLabel: `순자산 추이, ${from}부터 ${today}까지. 현재 ${compactWon(nw?.netWorth || 0)}원`,
    })}
  </section>`;
}

function monthCard(ctx) {
  const {calc, today, esc} = ctx;
  const month = dates.month(today);
  const cf = calc.cashflow(dates.monthStart(month), today);
  if (!cf) return card({title: '이번 달', body: '<p class="lg-muted">계산하지 못했습니다.</p>'});
  const rate = cf.savingsRate;
  return card({
    title: `${esc(formatMonth(month))} 현금흐름`,
    id: 'lg-month-title',
    body: `<div class="lg-month">
      ${ring(esc, rate == null ? null : rate / 100, {label: `저축률 ${pct(rate)}`, center: pct(rate)})}
      <dl class="lg-dl">
        <div><dt>수입</dt><dd>${ctx.money(cf.income, {sign: 'in'})}</dd></div>
        <div><dt>지출</dt><dd>${ctx.money(cf.expense, {sign: 'out'})}</dd></div>
        <div><dt>순수입</dt><dd>${ctx.money(cf.net, {sign: 'auto'})}</dd></div>
        <div><dt>저축률</dt><dd class="lg-num">${pct(rate)}</dd></div>
      </dl>
    </div>`,
  });
}

function paceCard(ctx) {
  const {calc, today, esc} = ctx;
  const month = dates.month(today);
  const data = calc.dailyCumulativeSpend(month);
  if (!data) return '';
  const todayNum = Number(today.slice(8));
  const days = dates.daysInMonth(month);
  const byDay = list => new Map((list || []).map(p => [p.day, p.amount]));
  const cur = byDay(data.current);
  const prev = byDay(data.previous);
  const xs = Array.from({length: days}, (_, i) => i + 1);
  const nowSpent = cur.get(todayNum) ?? [...cur.values()].pop() ?? 0;
  const prevSame = prev.get(todayNum) ?? null;
  const diff = prevSame == null ? null : nowSpent - prevSame;
  return card({
    title: '일별 누적 소비',
    id: 'lg-pace-title',
    body: `${lineChart(
      esc,
      [
        {
          label: '이번 달',
          points: xs.map(d => ({x: d + '일', y: d <= todayNum ? (cur.get(d) ?? NaN) : NaN})),
        },
        {
          label: '지난달',
          dashed: true,
          points: xs.map(d => ({x: d + '일', y: prev.get(d) ?? NaN})),
        },
      ],
      {
        area: false,
        height: 180,
        ariaLabel: `이번 달 ${todayNum}일까지 누적 소비 ${compactWon(nowSpent)}원, 지난달 같은 날 ${compactWon(prevSame || 0)}원`,
      },
    )}${diff == null ? '' : `<p class="lg-muted">지난달 같은 날보다 ${ctx.money(Math.abs(diff))} ${diff > 0 ? '더 썼습니다' : '덜 썼습니다'}.</p>`}`,
  });
}

function topCategories(ctx) {
  const {calc, today} = ctx;
  const month = dates.month(today);
  const cf = calc.cashflow(dates.monthStart(month), today);
  const rows = [...(cf?.byCategory || [])]
    .filter(r => r.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 6);
  const max = rows[0]?.amount || 1;
  return card({
    title: '이번 달 카테고리 상위',
    id: 'lg-top-title',
    action:
      '<button type="button" class="lg-text-btn" data-act="goto" data-tab="reports">리포트</button>',
    body: rows.length
      ? `<ol class="lg-rank">${rows
          .map(
            r =>
              `<li><span class="lg-rank-name"><i class="lg-swatch" style="background:${ctx.esc(ctx.cat(r.categoryId)?.color || 'var(--k-graphite)')}"></i>${ctx.esc(ctx.catName(r.categoryId))}</span>${ctx.money(r.amount)}${bar(r.amount / max, 'ok')}</li>`,
          )
          .join('')}</ol>`
      : '<p class="lg-muted">이번 달 지출이 아직 없습니다.</p>',
  });
}

function flowCard(ctx) {
  const {esc, today} = ctx;
  const options = [
    ['month', '이번 달'],
    ['last-month', '지난달'],
    ['3m', '3개월'],
  ];
  const which = options.some(([id]) => id === ctx.ui.overview.flow)
    ? ctx.ui.overview.flow
    : 'month';
  const range = reportRange(which, today);
  const seg = options
    .map(
      ([id, label]) =>
        `<button type="button" class="lg-seg-btn" data-act="overview-flow" data-flow="${id}" aria-pressed="${id === which}">${label}</button>`,
    )
    .join('');
  return card({
    title: `돈의 흐름 <span class="lg-muted lg-small">${esc(range.label)}</span>`,
    id: 'lg-flow-title',
    action: `<div class="lg-sankey-foot"><div class="lg-seg" role="group" aria-label="돈의 흐름 기간">${seg}</div><button type="button" class="lg-text-btn" data-act="goto" data-tab="reports">리포트에서 기간 바꾸기</button></div>`,
    body: flowBody(ctx, range),
  });
}

function accountsCard(ctx) {
  const {book, calc, today, esc} = ctx;
  const balances = calc.accountBalances(today) || {};
  const live = (book.accounts || []).filter(a => !a.archived);
  if (!live.length)
    return card({
      title: '계좌별 잔액',
      body: emptyState(esc, {
        title: '아직 계좌가 없습니다',
        body: '자산 탭에서 통장·카드·대출을 먼저 추가해 주세요.',
        action:
          '<button type="button" class="btn btn--primary" data-act="goto" data-tab="accounts">계좌 추가하기</button>',
      }),
    });
  return card({
    title: '계좌별 잔액',
    id: 'lg-acc-title',
    action:
      '<button type="button" class="lg-text-btn" data-act="goto" data-tab="accounts">자산</button>',
    body: `<ul class="lg-rows">${live
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .map(
        a =>
          `<li><span><strong>${esc(a.name)}</strong><span class="lg-muted"> · ${esc(KIND_LABELS[a.kind] || a.kind)}</span></span>${isLiability(a.kind) ? `<span><span class="lg-tag">부채</span> ${ctx.money(balances[a.id] || 0)}</span>` : ctx.money(balances[a.id] || 0, {sign: (balances[a.id] || 0) < 0 ? 'auto' : ''})}</li>`,
      )
      .join('')}</ul>`,
  });
}

const SEVERITY = {info: '참고', warn: '주의', alert: '경고'};
function insightsCard(ctx) {
  const {calc, today, esc, book} = ctx;
  const hidden = new Set(book.dismissedInsights || []);
  const all = (calc.insights(today) || []).filter(i => !hidden.has(i.key));
  if (!all.length) return '';
  const rank = {alert: 0, warn: 1, info: 2};
  all.sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3));
  const list = ctx.ui.overview.allInsights ? all : all.slice(0, 4);
  return card({
    title: '인사이트',
    id: 'lg-ins-title',
    className: 'lg-insights',
    body: `<ul class="lg-insight-list">${list
      .map(
        i =>
          `<li class="lg-insight is-${esc(i.severity)}"><div><span class="lg-badge is-${esc(i.severity)}">${esc(SEVERITY[i.severity] || '참고')}</span><strong>${esc(i.title)}</strong><p>${esc(i.body)}</p>${i.link ? `<button type="button" class="lg-text-btn" data-act="goto" data-tab="${esc(String(i.link).replace(/^#/, ''))}">자세히</button>` : ''}</div><button type="button" class="lg-icon-btn" data-act="insight-dismiss" data-key="${esc(i.key)}" aria-label="${esc(i.title)} 인사이트 숨기기">${icon('close')}</button></li>`,
      )
      .join(
        '',
      )}</ul>${all.length > 4 ? `<button type="button" class="lg-text-btn" data-act="insights-more" aria-expanded="${Boolean(ctx.ui.overview.allInsights)}">${ctx.ui.overview.allInsights ? '접기' : `인사이트 ${all.length - 4}개 더 보기`}</button>` : ''}`,
  });
}

function weekBills(ctx) {
  const {calc, today, esc} = ctx;
  const sched = calc.billSchedule(today, dates.addDays(today, 6), today);
  const items = (sched?.items || []).filter(i => i.status !== 'paid' && i.status !== 'skipped');
  return card({
    title: '이번 주 납부 예정',
    id: 'lg-week-title',
    action:
      '<button type="button" class="lg-text-btn" data-act="goto" data-tab="bills">청구서</button>',
    body: items.length
      ? `<ul class="lg-rows">${items
          .map(
            i =>
              `<li><span><strong>${esc(i.name)}</strong><span class="lg-muted"> · ${esc(formatDay(i.date))}${i.autopay ? ' · 자동이체' : ''}</span>${i.status === 'overdue' ? ' <span class="lg-badge is-alert">연체</span>' : ''}</span>${ctx.money(i.amount, {sign: 'out'})}</li>`,
          )
          .join('')}</ul>`
      : '<p class="lg-muted">이번 주에 낼 청구서가 없습니다.</p>',
  });
}

export default {
  id: 'overview',
  label: '개요',
  render(ctx) {
    return `<div class="lg-overview">
      <div class="lg-overview-top">${netWorthCard(ctx)}${flowCard(ctx)}</div>
      <div class="lg-grid-2">${monthCard(ctx)}${paceCard(ctx)}</div>
      ${insightsCard(ctx)}
      <div class="lg-grid-3">${topCategories(ctx)}${accountsCard(ctx)}${weekBills(ctx)}</div>
    </div>`;
  },
  actions: {
    'overview-range': (ctx, el) => {
      ctx.ui.overview.range = el.dataset.range;
      ctx.render();
    },
    'overview-flow': (ctx, el) => {
      ctx.ui.overview.flow = el.dataset.flow;
      ctx.render();
    },
    'insights-more': ctx => {
      ctx.ui.overview.allInsights = !ctx.ui.overview.allInsights;
      ctx.render();
    },
    goto: (ctx, el) => ctx.setTab(el.dataset.tab, {focus: true}),
    'insight-dismiss': (ctx, el) =>
      ctx.saveBook(
        book => {
          book.dismissedInsights = [
            ...new Set([...(book.dismissedInsights || []), el.dataset.key]),
          ];
        },
        {message: '인사이트를 숨겼습니다. 설정에서 다시 보이게 할 수 있습니다.'},
      ),
  },
};
