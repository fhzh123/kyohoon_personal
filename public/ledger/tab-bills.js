// 청구서·구독: this month's total, unpaid and overdue, a payment calendar, the month's occurrences
// (paid / skipped / undo), every bill with its yearly cost, recurring transactions found by the
// core that can become bills, and how much is free until payday (paycheck planner).
import {dates, evalAmount, formatDay, formatMonth, isDate} from './state.js';
import {accountOptions, categoryOptions, card, emptyState, icon, option, stat, uuid} from './ui.js';

const CADENCE = {monthly: '매월', yearly: '매년', weekly: '매주', every_n_days: 'N일마다'};
const KINDS = {bill: '청구서', subscription: '구독', installment: '할부'};
const STATUS = {
  paid: '납부 완료',
  skipped: '건너뜀',
  partial: '일부 납부',
  due: '예정',
  overdue: '연체',
};
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

// Status in a symbol as well as colour: paid ✓, skipped –, overdue !.
const CAL_MARK = {paid: '✓ ', skipped: '– ', overdue: '! '};
/**
 * A bill's management address as a link target, or '' when it is not plain http(s). A restored
 * backup can hold any string, and escaping alone does not stop a javascript: address.
 */
export function safeUrl(value) {
  const text = String(value || '').trim();
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(text)) return '';
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

export function cadenceText(bill) {
  const n = bill.interval > 1 ? bill.interval : 1;
  if (bill.cadence === 'monthly')
    return `${n > 1 ? n + '개월마다' : '매월'} ${bill.day || Number(bill.startDate?.slice(8))}일`;
  if (bill.cadence === 'yearly')
    return `${n > 1 ? n + '년마다' : '매년'} ${Number(bill.startDate?.slice(5, 7))}월 ${Number(bill.startDate?.slice(8))}일`;
  if (bill.cadence === 'weekly')
    return `${n > 1 ? n + '주마다' : '매주'} ${WEEK[bill.day ?? 0]}요일`;
  return `${n}일마다`;
}

