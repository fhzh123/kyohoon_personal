// 설정: categorisation rules (conditions and actions, preview, apply to past transactions),
// the classifier's state, payday, hidden insights, backup and restore, CSV export.
// Spec 8-5: a restore shows what will change and is sent with the current revision.
import {card, categoryOptions, icon, option, uuid} from './ui.js';

const FIELDS = {
  name: '거래명',
  merchant: '가맹점',
  memo: '메모',
  amount: '금액',
  accountId: '계좌',
  kind: '유형',
};
const OPS = {
  contains: '포함',
  equals: '같음',
  starts: '시작',
  ends: '끝',
  regex: '정규식',
  gt: '보다 큼',
  lt: '보다 작음',
  empty: '비어 있음',
};
const ACTIONS = {
  category: '카테고리 지정',
  merchant: '가맹점 지정',
  tag: '태그 추가',
  exclude: '리포트 제외',
};
// The server refuses restore and preview bodies over 4,400,000 bytes (final review C).
export const MAX_BACKUP_BYTES = 4_400_000;
const BACKUP_LIMIT_TEXT = '백업 파일은 4,400,000바이트(약 4.4MB)까지 복원할 수 있습니다.';

/** Rule editor rows -> {rule} or {error}. */
export function validateRule(v, conditions, actions, existing = null) {
  const name = String(v.name || '').trim();
  if (!name) return {error: '규칙 이름을 적어 주세요.'};
  const conds = conditions.filter(c => c.field);
  if (!conds.length) return {error: '조건을 하나 이상 넣어 주세요.'};
  for (const c of conds) {
    if (!FIELDS[c.field] || !OPS[c.op]) return {error: '조건의 항목과 비교 방법을 골라 주세요.'};
    if (c.op !== 'empty' && String(c.value ?? '').trim() === '')
      return {error: `${FIELDS[c.field]} 조건의 값을 적어 주세요.`};
    if (
      (c.op === 'gt' || c.op === 'lt') &&
      !Number.isFinite(Number(String(c.value).replace(/,/g, '')))
    )
      return {error: '크기 비교에는 숫자를 적어 주세요.'};
    if (c.op === 'regex')
      try {
        new RegExp(c.value);
      } catch {
        return {error: `정규식이 올바르지 않습니다: ${c.value}`};
      }
  }
  const acts = actions.filter(a => a.type);
  if (!acts.length) return {error: '동작을 하나 이상 넣어 주세요.'};
  for (const a of acts)
    if (a.type !== 'exclude' && !String(a.value || '').trim())
      return {error: `${ACTIONS[a.type]} 값을 정해 주세요.`};
  return {
    rule: {
      order: 0,
      ...(existing || {}),
      id: existing?.id || uuid(),
      name: name.slice(0, 80),
      enabled: v.enabled !== false,
      match: v.match === 'any' ? 'any' : 'all',
      conditions: conds.map(c => ({
        field: c.field,
        op: c.op,
        value:
          c.op === 'gt' || c.op === 'lt'
            ? Number(String(c.value).replace(/,/g, ''))
            : c.op === 'empty'
              ? ''
              : String(c.value).trim(),
      })),
      actions: acts.map(a => ({
        type: a.type,
        value: a.type === 'exclude' ? true : String(a.value).trim(),
      })),
      stop: Boolean(v.stop),
    },
  };
}

/** What the enabled rules would change on existing, unlocked transactions: [{id, patch}]. */
export function ruleChanges(ctx, rules) {
  const out = [];
  if (!ctx.calc.has('applyRules')) return out;
  for (const t of ctx.txs) {
    if (t.locked) continue;
    const res = ctx.calc.applyRules(rules, t);
    if (!res?.matched?.length) continue;
    const next = res.tx || res;
    const patch = {};
    for (const k of ['categoryId', 'merchant', 'tags', 'excluded'])
      if (JSON.stringify(next[k]) !== JSON.stringify(t[k])) patch[k] = next[k];
    if (Object.keys(patch).length) out.push({id: t.id, patch});
  }
  return out;
}

