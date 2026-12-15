// 리포트: a period, its income, spending, net and savings rate, where the money went (Sankey),
// category trends by month, spending against the usual, the largest expenses, print and CSV.
import {dates, formatDay, formatMonth, isDate} from './state.js';
import {card, emptyState, icon, pct, stat} from './ui.js';
import {sankey, compactWon} from './charts.js';

/** Preset -> {from, to, label}. */
export function reportRange(preset, today, custom = {}) {
  const month = dates.month(today);
  switch (preset) {
    case 'last-month': {
      const m = dates.shiftMonth(month, -1);
      return {from: dates.monthStart(m), to: dates.monthEnd(m), label: formatMonth(m)};
    }
    case '3m':
      return {from: dates.monthStart(dates.shiftMonth(month, -2)), to: today, label: '최근 3개월'};
    case '6m':
      return {from: dates.monthStart(dates.shiftMonth(month, -5)), to: today, label: '최근 6개월'};
    case 'year':
      return {from: today.slice(0, 4) + '-01-01', to: today, label: today.slice(0, 4) + '년'};
    case 'custom':
      if (isDate(custom.from) && isDate(custom.to) && custom.from <= custom.to)
        return {from: custom.from, to: custom.to, label: `${custom.from} ~ ${custom.to}`};
      return reportRange('month', today);
    default:
      return {from: dates.monthStart(month), to: today, label: formatMonth(month)};
  }
}
const PRESETS = [
  ['month', '이번 달'],
  ['last-month', '지난달'],
  ['3m', '3개월'],
  ['6m', '6개월'],
  ['year', '올해'],
  ['custom', '직접 고르기'],
];

/** Convert a clicked Sankey node id ('in:...' | 'out:...') and period into a transactions filter. */
export function sankeyNodeFilter(nodeId, range = {}) {
  const id = String(nodeId || '');
  const match = id.match(/^(in|out):(.+)$/);
  if (!match) return null;
  const [, dir, key] = match;
  const filter = {kind: dir === 'in' ? 'income' : 'expense'};
  if (range.from) filter.from = range.from;
  if (range.to) filter.to = range.to;
  if (key === 'none') filter.uncategorized = true;
  else if (key !== 'rest') filter.categoryId = key;
  return filter;
}

/**
 * The money-flow (Sankey) card body for a period, shared with 개요. With nothing recorded it says
 * what to enter and where; with spending but no income it says why the left side reads
 * '모아둔 돈에서'.
 */
export function flowBody(ctx, range) {
  const {esc, calc} = ctx;
  const flow = calc.sankey(range.from, range.to, {pinTargets: ['cat-finance']});
  if (!flow?.links?.some(l => l.value > 0))
    return emptyState(esc, {
      title: '이 기간에 기록된 수입과 지출이 없습니다',
      body: '거래 탭의 빠른 입력에서 월급 같은 들어온 돈은 "수입", 쓴 돈은 "지출"로 카테고리와 함께 기록하면 여기에 돈의 흐름이 그려집니다. 내 계좌끼리 옮긴 돈(이체)은 지출로 세지 않습니다.',
      action:
        '<button type="button" class="btn btn--primary" data-act="goto" data-tab="transactions">거래 기록하러 가기</button>',
    });
  const short = flow.expense - flow.income;
  const note = !flow.income
    ? `<p class="lg-sankey-note lg-muted">이 기간에는 기록된 수입이 아직 없어서, 쓴 돈 전부를 "모아둔 돈에서" 나간 것으로 그렸습니다. 월급 등을 거래 탭에서 "수입"으로 기록하면 왼쪽에 수입 줄기가 생기고 남은 돈은 "저축·남은 돈"으로 표시됩니다.</p>`
    : short > 0
      ? `<p class="lg-sankey-note lg-muted">수입보다 ${esc(ctx.won(short))} 더 써서, 모자란 만큼을 "모아둔 돈에서"로 표시했습니다.</p>`
      : '';
  const opts = {
    ariaLabel: `${range.label} 수입이 지출 카테고리와 저축으로 나뉜 흐름`,
    format: v => compactWon(v),
    drill: {from: range.from, to: range.to},
  };
  // Wide screens get the labelled drawing; narrow ones a smaller drawing with a list under it.
  return `<div class="lg-sankey-wide">${sankey(esc, flow, opts)}</div><div class="lg-sankey-compact">${sankey(esc, flow, {...opts, width: 400, height: 240, labels: false})}</div>${note}`;
}

