// 목표: a card per goal with progress, the monthly saving it needs, the pace of the last 90 days
// and a status in words; accounts earmarked for it; pause, finish and archive.
import {evalAmount, formatDay, isDate} from './state.js';
import {accountOptions, card, emptyState, icon, option, pct, uuid} from './ui.js';
import {ring} from './charts.js';

const STATUS = {
  on_track: ['순조로움', 'ok'],
  behind: ['뒤처짐', 'warn'],
  achieved: ['달성', 'ok'],
  no_deadline: ['기한 없음', 'info'],
  paused: ['일시정지', 'info'],
};

export function validateGoalForm(v, rows, existing = null, today) {
  const name = String(v.name || '').trim();
  if (!name) return {error: '목표 이름을 적어 주세요.'};
  if (name.length > 80) return {error: '이름은 80자까지 적을 수 있습니다.'};
  const target = evalAmount(v.target);
  if (!Number.isFinite(target) || target <= 0 || target > 1e13)
    return {error: '목표 금액을 0보다 큰 숫자로 적어 주세요.'};
  if (v.targetDate && !isDate(v.targetDate)) return {error: '목표 날짜를 실제 날짜로 적어 주세요.'};
  const allocations = [];
  for (const r of rows) {
    if (!r.accountId) continue;
    const amount = String(r.amount || '').trim() === '' ? null : evalAmount(r.amount);
    if (amount != null && (!Number.isFinite(amount) || amount < 0))
      return {error: '배정 금액은 0 이상의 숫자로 적거나 비워 두세요.'};
    if (allocations.some(a => a.accountId === r.accountId))
      return {error: '같은 계좌를 두 번 배정했습니다.'};
    allocations.push({accountId: r.accountId, amount});
  }
  return {
    goal: {
      status: 'active',
      createdAt: today,
      ...(existing || {}),
      id: existing?.id || uuid(),
      name,
      kind: v.kind === 'maintain' ? 'maintain' : 'one_time',
      target,
      targetDate: v.targetDate || null,
      allocations,
    },
  };
}

const allocRow = (ctx, a = {}) =>
  `<li class="lg-alloc-row"><select name="allocAccount" aria-label="배정할 계좌"><option value="">계좌 고르기</option>${accountOptions(ctx.esc, ctx.book, a.accountId || '', {kinds: ['cash', 'investment', 'crypto', 'other_asset']})}</select><input name="allocAmount" inputmode="decimal" value="${ctx.esc(a.amount ?? '')}" placeholder="비우면 잔액 전체" aria-label="배정 금액"><button type="button" class="lg-icon-btn" data-act="alloc-remove" aria-label="이 배정 지우기">${icon('close')}</button></li>`;

function goalForm(ctx, g = {}) {
  const {esc} = ctx;
  return `<div class="lg-form-grid">
    <div class="lg-field"><label for="lg-g-name">이름</label><input id="lg-g-name" name="name" maxlength="80" value="${esc(g.name || '')}" required></div>
    <div class="lg-field"><label for="lg-g-kind">종류</label><select id="lg-g-kind" name="kind">${option(esc, 'one_time', '한 번 모으기 (여행, 전세금)', g.kind !== 'maintain')}${option(esc, 'maintain', '유지하기 (비상금)', g.kind === 'maintain')}</select></div>
    <div class="lg-field"><label for="lg-g-target">목표 금액</label><input id="lg-g-target" name="target" inputmode="decimal" value="${esc(g.target ?? '')}" required></div>
    <div class="lg-field"><label for="lg-g-date">목표 날짜 (선택)</label><input id="lg-g-date" name="targetDate" type="date" value="${esc(g.targetDate || '')}"></div>
  </div>
  <fieldset class="lg-fieldset"><legend>계좌 배정 <span class="lg-muted">이 목표를 위해 따로 둔 돈이 있는 계좌. 금액을 비우면 계좌 잔액 전체를 배정합니다.</span></legend>
    <ul data-alloc-list>${(g.allocations?.length ? g.allocations : [{}]).map(a => allocRow(ctx, a)).join('')}</ul>
    <button type="button" class="lg-text-btn" data-act="alloc-add">${icon('plus')}<span>계좌 추가</span></button></fieldset>`;
}

