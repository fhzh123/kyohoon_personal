// 달력: monthly calendar view of daily income and expenses, with a selected-day ledger list.
import {dates, formatDay, formatMonth} from './state.js';
import {TX_KINDS, card, icon} from './ui.js';
import {isScheduled, sortTransactions} from './tab-transactions.js';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** Compact signed won label for a calendar cell (e.g. "+500,000", "-244,790"). */
function cellMoney(amount, sign) {
  const n = Math.round(Math.abs(Number(amount) || 0));
  if (!n) return '';
  return `${sign}${n.toLocaleString('ko-KR')}`;
}

/**
 * Pure monthly calendar model: groups transactions for `month` ("YYYY-MM") by day and totals
 * monthly income/expense/net (excluding `excluded` rows and non-cashflow transfers/trades).
 */
export function buildCalendarMonth(txs, month) {
  const start = dates.monthStart(month);
  const end = dates.monthEnd(month);
  const days = new Map();
  let income = 0;
  let expense = 0;
  for (const t of sortTransactions(txs || [])) {
    if (!t.date || t.date < start || t.date > end) continue;
    if (!days.has(t.date)) days.set(t.date, {income: 0, expense: 0, items: []});
    const bucket = days.get(t.date);
    bucket.items.push(t);
    if (t.excluded) continue;
    if (t.kind === 'income') {
      bucket.income += Number(t.amount) || 0;
      income += Number(t.amount) || 0;
    } else if (t.kind === 'expense') {
      bucket.expense += Number(t.amount) || 0;
      expense += Number(t.amount) || 0;
    }
  }
  return {
    month,
    start,
    end,
    income,
    expense,
    net: income - expense,
    days,
  };
}

function defaultSelectedDay(month, today) {
  if (today && today.startsWith(month + '-')) return today;
  return dates.monthStart(month);
}

function dayAmountCell(ctx, t) {
  if (t.kind === 'expense') return ctx.money(t.amount, {sign: 'out'});
  if (t.kind === 'income') return ctx.money(t.amount, {sign: 'in'});
  if (t.kind === 'transfer') return `<span class="lg-num is-move">${ctx.won(t.amount)}</span>`;
  return `<span class="lg-num">${ctx.won(t.amount)}</span>`;
}

function summaryStrip(ctx, model) {
  const {esc, book} = ctx;
  const budgetTotal = book?.budgets?.[model.month]?.total || 0;
  const budgetPct = budgetTotal > 0 ? Math.round((model.expense / budgetTotal) * 100) : null;
  return `<div class="lg-txcal-summary" role="region" aria-label="${esc(formatMonth(model.month))} 요약">
    <div class="lg-txcal-sum-cell">
      <span class="lg-txcal-sum-label">입금</span>
      <strong class="lg-txcal-sum-val">${ctx.money(model.income, {sign: model.income ? 'in' : ''})}</strong>
    </div>
    <div class="lg-txcal-sum-cell">
      <span class="lg-txcal-sum-label">지출${budgetPct != null ? ` <span class="lg-txcal-budget-pct">(예산 ${budgetPct}%)</span>` : ''}</span>
      <strong class="lg-txcal-sum-val">${ctx.money(model.expense, {sign: model.expense ? 'out' : ''})}</strong>
    </div>
    <div class="lg-txcal-sum-cell">
      <span class="lg-txcal-sum-label">잔액</span>
      <strong class="lg-txcal-sum-val">${ctx.money(model.net, {sign: 'auto'})}</strong>
    </div>
  </div>`;
}