/** Bill form -> {bill} or {error}. */
export function validateBillForm(v, existing = null) {
  const name = String(v.name || '').trim();
  if (!name) return {error: '이름을 적어 주세요.'};
  if (name.length > 80) return {error: '이름은 80자까지 적을 수 있습니다.'};
  if (!KINDS[v.kind]) return {error: '종류를 골라 주세요.'};
  if (!CADENCE[v.cadence]) return {error: '주기를 골라 주세요.'};
  const amount = evalAmount(v.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e12)
    return {error: '금액을 0보다 큰 숫자로 적어 주세요.'};
  const optional = x => (x === '' || x == null ? null : evalAmount(x));
  const amountMin = optional(v.amountMin);
  const amountMax = optional(v.amountMax);
  if ([amountMin, amountMax].some(x => x != null && (!Number.isFinite(x) || x < 0)))
    return {error: '변동 요금 범위를 숫자로 적어 주세요.'};
  if (amountMin != null && amountMax != null && amountMin > amountMax)
    return {error: '변동 요금의 최소가 최대보다 큽니다.'};
  if (!isDate(v.startDate)) return {error: '시작일을 실제 날짜로 적어 주세요.'};
  if (v.endDate && !isDate(v.endDate)) return {error: '종료일을 실제 날짜로 적어 주세요.'};
  if (v.endDate && v.endDate < v.startDate) return {error: '종료일이 시작일보다 앞섭니다.'};
  if (v.trialEnd && !isDate(v.trialEnd))
    return {error: '무료 체험 종료일을 실제 날짜로 적어 주세요.'};
  const interval = Number(v.interval || 1);
  if (!Number.isInteger(interval) || interval < 1 || interval > 366)
    return {error: '간격은 1 이상의 정수로 적어 주세요.'};
  let day = v.day === '' || v.day == null ? null : Number(v.day);
  if (v.cadence === 'monthly' && (day == null || !Number.isInteger(day) || day < 1 || day > 31))
    return {error: '매월 납부일을 1~31 사이로 적어 주세요.'};
  if (v.cadence === 'weekly' && (day == null || !Number.isInteger(day) || day < 0 || day > 6))
    return {error: '요일을 골라 주세요.'};
  if (v.cadence === 'yearly' || v.cadence === 'every_n_days') day = null;
  let installmentsTotal = null;
  if (v.kind === 'installment') {
    installmentsTotal = Number(v.installmentsTotal);
    if (!Number.isInteger(installmentsTotal) || installmentsTotal < 1 || installmentsTotal > 600)
      return {error: '할부 회차를 1~600 사이로 적어 주세요.'};
  }
  let url = String(v.url || '').trim();
  if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
  if (url && !/^https?:\/\/[^\s"'<>]+$/i.test(url))
    return {error: '주소 모양이 올바르지 않습니다.'};
  return {
    bill: {
      payments: {},
      paused: false,
      ...(existing || {}),
      id: existing?.id || uuid(),
      name,
      kind: v.kind,
      amount,
      amountMin,
      amountMax,
      accountId: v.accountId || null,
      categoryId: v.categoryId || null,
      cadence: v.cadence,
      interval,
      day,
      startDate: v.startDate,
      endDate: v.endDate || null,
      trialEnd: v.trialEnd || null,
      installmentsTotal,
      autopay: Boolean(v.autopay),
      url,
      memo: String(v.memo || '')
        .trim()
        .slice(0, 500),
    },
  };
}

function billForm(ctx, b = {}) {
  const {esc, book, today} = ctx;
  const cadence = b.cadence || 'monthly';
  return `<div class="lg-form-grid lg-form-grid-3">
    <div class="lg-field"><label for="lg-bi-name">이름</label><input id="lg-bi-name" name="name" maxlength="80" value="${esc(b.name || '')}" required></div>
    <div class="lg-field"><label for="lg-bi-kind">종류</label><select id="lg-bi-kind" name="kind">${Object.entries(
      KINDS,
    )
      .map(([k, l]) => option(esc, k, l, (b.kind || 'bill') === k))
      .join('')}</select></div>
    <div class="lg-field"><label for="lg-bi-amount">금액</label><input id="lg-bi-amount" name="amount" inputmode="decimal" value="${esc(b.amount ?? '')}" required></div>
    <div class="lg-field"><label for="lg-bi-cad">주기</label><select id="lg-bi-cad" name="cadence">${Object.entries(
      CADENCE,
    )
      .map(([k, l]) => option(esc, k, l, cadence === k))
      .join('')}</select></div>
    <div class="lg-field"><label for="lg-bi-int">간격</label><input id="lg-bi-int" name="interval" type="number" min="1" value="${esc(b.interval || 1)}"></div>
    <div class="lg-field"><label for="lg-bi-day">납부일 (매월: 1~31, 매주: 0=일~6=토)</label><input id="lg-bi-day" name="day" type="number" min="0" max="31" value="${esc(b.day ?? Number(today.slice(8)))}"></div>
    <div class="lg-field"><label for="lg-bi-start">시작일</label><input id="lg-bi-start" name="startDate" type="date" value="${esc(b.startDate || today)}"></div>
    <div class="lg-field"><label for="lg-bi-end">종료일 (선택)</label><input id="lg-bi-end" name="endDate" type="date" value="${esc(b.endDate || '')}"></div>
    <div class="lg-field"><label for="lg-bi-trial">무료 체험 종료 (선택)</label><input id="lg-bi-trial" name="trialEnd" type="date" value="${esc(b.trialEnd || '')}"></div>
    <div class="lg-field"><label for="lg-bi-acc">내는 계좌</label><select id="lg-bi-acc" name="accountId"><option value="">정하지 않음</option>${accountOptions(esc, book, b.accountId || '')}</select></div>
    <div class="lg-field"><label for="lg-bi-cat">카테고리</label><select id="lg-bi-cat" name="categoryId"><option value="">미분류</option>${categoryOptions(esc, book, b.categoryId || '', {kind: 'expense'})}</select></div>
    <div class="lg-field"><label for="lg-bi-inst">할부 회차 (할부만)</label><input id="lg-bi-inst" name="installmentsTotal" type="number" min="1" value="${esc(b.installmentsTotal ?? '')}"></div>
    <div class="lg-field"><label for="lg-bi-min">변동 요금 최소 (선택)</label><input id="lg-bi-min" name="amountMin" inputmode="decimal" value="${esc(b.amountMin ?? '')}"></div>
    <div class="lg-field"><label for="lg-bi-max">변동 요금 최대 (선택)</label><input id="lg-bi-max" name="amountMax" inputmode="decimal" value="${esc(b.amountMax ?? '')}"></div>
    <div class="lg-field"><label for="lg-bi-url">관리 주소 (선택)</label><input id="lg-bi-url" name="url" maxlength="300" value="${esc(b.url || '')}"></div>
    <div class="lg-field lg-span-2"><label for="lg-bi-memo">메모</label><input id="lg-bi-memo" name="memo" maxlength="500" value="${esc(b.memo || '')}"></div>
    <label class="lg-check"><input type="checkbox" name="autopay"${b.autopay ? ' checked' : ''}><span>자동이체 (지난 회차는 낸 것으로 봄)</span></label>
  </div>`;
}

function calendar(ctx, month, items) {
  const {esc, today} = ctx;
  const first = dates.weekday(dates.monthStart(month));
  const days = dates.daysInMonth(month);
  const byDay = new Map();
  for (const i of items) {
    const d = Number(i.date.slice(8));
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(i);
  }
  const cells = [];
  for (let i = 0; i < first; i++) cells.push('<li class="is-blank" aria-hidden="true"></li>');
  for (let d = 1; d <= days; d++) {
    const list = byDay.get(d) || [];
    const date = `${month}-${String(d).padStart(2, '0')}`;
    const label = list.length
      ? `${d}일: ${list.map(i => `${i.name} ${ctx.won(i.amount)} ${STATUS[i.status]}`).join(', ')}`
      : `${d}일`;
    cells.push(
      `<li class="${date === today ? 'is-today' : ''}${list.length ? ' has-bills' : ''}" aria-label="${esc(label)}"><span class="lg-cal-day">${d}</span>${list
        .slice(0, 3)
        .map(
          i =>
            `<span class="lg-cal-bill is-${esc(i.status)}"><span class="lg-cal-mark" aria-hidden="true">${CAL_MARK[i.status] || ''}</span>${esc(i.name)}</span>`,
        )
        .join('')}${list.length > 3 ? `<span class="lg-cal-more">+${list.length - 3}</span>` : ''}${
        // Narrow screens hide the names; the count and a "!" for overdue stay as text.
        list.length
          ? `<span class="lg-cal-sum" aria-hidden="true">${list.some(i => i.status === 'overdue') ? '!' : ''}${list.length}건</span>`
          : ''
      }</li>`,
    );
  }
  return `<div class="lg-cal"><ol class="lg-cal-head" aria-hidden="true">${WEEK.map(w => `<li>${w}</li>`).join('')}</ol><ol class="lg-cal-grid">${cells.join('')}</ol></div>`;
}

export default {
  id: 'bills',
  label: '청구서·구독',
  render(ctx) {
    const {esc, calc, today, book} = ctx;
    const month = ctx.ui.bills.month || dates.month(today);
    const sched = calc.billSchedule(dates.monthStart(month), dates.monthEnd(month), today) || {
      items: [],
      total: 0,
      unpaid: 0,
      overdue: 0,
    };
    const bills = book.bills || [];
    const plan = calc.paycheckPlan(today);
    const nav = `<div class="lg-month-nav"><button type="button" class="lg-icon-btn" data-act="bills-month" data-shift="-1" aria-label="이전 달">${icon('left')}</button><h2 class="lg-month-title" aria-live="polite">${esc(formatMonth(month))}</h2><button type="button" class="lg-icon-btn" data-act="bills-month" data-shift="1" aria-label="다음 달">${icon('right')}</button></div>`;
    const head = `<div class="lg-toolbar">${nav}<span class="lg-spacer"></span><button type="button" class="btn btn--primary" data-act="bill-new">${icon('plus')}<span>청구서 추가</span></button></div>`;
    if (!bills.length && !(calc.detectRecurring(today) || []).length)
      return `${head}<section class="lg-card">${emptyState(esc, {image: 'ledger-empty-bills.webp', title: '등록한 청구서가 없습니다', body: '월세, 통신비, 구독처럼 정기적으로 나가는 돈을 등록하면 납부 일정과 연간 비용을 보여 드립니다.'})}</section>`;
    const summary = `<section class="lg-card lg-stat-row" aria-label="이달 청구서 요약">${stat('이달 총액', ctx.money(sched.total))}${stat('미납', ctx.money(sched.unpaid))}${stat('연체', sched.overdue ? `<span class="lg-num is-alert">${ctx.won(sched.overdue)}</span>` : ctx.money(0), sched.overdue ? '납부일이 지났습니다' : '')}</section>`;
    const paycheck = plan
      ? card({
          title: '급여일까지 여유 자금',
          id: 'lg-pay-title',
          body: `<p class="lg-hero-num">${ctx.money(plan.available, {sign: plan.available < 0 ? 'auto' : ''})}</p><p class="lg-muted">다음 급여일 ${esc(formatDay(plan.nextPayday))} (${dates.diffDays(today, plan.nextPayday)}일 남음)${plan.available < 0 ? ' · 급여일 전에 돈이 모자랄 수 있습니다' : ''}</p>
            <dl class="lg-dl lg-dl-calc"><div><dt>현금 계좌</dt><dd>${ctx.money(plan.cash)}</dd></div><div><dt>급여일 전 청구서</dt><dd>${ctx.money(plan.billsUntilPayday, {sign: 'out'})}</dd></div>${plan.cardsDue != null ? `<div><dt>카드 결제 (추정)</dt><dd>${ctx.money(plan.cardsDue, {sign: 'out'})}</dd></div>` : ''}<div><dt>목표에 배정한 돈</dt><dd>${ctx.money(plan.reserve, {sign: 'out'})}</dd></div><div class="is-total"><dt>쓸 수 있는 돈</dt><dd>${ctx.money(plan.available, {sign: plan.available < 0 ? 'auto' : ''})}</dd></div></dl>
            <p class="lg-small lg-muted">급여일은 설정 탭에서 바꿉니다.</p>`,
        })
      : '';
    const occurrences = sched.items.length
      ? `<ul class="lg-rows lg-occ">${sched.items
          .map(i => {
            const done = i.status === 'paid' || i.status === 'skipped' || i.status === 'partial';
            const b = bills.find(x => x.id === i.billId);
            const recorded = Boolean(b?.payments?.[i.date]);
            return `<li class="is-${esc(i.status)}"><span><strong>${esc(i.name)}</strong><span class="lg-muted"> · ${esc(formatDay(i.date))}${i.autopay ? ' · 자동이체' : ''}</span> <span class="lg-badge is-${i.status === 'overdue' ? 'alert' : done ? 'ok' : 'info'}">${STATUS[i.status]}</span></span><span class="lg-occ-right">${ctx.money(i.amount, {sign: 'out'})}${
              recorded
                ? `<button type="button" class="lg-text-btn" data-act="bill-undo" data-id="${esc(i.billId)}" data-date="${esc(i.date)}">${icon('undo')}<span>되돌리기</span></button>`
                : `<button type="button" class="lg-text-btn" data-act="bill-pay" data-id="${esc(i.billId)}" data-date="${esc(i.date)}" data-amount="${esc(i.amount)}">${icon('check')}<span>납부 완료</span></button><button type="button" class="lg-text-btn" data-act="bill-skip" data-id="${esc(i.billId)}" data-date="${esc(i.date)}">건너뛰기</button>`
            }</span></li>`;
          })
          .join('')}</ul>`
      : '<p class="lg-muted">이 달에는 낼 청구서가 없습니다.</p>';
    const yearly = bills
      .filter(b => !b.paused)
      .reduce((s, b) => s + (calc.billYearlyCost(b) || 0), 0);
    const subsYearly = bills
      .filter(b => b.kind === 'subscription' && !b.paused)
      .reduce((s, b) => s + (calc.billYearlyCost(b) || 0), 0);
    const list = card({
      title: '전체 목록',
      id: 'lg-bill-list-title',
      action: `<span class="lg-muted lg-small">연간 ${ctx.won(yearly)} · 구독 ${ctx.won(subsYearly)}</span>`,
      body: bills.length
        ? `<div class="lg-table-wrap"><table class="lg-table"><caption class="sr-only">등록한 청구서와 구독</caption><thead><tr><th scope="col">이름</th><th scope="col">주기</th><th scope="col" class="is-num">금액</th><th scope="col" class="is-num">연간 환산</th><th scope="col"><span class="sr-only">관리</span></th></tr></thead><tbody>${bills
            .map(
              b =>
                `<tr${b.paused ? ' class="is-paused"' : ''}><th scope="row">${esc(b.name)} <span class="lg-chip is-plain">${esc(KINDS[b.kind])}</span>${b.paused ? ' <span class="lg-chip is-plain">일시정지</span>' : ''}${b.autopay ? ' <span class="lg-chip is-plain">자동이체</span>' : ''}${safeUrl(b.url) ? ` <a class="lg-text-btn" href="${esc(safeUrl(b.url))}" target="_blank" rel="noopener noreferrer">관리</a>` : ''}</th><td>${esc(cadenceText(b))}${b.kind === 'installment' && b.installmentsTotal ? ` · ${b.installmentsTotal}회` : ''}</td><td class="is-num">${ctx.won(b.amount)}${b.amountMin != null || b.amountMax != null ? `<span class="lg-small lg-muted"> (${b.amountMin != null ? ctx.won(b.amountMin) : ''}~${b.amountMax != null ? ctx.won(b.amountMax) : ''})</span>` : ''}</td><td class="is-num">${ctx.won(calc.billYearlyCost(b) || 0)}</td><td class="lg-row-actions"><button type="button" class="lg-text-btn" data-act="bill-edit" data-id="${esc(b.id)}">수정</button><button type="button" class="lg-text-btn" data-act="bill-pause" data-id="${esc(b.id)}">${b.paused ? '재개' : '일시정지'}</button></td></tr>`,
            )
            .join('')}</tbody></table></div>`
        : '<p class="lg-muted">아직 없습니다.</p>',
    });
    const known = new Set(bills.map(b => b.name.trim()));
    const recurring = (calc.detectRecurring(today) || []).filter(
      r => !known.has(String(r.name || r.merchant).trim()),
    );
    const found = recurring.length
      ? card({
          title: '반복 거래 발견',
          id: 'lg-rec-title',
          body: `<p class="lg-muted lg-small">거래 기록에서 주기적으로 반복되는 것을 찾았습니다. 등록하면 일정과 연간 비용에 들어갑니다.</p><ul class="lg-rows">${recurring
            .slice(0, 12)
            .map(
              (r, i) =>
                `<li><span><strong>${esc(r.name || r.merchant)}</strong><span class="lg-muted"> · ${esc(CADENCE[r.cadence] || r.cadence)} · ${r.count}회 · 다음 ${esc(formatDay(r.nextDate))}</span></span><span>${ctx.money(r.amount, {sign: r.kind === 'income' ? 'in' : 'out'})} ${r.kind === 'income' ? '' : `<button type="button" class="lg-text-btn" data-act="bill-from-recurring" data-index="${i}">등록</button>`}</span></li>`,
            )
            .join('')}</ul>`,
        })
      : '';
    ctx.ui.bills.recurring = recurring;
    return `${head}<div class="lg-bills">${summary}
      <div class="lg-grid-2">${card({title: '납부 달력', id: 'lg-cal-title', body: calendar(ctx, month, sched.items)})}${card({title: `${esc(formatMonth(month))} 납부`, id: 'lg-occ-title', body: occurrences})}</div>
      <div class="lg-grid-2">${paycheck}${found}</div>
      ${list}</div>`;
  },
  actions: {
    'bills-month': (ctx, el) => {
      ctx.ui.bills.month = dates.shiftMonth(
        ctx.ui.bills.month || dates.month(ctx.today),
        Number(el.dataset.shift),
      );
      ctx.render();
    },
    'bill-new': ctx => {
      ctx.ui.bills.editing = null;
      ctx.dialog.open({
        title: '청구서·구독 추가',
        form: 'bill-save',
        wide: true,
        body: billForm(ctx),
      });
    },
    'bill-edit': (ctx, el) => {
      const b = ctx.book.bills.find(x => x.id === el.dataset.id);
      ctx.ui.bills.editing = b.id;
      ctx.dialog.open({
        title: '청구서·구독 수정',
        form: 'bill-save',
        wide: true,
        body: billForm(ctx, b),
        danger: `<button type="button" class="btn btn--secondary lg-danger" data-act="bill-delete" data-id="${ctx.esc(b.id)}">${icon('trash')}<span>삭제</span></button>`,
      });
    },
    'bill-from-recurring': (ctx, el) => {
      const r = ctx.ui.bills.recurring[Number(el.dataset.index)];
      ctx.ui.bills.editing = null;
      const cadence = ['monthly', 'yearly', 'weekly'].includes(r.cadence) ? r.cadence : 'monthly';
      ctx.dialog.open({
        title: '반복 거래를 청구서로 등록',
        form: 'bill-save',
        wide: true,
        body: billForm(ctx, {
          name: r.name || r.merchant,
          kind: 'subscription',
          amount: r.amount,
          cadence,
          day: cadence === 'weekly' ? dates.weekday(r.nextDate) : Number(r.nextDate.slice(8)),
          startDate: r.nextDate,
          accountId: r.accountId,
          categoryId: r.categoryId,
        }),
      });
    },
    'bill-save': async (ctx, form) => {
      const id = ctx.ui.bills.editing;
      const existing = id ? ctx.book.bills.find(b => b.id === id) : null;
      const v = Object.fromEntries(
        [...form.elements]
          .filter(e => e.name)
          .map(e => [e.name, e.type === 'checkbox' ? e.checked : e.value]),
      );
      const {bill, error} = validateBillForm(v, existing);
      if (error) return ctx.dialog.error(error);
      await ctx.saveBook(
        book => {
          book.bills = existing
            ? book.bills.map(b => (b.id === id ? bill : b))
            : [...(book.bills || []), bill];
        },
        {message: existing ? '청구서를 고쳤습니다.' : `${bill.name}을(를) 등록했습니다.`},
      );
      ctx.dialog.close();
    },
    'bill-delete': async (ctx, el) => {
      const b = ctx.book.bills.find(x => x.id === el.dataset.id);
      if (
        !ctx.confirm(
          `${b.name}을(를) 지울까요? 납부 기록도 함께 사라집니다. (기록된 거래는 남습니다)`,
        )
      )
        return;
      await ctx.saveBook(
        book => {
          book.bills = book.bills.filter(x => x.id !== b.id);
        },
        {message: '청구서를 지웠습니다.'},
      );
      ctx.dialog.close();
    },
    'bill-pause': (ctx, el) =>
      ctx.saveBook(
        book => {
          const b = book.bills.find(x => x.id === el.dataset.id);
          b.paused = !b.paused;
        },
        {message: '바꿨습니다.'},
      ),
    'bill-pay': async (ctx, el) => {
      const b = ctx.book.bills.find(x => x.id === el.dataset.id);
      const date = el.dataset.date;
      const amount = Number(el.dataset.amount);
      // Paying also records the expense, so the bill shows up in spending; undo removes it.
      let transactionId = null;
      if (b.accountId && ctx.acc(b.accountId)) {
        const [tx] = await ctx.tx.create([
          {
            id: uuid(),
            date: date > ctx.today ? ctx.today : date,
            kind: 'expense',
            amount,
            accountId: b.accountId,
            toAccountId: null,
            name: b.name,
            merchant: '',
            categoryId: b.categoryId || null,
            tags: [],
            memo: '',
            splits: [],
            trade: null,
            excluded: false,
            locked: true,
            source: 'manual',
          },
        ]);
        transactionId = tx?.id || null;
      }
      await ctx.saveBook(
        book => {
          const x = book.bills.find(y => y.id === b.id);
          x.payments = {...(x.payments || {}), [date]: {status: 'paid', amount, transactionId}};
        },
        {
          message: `${b.name} 납부를 기록했습니다.${transactionId ? ' 지출 거래도 만들었습니다.' : ''}`,
        },
      );
    },
    'bill-skip': (ctx, el) =>
      ctx.saveBook(
        book => {
          const x = book.bills.find(y => y.id === el.dataset.id);
          x.payments = {
            ...(x.payments || {}),
            [el.dataset.date]: {status: 'skipped', amount: 0, transactionId: null},
          };
        },
        {message: '이번 회차를 건너뛰었습니다.'},
      ),
    'bill-undo': async (ctx, el) => {
      const b = ctx.book.bills.find(x => x.id === el.dataset.id);
      const payment = b.payments?.[el.dataset.date];
      if (payment?.transactionId && ctx.txs.some(t => t.id === payment.transactionId))
        await ctx.tx.remove(payment.transactionId, {message: ''});
      await ctx.saveBook(
        book => {
          const x = book.bills.find(y => y.id === b.id);
          delete x.payments[el.dataset.date];
        },
        {message: '되돌렸습니다.'},
      );
    },
  },
};
