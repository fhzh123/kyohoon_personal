// 자산: accounts grouped by kind (each group folds), add / edit / archive, balance adjustment
// (a valuation transaction), each account's transactions, credit card usage and estimated
// payment, and a loan's repayment table with its balance over time.
import {dates, evalAmount, formatDay, isDate} from './state.js';
import {
  KIND_LABELS,
  ASSET_KINDS,
  LIABILITY_KINDS,
  isLiability,
  accountOptions,
  categoryOptions,
  option,
  bar,
  card,
  emptyState,
  icon,
  pct,
  uuid,
} from './ui.js';
import {lineChart, compactWon} from './charts.js';
import {institutionBadge} from './brands.js';

const LOAN_METHODS = {annuity: '원리금균등', equal_principal: '원금균등', bullet: '만기일시'};
const MAX_AMOUNT = 1e12;

/** Parse comma/slash-separated credit card benefit tiers in 만원 (e.g. "40, 80, 120" -> [400000, ...]). */
export function parseBenefitTiers(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return [];
  const parts = text
    .split(/[,/\s]+/)
    .map(s => s.replace(/만\s*원?|원/g, '').trim())
    .filter(Boolean);
  const tiers = [];
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isFinite(n) || n <= 0)
      throw new Error('실적 구간은 0보다 큰 만원 단위 숫자로 적어 주세요. 예: 40, 80, 120');
    const won = n >= 10000 ? Math.round(n) : Math.round(n * 10000);
    if (won > MAX_AMOUNT) throw new Error('실적 구간 금액이 너무 큽니다.');
    if (!tiers.includes(won)) tiers.push(won);
  }
  return tiers.sort((a, b) => a - b).slice(0, 6);
}

export function formatBenefitTiers(tiers) {
  if (!Array.isArray(tiers) || !tiers.length) return '';
  return tiers
    .map(v => {
      const man = v / 10000;
      return Number.isInteger(man) ? String(man) : String(Math.round(man * 10) / 10);
    })
    .join(', ');
}

/** This month's expense total for a credit card (settled up to today). */
export function cardMonthSpend(txs, accountId, today) {
  const month = dates.month(today);
  const from = dates.monthStart(month);
  let sum = 0;
  for (const t of txs || []) {
    if (
      t.kind === 'expense' &&
      !t.excluded &&
      t.accountId === accountId &&
      t.date >= from &&
      t.date <= today
    )
      sum += Number(t.amount) || 0;
  }
  return Math.max(0, Math.round(sum));
}

