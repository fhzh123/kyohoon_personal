// 거래: quick entry (the amount box takes arithmetic, the name box suggests recent names), the
// list grouped by day, search and combined filters, bulk edit and delete, splits, transfers,
// rules applied on entry, category suggestions from the classifier, duplicate candidates (kept,
// deleted or merged into one), a category picker right in the list, transactions dated ahead
// (예정: they count from their own date) with an optional monthly repeat, receipts, and CSV import
// with a preview before anything is saved.
import {dates, evalAmount, formatDay, isDate} from './state.js';
import {TX_KINDS, accountOptions, categoryOptions, emptyState, icon, option, uuid} from './ui.js';

const MAX_AMOUNT = 1e12; // spec 8-9: one transaction is at most 1조 won
const MAX_CSV_BYTES = 2 * 1024 * 1024;
const MAX_CSV_ROWS = 5000;
const PAGE = 100;
const MAX_REPEAT = 36;
export const MAX_RECEIPTS = 5;

/* ------------------------------------------------------------------ pure helpers (tested) */

export const parseTags = text =>
  [
    ...new Set(
      String(text || '')
        .split(/[,\s]+/)
        .map(t => t.replace(/^#/, '').trim())
        .filter(Boolean),
    ),
  ].slice(0, 20);

/**
 * Form values -> {tx} or {error}. values are strings from the form; book gives the accounts.
 * The transaction carries a client uuid so a retried save cannot create it twice.
 */
export function validateTxForm(values, book, {id = null} = {}) {
  const kind = values.kind || 'expense';
  if (!TX_KINDS[kind]) return {error: '거래 유형을 골라 주세요.'};
  if (!isDate(values.date)) return {error: '날짜를 YYYY-MM-DD 형식의 실제 날짜로 적어 주세요.'};
  const amount = evalAmount(values.amount);
  if (!Number.isFinite(amount))
    return {error: '금액을 숫자나 계산식으로 적어 주세요. 예: 12000+3500'};
  if (amount < 0) return {error: '금액은 0보다 커야 합니다. 방향은 유형(지출·수입)으로 정합니다.'};
  if (amount === 0 && kind !== 'valuation') return {error: '금액은 0보다 커야 합니다.'};
  if (amount > MAX_AMOUNT)
    return {error: '금액이 너무 큽니다. 한 건에 1조 원까지 적을 수 있습니다.'};
  const accounts = book.accounts || [];
  if (!accounts.some(a => a.id === values.accountId)) return {error: '계좌를 골라 주세요.'};
  let toAccountId = null;
  if (kind === 'transfer') {
    if (!accounts.some(a => a.id === values.toAccountId))
      return {error: '이체는 받는 계좌를 골라 주세요.'};
    if (values.toAccountId === values.accountId)
      return {error: '보내는 계좌와 받는 계좌가 같습니다.'};
    toAccountId = values.toAccountId;
  }
  const name = String(values.name || '').trim();
  if (name.length > 200) return {error: '거래명은 200자까지 적을 수 있습니다.'};
  const memo = String(values.memo || '').trim();
  if (memo.length > 2000) return {error: '메모는 2,000자까지 적을 수 있습니다.'};
  const merchant = String(values.merchant || '')
    .trim()
    .slice(0, 200);
  const categoryId =
    kind === 'transfer' || kind === 'valuation' || !values.categoryId ? null : values.categoryId;
  if (categoryId && !(book.categories || []).some(c => c.id === categoryId))
    return {error: '없는 카테고리입니다.'};
  return {
    tx: {
      id: id || uuid(),
      date: values.date,
      kind,
      amount,
      accountId: values.accountId,
      toAccountId,
      name,
      merchant,
      categoryId,
      tags: parseTags(values.tags),
      memo,
      splits: [],
      trade: null,
      excluded: values.excluded === 'on' || values.excluded === true,
      locked: false,
      source: 'manual',
    },
  };
}

/** Splits from the edit form: every row needs an amount; together they must equal the total. */
export function validateSplits(rows, amount) {
  const splits = rows
    .filter(r => String(r.amount || '').trim() !== '' || r.categoryId)
    .map(r => ({
      amount: evalAmount(r.amount),
      categoryId: r.categoryId || null,
      memo: String(r.memo || '').trim(),
    }));
  if (!splits.length) return {splits: []};
  if (splits.length === 1)
    return {error: '분할은 두 줄 이상이어야 합니다. 한 줄이면 카테고리만 바꿔 주세요.'};
  if (splits.some(s => !Number.isFinite(s.amount) || s.amount <= 0))
    return {error: '분할 금액은 모두 0보다 커야 합니다.'};
  const sum = splits.reduce((s, x) => s + x.amount, 0);
  if (sum !== amount)
    return {
      error: `분할 금액의 합(${sum.toLocaleString('ko-KR')}원)이 거래 금액(${amount.toLocaleString('ko-KR')}원)과 달라요.`,
    };
  return {splits};
}

const descendants = (book, id) => {
  const out = new Set([id]);
  for (const c of book.categories || []) if (c.parentId === id) out.add(c.id);
  return out;
};

/**
 * Text for search matching: NFC, so Hangul saved as separate jamo (macOS file names, some CSV
 * exports) matches what a keyboard types, and lower case.
 */
const searchText = text =>
  String(text ?? '')
    .normalize('NFC')
    .toLowerCase();

/** The list's filters. Every field is optional; an empty filter keeps everything. */
export function filterTransactions(txs, f = {}, book = {categories: []}) {
  const q = searchText(f.q).trim();
  const min = f.min === '' || f.min == null ? null : evalAmount(f.min);
  const max = f.max === '' || f.max == null ? null : evalAmount(f.max);
  const cats = f.categoryId ? descendants(book, f.categoryId) : null;
  const tag = String(f.tag || '')
    .replace(/^#/, '')
    .trim();
  return txs.filter(t => {
    if (f.from && t.date < f.from) return false;
    if (f.to && t.date > f.to) return false;
    if (Number.isFinite(min) && t.amount < min) return false;
    if (Number.isFinite(max) && t.amount > max) return false;
    if (f.kind && t.kind !== f.kind) return false;
    if (f.accountId && t.accountId !== f.accountId && t.toAccountId !== f.accountId) return false;
    if (cats && !cats.has(t.categoryId) && !(t.splits || []).some(s => cats.has(s.categoryId)))
      return false;
    if (tag && !(t.tags || []).includes(tag)) return false;
    if (f.untagged && (t.tags || []).length) return false;
    if (
      f.uncategorized &&
      (t.categoryId || (t.splits || []).length || !['expense', 'income'].includes(t.kind))
    )
      return false;
    if (q) {
      const hay = searchText([t.name, t.merchant, t.memo, ...(t.tags || [])].join(' '));
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export const sortTransactions = txs =>
  [...txs].sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      (Number(b.seq) || 0) - (Number(a.seq) || 0) ||
      String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
  );

/** Applies rules through the core and keeps what the person chose by hand. */
export function withRules(ctx, tx, {keepCategory = false} = {}) {
  const rules = (ctx.book.rules || []).filter(r => r.enabled !== false);
  if (!rules.length || !ctx.calc.has('applyRules')) return tx;
  const res = ctx.calc.applyRules(rules, tx);
  if (!res) return tx;
  const {matched = [], ...rest} = res.tx ? {...res.tx, matched: res.matched} : res;
  const next = {...tx, ...rest};
  if (keepCategory && tx.categoryId) next.categoryId = tx.categoryId;
  if (matched.length && tx.source === 'manual') next.source = 'rule';
  return next;
}

/** How much a transaction carries: the fuller one of a duplicate pair is kept. */
const fullness = t =>
  [t.name, t.merchant, t.memo, t.categoryId].filter(Boolean).length +
  (t.tags || []).length +
  (t.splits || []).length +
  (t.attachments || []).length;

/**
 * A duplicate pair -> {keep, drop, patch}: the fuller transaction stays (the first on a tie) and
 * takes from the other whatever it lacks: name, merchant, memo, category, tags and receipts.
 */
export function mergeDuplicates(a, b) {
  const [keep, drop] = fullness(b) > fullness(a) ? [b, a] : [a, b];
  const patch = {};
  for (const key of ['name', 'merchant', 'memo'])
    if (!String(keep[key] || '').trim() && String(drop[key] || '').trim()) patch[key] = drop[key];
  if (
    !keep.categoryId &&
    !(keep.splits || []).length &&
    drop.categoryId &&
    keep.kind === drop.kind &&
    ['expense', 'income'].includes(keep.kind)
  )
    patch.categoryId = drop.categoryId;
  const tags = [...new Set([...(keep.tags || []), ...(drop.tags || [])])].slice(0, 20);
  if (tags.length !== (keep.tags || []).length) patch.tags = tags;
  const files = [...(keep.attachments || [])];
  for (const f of drop.attachments || [])
    if (files.length < MAX_RECEIPTS && !files.some(x => x.path === f.path)) files.push(f);
  if (files.length !== (keep.attachments || []).length) patch.attachments = files;
  return {keep, drop, patch};
}

/** One transaction -> it and its monthly repeats (times in all), each with its own id. */
export function repeatMonthly(tx, times) {
  const n = Math.max(1, Math.min(MAX_REPEAT, Math.floor(Number(times)) || 1));
  return Array.from({length: n}, (_, i) =>
    i === 0 ? tx : {...tx, id: uuid(), date: dates.addMonths(tx.date, i)},
  );
}

/** Dated after today: shown as 예정 and left out of balances and reports until its day. */
export const isScheduled = (t, today) => Boolean(today) && t.date > today;

/** Recent distinct names, newest first, with the last transaction for each (for suggestions). */
export function recentNames(txs, limit = 60) {
  const seen = new Map();
  for (const t of sortTransactions(txs)) {
    if (!t.name || seen.has(t.name)) continue;
    seen.set(t.name, t);
    if (seen.size >= limit) break;
  }
  return seen;
}

/**
 * Matches recent distinct transaction names against a live query (even 1 character).
 * Prefix matches come first, followed by substring matches, ordered by recency.
 */
export function matchRecentNames(txs, query, limit = 8) {
  const q = searchText(query).trim();
  if (!q) return [];
  const prefix = [];
  const contains = [];
  for (const [name, tx] of recentNames(txs, 500)) {
    const lower = searchText(name);
    if (lower.startsWith(q)) prefix.push({name, tx});
    else if (lower.includes(q)) contains.push({name, tx});
  }
  return [...prefix, ...contains].slice(0, limit);
}

/* ------------------------------------------------------------------ CSV column guess */
const GUESS = {
  date: /날짜|일자|거래일|이용일|승인일|date/i,
  name: /적요|내용|거래내용|가맹점|이용처|사용처|거래처|description|name/i,
  amount: /^(금액|이용금액|거래금액|승인금액|amount)$/i,
  withdrawal: /출금|지급|찾으신|withdraw/i,
  deposit: /입금|맡기신|deposit/i,
  memo: /메모|비고|memo|note/i,
};
export function guessMapping(headers) {
  const mapping = {};
  for (const [field, re] of Object.entries(GUESS)) {
    const i = headers.findIndex(
      (h, idx) => re.test(String(h).trim()) && !Object.values(mapping).includes(idx),
    );
    if (i >= 0) mapping[field] = i;
  }
  if (mapping.amount == null && mapping.withdrawal == null) {
    const i = headers.findIndex(h => /금액/.test(h));
    if (i >= 0) mapping.amount = i;
  }
  return mapping;
}

/* ------------------------------------------------------------------ render */

function quickAdd(ctx) {
  const {esc, book, today} = ctx;
  const ui = ctx.ui.transactions;
  const kind = ui.kind || 'expense';
  const accs = (book.accounts || []).filter(a => !a.archived);
  if (!accs.length)
    return `<section class="lg-card">${emptyState(esc, {
      image: 'ledger-empty-transactions.webp',
      title: '먼저 계좌를 추가해 주세요',
      body: '거래는 통장·카드 같은 계좌에 기록됩니다.',
      action:
        '<button type="button" class="btn btn--primary" data-act="goto" data-tab="accounts">계좌 추가하기</button>',
    })}</section>`;
  const lastAccount = ui.lastAccount && ctx.acc(ui.lastAccount) ? ui.lastAccount : accs[0].id;
  const kindRadios = ['expense', 'income', 'transfer']
    .map(
      k =>
        `<label class="lg-seg-radio"><input type="radio" name="kind" value="${k}"${k === kind ? ' checked' : ''} data-change="tx-kind"><span>${TX_KINDS[k]}</span></label>`,
    )
    .join('');
  return `<section class="lg-card lg-quick" aria-labelledby="lg-quick-title">
    <div class="lg-card-head"><h2 id="lg-quick-title">빠른 입력</h2><button type="button" class="lg-text-btn" data-act="csv-open">${icon('upload')}<span>CSV 가져오기</span></button></div>
    <form class="lg-quick-form" data-form="tx-add" novalidate>
      <fieldset class="lg-seg lg-seg-kind"><legend class="sr-only">유형</legend>${kindRadios}</fieldset>
      <div class="lg-field lg-f-date"><label for="lg-q-date">날짜</label><input id="lg-q-date" name="date" type="date" value="${esc(ui.lastDate || today)}" required></div>
      <div class="lg-field lg-f-amount"><label for="lg-q-amount">금액</label><input id="lg-q-amount" name="amount" inputmode="decimal" autocomplete="off" placeholder="12000+3500" required aria-describedby="lg-q-amount-hint" data-input="tx-amount-preview"><span class="lg-hint lg-num" id="lg-q-amount-hint" data-amount-preview>사칙연산 가능</span></div>
      <div class="lg-field lg-f-name">
        <label for="lg-q-name">거래명</label>
        <div class="lg-name-combo">
          <input id="lg-q-name" name="name" maxlength="200" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="lg-q-suggest" placeholder="예: 점심, 월급" data-input="tx-name-input" data-change="tx-name-pick">
          <ul id="lg-q-suggest" class="lg-name-suggest" role="listbox" aria-label="최근 거래명 추천" data-name-suggest hidden></ul>
        </div>
      </div>
      <div class="lg-field lg-f-account"><label for="lg-q-account">${kind === 'transfer' ? '보내는 계좌' : '계좌'}</label><select id="lg-q-account" name="accountId">${accountOptions(esc, book, lastAccount)}</select></div>
      ${
        kind === 'transfer'
          ? `<div class="lg-field lg-f-to"><label for="lg-q-to">받는 계좌</label><select id="lg-q-to" name="toAccountId"><option value="">고르기</option>${accountOptions(esc, book, '')}</select></div>`
          : `<div class="lg-field lg-f-cat"><label for="lg-q-cat">카테고리</label><select id="lg-q-cat" name="categoryId"><option value="">미분류</option>${categoryOptions(esc, book, ui.suggestCat || '', {kind})}</select><span class="lg-hint" data-cat-hint>${ui.suggestNote ? esc(ui.suggestNote) : ''}</span></div>`
      }
      <details class="lg-quick-more"><summary>메모·태그·반복</summary>
        <div class="lg-field"><label for="lg-q-merchant">가맹점</label><input id="lg-q-merchant" name="merchant" maxlength="200" autocomplete="off"></div>
        <div class="lg-field"><label for="lg-q-tags">태그</label><input id="lg-q-tags" name="tags" maxlength="300" autocomplete="off" placeholder="쉼표로 구분"></div>
        <div class="lg-field lg-span-2"><label for="lg-q-memo">메모</label><input id="lg-q-memo" name="memo" maxlength="2000" autocomplete="off"></div>
        <div class="lg-field"><label for="lg-q-repeat">매달 반복</label><select id="lg-q-repeat" name="repeat" aria-describedby="lg-q-repeat-hint">${[1, 2, 3, 4, 5, 6, 12, 24, 36].map(n => option(esc, n, n === 1 ? '반복 안 함' : `${n}개월`, n === 1)).join('')}</select></div>
        <p class="lg-hint lg-span-2" id="lg-q-repeat-hint">고른 날짜부터 매달 같은 날짜로 기록합니다. 오늘보다 뒤 날짜는 "예정"으로 두었다가 그날부터 잔액과 리포트에 넣습니다.</p>
      </details>
      <p class="lg-error lg-span-all" role="alert" data-quick-error hidden></p>
      <button type="submit" class="btn btn--primary lg-quick-submit">${icon('plus')}<span>기록</span></button>
    </form>
  </section>`;
}

function filterBar(ctx) {
  const {esc, book} = ctx;
  const f = ctx.ui.transactions.filter || {};
  const open = ctx.ui.transactions.filtersOpen;
  const active = Object.entries(f).filter(([k, v]) => k !== 'q' && v).length;
  return `<form class="lg-filter" data-form="tx-filter" role="search" aria-label="거래 검색과 필터">
    <div class="lg-search"><label for="lg-f-q" class="sr-only">검색</label>${icon('search')}<input id="lg-f-q" name="q" type="search" value="${esc(f.q || '')}" placeholder="거래명·가맹점·메모·태그 검색" autocomplete="off" data-input="tx-filter"></div>
    <button type="button" class="btn btn--secondary" data-act="tx-filters-toggle" aria-expanded="${Boolean(open)}" aria-controls="lg-filter-more">${icon('filter')}<span>필터${active ? ` <span class="lg-count">${active}</span>` : ''}</span></button>
    <div class="lg-filter-more" id="lg-filter-more"${open ? '' : ' hidden'}>
      <div class="lg-field"><label for="lg-f-from">시작일</label><input id="lg-f-from" name="from" type="date" value="${esc(f.from || '')}" data-change="tx-filter"></div>
      <div class="lg-field"><label for="lg-f-to">종료일</label><input id="lg-f-to" name="to" type="date" value="${esc(f.to || '')}" data-change="tx-filter"></div>
      <div class="lg-field"><label for="lg-f-min">최소 금액</label><input id="lg-f-min" name="min" inputmode="numeric" value="${esc(f.min || '')}" data-change="tx-filter"></div>
      <div class="lg-field"><label for="lg-f-max">최대 금액</label><input id="lg-f-max" name="max" inputmode="numeric" value="${esc(f.max || '')}" data-change="tx-filter"></div>
      <div class="lg-field"><label for="lg-f-kind">유형</label><select id="lg-f-kind" name="kind" data-change="tx-filter"><option value="">전체</option>${Object.entries(
        TX_KINDS,
      )
        .map(([k, l]) => option(esc, k, l, f.kind === k))
        .join('')}</select></div>
      <div class="lg-field"><label for="lg-f-acc">계좌</label><select id="lg-f-acc" name="accountId" data-change="tx-filter"><option value="">전체</option>${accountOptions(esc, book, f.accountId || '', {includeArchived: true})}</select></div>
      <div class="lg-field"><label for="lg-f-cat">카테고리</label><select id="lg-f-cat" name="categoryId" data-change="tx-filter"><option value="">전체</option>${categoryOptions(esc, book, f.categoryId || '')}</select></div>
      <div class="lg-field"><label for="lg-f-tag">태그</label><input id="lg-f-tag" name="tag" value="${esc(f.tag || '')}" autocomplete="off" data-change="tx-filter"></div>
      <label class="lg-check"><input type="checkbox" name="uncategorized"${f.uncategorized ? ' checked' : ''} data-change="tx-filter"><span>미분류만</span></label>
      <label class="lg-check"><input type="checkbox" name="untagged"${f.untagged ? ' checked' : ''} data-change="tx-filter"><span>태그 없는 것만</span></label>
      <button type="button" class="lg-text-btn" data-act="tx-filter-clear">필터 지우기</button>
    </div>
  </form>`;
}

function amountCell(ctx, t) {
  if (t.kind === 'expense') return ctx.money(t.amount, {sign: 'out'});
  if (t.kind === 'income') return ctx.money(t.amount, {sign: 'in'});
  if (t.kind === 'transfer') return `<span class="lg-num is-move">${ctx.won(t.amount)}</span>`;
  return `<span class="lg-num">${ctx.won(t.amount)}</span>`;
}

/** The category as a picker in the row, so a category is changed without opening the editor. */
function categoryPick(ctx, t, title) {
  const {esc} = ctx;
  const current = t.categoryId ? ctx.cat(t.categoryId) : null;
  // A refund is income filed under a spending category: then every category is offered.
  const kind = current && current.kind !== t.kind ? null : t.kind;
  return `<span class="lg-cat-pick${t.categoryId ? '' : ' is-empty'}"><i class="lg-swatch" style="background:${esc(current?.color || 'var(--k-graphite)')}"></i><select class="lg-cat-select" data-change="tx-inline-cat" data-id="${esc(t.id)}" aria-label="${esc(title)} 카테고리"><option value="">미분류</option>${categoryOptions(esc, ctx.book, t.categoryId || '', {kind})}</select></span>`;
}

function txRow(ctx, t, selected, suggestion) {
  const {esc} = ctx;
  const ahead = isScheduled(t, ctx.today);
  const title = t.name || t.merchant || TX_KINDS[t.kind];
  const where =
    t.kind === 'transfer'
      ? `${esc(ctx.accName(t.accountId))} → ${esc(ctx.accName(t.toAccountId))}`
      : esc(ctx.accName(t.accountId));
  let cat;
  if (t.kind === 'transfer' || t.kind === 'valuation' || t.kind === 'trade')
    cat = `<span class="lg-chip is-plain">${esc(TX_KINDS[t.kind])}</span>`;
  else if ((t.splits || []).length)
    cat = `<span class="lg-chip">${icon('split', 12)} 분할 ${t.splits.length}</span>`;
  else if (t.categoryId) cat = categoryPick(ctx, t, title);
  else
    cat = `${categoryPick(ctx, t, title)}${
      suggestion
        ? `<button type="button" class="lg-chip is-suggest" data-act="tx-suggest-accept" data-id="${esc(t.id)}" data-cat="${esc(suggestion.categoryId)}">제안: ${esc(ctx.catName(suggestion.categoryId))} ${Math.round(suggestion.confidence * 100)}% 적용</button>`
        : ''
    }`;
  const files = (t.attachments || []).length;
  const marks = `${ahead ? `<span class="lg-chip is-plan">${icon('clock', 12)} 예정</span>` : ''}${files ? `<span class="lg-chip is-plain" title="영수증 ${files}개">${icon('clip', 12)}<span class="sr-only">영수증</span> ${files}</span>` : ''}`;
  return `<li class="lg-tx${t.excluded ? ' is-excluded' : ''}${ahead ? ' is-scheduled' : ''}" data-id="${esc(t.id)}">
    <input type="checkbox" class="lg-tx-check" data-change="tx-select" data-id="${esc(t.id)}"${selected ? ' checked' : ''} aria-label="${esc(title)} 선택">
    <button type="button" class="lg-tx-main" data-act="tx-edit" data-id="${esc(t.id)}"><strong>${esc(title)}</strong><span class="lg-muted">${where}${t.merchant && t.name && t.merchant !== t.name ? ' · ' + esc(t.merchant) : ''}${t.memo ? ' · ' + esc(t.memo) : ''}</span></button>
    <span class="lg-tx-cat">${marks}${cat}${(t.tags || []).map(g => `<span class="lg-chip is-tag">#${esc(g)}</span>`).join('')}${t.excluded ? '<span class="lg-chip is-plain">리포트 제외</span>' : ''}</span>
    <span class="lg-tx-amount">${amountCell(ctx, t)}</span>
  </li>`;
}

function suggestionsFor(ctx, list) {
  const out = new Map();
  if (!ctx.calc.has('classify')) return out;
  const threshold = ctx.book.settings?.classifier?.threshold ?? 0.7;
  for (const t of list) {
    if (
      t.categoryId ||
      t.locked ||
      (t.splits || []).length ||
      !['expense', 'income'].includes(t.kind)
    )
      continue;
    const s = ctx.calc.classify(t);
    if (s && s.categoryId && s.confidence >= threshold) out.set(t.id, s);
  }
  return out;
}

/** The filtered list: 예정 (soonest first, all of them) and the rest (newest first, a page at a time). */
function visible(ctx) {
  const ui = ctx.ui.transactions;
  const all = sortTransactions(filterTransactions(ctx.txs, ui.filter, ctx.book));
  const ahead = all.filter(t => isScheduled(t, ctx.today)).reverse();
  const past = all.filter(t => !isScheduled(t, ctx.today));
  return {all, ahead, past, shown: past.slice(0, ui.limit || PAGE)};
}

function listSection(ctx) {
  const {esc} = ctx;
  const ui = ctx.ui.transactions;
  const selected = ui.selected || (ui.selected = new Set());
  const {all, ahead, past, shown} = visible(ctx);
  const suggestions = suggestionsFor(ctx, [...ahead, ...shown]);
  for (const id of selected) if (!ctx.txs.some(t => t.id === id)) selected.delete(id);
  if (!ctx.txs.length)
    return `<section class="lg-card">${emptyState(esc, {
      image: 'ledger-empty-transactions.webp',
      title: '첫 거래를 기록해 보세요',
      body: '위 빠른 입력에 금액과 거래명을 적거나, 은행·카드 CSV를 가져오면 됩니다.',
    })}</section>`;
  const byDay = list => {
    const groups = new Map();
    for (const t of list) {
      if (!groups.has(t.date)) groups.set(t.date, []);
      groups.get(t.date).push(t);
    }
    return groups;
  };
  const dayTotals = list => {
    const out = list.filter(t => t.kind === 'expense').reduce((s, t) => s + t.amount, 0);
    const inc = list.filter(t => t.kind === 'income').reduce((s, t) => s + t.amount, 0);
    return `${inc ? ctx.money(inc, {sign: 'in'}) : ''}${out ? ctx.money(out, {sign: 'out'}) : ''}`;
  };
  const bulk = selected.size
    ? `<div class="lg-bulk" role="region" aria-label="선택한 거래 일괄 처리"><strong>${selected.size}건 선택</strong>
        <label class="sr-only" for="lg-bulk-cat">카테고리로 바꾸기</label><select id="lg-bulk-cat" data-bulk-cat><option value="">카테고리 바꾸기…</option><option value="__none">미분류로</option>${categoryOptions(esc, ctx.book, '')}</select>
        <button type="button" class="btn btn--secondary" data-act="tx-bulk-cat">적용</button>
        <label class="sr-only" for="lg-bulk-tag">태그 추가</label><input id="lg-bulk-tag" data-bulk-tag placeholder="태그 추가" autocomplete="off">
        <button type="button" class="btn btn--secondary" data-act="tx-bulk-tag">추가</button>
        <button type="button" class="btn btn--secondary" data-act="tx-bulk-exclude">리포트 제외 전환</button>
        <button type="button" class="btn btn--secondary lg-danger" data-act="tx-bulk-delete">${icon('trash')}<span>삭제</span></button>
        <button type="button" class="lg-text-btn" data-act="tx-select-none">선택 해제</button></div>`
    : '';
  const everything = [...ahead, ...shown];
  const allChecked = everything.length && everything.every(t => selected.has(t.id));
  const days = list =>
    [...byDay(list)]
      .map(
        ([day, rows]) =>
          `<div class="lg-day"><h3 class="lg-day-head"><span>${esc(formatDay(day, {withYear: day.slice(0, 4) !== ctx.today.slice(0, 4)}))}</span><span class="lg-day-sum">${dayTotals(rows)}</span></h3><ul class="lg-tx-list">${rows.map(t => txRow(ctx, t, selected.has(t.id), suggestions.get(t.id))).join('')}</ul></div>`,
      )
      .join('');
  const aheadBlock = ahead.length
    ? `<div class="lg-ahead"><p class="lg-ahead-head">${icon('clock')}<strong>예정 ${ahead.length.toLocaleString('ko-KR')}건</strong><span class="lg-muted">날짜가 되면 잔액과 리포트에 들어갑니다</span></p>${days(ahead)}</div>`
    : '';
  return `<section class="lg-card lg-txlist" aria-labelledby="lg-list-title">
    <div class="lg-card-head"><h2 id="lg-list-title">거래 목록</h2><span class="lg-count" aria-live="polite">${all.length.toLocaleString('ko-KR')}건</span>
      <label class="lg-check"><input type="checkbox" data-change="tx-select-all"${allChecked ? ' checked' : ''}><span>보이는 거래 모두 선택</span></label></div>
    ${bulk}
    ${all.length ? aheadBlock + days(shown) : '<p class="lg-muted lg-pad">조건에 맞는 거래가 없습니다.</p>'}
    ${past.length > shown.length ? `<button type="button" class="btn btn--secondary lg-more" data-act="tx-more">더 보기 (${(past.length - shown.length).toLocaleString('ko-KR')}건 남음)</button>` : ''}
  </section>`;
}

function helpers(ctx) {
  const {esc} = ctx;
  const dups = (ctx.calc.findDuplicates() || []).filter(
    pair => !(ctx.ui.transactions.keptPairs || new Set()).has(pair.join('|')),
  );
  const uncategorized = ctx.txs.filter(
    t => !t.categoryId && ['expense', 'income'].includes(t.kind) && !(t.splits || []).length,
  );
  const suggestions = suggestionsFor(ctx, uncategorized);
  if (!dups.length && !suggestions.size) return '';
  const byId = new Map(ctx.txs.map(t => [t.id, t]));
  const line = t =>
    `${esc(formatDay(t.date))} · ${esc(t.name || t.merchant || '이름 없음')} · ${esc(ctx.accName(t.accountId))} · ${ctx.won(t.amount)}`;
  return `<div class="lg-helpers">
    ${
      suggestions.size
        ? `<details class="lg-card lg-detail"><summary><strong>자동 분류 제안 ${suggestions.size}건</strong><span class="lg-muted"> 지난 거래로 배운 추천입니다</span></summary>
          <ul class="lg-rows">${[...suggestions]
            .slice(0, 50)
            .map(
              ([id, s]) =>
                `<li><span>${line(byId.get(id))}</span><span>${esc(ctx.catName(s.categoryId))} <span class="lg-muted">${Math.round(s.confidence * 100)}%</span> <button type="button" class="lg-text-btn" data-act="tx-suggest-accept" data-id="${esc(id)}" data-cat="${esc(s.categoryId)}">적용</button></span></li>`,
            )
            .join('')}</ul>
          <button type="button" class="btn btn--secondary" data-act="tx-suggest-all">제안 모두 적용</button></details>`
        : ''
    }
    ${
      dups.length
        ? `<details class="lg-card lg-detail"><summary><strong>중복 후보 ${dups.length}쌍</strong><span class="lg-muted"> 같은 날짜·금액·계좌에 이름이 비슷한 거래</span></summary>
          <ul class="lg-dups">${dups
            .slice(0, 50)
            .map(pair => {
              const [a, b] = pair.map(id => byId.get(id));
              if (!a || !b) return '';
              return `<li><div>${line(a)} <button type="button" class="lg-text-btn lg-danger" data-act="tx-delete" data-id="${esc(a.id)}">이것 지우기</button></div><div>${line(b)} <button type="button" class="lg-text-btn lg-danger" data-act="tx-delete" data-id="${esc(b.id)}">이것 지우기</button></div><span class="lg-dup-acts"><button type="button" class="btn btn--secondary" data-act="tx-merge-pair" data-pair="${esc(pair.join('|'))}">${icon('merge')}<span>한 건으로 합치기</span></button><button type="button" class="lg-text-btn" data-act="tx-keep-pair" data-pair="${esc(pair.join('|'))}">둘 다 유지</button></span></li>`;
            })
            .join('')}</ul></details>`
        : ''
    }
  </div>`;
}

/* ------------------------------------------------------------------ receipts */
const RECEIPT_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'];
const MAX_RECEIPT_BYTES = 10_000_000;
// A phone photo is shrunk before it leaves the browser: a receipt reads fine at this size.
const SHRINK_OVER_BYTES = 2_500_000;
const RECEIPT_SIDE = 2400;
export const receiptUrl = path => '/api/ledger/receipts/' + path;

function receiptList(ctx, t) {
  const {esc} = ctx;
  const files = t.attachments || [];
  const items = files
    .map(f => {
      const url = esc(receiptUrl(f.path));
      const name = esc(f.name || '영수증');
      const preview = /\.pdf$/.test(f.path)
        ? `<span class="lg-receipt-pdf" aria-hidden="true">PDF</span>`
        : `<img src="${url}" alt="" width="64" height="64" loading="lazy" decoding="async">`;
      return `<li class="lg-receipt"><a href="${url}" target="_blank" rel="noopener">${preview}<span>${name}</span></a><button type="button" class="lg-icon-btn" data-act="receipt-remove" data-id="${esc(t.id)}" data-path="${esc(f.path)}" aria-label="${name} 떼기">${icon('close')}</button></li>`;
    })
    .join('');
  const add =
    files.length < MAX_RECEIPTS
      ? `<label class="btn btn--secondary lg-file-btn">${icon('clip')}<span>영수증 붙이기</span><input type="file" class="sr-only" accept="image/*,application/pdf" multiple data-change="receipt-add" data-id="${esc(t.id)}"></label>`
      : '';
  return `${items ? `<ul class="lg-receipts-list">${items}</ul>` : ''}${add}<p class="lg-hint" data-receipt-status role="status">${files.length ? '' : '사진이나 PDF를 10MB까지, 한 거래에 5개까지 붙일 수 있습니다.'}</p>`;
}

const readDataUrl = (win, blob) =>
  new Promise((resolve, reject) => {
    const r = new win.FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
    r.readAsDataURL(blob);
  });

/** A big photo (or one the server does not take, such as HEIC) redrawn as a smaller JPEG. */
async function prepareReceipt(win, file) {
  const isImage = String(file.type).startsWith('image/');
  if (!isImage && !RECEIPT_TYPES.includes(file.type))
    throw new Error('영수증은 사진이나 PDF만 붙일 수 있습니다.');
  if (!isImage || (RECEIPT_TYPES.includes(file.type) && file.size <= SHRINK_OVER_BYTES)) {
    if (file.size > MAX_RECEIPT_BYTES) throw new Error('영수증은 10MB까지 붙일 수 있습니다.');
    return file;
  }
  const doc = win.document;
  const canvas = doc.createElement('canvas');
  if (!canvas.getContext || !win.URL?.createObjectURL) {
    if (RECEIPT_TYPES.includes(file.type) && file.size <= MAX_RECEIPT_BYTES) return file;
    throw new Error('이 사진을 읽지 못했습니다. JPG나 PNG로 바꿔 붙여 주세요.');
  }
  const url = win.URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new win.Image();
      image.onload = () => resolve(image);
      image.onerror = () =>
        reject(new Error('이 사진을 읽지 못했습니다. JPG나 PNG로 바꿔 붙여 주세요.'));
      image.src = url;
    });
    const scale = Math.min(1, RECEIPT_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.75, 0.6]) {
      const out = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (out && out.size <= MAX_RECEIPT_BYTES) return out;
    }
    throw new Error('사진이 너무 커서 붙이지 못했습니다. 10MB 이하로 줄여 주세요.');
  } finally {
    win.URL.revokeObjectURL(url);
  }
}

/** Upload one prepared file: a one-time Supabase address, or (locally) the site itself. */
async function uploadReceipt(ctx, blob) {
  const win = ctx.root.ownerDocument.defaultView;
  const ticket = await ctx.api('/api/ledger/receipts/upload', {
    method: 'POST',
    body: {type: blob.type, size: blob.size},
    error: '영수증 올리기를 준비하지 못했습니다.',
  });
  if (ticket.local) {
    const base64 = (await readDataUrl(win, blob)).split(',')[1] || '';
    await ctx.api('/api/ledger/receipts', {
      method: 'POST',
      body: {path: ticket.path, base64},
      error: '영수증을 올리지 못했습니다.',
    });
    return ticket.path;
  }
  const response = await win.fetch(ticket.uploadUrl, {
    method: 'PUT',
    credentials: 'omit',
    headers: {'Content-Type': blob.type, 'x-upsert': 'false'},
    body: blob,
  });
  if (!response.ok) throw new Error('영수증을 올리지 못했습니다. 연결을 확인하고 다시 해 주세요.');
  return ticket.path;
}

/** Files no transaction points at any more are removed from storage (best effort). */
export async function dropReceipts(ctx, files) {
  const still = new Set(ctx.txs.flatMap(t => (t.attachments || []).map(a => a.path)));
  for (const f of files || [])
    if (!still.has(f.path))
      await ctx
        .api(receiptUrl(f.path), {method: 'DELETE', error: '영수증 파일을 지우지 못했습니다.'})
        .catch(() => {});
}

function refreshReceipts(ctx, id) {
  const box = ctx.root.ownerDocument.querySelector('[data-receipts]');
  const t = ctx.txs.find(x => x.id === id);
  if (box && t) box.innerHTML = receiptList(ctx, t);
}

/* ------------------------------------------------------------------ edit dialog */
const splitRow = (ctx, s = {}) =>
  `<li class="lg-split-row"><label class="sr-only">분할 금액</label><input name="splitAmount" inputmode="decimal" value="${ctx.esc(s.amount ?? '')}" placeholder="금액" aria-label="분할 금액"><select name="splitCategory" aria-label="분할 카테고리"><option value="">미분류</option>${categoryOptions(ctx.esc, ctx.book, s.categoryId || '')}</select><input name="splitMemo" value="${ctx.esc(s.memo || '')}" placeholder="메모" aria-label="분할 메모" maxlength="200"><button type="button" class="lg-icon-btn" data-act="split-remove" aria-label="이 분할 줄 지우기">${icon('close')}</button></li>`;

export function txFormFields(ctx, t, prefix = 'lg-e') {
  const {esc, book} = ctx;
  const kindLocked = t.kind === 'trade' || t.kind === 'valuation';
  return `<div class="lg-form-grid">
    <div class="lg-field"><label for="${prefix}-kind">유형</label><select id="${prefix}-kind" name="kind"${kindLocked ? ' disabled' : ''}>${Object.entries(
      TX_KINDS,
    )
      .filter(([k]) => (kindLocked ? k === t.kind : ['expense', 'income', 'transfer'].includes(k)))
      .map(([k, l]) => option(esc, k, l, k === t.kind))
      .join(
        '',
      )}</select>${kindLocked ? `<input type="hidden" name="kind" value="${esc(t.kind)}">` : ''}</div>
    <div class="lg-field"><label for="${prefix}-date">날짜</label><input id="${prefix}-date" name="date" type="date" value="${esc(t.date)}" required></div>
    <div class="lg-field"><label for="${prefix}-amount">금액</label><input id="${prefix}-amount" name="amount" inputmode="decimal" value="${esc(t.amount)}" required></div>
    <div class="lg-field"><label for="${prefix}-name">거래명</label><input id="${prefix}-name" name="name" maxlength="200" value="${esc(t.name || '')}"></div>
    <div class="lg-field"><label for="${prefix}-acc">${t.kind === 'transfer' ? '보내는 계좌' : '계좌'}</label><select id="${prefix}-acc" name="accountId">${accountOptions(esc, book, t.accountId, {includeArchived: true})}</select></div>
    <div class="lg-field"><label for="${prefix}-to">받는 계좌 (이체)</label><select id="${prefix}-to" name="toAccountId"><option value="">없음</option>${accountOptions(esc, book, t.toAccountId || '', {includeArchived: true})}</select></div>
    <div class="lg-field"><label for="${prefix}-cat">카테고리</label><select id="${prefix}-cat" name="categoryId"><option value="">미분류</option>${categoryOptions(esc, book, t.categoryId || '')}</select></div>
    <div class="lg-field"><label for="${prefix}-merchant">가맹점</label><input id="${prefix}-merchant" name="merchant" maxlength="200" value="${esc(t.merchant || '')}"></div>
    <div class="lg-field"><label for="${prefix}-tags">태그</label><input id="${prefix}-tags" name="tags" value="${esc((t.tags || []).join(', '))}" placeholder="쉼표로 구분"></div>
    <div class="lg-field lg-span-2"><label for="${prefix}-memo">메모</label><input id="${prefix}-memo" name="memo" maxlength="2000" value="${esc(t.memo || '')}"></div>
    <label class="lg-check lg-span-2"><input type="checkbox" name="excluded"${t.excluded ? ' checked' : ''}><span>리포트에서 제외</span></label>
  </div>`;
}

function openEdit(ctx, t) {
  const {esc} = ctx;
  ctx.ui.transactions.editing = t.id;
  const splits = t.splits || [];
  ctx.dialog.open({
    title: '거래 고치기',
    form: 'tx-save',
    wide: true,
    danger: `<button type="button" class="btn btn--secondary lg-danger" data-act="tx-delete" data-id="${esc(t.id)}">${icon('trash')}<span>삭제</span></button>`,
    body: `${txFormFields(ctx, t)}
      ${
        t.kind === 'expense' || t.kind === 'income'
          ? `<fieldset class="lg-splits"><legend>분할 <span class="lg-muted">한 거래를 여러 카테고리로 나눕니다. 합계가 거래 금액과 같아야 합니다.</span></legend><ul data-split-list>${splits.map(s => splitRow(ctx, s)).join('')}</ul><button type="button" class="lg-text-btn" data-act="split-add">${icon('plus')}<span>분할 줄 추가</span></button></fieldset>`
          : ''
      }
      <fieldset class="lg-receipts"><legend>영수증</legend><div data-receipts>${receiptList(ctx, t)}</div></fieldset>
      <p class="lg-muted lg-small">직접 고친 거래는 규칙과 자동 분류가 다시 바꾸지 않습니다.</p>`,
  });
}

/* ------------------------------------------------------------------ CSV import */
function openCsv(ctx) {
  const {esc, book} = ctx;
  ctx.ui.transactions.csv = null;
  ctx.dialog.open({
    title: 'CSV 가져오기',
    form: 'csv-read',
    submit: '읽기',
    wide: true,
    body: `<p class="lg-help">은행·카드사에서 내려받은 CSV를 고르거나 내용을 붙여 넣으세요. 저장하기 전에 미리 보여 드립니다. (최대 2MB, 5,000줄)</p>
      <div class="lg-form-grid">
        <div class="lg-field lg-span-2"><label for="lg-csv-file">파일</label><input id="lg-csv-file" name="file" type="file" accept=".csv,text/csv"></div>
        <div class="lg-field lg-span-2"><label for="lg-csv-text">또는 붙여 넣기</label><textarea id="lg-csv-text" name="text" rows="5" spellcheck="false"></textarea></div>
        <div class="lg-field"><label for="lg-csv-acc">넣을 계좌</label><select id="lg-csv-acc" name="accountId">${accountOptions(esc, book, '')}</select></div>
      </div>`,
  });
}

const readFileText = file =>
  new Promise((resolve, reject) => {
    if (typeof file.text === 'function') return file.text().then(resolve, reject);
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
    r.readAsText(file);
  });

function csvMapping(ctx) {
  const {esc} = ctx;
  const csv = ctx.ui.transactions.csv;
  const select = (field, label) =>
    `<div class="lg-field"><label for="lg-map-${field}">${label}</label><select id="lg-map-${field}" name="${field}" data-change="csv-map"><option value="">없음</option>${csv.headers.map((h, i) => option(esc, i, `${i + 1}열 · ${h || '(제목 없음)'}`, csv.mapping[field] === i)).join('')}</select></div>`;
  const {items: candidates, errors} = csvCandidates(ctx);
  const existing = new Set(ctx.txs.map(t => `${t.date}|${t.amount}|${t.accountId}`));
  const dupCount = candidates.filter(t =>
    existing.has(`${t.date}|${t.amount}|${t.accountId}`),
  ).length;
  return `<p class="lg-help">열을 맞춰 주세요. 출금·입금 열이 따로 있으면 금액 대신 그 둘을 고릅니다.</p>
    <div class="lg-form-grid lg-form-grid-3">${select('date', '날짜')}${select('name', '거래명')}${select('amount', '금액 (−는 지출)')}${select('withdrawal', '출금')}${select('deposit', '입금')}${select('memo', '메모')}
    <div class="lg-field"><label for="lg-map-sign">금액 부호</label><select id="lg-map-sign" name="sign" data-change="csv-map">${option(esc, 'negative_expense', '−가 지출 (은행)', csv.mapping.sign !== 'positive_expense')}${option(esc, 'positive_expense', '+가 지출 (카드)', csv.mapping.sign === 'positive_expense')}</select></div></div>
    <p class="lg-strong" aria-live="polite">${candidates.length.toLocaleString('ko-KR')}건을 읽었습니다.${dupCount ? ` 이미 있는 것 같은 거래 ${dupCount}건.` : ''}${errors.length ? ` 읽지 못한 줄 ${errors.length}개.` : ''}</p>
    ${
      errors.length
        ? `<details class="lg-small"><summary>읽지 못한 줄 보기</summary><ul>${errors
            .slice(0, 20)
            .map(e => `<li>${esc(e.row)}번째 줄: ${esc(e.message)}</li>`)
            .join('')}</ul></details>`
        : ''
    }
    ${dupCount ? `<label class="lg-check"><input type="checkbox" name="skipDuplicates" checked><span>이미 있는 것 같은 ${dupCount}건은 건너뛰기</span></label>` : ''}
    <div class="lg-table-wrap"><table class="lg-table"><caption class="sr-only">가져올 거래 미리보기 (처음 15건)</caption><thead><tr><th scope="col">날짜</th><th scope="col">거래명</th><th scope="col">유형</th><th scope="col" class="is-num">금액</th></tr></thead><tbody>${candidates
      .slice(0, 15)
      .map(
        t =>
          `<tr><td>${esc(t.date)}</td><td>${esc(t.name || '')}</td><td>${esc(TX_KINDS[t.kind] || t.kind)}</td><td class="is-num">${t.kind === 'income' ? ctx.money(t.amount, {sign: 'in'}) : ctx.money(t.amount, {sign: 'out'})}</td></tr>`,
      )
      .join('')}</tbody></table></div>`;
}

function csvCandidates(ctx) {
  const csv = ctx.ui.transactions.csv;
  const {items, errors} = ctx.calc.mapCsv(
    [csv.headers, ...csv.rows],
    {header: true, ...csv.mapping},
    {
      accountId: csv.accountId,
    },
  );
  // Spec 8-9 / review 4: every source row gets its id once, when the file is read, so pressing
  // save again (after a dropped answer, say) sends the same ids and the server skips the rows it
  // already has. The core returns the good rows in order and names each bad row (line = index + 2).
  csv.ids ||= csv.rows.map(() => uuid());
  const bad = new Set(errors.map(e => e.row - 2));
  const rowOf = csv.rows.map((_, i) => i).filter(i => !bad.has(i));
  let withIds;
  if (rowOf.length === items.length)
    withIds = items.map((t, k) => t && {...t, id: csv.ids[rowOf[k]]});
  else
    withIds = csv.rows.map((row, i) => {
      const one = ctx.calc.mapCsv(
        [csv.headers, row],
        {header: true, ...csv.mapping},
        {
          accountId: csv.accountId,
        },
      ).items[0];
      return one && {...one, id: csv.ids[i]};
    });
  const ok = withIds.filter(t => t && isDate(t.date) && t.amount > 0 && t.amount <= MAX_AMOUNT);
  return {items: ok, errors};
}

/* ------------------------------------------------------------------ module */
const formValues = form => {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || (el.disabled && el.type !== 'hidden')) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') {
      if (el.checked) out[el.name] = el.value;
    } else if (!(el.name in out) || el.type === 'hidden') out[el.name] = el.value;
  }
  return out;
};

export default {
  id: 'transactions',
  label: '거래',
  render(ctx) {
    return `<div class="lg-txs">${quickAdd(ctx)}${filterBar(ctx)}${helpers(ctx)}${listSection(ctx)}</div>`;
  },
  actions: {
    'tx-kind': (ctx, el) => {
      const form = el.form;
      ctx.ui.transactions.kind = el.value;
      ctx.ui.transactions.draft = formValues(form);
      ctx.render();
      const again = ctx.root.querySelector('[data-form="tx-add"]');
      for (const [k, v] of Object.entries(ctx.ui.transactions.draft || {}))
        if (
          again?.elements[k] &&
          again.elements[k].type !== 'radio' &&
          k !== 'categoryId' &&
          k !== 'accountId'
        )
          again.elements[k].value = v;
      ctx.ui.transactions.draft = null;
    },
    'tx-amount-preview': (ctx, el) => {
      const v = evalAmount(el.value);
      const hint = el.parentElement.querySelector('[data-amount-preview]');
      if (!hint) return;
      hint.textContent = !el.value
        ? '사칙연산 가능'
        : Number.isFinite(v)
          ? '= ' + ctx.won(v)
          : '계산할 수 없는 식';
    },
    'tx-name-input': (ctx, el) => {
      const box = el.closest('.lg-name-combo')?.querySelector('[data-name-suggest]');
      if (!box) return;
      const hits = matchRecentNames(ctx.txs, el.value, 8);
      if (!hits.length) {
        box.innerHTML = '';
        box.hidden = true;
        el.setAttribute('aria-expanded', 'false');
        return;
      }
      box.innerHTML = hits
        .map(({name, tx}) => {
          const cat = tx.categoryId ? ctx.catName(tx.categoryId) : '';
          const meta = [cat, ctx.won(tx.amount)].filter(Boolean).join(' · ');
          return `<li role="option"><button type="button" class="lg-name-opt" data-act="tx-name-choose" data-name="${ctx.esc(name)}"><span class="lg-name-opt-title">${ctx.esc(name)}</span><span class="lg-name-opt-meta lg-num">${ctx.esc(meta)}</span></button></li>`;
        })
        .join('');
      box.hidden = false;
      el.setAttribute('aria-expanded', 'true');
    },
    'tx-name-choose': (ctx, el) => {
      const combo = el.closest('.lg-name-combo');
      const input = combo?.querySelector('input[name="name"]');
      const box = combo?.querySelector('[data-name-suggest]');
      if (!input) return;
      const name = el.dataset.name || '';
      input.value = name;
      if (box) {
        box.innerHTML = '';
        box.hidden = true;
      }
      input.setAttribute('aria-expanded', 'false');
      const form = input.form;
      const last = recentNames(ctx.txs, 500).get(name);
      if (form && last) {
        const cat = form.elements.categoryId;
        const hint = form.querySelector('[data-cat-hint]');
        if (cat && last.categoryId && [...cat.options].some(o => o.value === last.categoryId)) {
          cat.value = last.categoryId;
        }
        if (last.accountId && ctx.acc(last.accountId) && !ctx.acc(last.accountId).archived) {
          form.elements.accountId.value = last.accountId;
        }
        if (form.elements.amount && !form.elements.amount.value && last.amount) {
          form.elements.amount.value = String(last.amount);
        }
        if (form.elements.tags && !form.elements.tags.value && last.tags?.length) {
          form.elements.tags.value = last.tags.join(', ');
        }
        if (hint) {
          hint.textContent = last.categoryId
            ? `최근 거래 적용 (${ctx.catName(last.categoryId)})`
            : '최근 같은 거래를 참고했습니다.';
        }
      }
      input.focus();
    },
    'tx-name-pick': (ctx, el) => {
      const form = el.form;
      const name = el.value.trim();
      const hint = form.querySelector('[data-cat-hint]');
      const cat = form.elements.categoryId;
      const last = recentNames(ctx.txs, 500).get(name);
      if (last) {
        if (
          cat &&
          !cat.value &&
          last.categoryId &&
          [...cat.options].some(o => o.value === last.categoryId)
        )
          cat.value = last.categoryId;
        if (last.accountId && ctx.acc(last.accountId) && !ctx.acc(last.accountId).archived)
          form.elements.accountId.value = last.accountId;
        if (!form.elements.amount.value) form.elements.amount.value = String(last.amount);
        if (hint) hint.textContent = '최근 같은 거래를 참고했습니다.';
        return;
      }
      if (cat && !cat.value && name) {
        const kind = form.querySelector('input[name="kind"]:checked')?.value || 'expense';
        const s = ctx.calc.has('classify')
          ? ctx.calc.classify({
              name,
              merchant: '',
              kind,
              amount: evalAmount(form.elements.amount.value) || 0,
            })
          : null;
        const threshold = ctx.book.settings?.classifier?.threshold ?? 0.7;
        if (
          s &&
          s.confidence >= threshold &&
          [...cat.options].some(o => o.value === s.categoryId)
        ) {
          cat.value = s.categoryId;
          if (hint)
            hint.textContent = `추천: ${ctx.catName(s.categoryId)} (${Math.round(s.confidence * 100)}%)`;
        }
      }
    },
    'tx-add': async (ctx, form) => {
      const errorEl = form.querySelector('[data-quick-error]');
      const values = formValues(form);
      const {tx, error} = validateTxForm(values, ctx.book);
      if (error) {
        errorEl.textContent = error;
        errorEl.hidden = false;
        const field = /금액/.test(error)
          ? 'amount'
          : /날짜/.test(error)
            ? 'date'
            : /받는/.test(error)
              ? 'toAccountId'
              : /계좌/.test(error)
                ? 'accountId'
                : null;
        if (field && form.elements[field]) {
          form.elements[field].setAttribute('aria-invalid', 'true');
          form.elements[field].focus();
        }
        return;
      }
      errorEl.hidden = true;
      const ready = withRules(ctx, tx, {keepCategory: true});
      ctx.ui.transactions.lastDate = tx.date;
      ctx.ui.transactions.lastAccount = tx.accountId;
      ctx.ui.transactions.suggestCat = '';
      ctx.ui.transactions.suggestNote = '';
      const items = repeatMonthly(ready, values.repeat);
      const ahead = items.filter(t => isScheduled(t, ctx.today)).length;
      const label = `${ready.name || TX_KINDS[ready.kind]} ${ctx.won(ready.amount)}`;
      await ctx.tx.create(items, {
        message:
          items.length > 1
            ? `${label}을 ${items.length}개월치 기록했습니다.${ahead ? ` 그중 ${ahead}건은 예정입니다.` : ''}`
            : ahead
              ? `${label}을 예정 거래로 기록했습니다. ${formatDay(ready.date)}부터 잔액과 리포트에 들어갑니다.`
              : `${label}을 기록했습니다.`,
      });
      ctx.root.querySelector('#lg-q-amount')?.focus();
    },
    'tx-filter': (ctx, el, event) => {
      const form = el.form || el.closest('form');
      const v = formValues(form);
      ctx.ui.transactions.filter = {
        q: v.q || '',
        from: v.from || '',
        to: v.to || '',
        min: v.min || '',
        max: v.max || '',
        kind: v.kind || '',
        accountId: v.accountId || '',
        categoryId: v.categoryId || '',
        tag: v.tag || '',
        uncategorized: Boolean(v.uncategorized),
        untagged: Boolean(v.untagged),
      };
      ctx.ui.transactions.limit = PAGE;
      // Typing in the search box redraws only the list. Redrawing the whole tab would replace the
      // box under the keyboard and break Hangul composition: 디즈니 would arrive as ㄷㅣㅈㅡㄴㅣ.
      const list = event?.type === 'input' ? ctx.root.querySelector('.lg-txlist') : null;
      if (list) list.outerHTML = listSection(ctx);
      else ctx.render();
    },
    'tx-filters-toggle': ctx => {
      ctx.ui.transactions.filtersOpen = !ctx.ui.transactions.filtersOpen;
      ctx.render();
    },
    'tx-filter-clear': ctx => {
      ctx.ui.transactions.filter = {};
      ctx.render();
    },
    'tx-more': ctx => {
      ctx.ui.transactions.limit = (ctx.ui.transactions.limit || PAGE) + PAGE;
      ctx.render();
    },
    'tx-select': (ctx, el) => {
      const s = ctx.ui.transactions.selected || (ctx.ui.transactions.selected = new Set());
      if (el.checked) s.add(el.dataset.id);
      else s.delete(el.dataset.id);
      ctx.render();
    },
    'tx-select-all': (ctx, el) => {
      const ui = ctx.ui.transactions;
      const s = ui.selected || (ui.selected = new Set());
      const {ahead, shown} = visible(ctx);
      for (const t of [...ahead, ...shown]) el.checked ? s.add(t.id) : s.delete(t.id);
      ctx.render();
    },
    'tx-select-none': ctx => {
      ctx.ui.transactions.selected = new Set();
      ctx.render();
    },
    'tx-bulk-cat': async ctx => {
      const value = ctx.root.querySelector('[data-bulk-cat]').value;
      if (!value) return ctx.toast('바꿀 카테고리를 골라 주세요.', {error: true});
      const ids = [...ctx.ui.transactions.selected];
      const categoryId = value === '__none' ? null : value;
      // Bulk patches cannot clear splits (spec 8-16), so split transactions are patched one by one.
      const split = new Set(
        ctx.txs.filter(t => ids.includes(t.id) && (t.splits || []).length).map(t => t.id),
      );
      const plain = ids.filter(id => !split.has(id));
      if (plain.length) await ctx.tx.bulk({ids: plain, patch: {categoryId, locked: true}});
      for (const id of split) await ctx.tx.patch(id, {categoryId, splits: [], locked: true});
      ctx.toast(`${ids.length}건의 카테고리를 바꿨습니다.`);
      ctx.ui.transactions.selected = new Set();
      ctx.render();
    },
    'tx-bulk-tag': async ctx => {
      const [tag] = parseTags(ctx.root.querySelector('[data-bulk-tag]').value);
      if (!tag) return ctx.toast('추가할 태그를 적어 주세요.', {error: true});
      const ids = [...ctx.ui.transactions.selected];
      // Tags differ per transaction, so each distinct tag list is one bulk request.
      const groups = new Map();
      for (const t of ctx.txs.filter(x => ids.includes(x.id))) {
        const next = [...new Set([...(t.tags || []), tag])];
        const key = JSON.stringify(next);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(t.id);
      }
      for (const [key, groupIds] of groups)
        await ctx.tx.bulk({ids: groupIds, patch: {tags: JSON.parse(key)}});
      ctx.toast(`${ids.length}건에 #${tag} 태그를 붙였습니다.`);
    },
    'tx-bulk-exclude': async ctx => {
      const ids = [...ctx.ui.transactions.selected];
      const allExcluded = ctx.txs.filter(t => ids.includes(t.id)).every(t => t.excluded);
      await ctx.tx.bulk(
        {ids, patch: {excluded: !allExcluded}},
        {
          message: allExcluded
            ? '{count}건을 리포트에 다시 넣었습니다.'
            : '{count}건을 리포트에서 뺐습니다.',
        },
      );
    },
    'tx-bulk-delete': async ctx => {
      const ids = [...ctx.ui.transactions.selected];
      if (!ctx.confirm(`선택한 거래 ${ids.length}건을 지울까요? 되돌릴 수 없습니다.`)) return;
      const files = ctx.txs.filter(t => ids.includes(t.id)).flatMap(t => t.attachments || []);
      await ctx.tx.bulk({ids, delete: true}, {message: '{count}건을 지웠습니다.'});
      await dropReceipts(ctx, files);
      ctx.ui.transactions.selected = new Set();
      ctx.render();
    },
    'tx-edit': (ctx, el) => {
      const t = ctx.txs.find(x => x.id === el.dataset.id);
      if (t) openEdit(ctx, t);
    },
    'split-add': (ctx, el) => {
      const list = el.closest('form').querySelector('[data-split-list]');
      if (list.children.length === 0) {
        const amount = evalAmount(el.closest('form').elements.amount.value);
        const cat = el.closest('form').elements.categoryId.value;
        list.insertAdjacentHTML(
          'beforeend',
          splitRow(ctx, {amount: Number.isFinite(amount) ? amount : '', categoryId: cat}),
        );
      }
      list.insertAdjacentHTML('beforeend', splitRow(ctx));
      list.lastElementChild.querySelector('input').focus();
    },
    'split-remove': (ctx, el) => el.closest('li').remove(),
    'tx-save': async (ctx, form) => {
      const id = ctx.ui.transactions.editing;
      const old = ctx.txs.find(t => t.id === id);
      if (!old) return ctx.dialog.close();
      const values = formValues(form);
      const {tx, error} = validateTxForm(values, ctx.book, {id});
      if (error) return ctx.dialog.error(error);
      const rows = [...form.querySelectorAll('.lg-split-row')].map(li => ({
        amount: li.querySelector('[name="splitAmount"]').value,
        categoryId: li.querySelector('[name="splitCategory"]').value,
        memo: li.querySelector('[name="splitMemo"]').value,
      }));
      const s = validateSplits(rows, tx.amount);
      if (s.error) return ctx.dialog.error(s.error);
      const patch = {
        date: tx.date,
        kind: tx.kind,
        amount: tx.amount,
        accountId: tx.accountId,
        toAccountId: tx.kind === 'transfer' ? values.toAccountId || null : null,
        name: tx.name,
        merchant: tx.merchant,
        categoryId: s.splits.length ? null : tx.categoryId,
        tags: tx.tags,
        memo: tx.memo,
        excluded: tx.excluded,
        splits: s.splits,
        locked: true,
      };
      if (
        patch.kind === 'transfer' &&
        (!patch.toAccountId || patch.toAccountId === patch.accountId)
      )
        return ctx.dialog.error('이체는 서로 다른 받는 계좌가 필요합니다.');
      await ctx.tx.patch(id, patch, {message: '거래를 고쳤습니다.'});
      ctx.dialog.close();
    },
    'tx-delete': async (ctx, el) => {
      const t = ctx.txs.find(x => x.id === el.dataset.id);
      if (!t) return;
      if (!ctx.confirm(`${t.name || '이 거래'} (${ctx.won(t.amount)})를 지울까요?`)) return;
      await ctx.tx.remove(t.id);
      if (ctx.ui.transactions.editing === t.id) ctx.dialog.close();
      await dropReceipts(ctx, t.attachments);
    },
    'receipt-add': async (ctx, el) => {
      const id = el.dataset.id;
      const status = el.closest('[data-receipts]')?.querySelector('[data-receipt-status]');
      const say = text => status && (status.textContent = text);
      const t = ctx.txs.find(x => x.id === id);
      if (!t) return;
      const room = MAX_RECEIPTS - (t.attachments || []).length;
      const files = [...(el.files || [])].slice(0, Math.max(0, room));
      if (!files.length) return;
      el.disabled = true;
      const added = [];
      try {
        for (const [i, file] of files.entries()) {
          say(`영수증 올리는 중… (${i + 1}/${files.length})`);
          const blob = await prepareReceipt(ctx.root.ownerDocument.defaultView, file);
          const path = await uploadReceipt(ctx, blob);
          added.push({path, name: String(file.name || '영수증').slice(0, 120)});
        }
      } catch (error) {
        say(error.message || '영수증을 올리지 못했습니다.');
        await dropReceipts(ctx, added);
        el.disabled = false;
        return;
      }
      const now = ctx.txs.find(x => x.id === id) || t;
      try {
        await ctx.tx.patch(
          id,
          {attachments: [...(now.attachments || []), ...added]},
          {message: `영수증 ${added.length}개를 붙였습니다.`},
        );
      } catch (error) {
        await dropReceipts(ctx, added);
        say(error.message || '영수증을 붙이지 못했습니다.');
        el.disabled = false;
        return;
      }
      refreshReceipts(ctx, id);
    },
    'receipt-remove': async (ctx, el) => {
      const id = el.dataset.id;
      const t = ctx.txs.find(x => x.id === id);
      const file = (t?.attachments || []).find(a => a.path === el.dataset.path);
      if (!t || !file) return;
      if (!ctx.confirm(`영수증 "${file.name || '영수증'}"을 뗄까요? 파일도 지워집니다.`)) return;
      await ctx.tx.patch(
        id,
        {attachments: t.attachments.filter(a => a.path !== file.path)},
        {message: '영수증을 뗐습니다.'},
      );
      refreshReceipts(ctx, id);
      await dropReceipts(ctx, [file]);
    },
    'tx-merge-pair': async (ctx, el) => {
      const [a, b] = el.dataset.pair.split('|').map(id => ctx.txs.find(t => t.id === id));
      if (!a || !b) return;
      const {keep, drop, patch} = mergeDuplicates(a, b);
      // The kept one takes what it lacks first, so a failure leaves both and loses nothing.
      if (Object.keys(patch).length) await ctx.tx.patch(keep.id, patch);
      await ctx.tx.remove(drop.id, {
        message: `${keep.name || keep.merchant || '거래'} ${ctx.won(keep.amount)} 두 건을 한 건으로 합쳤습니다.`,
      });
    },
    'tx-inline-cat': (ctx, el) => {
      const categoryId = el.value || null;
      return ctx.tx.patch(
        el.dataset.id,
        {categoryId, locked: true},
        {
          message: categoryId
            ? `${ctx.catName(categoryId)}(으)로 바꿨습니다.`
            : '미분류로 바꿨습니다.',
        },
      );
    },
    'tx-keep-pair': (ctx, el) => {
      const kept = ctx.ui.transactions.keptPairs || (ctx.ui.transactions.keptPairs = new Set());
      kept.add(el.dataset.pair);
      ctx.render();
    },
    'tx-suggest-accept': (ctx, el) =>
      ctx.tx.patch(
        el.dataset.id,
        {categoryId: el.dataset.cat},
        {message: `${ctx.catName(el.dataset.cat)}(으)로 분류했습니다.`},
      ),
    'tx-suggest-all': async ctx => {
      const uncategorized = ctx.txs.filter(
        t => !t.categoryId && ['expense', 'income'].includes(t.kind),
      );
      const groups = new Map();
      for (const [id, s] of suggestionsFor(ctx, uncategorized)) {
        if (!groups.has(s.categoryId)) groups.set(s.categoryId, []);
        groups.get(s.categoryId).push(id);
      }
      let n = 0;
      for (const [categoryId, ids] of groups) {
        await ctx.tx.bulk({ids, patch: {categoryId}});
        n += ids.length;
      }
      ctx.toast(`${n}건을 제안대로 분류했습니다.`);
    },
    'csv-open': ctx => openCsv(ctx),
    'csv-read': async (ctx, form) => {
      const file = form.elements.file?.files?.[0];
      if (file && file.size > MAX_CSV_BYTES)
        return ctx.dialog.error('CSV는 2MB까지 가져올 수 있습니다.');
      const text = file ? await readFileText(file) : form.elements.text.value;
      if (!text.trim()) return ctx.dialog.error('파일을 고르거나 내용을 붙여 넣어 주세요.');
      if (text.length > MAX_CSV_BYTES) return ctx.dialog.error('CSV는 2MB까지 가져올 수 있습니다.');
      const accountId = form.elements.accountId.value;
      if (!ctx.acc(accountId)) return ctx.dialog.error('넣을 계좌를 골라 주세요.');
      let parsed;
      try {
        parsed = ctx.calc.parseCsv(text);
      } catch (error) {
        return ctx.dialog.error(error.message || 'CSV를 읽지 못했습니다.');
      }
      if (!parsed || !parsed.rows.length)
        return ctx.dialog.error('CSV에서 거래 줄을 찾지 못했습니다.');
      if (parsed.rows.length > MAX_CSV_ROWS)
        return ctx.dialog.error(
          `한 번에 ${MAX_CSV_ROWS.toLocaleString('ko-KR')}줄까지 가져올 수 있습니다. 파일을 나눠 주세요.`,
        );
      ctx.ui.transactions.csv = {...parsed, accountId, mapping: guessMapping(parsed.headers)};
      ctx.dialog.open({
        title: 'CSV 가져오기 · 미리보기',
        form: 'csv-save',
        submit: '저장',
        wide: true,
        body: csvMapping(ctx),
      });
    },
    'csv-map': (ctx, el) => {
      const csv = ctx.ui.transactions.csv;
      const form = el.form;
      csv.mapping = {};
      for (const f of ['date', 'name', 'amount', 'withdrawal', 'deposit', 'memo'])
        if (form.elements[f].value !== '') csv.mapping[f] = Number(form.elements[f].value);
      csv.mapping.sign = form.elements.sign.value;
      form.querySelector('.lg-dialog-body').innerHTML = csvMapping(ctx);
    },
    'csv-save': async (ctx, form) => {
      const csv = ctx.ui.transactions.csv;
      if (!csv) return ctx.dialog.close();
      if (csv.saving) return;
      let {items} = csvCandidates(ctx);
      if (form.elements.skipDuplicates?.checked) {
        const existing = new Set(ctx.txs.map(t => `${t.date}|${t.amount}|${t.accountId}`));
        items = items.filter(t => !existing.has(`${t.date}|${t.amount}|${t.accountId}`));
      }
      if (!items.length) return ctx.dialog.error('저장할 거래가 없습니다. 열을 다시 맞춰 주세요.');
      // Spec 8-9: the client makes the ids, so a retried import is skipped by the server.
      items = items.map(t =>
        withRules(ctx, {
          tags: [],
          splits: [],
          memo: '',
          merchant: '',
          categoryId: null,
          toAccountId: null,
          trade: null,
          excluded: false,
          locked: false,
          ...t,
          id: t.id,
          accountId: t.accountId || csv.accountId,
          source: 'csv',
        }),
      );
      // One save at a time: the button stays locked until the answer comes back.
      const button = form.querySelector('button[type="submit"]');
      csv.saving = true;
      if (button) button.disabled = true;
      const saved = [];
      try {
        for (let i = 0; i < items.length; i += 2000)
          saved.push(...(await ctx.tx.create(items.slice(i, i + 2000))));
      } finally {
        csv.saving = false;
        if (button) button.disabled = false;
      }
      ctx.ui.transactions.csv = null;
      ctx.dialog.close();
      ctx.toast(`${saved.length.toLocaleString('ko-KR')}건을 가져왔습니다.`);
    },
  },
};