function calendarGrid(ctx, model, selectedDay) {
  const {esc, today, book} = ctx;
  const [y, m] = model.month.split('-').map(Number);
  const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const totalDays = dates.daysInMonth(model.month);
  const myPayday = book?.settings?.payday || null;
  const spousePayday = book?.settings?.spousePayday || null;

  const blanks = Array.from(
    {length: firstDow},
    () => '<li class="lg-txcal-cell is-pad" aria-hidden="true"></li>',
  );
  const cells = [];
  for (let d = 1; d <= totalDays; d++) {
    const iso = `${model.month}-${String(d).padStart(2, '0')}`;
    const dow = (firstDow + d - 1) % 7;
    const bucket = model.days.get(iso);
    const isSelected = iso === selectedDay;
    const isToday = iso === today;
    const isPayday = d === myPayday || d === spousePayday;
    const cls = [
      'lg-txcal-cell',
      dow === 0 ? 'is-sun' : dow === 6 ? 'is-sat' : '',
      isSelected ? 'is-selected' : '',
      isToday ? 'is-today' : '',
      bucket?.items?.length ? 'has-tx' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const incText = bucket?.income ? cellMoney(bucket.income, '+') : '';
    const expText = bucket?.expense ? cellMoney(bucket.expense, '-') : '';
    const aria = [
      formatDay(iso),
      incText ? `입금 ${incText}원` : '',
      expText ? `지출 ${expText}원` : '',
      isPayday ? '급여일' : '',
    ]
      .filter(Boolean)
      .join(', ');
    cells.push(`<li class="${cls}">
      <button type="button" class="lg-txcal-day-btn" data-act="cal-pick-day" data-date="${iso}" aria-pressed="${isSelected}" aria-label="${esc(aria)}">
        <span class="lg-txcal-day-num">${d}${isPayday ? '<i class="lg-txcal-paydot" title="급여일" aria-hidden="true"></i>' : ''}</span>
        <span class="lg-txcal-day-sums">
          ${incText ? `<span class="lg-txcal-in">${esc(incText)}</span>` : ''}
          ${expText ? `<span class="lg-txcal-out">${esc(expText)}</span>` : ''}
        </span>
      </button>
    </li>`);
  }

  return `<section class="lg-card lg-txcal-card" aria-label="${esc(formatMonth(model.month))} 달력">
    ${summaryStrip(ctx, model)}
    <ol class="lg-txcal-head" aria-hidden="true">${WEEKDAYS.map(
      (w, i) => `<li class="${i === 0 ? 'is-sun' : i === 6 ? 'is-sat' : ''}">${w}</li>`,
    ).join('')}</ol>
    <ol class="lg-txcal-grid">${[...blanks, ...cells].join('')}</ol>
  </section>`;
}

function dayDetail(ctx, model, selectedDay) {
  const {esc} = ctx;
  const bucket = model.days.get(selectedDay) || {income: 0, expense: 0, items: []};
  const dayLabel = formatDay(selectedDay, {
    withYear: selectedDay.slice(0, 4) !== ctx.today.slice(0, 4),
  });
  const sums = [
    bucket.income ? ctx.money(bucket.income, {sign: 'in'}) : '',
    bucket.expense ? ctx.money(bucket.expense, {sign: 'out'}) : '',
  ]
    .filter(Boolean)
    .join(' ');
  const rows = bucket.items
    .map(t => {
      const title = t.name || t.merchant || TX_KINDS[t.kind];
      const cat = t.categoryId ? ctx.cat(t.categoryId) : null;
      const catLabel =
        t.kind === 'transfer' || t.kind === 'valuation' || t.kind === 'trade'
          ? TX_KINDS[t.kind]
          : (t.splits || []).length
            ? `분할 ${t.splits.length}`
            : ctx.catName(t.categoryId);
      const where =
        t.kind === 'transfer'
          ? `${ctx.accName(t.accountId)} → ${ctx.accName(t.toAccountId)}`
          : ctx.accName(t.accountId);
      const ahead = isScheduled(t, ctx.today);
      return `<li class="lg-txcal-item${t.excluded ? ' is-excluded' : ''}${ahead ? ' is-scheduled' : ''}">
        <button type="button" class="lg-txcal-item-btn" data-act="tx-edit" data-id="${esc(t.id)}">
          <span class="lg-txcal-item-dot" style="background:${esc(cat?.color || 'var(--k-graphite)')}" aria-hidden="true"></span>
          <span class="lg-txcal-item-main">
            <strong>${esc(title)}</strong>
            <span class="lg-txcal-item-meta">
              <span class="lg-txcal-item-cat">${esc(catLabel)}</span>
              <span>${esc(where)}</span>
              ${(t.tags || []).map(g => `<span class="lg-txcal-item-tag">#${esc(g)}</span>`).join('')}
              ${ahead ? '<span class="lg-txcal-item-tag">예정</span>' : ''}
            </span>
          </span>
          <span class="lg-txcal-item-amt">${dayAmountCell(ctx, t)}</span>
        </button>
      </li>`;
    })
    .join('');

  return card({
    title: `${esc(dayLabel)}`,
    id: 'lg-txcal-day-title',
    className: 'lg-txcal-detail',
    action: `<div class="lg-txcal-detail-act">${sums ? `<span class="lg-txcal-detail-sum">${sums}</span>` : ''}<button type="button" class="lg-text-btn" data-act="cal-add-tx" data-date="${esc(selectedDay)}">${icon('plus', 14)}<span>이 날 기록</span></button></div>`,
    body: rows
      ? `<ul class="lg-txcal-list">${rows}</ul>`
      : '<p class="lg-muted lg-pad">이 날에는 기록된 거래가 없습니다.</p>',
  });
}

export default {
  id: 'calendar',
  label: '달력',
  render(ctx) {
    const ui = ctx.ui.calendar;
    const month = ui.month || dates.month(ctx.today);
    if (!ui.selectedDay || !ui.selectedDay.startsWith(month + '-')) {
      ui.selectedDay = defaultSelectedDay(month, ctx.today);
    }
    const model = buildCalendarMonth(ctx.txs, month);
    const isCurMonth = month === dates.month(ctx.today);
    return `<div class="lg-txcal">
      <div class="lg-toolbar">
        <button type="button" class="lg-icon-btn" data-act="cal-month" data-delta="-1" aria-label="이전 달">${icon('left')}</button>
        <strong class="lg-txcal-month">${ctx.esc(formatMonth(month))}</strong>
        <button type="button" class="lg-icon-btn" data-act="cal-month" data-delta="1" aria-label="다음 달">${icon('right')}</button>
        ${isCurMonth ? '' : '<button type="button" class="lg-text-btn" data-act="cal-today">이번 달</button>'}
      </div>
      <div class="lg-txcal-layout">
        ${calendarGrid(ctx, model, ui.selectedDay)}
        ${dayDetail(ctx, model, ui.selectedDay)}
      </div>
    </div>`;
  },
  actions: {
    'cal-month': (ctx, el) => {
      const cur = ctx.ui.calendar.month || dates.month(ctx.today);
      const next = dates.addMonths(dates.monthStart(cur), Number(el.dataset.delta)).slice(0, 7);
      ctx.ui.calendar.month = next;
      ctx.ui.calendar.selectedDay = defaultSelectedDay(next, ctx.today);
      ctx.render();
    },
    'cal-today': ctx => {
      ctx.ui.calendar.month = dates.month(ctx.today);
      ctx.ui.calendar.selectedDay = ctx.today;
      ctx.render();
    },
    'cal-pick-day': (ctx, el) => {
      if (el.dataset.date) {
        ctx.ui.calendar.selectedDay = el.dataset.date;
        ctx.render();
      }
    },
    'cal-add-tx': (ctx, el) => {
      if (el.dataset.date) ctx.ui.transactions.lastDate = el.dataset.date;
      ctx.setTab('transactions', {focus: false});
      ctx.root.querySelector('#lg-q-amount')?.focus();
    },
  },
};