const condRow = (ctx, c = {}) =>
  `<li class="lg-rule-row" data-cond><select name="cField" aria-label="조건 항목">${Object.entries(
    FIELDS,
  )
    .map(([k, l]) => option(ctx.esc, k, l, (c.field || 'name') === k))
    .join('')}</select><select name="cOp" aria-label="비교 방법">${Object.entries(OPS)
    .map(([k, l]) => option(ctx.esc, k, l, (c.op || 'contains') === k))
    .join(
      '',
    )}</select><input name="cValue" value="${ctx.esc(c.value ?? '')}" aria-label="조건 값" placeholder="값 (계좌·유형은 id나 expense 등)"><button type="button" class="lg-icon-btn" data-act="rule-row-remove" aria-label="이 조건 지우기">${icon('close')}</button></li>`;
const actRow = (ctx, a = {}) =>
  `<li class="lg-rule-row" data-action><select name="aType" aria-label="동작" data-change="rule-act-type">${Object.entries(
    ACTIONS,
  )
    .map(([k, l]) => option(ctx.esc, k, l, (a.type || 'category') === k))
    .join('')}</select>${
    (a.type || 'category') === 'category'
      ? `<select name="aValue" aria-label="카테고리"><option value="">고르기</option>${categoryOptions(ctx.esc, ctx.book, a.value || '')}</select>`
      : a.type === 'exclude'
        ? `<input type="hidden" name="aValue" value="true"><span class="lg-muted">값 없음</span>`
        : `<input name="aValue" value="${ctx.esc(a.value ?? '')}" aria-label="값">`
  }<button type="button" class="lg-icon-btn" data-act="rule-row-remove" aria-label="이 동작 지우기">${icon('close')}</button></li>`;

function ruleForm(ctx, r = {}) {
  const {esc} = ctx;
  return `<div class="lg-form-grid">
    <div class="lg-field"><label for="lg-r-name">이름</label><input id="lg-r-name" name="name" maxlength="80" value="${esc(r.name || '')}" required></div>
    <div class="lg-field"><label for="lg-r-match">조건 결합</label><select id="lg-r-match" name="match">${option(esc, 'all', '모두 만족', r.match !== 'any')}${option(esc, 'any', '하나라도 만족', r.match === 'any')}</select></div></div>
    <fieldset class="lg-fieldset"><legend>조건</legend><ul data-cond-list>${(r.conditions?.length ? r.conditions : [{}]).map(c => condRow(ctx, c)).join('')}</ul><button type="button" class="lg-text-btn" data-act="rule-cond-add">${icon('plus')}<span>조건 추가</span></button></fieldset>
    <fieldset class="lg-fieldset"><legend>동작</legend><ul data-act-list>${(r.actions?.length ? r.actions : [{}]).map(a => actRow(ctx, a)).join('')}</ul><button type="button" class="lg-text-btn" data-act="rule-act-add">${icon('plus')}<span>동작 추가</span></button></fieldset>
    <label class="lg-check"><input type="checkbox" name="stop"${r.stop ? ' checked' : ''}><span>이 규칙이 맞으면 다음 규칙은 보지 않기</span></label>
    <div class="lg-rule-preview" data-rule-preview aria-live="polite"></div>
    <button type="button" class="btn btn--secondary" data-act="rule-preview">${icon('eye')}<span>미리보기</span></button>`;
}

function readRule(ctx, form, existing) {
  const conditions = [...form.querySelectorAll('[data-cond]')].map(li => ({
    field: li.querySelector('[name=cField]').value,
    op: li.querySelector('[name=cOp]').value,
    value: li.querySelector('[name=cValue]').value,
  }));
  const actions = [...form.querySelectorAll('[data-action]')].map(li => ({
    type: li.querySelector('[name=aType]').value,
    value: li.querySelector('[name=aValue]')?.value,
  }));
  return validateRule(
    {
      name: form.elements.name.value,
      match: form.elements.match.value,
      stop: form.elements.stop.checked,
      enabled: existing ? existing.enabled !== false : true,
    },
    conditions,
    actions,
    existing,
  );
}

