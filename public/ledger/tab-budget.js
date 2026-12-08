// 예산: one month at a time. Expected income and total budget, a bar per category (over budget is
// said in words as well as colour), rollover, today's allowance, copying last month, and the
// category list itself (parent / child, colour, merge).
import {dates, evalAmount, formatMonth, isMonth} from './state.js';
import {bar, card, icon, option, stat, uuid, categoryOptions, emptyState} from './ui.js';
import {PALETTE} from './charts.js';

const STATUS = {ok: '여유', warn: '주의', over: '초과'};

function categoriesCard(ctx) {
  const {esc, book} = ctx;
  const cats = book.categories || [];
  const used = id =>
    ctx.txs.some(t => t.categoryId === id || (t.splits || []).some(s => s.categoryId === id));
  const row = (c, child) =>
    `<li class="lg-cat-row${child ? ' is-child' : ''}"><span><i class="lg-swatch" style="background:${esc(c.color || 'var(--k-graphite)')}"></i>${c.icon ? esc(c.icon) + ' ' : ''}${esc(c.name)}</span><span class="lg-cat-actions"><button type="button" class="lg-text-btn" data-act="cat-edit" data-id="${esc(c.id)}">수정</button><button type="button" class="lg-text-btn" data-act="cat-merge" data-id="${esc(c.id)}">병합</button>${used(c.id) || cats.some(x => x.parentId === c.id) ? '' : `<button type="button" class="lg-text-btn lg-danger" data-act="cat-delete" data-id="${esc(c.id)}">삭제</button>`}</span></li>`;
  const tree = kind =>
    cats
      .filter(c => !c.parentId && c.kind === kind)
      .map(
        p =>
          row(p, false) +
          cats
            .filter(c => c.parentId === p.id)
            .map(c => row(c, true))
            .join(''),
      )
      .join('');
  return card({
    title: '카테고리',
    id: 'lg-cats-title',
    action: `<button type="button" class="lg-text-btn" data-act="cat-new">${icon('plus')}<span>추가</span></button>`,
    body: cats.length
      ? `<div class="lg-grid-2 lg-cats"><div><h3 class="lg-h3">지출</h3><ul class="lg-cat-list">${tree('expense')}</ul></div><div><h3 class="lg-h3">수입</h3><ul class="lg-cat-list">${tree('income')}</ul></div></div>`
      : '<p class="lg-muted">카테고리가 없습니다. 추가해 주세요.</p>',
  });
}

function categoryForm(ctx, c = {}) {
  const {esc, book} = ctx;
  const kind = c.kind || 'expense';
  return `<div class="lg-form-grid">
    <div class="lg-field"><label for="lg-c-name">이름</label><input id="lg-c-name" name="name" maxlength="40" value="${esc(c.name || '')}" required></div>
    <div class="lg-field"><label for="lg-c-kind">구분</label><select id="lg-c-kind" name="kind">${option(esc, 'expense', '지출', kind === 'expense')}${option(esc, 'income', '수입', kind === 'income')}</select></div>
    <div class="lg-field"><label for="lg-c-parent">상위 카테고리</label><select id="lg-c-parent" name="parentId"><option value="">없음 (대분류)</option>${categoryOptions(esc, {categories: (book.categories || []).filter(x => x.id !== c.id)}, c.parentId || '', {parentsOnly: true})}</select></div>
    <div class="lg-field"><label for="lg-c-icon">아이콘 (대분류, 이모지 한 글자)</label><input id="lg-c-icon" name="icon" maxlength="8" value="${esc(c.icon || '')}" autocomplete="off"></div>
    <div class="lg-field"><label for="lg-c-color">색</label><input id="lg-c-color" name="color" type="color" value="${esc(c.color || PALETTE[(book.categories || []).length % PALETTE.length])}"></div>
  </div>`;
}