function trend(ctx, to) {
  const {esc, calc} = ctx;
  const months = Array.from({length: 6}, (_, i) => dates.shiftMonth(dates.month(to), i - 5));
  const per = months.map(m =>
    calc.cashflow(dates.monthStart(m), dates.monthEnd(m) < to ? dates.monthEnd(m) : to),
  );
  const totals = new Map();
  for (const cf of per)
    for (const r of cf?.byCategory || [])
      totals.set(r.categoryId, (totals.get(r.categoryId) || 0) + r.amount);
  const top = [...totals]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([id]) => id);
  if (!top.length) return '<p class="lg-muted">지출 기록이 없습니다.</p>';
  const max = Math.max(
    1,
    ...per.flatMap(cf =>
      (cf?.byCategory || []).filter(r => top.includes(r.categoryId)).map(r => r.amount),
    ),
  );
  const cell = (cf, id) => {
    const v = cf?.byCategory?.find(r => r.categoryId === id)?.amount || 0;
    return `<td class="is-num"><span class="lg-spark" style="--h:${Math.max(2, (v / max) * 100).toFixed(0)}%" aria-hidden="true"></span><span>${v ? compactWon(v) : '–'}</span></td>`;
  };
  return `<div class="lg-table-wrap"><table class="lg-table lg-trend"><caption class="sr-only">카테고리별 월 지출 (최근 6개월)</caption><thead><tr><th scope="col">카테고리</th>${months.map(m => `<th scope="col" class="is-num">${Number(m.slice(5))}월</th>`).join('')}</tr></thead><tbody>${top.map(id => `<tr><th scope="row">${esc(ctx.catName(id))}</th>${per.map(cf => cell(cf, id)).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function vsNormal(ctx) {
  const {esc, calc, today} = ctx;
  const rows = (calc.spendingVsNormal(today, 12) || [])
    .filter(r => r.current || r.normal)
    .slice(0, 10);
  if (!rows.length) return '<p class="lg-muted">비교할 지난 기록이 아직 부족합니다.</p>';
  return `<p class="lg-small lg-muted">이번 달 ${Number(today.slice(8))}일까지의 지출을 지난 12개월의 같은 기간 평균과 비교합니다.</p><ul class="lg-rows">${rows
    .map(r => {
      const up = r.changePct > 0;
      const word =
        r.changePct == null
          ? '새로 생김'
          : Math.abs(r.changePct) < 5
            ? '평소와 비슷'
            : `${up ? '▲' : '▼'} ${pct(Math.abs(r.changePct), 0)} ${up ? '더 씀' : '덜 씀'}`;
      return `<li><span><strong>${esc(ctx.catName(r.categoryId))}</strong><span class="lg-muted"> · 평소 ${ctx.won(r.normal)}</span></span><span>${ctx.money(r.current)} <span class="lg-chip ${r.changePct > 20 ? 'is-warn' : 'is-plain'}">${word}</span></span></li>`;
    })
    .join('')}</ul>`;
}

export default {
  id: 'reports',
  label: '리포트',
  render(ctx) {
    const {esc, calc, today, txs} = ctx;
    const ui = ctx.ui.reports;
    const preset = ui.preset || 'month';
    const range = reportRange(preset, today, ui.custom);
    const cf = calc.cashflow(range.from, range.to);
    const excludedAccounts = new Set(
      (ctx.book.accounts || []).filter(a => a.excludeFromReports).map(a => a.id),
    );
    const biggest = txs
      .filter(
        t =>
          t.kind === 'expense' &&
          !t.excluded &&
          !excludedAccounts.has(t.accountId) &&
          t.date >= range.from &&
          t.date <= range.to,
      )
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 10);
    const presets = `<div class="lg-seg" role="group" aria-label="기간">${PRESETS.map(([id, label]) => `<button type="button" class="lg-seg-btn" data-act="report-preset" data-preset="${id}" aria-pressed="${id === preset}">${label}</button>`).join('')}</div>`;
    const custom =
      preset === 'custom'
        ? `<form class="lg-inline-form" data-form="report-custom"><label for="lg-r-from">시작</label><input id="lg-r-from" name="from" type="date" value="${esc(ui.custom?.from || range.from)}"><label for="lg-r-to">끝</label><input id="lg-r-to" name="to" type="date" value="${esc(ui.custom?.to || range.to)}"><button type="submit" class="btn btn--secondary">보기</button></form>`
        : '';
    const head = `<div class="lg-toolbar lg-no-print">${presets}${custom}<span class="lg-spacer"></span><button type="button" class="btn btn--secondary" data-act="report-print">${icon('print')}<span>인쇄</span></button><a class="btn btn--secondary" href="/api/ledger/export.csv" download data-act-follow="1">${icon('download')}<span>CSV 내보내기</span></a></div>`;
    const stats = cf
      ? `<section class="lg-card lg-stat-row" aria-label="${esc(range.label)} 요약">${stat('수입', ctx.money(cf.income, {sign: 'in'}))}${stat('지출', ctx.money(cf.expense, {sign: 'out'}), '환불 차감, 이체 제외')}${stat('순수입', ctx.money(cf.net, {sign: 'auto'}))}${stat('저축률', `<span class="lg-num">${pct(cf.savingsRate)}</span>`)}</section>`
      : '';
    return `<div class="lg-reports"><h2 class="lg-print-title">${esc(range.label)} 리포트 <span class="lg-muted">${esc(formatDay(range.from, {withYear: true, weekday: false}))} ~ ${esc(formatDay(range.to, {withYear: true, weekday: false}))}</span></h2>${head}${stats}
      ${card({title: '돈의 흐름', id: 'lg-sankey-title', body: flowBody(ctx, range)})}
      <div class="lg-grid-2">${card({title: '카테고리 추세', id: 'lg-trend-title', body: trend(ctx, range.to)})}${card({title: '평소 대비 소비', id: 'lg-normal-title', body: vsNormal(ctx)})}</div>
      ${card({
        title: '가장 큰 지출',
        id: 'lg-big-title',
        body: biggest.length
          ? `<ol class="lg-rows lg-ranked">${biggest.map(t => `<li><span><strong>${esc(t.name || t.merchant || '이름 없음')}</strong><span class="lg-muted"> · ${esc(formatDay(t.date))} · ${esc(ctx.catName(t.categoryId))}</span></span>${ctx.money(t.amount, {sign: 'out'})}</li>`).join('')}</ol>`
          : '<p class="lg-muted">이 기간에는 지출이 없습니다.</p>',
      })}</div>`;
  },
  actions: {
    'flow-drill': (ctx, el) => {
      const filter = sankeyNodeFilter(el.dataset.node, {
        from: el.dataset.from,
        to: el.dataset.to,
      });
      if (!filter) return;
      ctx.ui.transactions.filter = filter;
      ctx.ui.transactions.filtersOpen = true;
      ctx.ui.transactions.page = 1;
      ctx.setTab('transactions', {focus: true});
    },
    'report-preset': (ctx, el) => {
      ctx.ui.reports.preset = el.dataset.preset;
      ctx.render();
    },
    'report-custom': (ctx, form) => {
      const from = form.elements.from.value;
      const to = form.elements.to.value;
      if (!isDate(from) || !isDate(to) || from > to)
        return ctx.toast('시작일과 끝 날짜를 올바르게 골라 주세요.', {error: true});
      ctx.ui.reports.custom = {from, to};
      ctx.render();
    },
    'report-print': ctx => ctx.root.ownerDocument.defaultView?.print?.(),
  },
};