function rulesCard(ctx) {
  const {esc, book} = ctx;
  const rules = [...(book.rules || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
  const summary = r =>
    `${r.conditions.map(c => `${FIELDS[c.field] || c.field} ${OPS[c.op] || c.op}${c.op === 'empty' ? '' : ` “${c.value}”`}`).join(r.match === 'any' ? ' 또는 ' : ' 그리고 ')} → ${r.actions.map(a => (a.type === 'category' ? ctx.catName(a.value) : a.type === 'exclude' ? '리포트 제외' : `${ACTIONS[a.type]} ${a.value}`)).join(', ')}`;
  return card({
    title: '자동 분류 규칙',
    id: 'lg-rules-title',
    action: `<button type="button" class="lg-text-btn" data-act="rule-new">${icon('plus')}<span>규칙 추가</span></button>`,
    body: `<p class="lg-small lg-muted">새 거래를 넣을 때 위에서부터 적용됩니다. 직접 고친 거래는 바꾸지 않습니다.</p>${
      rules.length
        ? `<ol class="lg-rules">${rules
            .map(
              (r, i) =>
                `<li class="${r.enabled === false ? 'is-off' : ''}"><label class="lg-switch"><input type="checkbox" data-change="rule-toggle" data-id="${esc(r.id)}"${r.enabled !== false ? ' checked' : ''}><span class="sr-only">${esc(r.name)} 사용</span></label><div><strong>${esc(r.name)}</strong><span class="lg-small lg-muted">${esc(summary(r))}${r.stop ? ' · 여기서 멈춤' : ''}</span></div><span class="lg-row-actions"><button type="button" class="lg-icon-btn" data-act="rule-move" data-id="${esc(r.id)}" data-dir="-1" aria-label="${esc(r.name)} 위로"${i === 0 ? ' disabled' : ''}>↑</button><button type="button" class="lg-icon-btn" data-act="rule-move" data-id="${esc(r.id)}" data-dir="1" aria-label="${esc(r.name)} 아래로"${i === rules.length - 1 ? ' disabled' : ''}>↓</button><button type="button" class="lg-text-btn" data-act="rule-edit" data-id="${esc(r.id)}">수정</button></span></li>`,
            )
            .join(
              '',
            )}</ol><button type="button" class="btn btn--secondary" data-act="rules-apply">기존 거래에 규칙 적용</button>`
        : '<p class="lg-muted">규칙이 없습니다. 예: 거래명에 “스타벅스” 포함 → 카페 카테고리.</p>'
    }`,
  });
}

function classifierCard(ctx) {
  const s = ctx.book.settings?.classifier || {};
  const labeled = ctx.txs.filter(t => t.categoryId && ['expense', 'income'].includes(t.kind));
  const cats = new Set(labeled.map(t => t.categoryId)).size;
  const model = ctx.calc.classifier();
  const min = s.minSamples ?? 20;
  return card({
    title: '자동 분류 모델',
    id: 'lg-model-title',
    body: `<p>${model ? `<span class="lg-badge is-ok">학습됨</span> 분류된 거래 ${labeled.length.toLocaleString('ko-KR')}건, 카테고리 ${cats}개로 배웠습니다.` : `<span class="lg-badge is-info">대기</span> 분류된 거래가 ${min}건 이상, 카테고리가 2개 이상이면 미분류 거래에 카테고리를 제안합니다. 지금 ${labeled.length}건, ${cats}개.`}</p>
      <form class="lg-form-grid lg-form-grid-3" data-form="settings-classifier"><div class="lg-field"><label for="lg-s-min">최소 학습 건수</label><input id="lg-s-min" name="minSamples" type="number" min="5" max="1000" value="${ctx.esc(min)}"></div><div class="lg-field"><label for="lg-s-th">제안 기준 신뢰도 (%)</label><input id="lg-s-th" name="threshold" type="number" min="50" max="99" value="${ctx.esc(Math.round((s.threshold ?? 0.7) * 100))}"></div><div class="lg-field lg-field-end"><button type="submit" class="btn btn--secondary">저장</button></div></form>`,
  });
}

function generalCard(ctx) {
  const s = ctx.book.settings || {};
  const hidden = (ctx.book.dismissedInsights || []).length;
  return card({
    title: '기본 설정',
    id: 'lg-general-title',
    body: `<form class="lg-form-grid lg-form-grid-4" data-form="settings-general"><div class="lg-field"><label for="lg-s-payday">내 급여일</label><input id="lg-s-payday" name="payday" type="number" min="1" max="31" value="${ctx.esc(s.payday ?? 25)}"></div><div class="lg-field"><label for="lg-s-spouse-payday">아내 급여일</label><input id="lg-s-spouse-payday" name="spousePayday" type="number" min="1" max="31" placeholder="미설정" value="${ctx.esc(s.spousePayday ?? '')}"></div><div class="lg-field"><label for="lg-s-msd">한 달 시작일</label><input id="lg-s-msd" name="monthStartDay" type="number" min="1" max="28" value="${ctx.esc(s.monthStartDay ?? 1)}"></div><div class="lg-field lg-field-end"><button type="submit" class="btn btn--secondary">저장</button></div></form>${hidden ? `<p><button type="button" class="lg-text-btn" data-act="insights-restore">숨긴 인사이트 ${hidden}개 다시 보기</button></p>` : ''}`,
  });
}

function dataCard(ctx) {
  const pending = ctx.ui.settings.restore;
  // The "now" column is the ledger as it was when the preview was made (spec 8-5, review 3).
  const cur = pending?.current || {
    accounts: (ctx.book.accounts || []).length,
    categories: (ctx.book.categories || []).length,
    bills: (ctx.book.bills || []).length,
    goals: (ctx.book.goals || []).length,
    transactions: ctx.txs.length,
  };
  const labels = {
    accounts: '계좌',
    categories: '카테고리',
    bills: '청구서',
    goals: '목표',
    transactions: '거래',
  };
  const preview = pending
    ? `<div class="lg-restore" role="region" aria-labelledby="lg-restore-title"><h3 id="lg-restore-title" class="lg-h3" tabindex="-1">복원하면 이렇게 바뀝니다</h3><p class="lg-small lg-muted">${ctx.esc(pending.fileName)}${pending.exportedAt ? ` · ${ctx.esc(pending.exportedAt)} 백업` : ''}</p><table class="lg-table"><thead><tr><th scope="col">항목</th><th scope="col" class="is-num">지금</th><th scope="col" class="is-num">복원 후</th></tr></thead><tbody>${Object.entries(
        labels,
      )
        .map(
          ([k, l]) =>
            `<tr><th scope="row">${l}</th><td class="is-num">${cur[k].toLocaleString('ko-KR')}</td><td class="is-num">${pending.counts[k].toLocaleString('ko-KR')}${pending.counts[k] !== cur[k] ? ` <span class="lg-muted">(${pending.counts[k] > cur[k] ? '+' : '−'}${Math.abs(pending.counts[k] - cur[k]).toLocaleString('ko-KR')})</span>` : ''}</td></tr>`,
        )
        .join(
          '',
        )}</tbody></table>${pending.unlinked ? `<p class="lg-small">연결이 끊긴 납부 기록 ${pending.unlinked.toLocaleString('ko-KR')}건은 납부 상태만 남깁니다.</p>` : ''}<p class="lg-warn-text">지금 가계부의 모든 내용이 백업 내용으로 바뀝니다. 되돌리려면 먼저 지금 상태를 백업해 두세요.</p><div class="lg-row-actions"><button type="button" class="btn btn--secondary" data-act="restore-cancel">취소</button>${pending.blocked ? '<p class="lg-error" role="alert">미리보기 응답에 revision이 없어 복원을 확정할 수 없습니다. 파일을 다시 골라 주세요.</p>' : ''}<button type="button" class="btn btn--primary lg-danger-fill" data-act="restore-confirm"${pending.blocked ? ' disabled' : ''}>복원 확정</button></div></div>`
    : '';
  return card({
    title: '백업·복원·내보내기',
    id: 'lg-data-title',
    body: `<div class="lg-row-actions lg-wrap"><a class="btn btn--secondary" href="/api/ledger/backup.json" download data-act-follow="1">${icon('download')}<span>백업 내려받기 (JSON)</span></a><a class="btn btn--secondary" href="/api/ledger/export.csv" download data-act-follow="1">${icon('download')}<span>거래 CSV 내보내기</span></a><label class="btn btn--secondary lg-file-btn">${icon('upload')}<span>백업에서 복원…</span><input type="file" accept="application/json,.json" data-change="restore-file" class="sr-only"></label></div>${preview}`,
  });
}

/** Parsed backup -> {counts, data} or {error}. Format from spec 8-5. */
/**
 * The restore request, built from the fields the server takes and nothing else, so a dryRun or
 * any other key in the uploaded file never reaches the confirm.
 */
const byteLength = text => new TextEncoder().encode(text).length;

export function restoreBody(data, revision, {dryRun = false} = {}) {
  const body = {
    format: data.format,
    formatVersion: data.formatVersion,
    book: data.book,
    transactions: data.transactions,
    revision: revision ?? null,
  };
  if (dryRun) body.dryRun = true;
  return body;
}

export function inspectBackup(data) {
  if (!data || typeof data !== 'object') return {error: '백업 파일이 아닙니다.'};
  if (data.format !== 'kyohoon-ledger') return {error: '이 사이트의 가계부 백업 파일이 아닙니다.'};
  if (data.formatVersion !== 1)
    return {error: `지원하지 않는 백업 버전입니다 (${data.formatVersion}).`};
  if (!data.book || typeof data.book !== 'object' || !Array.isArray(data.transactions))
    return {error: '백업에 book이나 transactions가 없습니다.'};
  const ids = new Set();
  for (const t of data.transactions) {
    if (!t || typeof t.id !== 'string') return {error: 'id가 없는 거래가 있습니다.'};
    if (ids.has(t.id)) return {error: `같은 id의 거래가 두 번 있습니다: ${t.id}`};
    ids.add(t.id);
  }
  const b = data.book;
  return {
    counts: {
      accounts: (b.accounts || []).length,
      categories: (b.categories || []).length,
      bills: (b.bills || []).length,
      goals: (b.goals || []).length,
      transactions: data.transactions.length,
    },
    data,
  };
}

export default {
  id: 'settings',
  label: '설정',
  render(ctx) {
    return `<div class="lg-settings">${rulesCard(ctx)}<div class="lg-grid-2">${classifierCard(ctx)}${generalCard(ctx)}</div>${dataCard(ctx)}</div>`;
  },
  actions: {
    'rule-new': ctx => {
      ctx.ui.settings.editing = null;
      ctx.dialog.open({title: '규칙 추가', form: 'rule-save', wide: true, body: ruleForm(ctx)});
    },
    'rule-edit': (ctx, el) => {
      const r = ctx.book.rules.find(x => x.id === el.dataset.id);
      ctx.ui.settings.editing = r.id;
      ctx.dialog.open({
        title: '규칙 수정',
        form: 'rule-save',
        wide: true,
        body: ruleForm(ctx, r),
        danger: `<button type="button" class="btn btn--secondary lg-danger" data-act="rule-delete" data-id="${ctx.esc(r.id)}">${icon('trash')}<span>삭제</span></button>`,
      });
    },
    'rule-cond-add': (ctx, el) =>
      el
        .closest('fieldset')
        .querySelector('[data-cond-list]')
        .insertAdjacentHTML('beforeend', condRow(ctx)),
    'rule-act-add': (ctx, el) =>
      el
        .closest('fieldset')
        .querySelector('[data-act-list]')
        .insertAdjacentHTML('beforeend', actRow(ctx)),
    'rule-row-remove': (ctx, el) => el.closest('li').remove(),
    'rule-act-type': (ctx, el) => {
      el.closest('li').outerHTML = actRow(ctx, {type: el.value});
    },
    'rule-preview': (ctx, el) => {
      const form = el.closest('form');
      const existing = ctx.ui.settings.editing
        ? ctx.book.rules.find(r => r.id === ctx.ui.settings.editing)
        : null;
      const {rule, error} = readRule(ctx, form, existing);
      const out = form.querySelector('[data-rule-preview]');
      if (error) return ctx.dialog.error(error);
      ctx.dialog.error('');
      const hits = ctx.txs.filter(
        t => ctx.calc.applyRules([{...rule, enabled: true}], t)?.matched?.length,
      );
      out.innerHTML = `<p><strong>${hits.length.toLocaleString('ko-KR')}건</strong>이 이 규칙에 맞습니다${hits.some(t => t.locked) ? ' (직접 고친 거래는 바뀌지 않음)' : ''}.</p><ul class="lg-small">${hits
        .slice(0, 5)
        .map(
          t =>
            `<li>${ctx.esc(t.date)} · ${ctx.esc(t.name || t.merchant)} · ${ctx.won(t.amount)}</li>`,
        )
        .join('')}</ul>`;
    },
    'rule-save': async (ctx, form) => {
      const id = ctx.ui.settings.editing;
      const existing = id ? ctx.book.rules.find(r => r.id === id) : null;
      const {rule, error} = readRule(ctx, form, existing);
      if (error) return ctx.dialog.error(error);
      if (!existing) rule.order = (ctx.book.rules || []).length;
      await ctx.saveBook(
        book => {
          book.rules = existing
            ? book.rules.map(r => (r.id === id ? rule : r))
            : [...(book.rules || []), rule];
        },
        {message: existing ? '규칙을 고쳤습니다.' : '규칙을 추가했습니다.'},
      );
      ctx.dialog.close();
    },
    'rule-delete': async (ctx, el) => {
      if (!ctx.confirm('이 규칙을 지울까요? 이미 분류된 거래는 그대로 남습니다.')) return;
      await ctx.saveBook(
        book => {
          book.rules = book.rules.filter(r => r.id !== el.dataset.id);
        },
        {message: '규칙을 지웠습니다.'},
      );
      ctx.dialog.close();
    },
    'rule-toggle': (ctx, el) =>
      ctx.saveBook(
        book => {
          book.rules.find(r => r.id === el.dataset.id).enabled = el.checked;
        },
        {message: el.checked ? '규칙을 켰습니다.' : '규칙을 껐습니다.'},
      ),
    'rule-move': (ctx, el) =>
      ctx.saveBook(
        book => {
          const list = [...book.rules].sort((a, b) => (a.order || 0) - (b.order || 0));
          const i = list.findIndex(r => r.id === el.dataset.id);
          const j = i + Number(el.dataset.dir);
          if (j < 0 || j >= list.length) return;
          [list[i], list[j]] = [list[j], list[i]];
          list.forEach((r, n) => (r.order = n));
          book.rules = list;
        },
        {message: ''},
      ),
    'rules-apply': async ctx => {
      const rules = [...(ctx.book.rules || [])]
        .filter(r => r.enabled !== false)
        .sort((a, b) => (a.order || 0) - (b.order || 0));
      const changes = ruleChanges(ctx, rules);
      if (!changes.length) return ctx.toast('규칙으로 바뀔 거래가 없습니다.');
      if (!ctx.confirm(`거래 ${changes.length}건이 규칙대로 바뀝니다. 적용할까요?`)) return;
      const groups = new Map();
      for (const c of changes) {
        const key = JSON.stringify(c.patch);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(c.id);
      }
      for (const [key, ids] of groups) await ctx.tx.bulk({ids, patch: JSON.parse(key)});
      ctx.toast(`${changes.length}건에 규칙을 적용했습니다.`);
    },
    'settings-classifier': (ctx, form) => {
      const minSamples = Number(form.elements.minSamples.value);
      const threshold = Number(form.elements.threshold.value) / 100;
      if (!Number.isInteger(minSamples) || minSamples < 5 || minSamples > 1000)
        return ctx.toast('최소 학습 건수는 5~1000 사이로 적어 주세요.', {error: true});
      if (!(threshold >= 0.5 && threshold <= 0.99))
        return ctx.toast('신뢰도는 50~99 사이로 적어 주세요.', {error: true});
      return ctx.saveBook(book => {
        book.settings = {...(book.settings || {}), classifier: {minSamples, threshold}};
      });
    },
    'settings-general': (ctx, form) => {
      const payday = Number(form.elements.payday.value);
      const spouseRaw = String(form.elements.spousePayday?.value ?? '').trim();
      const spousePayday = spouseRaw === '' ? null : Number(spouseRaw);
      const monthStartDay = Number(form.elements.monthStartDay.value);
      if (!Number.isInteger(payday) || payday < 1 || payday > 31)
        return ctx.toast('내 급여일은 1~31 사이로 적어 주세요.', {error: true});
      if (
        spousePayday !== null &&
        (!Number.isInteger(spousePayday) || spousePayday < 1 || spousePayday > 31)
      )
        return ctx.toast('아내 급여일은 1~31 사이로 적어 주세요.', {error: true});
      if (!Number.isInteger(monthStartDay) || monthStartDay < 1 || monthStartDay > 28)
        return ctx.toast('한 달 시작일은 1~28 사이로 적어 주세요.', {error: true});
      return ctx.saveBook(book => {
        book.settings = {...(book.settings || {}), payday, spousePayday, monthStartDay};
      });
    },
    'insights-restore': ctx =>
      ctx.saveBook(
        book => {
          book.dismissedInsights = [];
        },
        {message: '숨긴 인사이트를 다시 보입니다.'},
      ),
    'restore-file': async (ctx, el) => {
      const file = el.files?.[0];
      el.value = '';
      if (!file) return;
      if (file.size > MAX_BACKUP_BYTES) return ctx.toast(BACKUP_LIMIT_TEXT, {error: true});
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        return ctx.toast('JSON 파일을 읽지 못했습니다.', {error: true});
      }
      const result = inspectBackup(data);
      if (result.error) return ctx.toast(result.error, {error: true});
      // The server checks the backup first (schema, ids, references, size) and says what it holds.
      // What is sent, not the file, is what the server measures.
      if (
        byteLength(JSON.stringify(restoreBody(data, ctx.revision, {dryRun: true}))) >
        MAX_BACKUP_BYTES
      )
        return ctx.toast(BACKUP_LIMIT_TEXT, {error: true});
      // The server checks the backup first (schema, ids, references, size) and says what it holds.
      const dry = await ctx.api('/api/ledger/restore', {
        method: 'POST',
        body: restoreBody(data, ctx.revision, {dryRun: true}),
        error: '백업 파일을 확인하지 못했습니다.',
      });
      const pv = dry.preview || {};
      ctx.ui.settings.restore = {
        ...result,
        data,
        // The confirm is sent with the revision this preview was made against, never a newer one;
        // null (an empty ledger) is kept as null. No revision field at all: no confirm.
        revision: dry && 'revision' in dry ? dry.revision : undefined,
        blocked: !dry || !('revision' in dry),
        counts: {
          ...result.counts,
          accounts: pv.accounts ?? result.counts.accounts,
          categories: pv.categories ?? result.counts.categories,
          transactions: pv.transactions ?? result.counts.transactions,
        },
        current: {
          accounts: pv.currentAccounts ?? (ctx.book.accounts || []).length,
          categories: (ctx.book.categories || []).length,
          bills: (ctx.book.bills || []).length,
          goals: (ctx.book.goals || []).length,
          transactions: pv.currentTransactions ?? ctx.txs.length,
        },
        fileName: file.name,
        exportedAt: data.exportedAt || '',
        // Bill payments whose transaction is not in the backup keep only their paid state.
        unlinked: Array.isArray(pv.unlinkedPayments)
          ? pv.unlinkedPayments.length
          : Number(pv.unlinkedPayments) || 0,
      };
      ctx.render();
      ctx.root.querySelector('#lg-restore-title')?.focus?.();
    },
    'restore-cancel': ctx => {
      ctx.ui.settings.restore = null;
      ctx.render();
    },
    'restore-confirm': async (ctx, el) => {
      const pending = ctx.ui.settings.restore;
      if (!pending || el.disabled) return;
      if (pending.blocked || pending.revision === undefined)
        throw new Error(
          '미리보기에서 지금 가계부의 revision을 받지 못해 복원할 수 없습니다. 다시 시도해 주세요.',
        );
      // Final-2: the confirm body as it will be sent, preview revision included, against the limit.
      const body = restoreBody(pending.data, pending.revision);
      if (byteLength(JSON.stringify(body)) > MAX_BACKUP_BYTES) throw new Error(BACKUP_LIMIT_TEXT);
      el.disabled = true;
      let result;
      try {
        result = await ctx.api('/api/ledger/restore', {
          method: 'POST',
          body,
          error: '복원하지 못했습니다.',
        });
      } catch (error) {
        if (error.status !== 409) {
          el.disabled = false;
          throw error;
        }
        // The ledger changed after the preview: what was shown is no longer what would happen.
        ctx.ui.settings.restore = null;
        await ctx.reload();
        throw new Error(
          '미리보기 뒤에 가계부가 바뀌었습니다. 바뀐 내용을 확인한 뒤 백업 파일을 다시 골라 주세요.',
        );
      }
      if (!result || result.preview || typeof result.revision !== 'string')
        throw new Error('복원이 끝났다는 응답을 받지 못했습니다. 새로 불러와 확인해 주세요.');
      ctx.ui.settings.restore = null;
      await ctx.reload();
      ctx.toast('백업에서 복원했습니다.');
    },
  },
};