export default {
  id: 'budget',
  label: '예산',
  render(ctx) {
    const {esc, calc, today, book} = ctx;
    const month = ctx.ui.budget.month || dates.month(today);
    const s = calc.budgetStatus(month, today);
    const plan = book.budgets?.[month] || null;
    const prev = dates.shiftMonth(month, -1);
    const head = `<div class="lg-toolbar"><div class="lg-month-nav"><button type="button" class="lg-icon-btn" data-act="budget-month" data-shift="-1" aria-label="이전 달">${icon('left')}</button><h2 class="lg-month-title" aria-live="polite">${esc(formatMonth(month))}</h2><button type="button" class="lg-icon-btn" data-act="budget-month" data-shift="1" aria-label="다음 달">${icon('right')}</button>${month !== dates.month(today) ? '<button type="button" class="lg-text-btn" data-act="budget-month" data-shift="0">이번 달</button>' : ''}</div><span class="lg-spacer"></span>${book.budgets?.[prev] ? `<button type="button" class="btn btn--secondary" data-act="budget-copy">${esc(formatMonth(prev))} 예산 복사</button>` : ''}</div>`;
    const expenseParents = (book.categories || []).filter(c => c.kind === 'expense' && !c.parentId);
    const settings = `<form class="lg-card lg-budget-plan" data-form="budget-plan" aria-label="이달 예산 계획"><div class="lg-form-grid lg-form-grid-3">
        <div class="lg-field"><label for="lg-b-income">예상 수입</label><input id="lg-b-income" name="expectedIncome" inputmode="decimal" value="${esc(plan?.expectedIncome ?? '')}" placeholder="0"></div>
        <div class="lg-field"><label for="lg-b-total">총예산</label><input id="lg-b-total" name="total" inputmode="decimal" value="${esc(plan?.total ?? '')}" placeholder="0"></div>
        <div class="lg-field lg-field-end"><button type="submit" class="btn btn--primary">저장</button></div></div></form>`;
    if (!s) return `${head}${settings}<p class="lg-error">예산을 계산하지 못했습니다.</p>`;
    const ratio = s.total ? s.spent / s.total : 0;
    const summary = `<section class="lg-card lg-budget-summary" aria-label="예산 요약">
      ${stat('쓴 돈', ctx.money(s.spent, {sign: 'out'}), s.total ? `총예산 ${ctx.won(s.total)}의 ${Math.round(ratio * 100)}%` : '총예산 없음')}
      ${stat('남은 예산', ctx.money(s.remaining, {sign: s.remaining < 0 ? 'auto' : ''}), s.remaining < 0 ? '초과했습니다' : '')}
      ${stat('하루 권장 소비', ctx.money(Math.max(0, s.dailyAllowance || 0)), month === dates.month(today) ? '남은 날 기준' : '')}
      ${stat('예상 수입', ctx.money(s.expectedIncome || 0))}
      ${s.total ? `<div class="lg-span-all">${bar(ratio, ratio > 1 ? 'over' : ratio > 0.85 ? 'warn' : 'ok', '총예산 사용률')}</div>` : ''}
    </section>`;
    const lineMap = new Map((s.lines || []).map(l => [l.categoryId, l]));
    const lines = expenseParents
      .map(c => {
        const l = lineMap.get(c.id) || {
          categoryId: c.id,
          budget: 0,
          carried: 0,
          spent: 0,
          remaining: 0,
          pct: 0,
          status: 'ok',
        };
        const avail = (l.budget || 0) + (l.carried || 0);
        return `<li class="lg-bline is-${esc(l.status)}">
          <div class="lg-bline-name"><i class="lg-swatch" style="background:${esc(c.color || 'var(--k-graphite)')}"></i><strong>${esc(c.name)}</strong>${l.status !== 'ok' ? `<span class="lg-badge is-${l.status === 'over' ? 'alert' : 'warn'}">${STATUS[l.status]}</span>` : ''}</div>
          <div class="lg-bline-bar">${bar(avail ? l.spent / avail : l.spent ? 1 : 0, l.status, `${c.name} 예산 사용률`)}<span class="lg-small lg-muted">${ctx.won(l.spent)} 씀${avail ? ` / ${ctx.won(avail)}` : ''}${l.carried ? ` (이월 ${l.carried > 0 ? '+' : '−'}${ctx.won(Math.abs(l.carried))})` : ''} · ${l.remaining < 0 ? `<strong>${ctx.won(-l.remaining)} 초과</strong>` : `${ctx.won(l.remaining)} 남음`}</span></div>
          <div class="lg-bline-edit"><label class="sr-only" for="lg-bl-${esc(c.id)}">${esc(c.name)} 예산</label><input id="lg-bl-${esc(c.id)}" inputmode="decimal" value="${esc(plan?.lines?.[c.id] ?? '')}" placeholder="예산" data-change="budget-line" data-id="${esc(c.id)}"><label class="lg-check lg-small"><input type="checkbox" data-change="budget-rollover" data-id="${esc(c.id)}"${plan?.rollover?.[c.id] ? ' checked' : ''}><span>이월</span></label></div>
        </li>`;
      })
      .join('');
    return `${head}<div class="lg-budget">${summary}${settings}
      <section class="lg-card" aria-labelledby="lg-bl-title"><div class="lg-card-head"><h2 id="lg-bl-title">카테고리별 예산</h2><span class="lg-muted lg-small">하위 카테고리 지출은 대분류에 합산됩니다. 이월을 켜면 남거나 넘친 금액이 다음 달로 넘어갑니다.</span></div>
      ${expenseParents.length ? `<ul class="lg-blines">${lines}</ul>` : emptyState(esc, {title: '지출 카테고리가 없습니다', body: '아래에서 카테고리를 먼저 추가해 주세요.'})}</section>
      ${categoriesCard(ctx)}</div>`;
  },
  actions: {
    'budget-month': (ctx, el) => {
      const shift = Number(el.dataset.shift);
      const cur = ctx.ui.budget.month || dates.month(ctx.today);
      ctx.ui.budget.month = shift === 0 ? dates.month(ctx.today) : dates.shiftMonth(cur, shift);
      ctx.render();
    },
    'budget-plan': (ctx, form) => {
      const month = ctx.ui.budget.month || dates.month(ctx.today);
      const income =
        form.elements.expectedIncome.value === ''
          ? 0
          : evalAmount(form.elements.expectedIncome.value);
      const total = form.elements.total.value === '' ? 0 : evalAmount(form.elements.total.value);
      if (![income, total].every(n => Number.isFinite(n) && n >= 0))
        return ctx.toast('예상 수입과 총예산은 0 이상의 숫자로 적어 주세요.', {error: true});
      return ctx.saveBook(
        book => {
          const b = ensure(book, month);
          b.expectedIncome = income;
          b.total = total;
        },
        {message: `${formatMonth(month)} 예산을 저장했습니다.`},
      );
    },
    'budget-line': (ctx, el) => {
      const month = ctx.ui.budget.month || dates.month(ctx.today);
      const v = el.value.trim() === '' ? null : evalAmount(el.value);
      if (v != null && (!Number.isFinite(v) || v < 0))
        return ctx.toast('예산은 0 이상의 숫자로 적어 주세요.', {error: true});
      return ctx.saveBook(
        book => {
          const b = ensure(book, month);
          if (v == null) delete b.lines[el.dataset.id];
          else b.lines[el.dataset.id] = v;
        },
        {message: '예산을 저장했습니다.'},
      );
    },
    'budget-rollover': (ctx, el) => {
      const month = ctx.ui.budget.month || dates.month(ctx.today);
      return ctx.saveBook(
        book => {
          const b = ensure(book, month);
          if (el.checked) b.rollover[el.dataset.id] = true;
          else delete b.rollover[el.dataset.id];
        },
        {message: el.checked ? '이월을 켰습니다.' : '이월을 껐습니다.'},
      );
    },
    'budget-copy': async ctx => {
      const month = ctx.ui.budget.month || dates.month(ctx.today);
      const prev = dates.shiftMonth(month, -1);
      if (
        ctx.book.budgets?.[month] &&
        !ctx.confirm(`${formatMonth(month)} 예산을 ${formatMonth(prev)} 예산으로 덮어쓸까요?`)
      )
        return;
      const copy = ctx.calc.copyBudget(prev, month);
      if (!copy) return ctx.toast('예산을 복사하지 못했습니다.', {error: true});
      await ctx.saveBook(
        book => {
          book.budgets = {...(book.budgets || {}), [month]: copy};
        },
        {message: `${formatMonth(prev)} 예산을 복사했습니다.`},
      );
    },
    'cat-new': ctx => {
      ctx.ui.budget.editingCat = null;
      ctx.dialog.open({title: '카테고리 추가', form: 'cat-save', body: categoryForm(ctx)});
    },
    'cat-edit': (ctx, el) => {
      const c = ctx.cat(el.dataset.id);
      ctx.ui.budget.editingCat = c.id;
      ctx.dialog.open({title: '카테고리 수정', form: 'cat-save', body: categoryForm(ctx, c)});
    },
    'cat-save': async (ctx, form) => {
      const id = ctx.ui.budget.editingCat;
      const name = form.elements.name.value.trim();
      if (!name) return ctx.dialog.error('이름을 적어 주세요.');
      if (name.length > 40) return ctx.dialog.error('이름은 40자까지 적을 수 있습니다.');
      const parentId = form.elements.parentId.value || null;
      const parent = parentId ? ctx.cat(parentId) : null;
      const kind = parent ? parent.kind : form.elements.kind.value;
      if (id && parentId && (ctx.book.categories || []).some(c => c.parentId === id))
        return ctx.dialog.error(
          '하위 카테고리가 있는 대분류는 다른 카테고리 아래로 옮길 수 없습니다.',
        );
      const color = /^#[0-9a-f]{6}$/i.test(form.elements.color.value)
        ? form.elements.color.value
        : '#6b7a8f';
      await ctx.saveBook(
        book => {
          const icon = parentId
            ? ''
            : [...String(form.elements.icon.value || '').trim()].slice(0, 2).join('');
          const next = {
            ...(id ? book.categories.find(c => c.id === id) : {}),
            id: id || uuid(),
            name,
            parentId,
            kind,
            color,
            icon,
          };
          book.categories = id
            ? book.categories.map(c => (c.id === id ? next : c))
            : [...(book.categories || []), next];
        },
        {message: id ? '카테고리를 고쳤습니다.' : '카테고리를 추가했습니다.'},
      );
      ctx.dialog.close();
    },
    'cat-delete': async (ctx, el) => {
      const c = ctx.cat(el.dataset.id);
      if (!ctx.confirm(`${c.name} 카테고리를 지울까요?`)) return;
      await ctx.saveBook(
        book => {
          book.categories = book.categories.filter(x => x.id !== c.id);
          for (const b of Object.values(book.budgets || {})) {
            delete b.lines?.[c.id];
            delete b.rollover?.[c.id];
          }
        },
        {message: '카테고리를 지웠습니다.'},
      );
    },
    'cat-merge': (ctx, el) => {
      const c = ctx.cat(el.dataset.id);
      ctx.ui.budget.merging = c.id;
      const targets = (ctx.book.categories || []).filter(
        x => x.id !== c.id && x.kind === c.kind && x.parentId !== c.id,
      );
      const count = ctx.txs.filter(
        t => t.categoryId === c.id || (t.splits || []).some(s => s.categoryId === c.id),
      ).length;
      ctx.dialog.open({
        title: `${c.name} 병합`,
        form: 'cat-merge-save',
        submit: '병합',
        body: `<p class="lg-help">${ctx.esc(c.name)}의 거래 ${count}건과 예산을 다른 카테고리로 옮기고 ${ctx.esc(c.name)}을(를) 지웁니다. 하위 카테고리는 대상 아래로 옮겨집니다.</p><div class="lg-field"><label for="lg-m-target">합칠 대상</label><select id="lg-m-target" name="target">${targets.map(x => option(ctx.esc, x.id, ctx.catName(x.id), false)).join('')}</select></div>`,
      });
    },
    'cat-merge-save': async (ctx, form) => {
      const from = ctx.ui.budget.merging;
      const to = form.elements.target.value;
      if (!to) return ctx.dialog.error('합칠 대상을 골라 주세요.');
      const target = ctx.cat(to);
      // One request (spec 8-8): the server moves the transactions while it saves the book.
      await ctx.saveBook(
        book => {
          book.categories = book.categories
            .filter(c => c.id !== from)
            .map(c =>
              c.parentId === from ? {...c, parentId: target.parentId ? target.parentId : to} : c,
            );
          for (const b of Object.values(book.budgets || {})) {
            if (b.lines?.[from] != null) {
              b.lines[to] = (b.lines[to] || 0) + b.lines[from];
              delete b.lines[from];
            }
            if (b.rollover?.[from]) {
              b.rollover[to] = true;
              delete b.rollover[from];
            }
          }
          for (const bill of book.bills || []) if (bill.categoryId === from) bill.categoryId = to;
          for (const rule of book.rules || [])
            for (const a of rule.actions || [])
              if (a.type === 'category' && a.value === from) a.value = to;
        },
        {message: `${ctx.catName(to)}(으)로 병합했습니다.`, merge: {categories: {[from]: to}}},
      );
      ctx.dialog.close();
    },
  },
};

function ensure(book, month) {
  if (!isMonth(month)) throw new Error('잘못된 달입니다.');
  book.budgets = book.budgets || {};
  const b = (book.budgets[month] = book.budgets[month] || {
    expectedIncome: 0,
    total: 0,
    lines: {},
    rollover: {},
  });
  b.lines = b.lines || {};
  b.rollover = b.rollover || {};
  return b;
}