/** Compute credit card tier progress for UI rendering. */
export function cardTierProgress(spend, tiers) {
  const sorted = [...(tiers || [])]
    .map(Number)
    .filter(n => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  if (!sorted.length) return null;
  const max = sorted[sorted.length - 1];
  const achieved = sorted.filter(t => spend >= t).length;
  const next = sorted.find(t => spend < t) || null;
  return {
    tiers: sorted,
    max,
    spend,
    achieved,
    total: sorted.length,
    next,
    remaining: next ? next - spend : 0,
    ratio: Math.min(1, spend / max),
    done: achieved === sorted.length,
  };
}

/** Next date (>= today) that falls on day-of-month `day`, clamped to short months. */
export function nextMonthlyDate(today, day) {
  if (!day) return null;
  for (let i = 0; i < 3; i++) {
    const month = dates.shiftMonth(dates.month(today), i);
    const d = `${month}-${String(Math.min(day, dates.daysInMonth(month))).padStart(2, '0')}`;
    if (d >= today) return d;
  }
  return null;
}

/** Account form -> {account} or {error}. */
export function validateAccountForm(v, existing = null) {
  const name = String(v.name || '').trim();
  if (!name) return {error: '계좌 이름을 적어 주세요.'};
  if (name.length > 80) return {error: '계좌 이름은 80자까지 적을 수 있습니다.'};
  if (!KIND_LABELS[v.kind]) return {error: '계좌 종류를 골라 주세요.'};
  const opening = v.openingBalance === '' ? 0 : evalAmount(v.openingBalance);
  if (!Number.isFinite(opening) || Math.abs(opening) > MAX_AMOUNT)
    return {error: '시작 잔액을 숫자로 적어 주세요.'};
  if (!isDate(v.openingDate)) return {error: '시작일을 실제 날짜로 적어 주세요.'};
  const dayOrNull = (x, label) => {
    if (x === '' || x == null) return null;
    const n = Number(x);
    if (!Number.isInteger(n) || n < 1 || n > 31)
      throw new Error(`${label}은 1~31 사이로 적어 주세요.`);
    return n;
  };
  const account = {
    ...(existing || {}),
    id: existing?.id || uuid(),
    name,
    kind: v.kind,
    institution: String(v.institution || '')
      .trim()
      .slice(0, 80),
    currency: 'KRW',
    openingBalance: opening,
    openingDate: v.openingDate,
    archived: existing?.archived || false,
    excludeFromReports: Boolean(v.excludeFromReports),
    order: existing?.order ?? 0,
    creditLimit: null,
    statementDay: null,
    dueDay: null,
    benefitTiers: [],
    loan: null,
  };
  try {
    if (v.kind === 'credit_card') {
      const limit = v.creditLimit === '' ? null : evalAmount(v.creditLimit);
      if (limit != null && (!Number.isFinite(limit) || limit < 0))
        return {error: '한도를 숫자로 적어 주세요.'};
      account.creditLimit = limit;
      account.statementDay = dayOrNull(v.statementDay, '명세서 마감일');
      account.dueDay = dayOrNull(v.dueDay, '결제일');
      account.benefitTiers =
        v.benefitTiers !== undefined
          ? parseBenefitTiers(v.benefitTiers)
          : Array.isArray(existing?.benefitTiers)
            ? existing.benefitTiers
            : [];
    }
    if (v.kind === 'loan') {
      const principal = evalAmount(v.principal);
      const rate = Number(v.rate);
      const termMonths = Number(v.termMonths);
      if (!Number.isFinite(principal) || principal <= 0) return {error: '대출 원금을 적어 주세요.'};
      if (!Number.isFinite(rate) || rate < 0 || rate > 100)
        return {error: '연 이자율(%)을 0~100 사이로 적어 주세요.'};
      if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 600)
        return {error: '기간(개월)을 1~600 사이로 적어 주세요.'};
      if (!isDate(v.startDate)) return {error: '대출 시작일을 실제 날짜로 적어 주세요.'};
      if (!LOAN_METHODS[v.method]) return {error: '상환 방식을 골라 주세요.'};
      account.loan = {
        principal,
        rate,
        termMonths,
        startDate: v.startDate,
        paymentDay: dayOrNull(v.paymentDay, '납입일') || Number(v.startDate.slice(8)),
        method: v.method,
      };
    }
  } catch (error) {
    return {error: error.message};
  }
  return {account};
}