export default {
  id: 'goals',
  label: '목표',
  render(ctx) {
    const {esc, calc, today, book} = ctx;
    const showArchived = ctx.ui.goals.showArchived;
    const goals = (book.goals || []).filter(g => showArchived || g.status !== 'archived');
    const archived = (book.goals || []).filter(g => g.status === 'archived').length;
    const head = `<div class="lg-toolbar"><span class="lg-spacer"></span>${archived ? `<label class="lg-check"><input type="checkbox" data-change="goals-archived"${showArchived ? ' checked' : ''}><span>보관한 목표 ${archived}개 보기</span></label>` : ''}<button type="button" class="btn btn--primary" data-act="goal-new">${icon('plus')}<span>목표 추가</span></button></div>`;
    if (!goals.length)
      return `${head}<section class="lg-card">${emptyState(esc, {image: 'ledger-empty-goals.webp', title: '아직 목표가 없습니다', body: '비상금, 여행, 전세금처럼 모으고 싶은 돈을 목표로 만들고 계좌를 배정해 보세요.'})}</section>`;
    const cards = goals
      .map(g => {
        const p = calc.goalProgress(g, today);
        if (!p) return '';
        const [label, tone] = STATUS[p.status] || ['', 'info'];
        const accs = (g.allocations || [])
          .map(
            a =>
              `${esc(ctx.accName(a.accountId))}${a.amount == null ? ' (전체)' : ` ${ctx.won(a.amount)}`}`,
          )
          .join(', ');
        return `<article class="lg-card lg-goal${g.status === 'archived' ? ' is-archived' : ''}" aria-labelledby="lg-goal-${esc(g.id)}">
          <div class="lg-goal-top">${ring(esc, p.pct / 100, {size: 88, label: `${g.name} 진행률 ${pct(p.pct)}`, center: pct(p.pct, 0)})}
            <div><h2 id="lg-goal-${esc(g.id)}">${esc(g.name)}</h2><span class="lg-badge is-${tone}">${label}</span>${g.kind === 'maintain' ? ' <span class="lg-chip is-plain">유지형</span>' : ''}
              <p class="lg-goal-amount">${ctx.money(p.saved)} <span class="lg-muted">/ ${ctx.won(p.target)}</span></p></div></div>
          <dl class="lg-dl lg-dl-compact">
            <div><dt>목표 날짜</dt><dd>${g.targetDate ? esc(formatDay(g.targetDate, {withYear: true, weekday: false})) : '없음'}</dd></div>
            <div><dt>월 필요 저축액</dt><dd>${p.monthlyNeeded == null ? '–' : ctx.money(p.monthlyNeeded)}</dd></div>
            <div><dt>최근 90일 속도</dt><dd>${ctx.money(p.pace90d, {sign: 'auto'})}<span class="lg-muted">/월</span></dd></div>
            <div><dt>예상 달성</dt><dd>${p.eta ? esc(formatDay(p.eta, {withYear: true, weekday: false})) : '–'}</dd></div>
          </dl>
          <p class="lg-small lg-muted">배정: ${accs || '없음 — 계좌를 배정해야 진행률이 계산됩니다'}</p>
          <div class="lg-row-actions"><button type="button" class="lg-text-btn" data-act="goal-edit" data-id="${esc(g.id)}">수정</button>
            ${g.status === 'archived' ? `<button type="button" class="lg-text-btn" data-act="goal-status" data-id="${esc(g.id)}" data-status="active">보관 해제</button>` : `<button type="button" class="lg-text-btn" data-act="goal-status" data-id="${esc(g.id)}" data-status="${g.status === 'paused' ? 'active' : 'paused'}">${g.status === 'paused' ? '재개' : '일시정지'}</button>${g.status !== 'done' ? `<button type="button" class="lg-text-btn" data-act="goal-status" data-id="${esc(g.id)}" data-status="done">완료</button>` : ''}<button type="button" class="lg-text-btn" data-act="goal-status" data-id="${esc(g.id)}" data-status="archived">보관</button>`}</div>
        </article>`;
      })
      .join('');
    return `${head}<div class="lg-goals">${cards}</div>`;
  },
  actions: {
    'goals-archived': (ctx, el) => {
      ctx.ui.goals.showArchived = el.checked;
      ctx.render();
    },
    'goal-new': ctx => {
      ctx.ui.goals.editing = null;
      ctx.dialog.open({title: '목표 추가', form: 'goal-save', wide: true, body: goalForm(ctx)});
    },
    'goal-edit': (ctx, el) => {
      const g = ctx.book.goals.find(x => x.id === el.dataset.id);
      ctx.ui.goals.editing = g.id;
      ctx.dialog.open({
        title: '목표 수정',
        form: 'goal-save',
        wide: true,
        body: goalForm(ctx, g),
        danger: `<button type="button" class="btn btn--secondary lg-danger" data-act="goal-delete" data-id="${ctx.esc(g.id)}">${icon('trash')}<span>삭제</span></button>`,
      });
    },
    'alloc-add': (ctx, el) => {
      const list = el.closest('fieldset').querySelector('[data-alloc-list]');
      list.insertAdjacentHTML('beforeend', allocRow(ctx));
      list.lastElementChild.querySelector('select').focus();
    },
    'alloc-remove': (ctx, el) => el.closest('li').remove(),
    'goal-save': async (ctx, form) => {
      const id = ctx.ui.goals.editing;
      const existing = id ? ctx.book.goals.find(g => g.id === id) : null;
      const rows = [...form.querySelectorAll('.lg-alloc-row')].map(li => ({
        accountId: li.querySelector('select').value,
        amount: li.querySelector('input').value,
      }));
      const v = Object.fromEntries(
        [...form.elements].filter(e => e.name).map(e => [e.name, e.value]),
      );
      const {goal, error} = validateGoalForm(v, rows, existing, ctx.today);
      if (error) return ctx.dialog.error(error);
      await ctx.saveBook(
        book => {
          book.goals = existing
            ? book.goals.map(g => (g.id === id ? goal : g))
            : [...(book.goals || []), goal];
        },
        {message: existing ? '목표를 고쳤습니다.' : `${goal.name} 목표를 만들었습니다.`},
      );
      ctx.dialog.close();
    },
    'goal-delete': async (ctx, el) => {
      if (!ctx.confirm('이 목표를 지울까요? 계좌와 거래는 그대로 남습니다.')) return;
      await ctx.saveBook(
        book => {
          book.goals = book.goals.filter(g => g.id !== el.dataset.id);
        },
        {message: '목표를 지웠습니다.'},
      );
      ctx.dialog.close();
    },
    'goal-status': (ctx, el) =>
      ctx.saveBook(
        book => {
          book.goals.find(g => g.id === el.dataset.id).status = el.dataset.status;
        },
        {
          message: {
            active: '다시 진행합니다.',
            paused: '일시정지했습니다.',
            done: '완료로 표시했습니다.',
            archived: '보관했습니다.',
          }[el.dataset.status],
        },
      ),
  },
};