function accountRow(ctx, a, balance) {
  const {esc, today} = ctx;
  const lines = [];
  if (a.kind === 'credit_card') {
    const used = a.creditLimit ? balance / a.creditLimit : null;
    // Spec 8-18: the core works out the statement (closing day, payments since) when it can.
    const st = ctx.calc.cardStatement(a, today);
    const due = st?.dueDate || nextMonthlyDate(today, a.dueDay);
    const owed = st ? st.amount : Math.max(0, balance);
    lines.push(
      used == null
        ? '<span class="lg-muted">한도를 적으면 사용률을 보여 드립니다.</span>'
        : `<span class="lg-acc-usage">${bar(used, used > 0.9 ? 'over' : used > 0.7 ? 'warn' : 'ok', '카드 한도 사용률')}<span><strong class="lg-num">${pct(used * 100)}</strong> <span class="lg-muted">사용, 한도 ${ctx.won(a.creditLimit)}</span></span></span>`,
    );
    const tierInfo = cardTierProgress(cardMonthSpend(ctx.txs, a.id, today), a.benefitTiers);
    if (tierInfo) {
      const statusText = tierInfo.done
        ? `최고 구간 달성 (${compactWon(tierInfo.max)})`
        : tierInfo.achieved > 0
          ? `${tierInfo.achieved}단계 달성 · ${compactWon(tierInfo.next)}까지 ${ctx.won(tierInfo.remaining)}`
          : `${compactWon(tierInfo.next)}까지 ${ctx.won(tierInfo.remaining)}`;
      const ticks = tierInfo.tiers
        .slice(0, -1)
        .map(
          t =>
            `<i class="lg-tier-tick${tierInfo.spend >= t ? ' is-hit' : ''}" style="left:${((t / tierInfo.max) * 100).toFixed(2)}%"></i>`,
        )
        .join('');
      const marks = tierInfo.tiers
        .map(t => {
          const hit = tierInfo.spend >= t;
          return `<span class="lg-tier-mark${hit ? ' is-hit' : ''}">${hit ? '✓ ' : ''}${esc(compactWon(t))}</span>`;
        })
        .join('');
      lines.push(
        `<div class="lg-card-tiers" aria-label="${esc(a.name)} 이번 달 실적 ${ctx.won(tierInfo.spend)}">
          <div class="lg-card-tiers-head"><span>이번 달 실적 <strong class="lg-num lg-ink">${ctx.won(tierInfo.spend)}</strong></span><span class="lg-tier-status${tierInfo.done ? ' is-done' : tierInfo.achieved > 0 ? ' is-active' : ''}">${esc(statusText)}</span></div>
          <div class="lg-tier-track" role="progressbar" aria-valuenow="${Math.round(tierInfo.ratio * 100)}" aria-valuemin="0" aria-valuemax="100"><span class="lg-tier-fill${tierInfo.done ? ' is-done' : ''}" style="width:${(tierInfo.ratio * 100).toFixed(1)}%"></span>${ticks}</div>
          <div class="lg-tier-marks">${marks}</div>
        </div>`,
      );
    }
    if (due)
      lines.push(
        `<span class="lg-muted lg-card-due-line"><span>${esc(formatDay(due))} 결제 예정 <strong class="lg-num lg-ink">${ctx.won(owed)}</strong> ${st?.closeDate ? `(${esc(formatDay(st.closeDate))} 마감분)` : '(추정)'}</span>${a.archived ? '' : `<button type="button" class="lg-text-btn" data-act="card-pay" data-id="${esc(a.id)}">대금 납부</button>`}</span>`,
      );
    else if (!a.archived && balance > 0)
      lines.push(
        `<span class="lg-muted lg-card-due-line"><span>미결제 잔액 <strong class="lg-num lg-ink">${ctx.won(balance)}</strong></span><button type="button" class="lg-text-btn" data-act="card-pay" data-id="${esc(a.id)}">대금 납부</button></span>`,
      );
  }
  if (a.kind === 'loan' && a.loan) {
    const sched = ctx.calc.loanSchedule(a, today);
    const next = sched?.rows?.find(r => r.date >= today);
    lines.push(
      `<span class="lg-muted">${esc(LOAN_METHODS[a.loan.method] || '')}, 연 ${esc(a.loan.rate)}%, ${esc(a.loan.termMonths)}개월</span>`,
    );
    if (sched) {
      lines.push(
        next
          ? `<span class="lg-muted">${esc(formatDay(next.date))} 납입 <strong class="lg-num lg-ink">${ctx.won(next.payment)}</strong> (원금 ${ctx.won(next.principal)}, 이자 ${ctx.won(next.interest)})</span>`
          : '<span class="lg-muted">상환 완료</span>',
      );
      lines.push(
        `<span class="lg-muted">${esc(formatDay(sched.payoffDate, {withYear: true, weekday: false}))} 완납 예정, 총이자 ${ctx.won(sched.totalInterest)}</span>`,
      );
    }
  }
  const flags = [
    a.archived ? '<span class="lg-tag">보관됨</span>' : '',
    a.excludeFromReports ? '<span class="lg-tag">리포트 제외</span>' : '',
  ].join('');
  const action = (act, label) =>
    `<button type="button" role="menuitem" data-act="${act}" data-id="${esc(a.id)}">${label}</button>`;
  const menu = [
    action('acc-txs', '거래 보기'),
    action('acc-value', '잔액 조정'),
    a.kind === 'credit_card' && !a.archived ? action('card-pay', '카드대금 납부') : '',
    a.kind === 'loan' && a.loan
      ? action('loan-pay', '납입 기록') + action('loan-table', '상환 일정')
      : '',
    action('acc-edit', '수정'),
    action('acc-archive', a.archived ? '보관 해제' : '보관'),
  ].join('');
  return `<li class="lg-acc${a.archived ? ' is-archived' : ''}">
    ${institutionBadge(esc, a)}
    <div class="lg-acc-main"><strong class="lg-acc-name">${esc(a.name)}</strong><span class="lg-acc-sub">${esc(a.institution || KIND_LABELS[a.kind])}${flags}</span></div>
    <div class="lg-acc-balance">${ctx.money(balance, {sign: !isLiability(a.kind) && balance < 0 ? 'auto' : ''})}</div>
    <details class="lg-menu"><summary class="lg-icon-btn lg-menu-btn" aria-label="${esc(a.name)} 메뉴" title="메뉴">${icon('more')}</summary><div class="lg-menu-list" role="menu">${menu}</div></details>
    ${lines.length ? `<div class="lg-acc-extra">${lines.join('')}</div>` : ''}
  </li>`;
}

function accountForm(ctx, a = {}) {
  const {esc, today} = ctx;
  const kind = a.kind || 'cash';
  const loan = a.loan || {};
  const kinds = [
    `<optgroup label="자산">${ASSET_KINDS.map(k => option(esc, k, KIND_LABELS[k], k === kind)).join('')}</optgroup>`,
    `<optgroup label="부채">${LIABILITY_KINDS.map(k => option(esc, k, KIND_LABELS[k], k === kind)).join('')}</optgroup>`,
  ].join('');
  return `<div class="lg-form-grid">
    <div class="lg-field"><label for="lg-a-name">이름</label><input id="lg-a-name" name="name" maxlength="80" value="${esc(a.name || '')}" required></div>
    <div class="lg-field"><label for="lg-a-kind">종류</label><select id="lg-a-kind" name="kind" data-change="acc-kind">${kinds}</select></div>
    <div class="lg-field"><label for="lg-a-inst">은행·카드사</label><input id="lg-a-inst" name="institution" maxlength="80" value="${esc(a.institution || '')}"></div>
    <div class="lg-field"><label for="lg-a-open">시작 잔액 <span class="lg-muted" data-open-hint>${isLiability(kind) ? '(갚을 돈, 양수)' : ''}</span></label><input id="lg-a-open" name="openingBalance" inputmode="decimal" value="${esc(a.openingBalance ?? 0)}"></div>
    <div class="lg-field"><label for="lg-a-date">시작일</label><input id="lg-a-date" name="openingDate" type="date" value="${esc(a.openingDate || today)}"></div>
    <label class="lg-check"><input type="checkbox" name="excludeFromReports"${a.excludeFromReports ? ' checked' : ''}><span>리포트에서 제외 (순자산에는 포함)</span></label>
  </div>
  <fieldset class="lg-fieldset" data-kind-section="credit_card"${kind === 'credit_card' ? '' : ' hidden'}><legend>신용카드</legend><div class="lg-form-grid lg-form-grid-3">
    <div class="lg-field"><label for="lg-a-limit">한도</label><input id="lg-a-limit" name="creditLimit" inputmode="decimal" value="${esc(a.creditLimit ?? '')}"></div>
    <div class="lg-field"><label for="lg-a-stmt">명세서 마감일</label><input id="lg-a-stmt" name="statementDay" type="number" min="1" max="31" value="${esc(a.statementDay ?? '')}"></div>
    <div class="lg-field"><label for="lg-a-due">결제일</label><input id="lg-a-due" name="dueDay" type="number" min="1" max="31" value="${esc(a.dueDay ?? '')}"></div>
  </div><div class="lg-field lg-field-tiers"><label for="lg-a-tiers">혜택 실적 구간 <span class="lg-muted">(만원, 쉼표 구분)</span></label><input id="lg-a-tiers" name="benefitTiers" placeholder="예: 40, 80, 120" value="${esc(formatBenefitTiers(a.benefitTiers))}"></div></fieldset>
  <fieldset class="lg-fieldset" data-kind-section="loan"${kind === 'loan' ? '' : ' hidden'}><legend>대출</legend><div class="lg-form-grid lg-form-grid-3">
    <div class="lg-field"><label for="lg-l-principal">원금</label><input id="lg-l-principal" name="principal" inputmode="decimal" value="${esc(loan.principal ?? '')}"></div>
    <div class="lg-field"><label for="lg-l-rate">연 이자율(%)</label><input id="lg-l-rate" name="rate" inputmode="decimal" value="${esc(loan.rate ?? '')}"></div>
    <div class="lg-field"><label for="lg-l-term">기간(개월)</label><input id="lg-l-term" name="termMonths" type="number" min="1" max="600" value="${esc(loan.termMonths ?? '')}"></div>
    <div class="lg-field"><label for="lg-l-start">시작일</label><input id="lg-l-start" name="startDate" type="date" value="${esc(loan.startDate || today)}"></div>
    <div class="lg-field"><label for="lg-l-day">납입일</label><input id="lg-l-day" name="paymentDay" type="number" min="1" max="31" value="${esc(loan.paymentDay ?? '')}"></div>
    <div class="lg-field"><label for="lg-l-method">상환 방식</label><select id="lg-l-method" name="method">${Object.entries(
      LOAN_METHODS,
    )
      .map(([k, l]) => option(esc, k, l, (loan.method || 'annuity') === k))
      .join('')}</select></div>
  </div></fieldset>`;
}

const formValues = form =>
  Object.fromEntries(
    [...form.elements]
      .filter(e => e.name)
      .map(e => [e.name, e.type === 'checkbox' ? e.checked : e.value]),
  );

/** The interest category for loan payments: one named like '이자', else none. */
export function interestCategory(book) {
  const cats = (book.categories || []).filter(c => c.kind === 'expense');
  return cats.find(c => /이자/.test(c.name)) || cats.find(c => /금융/.test(c.name)) || null;
}

export default {
  id: 'accounts',
  label: '자산',
  render(ctx) {
    const {esc, book, today, calc} = ctx;
    const balances = calc.accountBalances(today) || {};
    const nw = calc.netWorth(today);
    const showArchived = ctx.ui.accounts.showArchived;
    const accounts = [...(book.accounts || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
    const archivedCount = accounts.filter(a => a.archived).length;
    const tools = `<div class="lg-acc-tools">${archivedCount ? `<label class="lg-check"><input type="checkbox" data-change="acc-show-archived"${showArchived ? ' checked' : ''}><span>보관한 계좌 ${archivedCount}개 보기</span></label>` : ''}<button type="button" class="btn btn--primary" data-act="acc-new">${icon('plus')}<span>계좌 추가</span></button></div>`;
    const head = `<header class="lg-acc-hero">${
      nw
        ? `<div class="lg-acc-net"><span class="lg-stat-label">순자산</span><strong class="lg-hero-num">${ctx.money(nw.netWorth, {sign: nw.netWorth < 0 ? 'auto' : ''})}</strong><span class="lg-acc-net-note">자산 ${ctx.won(nw.assets)} − 부채 ${ctx.won(nw.liabilities)}</span></div>`
        : ''
    }${tools}</header>`;
    if (!accounts.length)
      return `${head}<section class="lg-card">${emptyState(esc, {title: '아직 계좌가 없습니다', body: '통장, 카드, 투자, 대출 계좌를 추가하면 순자산이 계산됩니다.'})}</section>`;
    const side = (title, kinds, total, empty) => {
      let count = 0;
      const groups = kinds
        .map(kind => {
          const list = accounts.filter(a => a.kind === kind && (showArchived || !a.archived));
          if (!list.length) return '';
          count += list.length;
          const sum = list.reduce((s, a) => s + (balances[a.id] || 0), 0);
          return `<details class="lg-acc-group" open><summary><h3>${esc(KIND_LABELS[kind])}</h3><span class="lg-acc-count">${list.length}</span><span class="lg-spacer"></span>${ctx.money(sum, {className: 'lg-acc-sum'})}</summary><ul class="lg-acc-list">${list.map(a => accountRow(ctx, a, balances[a.id] || 0)).join('')}</ul></details>`;
        })
        .join('');
      const id = `lg-acc-${title === '자산' ? 'assets' : 'debts'}`;
      return `<section class="lg-card lg-acc-side" aria-labelledby="${id}"><div class="lg-acc-side-head"><h2 id="${id}">${title}</h2>${count ? `<span class="lg-acc-count">${count}개 계좌</span>` : ''}<span class="lg-spacer"></span>${total == null ? '' : ctx.money(total, {className: 'lg-acc-total'})}</div>${groups || `<p class="lg-muted lg-small lg-acc-empty">${empty}</p>`}</section>`;
    };
    const loans = accounts.filter(a => a.kind === 'loan' && a.loan && !a.archived);
    const loanCharts = loans
      .map(a => {
        const s = calc.loanSchedule(a, today);
        if (!s?.rows?.length) return '';
        const step = Math.max(1, Math.ceil(s.rows.length / 60));
        const points = s.rows
          .filter((r, i) => i % step === 0 || i === s.rows.length - 1)
          .map(r => ({x: r.date.slice(2, 7).replace('-', '.'), y: r.balance}));
        return card({
          title: `${esc(a.name)} 잔액 추이`,
          body: lineChart(esc, [{label: '대출 잔액', points}], {
            height: 160,
            ariaLabel: `${a.name} 대출 잔액이 ${formatDay(s.payoffDate, {withYear: true, weekday: false})}에 0이 됩니다`,
          }),
        });
      })
      .join('');
    // Loan balance charts sit under the debts they belong to.
    return `${head}<div class="lg-acc-sides"><div class="lg-acc-col">${side('자산', ASSET_KINDS, nw?.assets, '자산 계좌가 없습니다.')}</div><div class="lg-acc-col">${side('부채', LIABILITY_KINDS, nw?.liabilities, '부채가 없습니다.')}${loanCharts}</div></div>`;
  },
  actions: {
    'acc-show-archived': (ctx, el) => {
      ctx.ui.accounts.showArchived = el.checked;
      ctx.render();
    },
    'acc-new': ctx => {
      ctx.ui.accounts.editing = null;
      ctx.dialog.open({title: '계좌 추가', form: 'acc-save', body: accountForm(ctx), wide: true});
    },
    'acc-edit': (ctx, el) => {
      const a = ctx.acc(el.dataset.id);
      ctx.ui.accounts.editing = a.id;
      const used = ctx.txs.some(t => t.accountId === a.id || t.toAccountId === a.id);
      ctx.dialog.open({
        title: '계좌 수정',
        form: 'acc-save',
        body: accountForm(ctx, a),
        wide: true,
        danger: used
          ? ''
          : `<button type="button" class="btn btn--secondary lg-danger" data-act="acc-delete" data-id="${ctx.esc(a.id)}">${icon('trash')}<span>삭제</span></button>`,
      });
    },
    'acc-kind': (ctx, el) => {
      const form = el.form;
      for (const s of form.querySelectorAll('[data-kind-section]'))
        s.hidden = s.dataset.kindSection !== el.value;
      form.querySelector('[data-open-hint]').textContent = isLiability(el.value)
        ? '(갚을 돈, 양수)'
        : '';
    },
    'acc-save': async (ctx, form) => {
      const id = ctx.ui.accounts.editing;
      const existing = id ? ctx.acc(id) : null;
      const {account, error} = validateAccountForm(formValues(form), existing);
      if (error) return ctx.dialog.error(error);
      if (!existing) account.order = (ctx.book.accounts || []).length;
      await ctx.saveBook(
        book => {
          book.accounts = existing
            ? book.accounts.map(a => (a.id === id ? account : a))
            : [...(book.accounts || []), account];
        },
        {message: existing ? '계좌를 고쳤습니다.' : `${account.name} 계좌를 추가했습니다.`},
      );
      ctx.dialog.close();
    },
    'acc-delete': async (ctx, el) => {
      const id = el.dataset.id;
      if (ctx.txs.some(t => t.accountId === id || t.toAccountId === id))
        return ctx.dialog.error('거래가 있는 계좌는 지울 수 없습니다. 보관해 주세요.');
      if (!ctx.confirm('이 계좌를 지울까요?')) return;
      await ctx.saveBook(
        book => {
          book.accounts = book.accounts.filter(a => a.id !== id);
          for (const g of book.goals || [])
            g.allocations = (g.allocations || []).filter(x => x.accountId !== id);
        },
        {message: '계좌를 지웠습니다.'},
      );
      ctx.dialog.close();
    },
    'acc-archive': (ctx, el) => {
      const a = ctx.acc(el.dataset.id);
      return ctx.saveBook(
        book => {
          const x = book.accounts.find(y => y.id === a.id);
          x.archived = !x.archived;
        },
        {message: a.archived ? '보관을 풀었습니다.' : '보관했습니다. 순자산에는 계속 포함됩니다.'},
      );
    },
    'acc-txs': (ctx, el) => {
      ctx.ui.transactions.filter = {accountId: el.dataset.id};
      ctx.ui.transactions.filtersOpen = true;
      ctx.setTab('transactions', {focus: true});
    },
    'acc-value': (ctx, el) => {
      const a = ctx.acc(el.dataset.id);
      const balance = (ctx.calc.accountBalances(ctx.today) || {})[a.id] || 0;
      ctx.ui.accounts.valuing = a.id;
      ctx.dialog.open({
        title: `${a.name} 잔액 조정`,
        form: 'acc-value-save',
        body: `<p class="lg-help">통장이나 앱에 보이는 실제 잔액을 적으면 그날 끝 잔액을 그 값으로 맞춥니다. 지금 계산된 잔액은 ${ctx.won(balance)}입니다.</p>
          <div class="lg-form-grid"><div class="lg-field"><label for="lg-v-date">날짜</label><input id="lg-v-date" name="date" type="date" value="${ctx.esc(ctx.today)}"></div>
          <div class="lg-field"><label for="lg-v-amount">${isLiability(a.kind) ? '갚을 돈' : '실제 잔액'}</label><input id="lg-v-amount" name="amount" inputmode="decimal" value="${ctx.esc(balance)}"></div></div>`,
      });
    },
    'acc-value-save': async (ctx, form) => {
      const id = ctx.ui.accounts.valuing;
      const date = form.elements.date.value;
      const amount = evalAmount(form.elements.amount.value);
      if (!isDate(date)) return ctx.dialog.error('날짜를 실제 날짜로 적어 주세요.');
      if (!Number.isFinite(amount) || amount < 0 || amount > MAX_AMOUNT)
        return ctx.dialog.error('잔액을 0 이상의 숫자로 적어 주세요.');
      // One valuation per account and day (spec 8-3): replace the day's existing one.
      const same = ctx.txs.find(
        t => t.kind === 'valuation' && t.accountId === id && t.date === date,
      );
      if (same) await ctx.tx.patch(same.id, {amount}, {message: '잔액을 다시 맞췄습니다.'});
      else
        await ctx.tx.create(
          [
            {
              id: uuid(),
              date,
              kind: 'valuation',
              amount,
              accountId: id,
              toAccountId: null,
              name: '잔액 조정',
              merchant: '',
              categoryId: null,
              tags: [],
              memo: '',
              splits: [],
              trade: null,
              excluded: false,
              locked: true,
              source: 'manual',
            },
          ],
          {message: '잔액을 맞췄습니다.'},
        );
      ctx.dialog.close();
    },
    'loan-table': (ctx, el) => {
      const a = ctx.acc(el.dataset.id);
      const s = ctx.calc.loanSchedule(a, ctx.today);
      if (!s) return ctx.toast('상환 일정을 계산하지 못했습니다.', {error: true});
      ctx.dialog.open({
        title: `${a.name} 상환 일정`,
        form: 'noop',
        submit: '',
        wide: true,
        body: `<p class="lg-help">완납 ${ctx.esc(formatDay(s.payoffDate, {withYear: true}))} · 총이자 ${ctx.won(s.totalInterest)}</p><div class="lg-table-wrap lg-table-tall"><table class="lg-table"><caption class="sr-only">회차별 상환 일정</caption><thead><tr><th scope="col" class="is-num">회차</th><th scope="col">날짜</th><th scope="col" class="is-num">납입액</th><th scope="col" class="is-num">원금</th><th scope="col" class="is-num">이자</th><th scope="col" class="is-num">잔액</th></tr></thead><tbody>${s.rows
          .map(
            r =>
              `<tr${r.date < ctx.today ? ' class="is-past"' : ''}><td class="is-num">${r.n}</td><td>${ctx.esc(r.date)}</td><td class="is-num">${ctx.won(r.payment)}</td><td class="is-num">${ctx.won(r.principal)}</td><td class="is-num">${ctx.won(r.interest)}</td><td class="is-num">${ctx.won(r.balance)}</td></tr>`,
          )
          .join('')}</tbody></table></div>`,
      });
    },
    noop: ctx => ctx.dialog.close(),
    'card-pay': (ctx, el) => {
      const a = ctx.acc(el.dataset.id);
      if (!a) return;
      const st = ctx.calc.cardStatement(a, ctx.today);
      const balances = ctx.calc.accountBalances(ctx.today) || {};
      const suggested = st?.amount > 0 ? st.amount : Math.max(0, balances[a.id] || 0);
      const lastTransfer = [...ctx.txs]
        .filter(t => t.kind === 'transfer' && t.toAccountId === a.id)
        .sort((x, y) => y.date.localeCompare(x.date))[0];
      const defaultFrom =
        lastTransfer && ctx.acc(lastTransfer.accountId) && !ctx.acc(lastTransfer.accountId).archived
          ? lastTransfer.accountId
          : '';
      ctx.ui.accounts.payingCard = a.id;
      const closeInfo = st?.closeDate
        ? ` (${ctx.esc(formatDay(st.closeDate))} 마감 기준 예정액 ${ctx.won(st.amount)})`
        : '';
      ctx.dialog.open({
        title: `${a.name} 대금 납부`,
        form: 'card-pay-save',
        submit: '납부 기록',
        body: `<p class="lg-help">이번 달 결제 예정 금액을 미리 채워 두었습니다${closeInfo}. 실적 할인이나 연회비 등으로 실제 출금액이 다르면 금액을 직접 수정해 주세요. 이체로 기록되어 지출에 중복 잡히지 않습니다.</p>
          <div class="lg-form-grid">
            <div class="lg-field"><label for="lg-cp-date">출금일</label><input id="lg-cp-date" name="date" type="date" value="${ctx.esc(ctx.today)}" required></div>
            <div class="lg-field"><label for="lg-cp-from">출금 계좌</label><select id="lg-cp-from" name="fromId">${accountOptions(ctx.esc, ctx.book, defaultFrom, {kinds: ['cash', 'investment', 'other_asset']})}</select></div>
            <div class="lg-field"><label for="lg-cp-amount">납부 금액 (사칙연산 가능)</label><input id="lg-cp-amount" name="amount" inputmode="decimal" value="${ctx.esc(suggested || '')}" placeholder="예: 1200000-15000" required></div>
            <div class="lg-field"><label for="lg-cp-memo">메모</label><input id="lg-cp-memo" name="memo" maxlength="200" placeholder="예: 실적 할인 반영, 연회비 포함" autocomplete="off"></div>
          </div>`,
      });
    },
    'card-pay-save': async (ctx, form) => {
      const cardId = ctx.ui.accounts.payingCard;
      const cardAcc = ctx.acc(cardId);
      if (!cardAcc) return ctx.dialog.close();
      const date = form.elements.date.value;
      const fromId = form.elements.fromId.value;
      const amount = evalAmount(form.elements.amount.value);
      const memo = String(form.elements.memo.value || '').trim();
      if (!isDate(date)) return ctx.dialog.error('출금일을 실제 날짜로 적어 주세요.');
      if (!ctx.acc(fromId) || fromId === cardId)
        return ctx.dialog.error('출금 계좌를 골라 주세요.');
      if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT)
        return ctx.dialog.error('납부 금액을 0보다 큰 숫자로 적어 주세요.');
      await ctx.tx.create(
        [
          {
            id: uuid(),
            date,
            kind: 'transfer',
            amount,
            accountId: fromId,
            toAccountId: cardId,
            name: `${cardAcc.name} 대금 납부`,
            merchant: '',
            categoryId: null,
            tags: [],
            memo,
            splits: [],
            trade: null,
            excluded: false,
            locked: true,
            source: 'manual',
          },
        ],
        {message: `${cardAcc.name} 대금 납부 ${ctx.won(amount)}을 기록했습니다.`},
      );
      ctx.dialog.close();
    },
    'loan-pay': (ctx, el) => {
      const a = ctx.acc(el.dataset.id);
      const s = ctx.calc.loanSchedule(a, ctx.today);
      const next = s?.rows?.find(r => r.date >= ctx.today) || s?.rows?.[s.rows.length - 1];
      const interestCat = interestCategory(ctx.book);
      ctx.ui.accounts.paying = a.id;
      const cashKinds = ['cash'];
      ctx.dialog.open({
        title: `${a.name} 납입 기록`,
        form: 'loan-pay-save',
        wide: true,
        body: `<p class="lg-help">원금은 대출 계좌로 보내는 이체로, 이자는 지출로 한 번에 두 건을 기록합니다. 이체는 소비에 잡히지 않고 이자만 지출에 잡힙니다.</p>
          <div class="lg-form-grid lg-form-grid-3">
            <div class="lg-field"><label for="lg-p-date">날짜</label><input id="lg-p-date" name="date" type="date" value="${ctx.esc(next?.date && next.date <= ctx.today ? next.date : ctx.today)}"></div>
            <div class="lg-field"><label for="lg-p-from">내는 계좌</label><select id="lg-p-from" name="fromId">${accountOptions(ctx.esc, ctx.book, '', {kinds: cashKinds})}</select></div>
            <div class="lg-field"><label for="lg-p-cat">이자 카테고리</label><select id="lg-p-cat" name="categoryId"><option value="">미분류</option>${categoryOptions(ctx.esc, ctx.book, interestCat?.id || '', {kind: 'expense'})}</select></div>
            <div class="lg-field"><label for="lg-p-principal">원금</label><input id="lg-p-principal" name="principal" inputmode="decimal" value="${ctx.esc(next?.principal ?? '')}"></div>
            <div class="lg-field"><label for="lg-p-interest">이자</label><input id="lg-p-interest" name="interest" inputmode="decimal" value="${ctx.esc(next?.interest ?? '')}"></div>
          </div>`,
      });
    },
    'loan-pay-save': async (ctx, form) => {
      const loanId = ctx.ui.accounts.paying;
      const loan = ctx.acc(loanId);
      const date = form.elements.date.value;
      const fromId = form.elements.fromId.value;
      const principal = evalAmount(form.elements.principal.value || '0');
      const interest = evalAmount(form.elements.interest.value || '0');
      if (!isDate(date)) return ctx.dialog.error('날짜를 실제 날짜로 적어 주세요.');
      if (!ctx.acc(fromId)) return ctx.dialog.error('내는 계좌를 골라 주세요.');
      if (
        ![principal, interest].every(n => Number.isFinite(n) && n >= 0 && n <= MAX_AMOUNT) ||
        principal + interest === 0
      )
        return ctx.dialog.error('원금과 이자를 0 이상의 숫자로 적어 주세요.');
      const base = {
        date,
        merchant: '',
        tags: [],
        memo: '',
        splits: [],
        trade: null,
        excluded: false,
        locked: true,
        source: 'manual',
      };
      const items = [];
      if (principal > 0)
        items.push({
          ...base,
          id: uuid(),
          kind: 'transfer',
          amount: principal,
          accountId: fromId,
          toAccountId: loanId,
          name: `${loan.name} 원금 상환`,
          categoryId: null,
        });
      if (interest > 0)
        items.push({
          ...base,
          id: uuid(),
          kind: 'expense',
          amount: interest,
          accountId: fromId,
          toAccountId: null,
          name: `${loan.name} 이자`,
          categoryId: form.elements.categoryId.value || null,
        });
      await ctx.tx.create(items, {
        message: `납입을 기록했습니다: 원금 ${ctx.won(principal)}, 이자 ${ctx.won(interest)}`,
      });
      ctx.dialog.close();
    },
  },
};
