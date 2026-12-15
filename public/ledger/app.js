// The ledger screen. views/ledger.mjs draws the frame (tabs, an empty panel, one dialog, a toast);
// this module loads /api/ledger, keeps the book and the transactions, and draws the chosen tab.
//
// Each tab is a module with render(ctx) -> HTML and named actions. Elements ask for an action with
// data-act (click), data-form (submit), data-change and data-input, so one set of listeners on the
// root serves every tab. Numbers come from ctx.calc (state.js), which calls ledger-core.js.

import {createCalc, seoulToday} from './state.js';
import {money, icon} from './ui.js';
import overview from './tab-overview.js';
import calendar from './tab-calendar.js';
import transactions from './tab-transactions.js';
import accounts from './tab-accounts.js';
import budget from './tab-budget.js';
import bills from './tab-bills.js';
import goals from './tab-goals.js';
import invest from './tab-invest.js';
import reports from './tab-reports.js';
import assistant from './tab-ai.js';
import settings from './tab-settings.js';

export const TABS = [
  overview,
  calendar,
  transactions,
  accounts,
  budget,
  bills,
  goals,
  invest,
  reports,
  assistant,
  settings,
];
export const NOT_READY_MESSAGE = 'Supabase에 supabase/ledger.sql을 먼저 실행해 주세요.';

const clone = value => JSON.parse(JSON.stringify(value));

export function mountLedger(
  root,
  {core, fetchJson, esc, today = seoulToday(), win = null, renderMarkdown = null} = {},
) {
  const doc = root.ownerDocument;
  const view = win || doc.defaultView;
  const panel = root.querySelector('[data-lg-panel]');
  const tabList = root.querySelector('[data-lg-tabs]');
  const notice = root.querySelector('[data-lg-notice]');
  const toastEl = root.querySelector('[data-lg-toast]');
  const dialogEl = root.querySelector('[data-lg-dialog]');
  const calc = createCalc(core);

  const ctx = {
    root,
    esc,
    today,
    calc,
    api: fetchJson,
    ready: false,
    book: null,
    revision: null,
    txs: [],
    tab: 'overview',
    ui: Object.fromEntries(TABS.map(t => [t.id, {}])),
    won: n => calc.won(n),
    money: (n, opts) => money(calc.won, n, opts),
    acc: id => ctx.book?.accounts?.find(a => a.id === id) || null,
    cat: id => ctx.book?.categories?.find(c => c.id === id) || null,
    accName: id => ctx.acc(id)?.name || '알 수 없는 계좌',
    catName: id => {
      const c = ctx.cat(id);
      if (!c) return id ? '삭제된 카테고리' : '미분류';
      const parent = c.parentId ? ctx.cat(c.parentId) : null;
      // Spec 8-13: a parent has one emoji; children show their parent's.
      const mark = (c.icon || parent?.icon || '').trim();
      return (mark ? mark + ' ' : '') + (parent ? `${parent.name} › ${c.name}` : c.name);
    },
    confirm: message => (view?.confirm ? view.confirm(message) : true),
    render,
    setTab,
    toast,
    saveBook,
    reload: load,
    renderMarkdown,
    adoptRevision,
    dialog: {open: openDialog, close: closeDialog, error: dialogError},
    tx: {create: createTxs, patch: patchTx, remove: removeTx, bulk: bulkTxs},
  };
  const actions = Object.assign({}, ...TABS.map(t => t.actions || {}), {
    'tab-select': (c, el) => setTab(el.dataset.tab, {focus: false}),
    'dialog-close': () => closeDialog(),
    retry: () => load(),
  });

  // 예정 거래 (dated after today) count from their own day: until then every balance, report and
  // insight is worked out without them. The list still shows them, marked 예정.
  const settled = () => ctx.txs.filter(t => !ctx.today || t.date <= ctx.today);

  /* ------------------------------------------------------------------ tabs */
  function tabButtons() {
    return [...tabList.querySelectorAll('[role="tab"]')];
  }
  function setTab(id, {focus = false, push = true} = {}) {
    if (!TABS.some(t => t.id === id)) id = 'overview';
    ctx.tab = id;
    for (const b of tabButtons()) {
      const on = b.dataset.tab === id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    panel.setAttribute('aria-labelledby', 'lg-tab-' + id);
    root.dataset.tab = id;
    if (push && view?.history?.replaceState)
      view.history.replaceState(null, '', '#' + (id === 'overview' ? '' : id));
    render();
  }
  tabList.addEventListener('keydown', event => {
    const buttons = tabButtons().filter(b => !b.disabled);
    const i = buttons.indexOf(doc.activeElement);
    if (i < 0) return;
    const go = {
      ArrowRight: i + 1,
      ArrowLeft: i - 1,
      Home: 0,
      End: buttons.length - 1,
    }[event.key];
    if (go == null) return;
    event.preventDefault();
    const next = buttons[(go + buttons.length) % buttons.length];
    setTab(next.dataset.tab, {focus: true});
  });

  /* ------------------------------------------------------------------ drawing */
  const signature = el =>
    [
      el.tagName,
      el.getAttribute('name') || '',
      ...el
        .getAttributeNames()
        .filter(n => n.startsWith('data-') || n === 'aria-label')
        .sort()
        .map(n => `${n}=${el.getAttribute(n)}`),
    ].join('|');

  // While an IME is composing (Hangul, kana), the field must stay in the page: replacing it ends
  // the composition and leaves loose jamo behind. A redraw asked for then waits until it ends.
  let composing = false;
  let renderWaiting = false;
  function render() {
    if (!ctx.ready) return;
    if (composing && panel.contains(doc.activeElement)) {
      renderWaiting = true;
      return;
    }
    renderWaiting = false;
    const tab = TABS.find(t => t.id === ctx.tab) || TABS[0];
    // Keep the focused field (and its caret) across a redraw, e.g. while typing in a filter.
    const active = doc.activeElement;
    const keep =
      active && active !== panel && panel.contains(active)
        ? {
            id: active.id,
            sig: signature(active),
            nth: [...panel.querySelectorAll(active.tagName)]
              .filter(e => signature(e) === signature(active))
              .indexOf(active),
            start: typeof active.selectionStart === 'number' ? active.selectionStart : null,
          }
        : null;
    let html;
    try {
      html = tab.render(ctx);
    } catch (error) {
      console.error(error);
      html = `<p class="lg-error" role="alert">화면을 그리지 못했습니다: ${esc(error.message)}</p>`;
    }
    panel.innerHTML = html;
    tab.after?.(ctx, panel);
    if (keep) {
      // Review 11: buttons without an id (month arrows, row actions) are found again by their
      // tag, name and data-* attributes; failing that, focus stays in the panel, not on <body>.
      let again = keep.id ? doc.getElementById(keep.id) : null;
      if (!again || !panel.contains(again)) {
        const tag = keep.sig.split('|')[0];
        const same = [...panel.querySelectorAll(tag)].filter(e => signature(e) === keep.sig);
        again = same[keep.nth] || same[0] || null;
      }
      if (!again) panel.focus({preventScroll: true});
      if (again && panel.contains(again)) {
        again.focus();
        if (keep.start != null && typeof again.setSelectionRange === 'function')
          try {
            again.setSelectionRange(keep.start, keep.start);
          } catch {
            /* number and date inputs have no caret */
          }
      }
    }
  }

  function showNotice(html, kind = 'info') {
    notice.innerHTML = html;
    notice.dataset.kind = kind;
    notice.hidden = false;
  }

  let toastTimer = null;
  function toast(message, {error = false} = {}) {
    toastEl.textContent = message;
    toastEl.classList.toggle('is-error', error);
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.hidden = true), error ? 6000 : 3200);
  }

  /* ------------------------------------------------------------------ dialog */
  let opener = null;
  function openDialog({title, body, submit = '저장', form, wide = false, danger = ''}) {
    opener = doc.activeElement;
    dialogEl.classList.toggle('is-wide', wide);
    dialogEl.innerHTML = `<form data-form="${esc(form)}" novalidate><header><h2 id="lg-dialog-title">${esc(title)}</h2><button type="button" class="lg-icon-btn" data-act="dialog-close" aria-label="닫기">${icon('close')}</button></header><div class="lg-dialog-body">${body}</div><p class="lg-error" role="alert" data-lg-dialog-error hidden></p><footer>${danger}<span class="lg-spacer"></span><button type="button" class="btn btn--secondary" data-act="dialog-close">취소</button>${submit ? `<button type="submit" class="btn btn--primary">${esc(submit)}</button>` : ''}</footer></form>`;
    dialogEl.setAttribute('aria-labelledby', 'lg-dialog-title');
    if (typeof dialogEl.showModal === 'function' && !dialogEl.open) dialogEl.showModal();
    else dialogEl.setAttribute('open', '');
    const first = dialogEl.querySelector('input:not([type=hidden]), select, textarea');
    first?.focus();
    return dialogEl.querySelector('form');
  }
  function closeDialog() {
    if (typeof dialogEl.close === 'function' && dialogEl.open) dialogEl.close();
    dialogEl.removeAttribute('open');
    dialogEl.innerHTML = '';
    if (opener && doc.contains(opener)) opener.focus();
    opener = null;
  }
  function dialogError(message) {
    const el = dialogEl.querySelector('[data-lg-dialog-error]');
    if (!el) return toast(message, {error: true});
    el.textContent = message;
    el.hidden = !message;
  }
  dialogEl.addEventListener('cancel', () => {
    dialogEl.innerHTML = '';
  });

  /* ------------------------------------------------------------------ events */
  // Text a model wrote is shown inside [data-lg-untrusted]; nothing in there may run an action.
  const untrusted = el => Boolean(el.parentElement?.closest('[data-lg-untrusted]'));
  const run = async (name, el, event) => {
    const fn = actions[name];
    if (!fn) return;
    try {
      await fn(ctx, el, event);
    } catch (error) {
      console.error(error);
      if (dialogEl.hasAttribute('open') && dialogEl.contains(el)) dialogError(error.message);
      else toast(error.message || '처리하지 못했습니다.', {error: true});
    }
  };
  // Row menus (<details class="lg-menu">): one open at a time, closed by a click outside or Esc.
  // A choice closes its menu and hands focus back to the menu button first, so a dialog that
  // opens from it returns focus there.
  const closeMenus = (except = null) => {
    for (const m of root.querySelectorAll('details.lg-menu[open]'))
      if (m !== except) m.open = false;
  };
  const closeSuggest = (except = null) => {
    for (const box of root.querySelectorAll('[data-name-suggest]:not([hidden])')) {
      if (except && except.contains(box)) continue;
      box.innerHTML = '';
      box.hidden = true;
      box
        .closest('.lg-name-combo')
        ?.querySelector('[aria-expanded]')
        ?.setAttribute('aria-expanded', 'false');
    }
  };
  root.addEventListener('mousedown', event => {
    // Keep focus on the transaction name input so clicking a suggestion does not fire blur/change first.
    if (event.target.closest?.('[data-act="tx-name-choose"]')) event.preventDefault();
  });
  root.addEventListener('click', event => {
    const menu = event.target.closest?.('details.lg-menu');
    closeMenus(menu);
    closeSuggest(event.target.closest?.('.lg-name-combo'));
    const el = event.target.closest('[data-act]');
    if (el && menu && menu.contains(el)) {
      menu.open = false;
      menu.querySelector('summary')?.focus();
    }
    if (!el || !root.contains(el) || el.disabled || untrusted(el)) return;
    if (el.tagName === 'A' && !el.dataset.actFollow) event.preventDefault();
    run(el.dataset.act, el, event);
  });
  root.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      const btn = event.target.closest?.('[data-act][role="button"]');
      if (btn && root.contains(btn) && !btn.disabled && !untrusted(btn)) {
        event.preventDefault();
        run(btn.dataset.act, btn, event);
        return;
      }
    }
    if (event.key !== 'Escape') return;
    closeSuggest();
    const menu = event.target.closest?.('details.lg-menu[open]');
    if (!menu) return;
    menu.open = false;
    menu.querySelector('summary')?.focus();
  });
  doc.addEventListener?.('click', event => {
    if (!root.contains(event.target)) closeMenus();
  });
  root.addEventListener('submit', event => {
    const form = event.target.closest('form[data-form]');
    if (!form || untrusted(form)) return;
    event.preventDefault();
    run(form.dataset.form, form, event);
  });
  root.addEventListener('change', event => {
    const el = event.target.closest('[data-change]');
    if (el && !untrusted(el)) run(el.dataset.change, el, event);
  });
  root.addEventListener('compositionstart', () => {
    composing = true;
  });
  // Korean IMEs end one syllable and start the next in the same keystroke, so wait a turn: if a
  // new composition has begun by then, render() keeps waiting. Leaving the field also ends the
  // wait, in case a browser never sends compositionend.
  const compositionOver = () => {
    composing = false;
    if (renderWaiting) setTimeout(() => renderWaiting && render(), 0);
  };
  root.addEventListener('compositionend', compositionOver);
  root.addEventListener('focusout', compositionOver);
  root.addEventListener('input', event => {
    const el = event.target.closest('[data-input]');
    if (el && !untrusted(el)) run(el.dataset.input, el, event);
  });

  /* ------------------------------------------------------------------ data */
  function refresh() {
    calc.setData(ctx.book, settled());
    render();
  }

  // The book and the revision it was read with travel together: a book save sends that revision,
  // never one a transaction write returned, so it cannot overwrite a change made in another window.
  function adopt(data) {
    ctx.llm = data.llm || null;
    ctx.book = data.book;
    ctx.revision = data.revision;
    ctx.bookRevision = data.revision;
    ctx.txs = data.transactions || [];
  }

  // JSON with sorted keys, so two books with the same content compare equal.
  const stable = value =>
    JSON.stringify(value, (key, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map(k => [k, v[k]]),
          )
        : v,
    );

  async function load() {
    root.setAttribute('aria-busy', 'true');
    notice.hidden = true;
    try {
      const data = await fetchJson('/api/ledger', {error: '가계부를 불러오지 못했습니다.'});
      if (!data.ready) {
        ctx.ready = false;
        ctx.llm = data.llm || null;
        for (const b of tabButtons()) b.disabled = true;
        panel.innerHTML = '';
        showNotice(
          `<strong>가계부 저장소가 아직 없습니다.</strong> ${esc(NOT_READY_MESSAGE)}`,
          'setup',
        );
        return;
      }
      ctx.ready = true;
      // The server's Seoul day wins over the browser clock (spec 8-16), so both agree on "today".
      if (typeof data.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.today))
        ctx.today = data.today;
      adopt(data);
      for (const b of tabButtons()) b.disabled = false;
      calc.setData(ctx.book, settled());
      const fromHash = (view?.location?.hash || '').replace('#', '');
      setTab(TABS.some(t => t.id === fromHash) ? fromHash : ctx.tab, {push: false});
    } catch (error) {
      ctx.ready = false;
      panel.innerHTML = '';
      showNotice(
        `${esc(error.message)} <button type="button" class="lg-text-btn" data-act="retry">다시 시도</button>`,
        'error',
      );
    } finally {
      root.setAttribute('aria-busy', 'false');
    }
  }

  // Book saves go one at a time so each carries the revision the previous one returned.
  let queue = Promise.resolve();
  // merge ({categories: {from: to}, accounts: {from: to}}) moves transactions in the same request
  // (spec 8-8); the moved rows are mirrored here so the screen matches without a reload.
  function saveBook(mutate, {message = '저장했습니다.', merge = null} = {}) {
    const put = (base, revision) => {
      const next = clone(base);
      mutate(next);
      return fetchJson('/api/ledger/book', {
        method: 'PUT',
        body: merge ? {book: next, revision, merge} : {book: next, revision},
        error: '저장하지 못했습니다.',
      }).then(result => ({next, result}));
    };
    const job = queue.then(async () => {
      // Final review A2: the book this change was made to, and its revision, are fixed here. A
      // reload that lands while the request is out replaces ctx.book, so the 409 check compares
      // the server's book with this original, not with whatever is on screen by then.
      const base = ctx.book;
      const baseRevision = ctx.bookRevision;
      let done;
      try {
        done = await put(base, baseRevision);
      } catch (error) {
        if (error.status !== 409) throw error;
        // Someone wrote since this book was read. Read everything again; if only transactions
        // moved on (this window's own entries included), the book is the one the change was made
        // to, so it is safe to apply it once more. If the book itself changed, show the new one
        // and let the person look before saving again.
        const fresh = await fetchJson('/api/ledger', {error: '가계부를 다시 불러오지 못했습니다.'});
        const sameBook = fresh.ready && stable(fresh.book) === stable(base);
        adopt(fresh);
        calc.setData(ctx.book, settled());
        if (!sameBook) {
          render();
          const conflict = new Error(
            '다른 창에서 가계부 설정이 바뀌어 최신 내용을 불러왔습니다. 확인한 뒤 다시 저장해 주세요.',
          );
          conflict.status = 409;
          throw conflict;
        }
        done = await put(ctx.book, ctx.bookRevision);
      }
      const {next, result} = done;
      ctx.book = next;
      ctx.revision = result.revision;
      ctx.bookRevision = result.revision;
      if (merge && result.moved) {
        const cats = merge.categories || {};
        const accs = merge.accounts || {};
        const move = (map, v) => (v && map[v]) || v;
        ctx.txs = ctx.txs.map(t => ({
          ...t,
          accountId: move(accs, t.accountId),
          toAccountId: move(accs, t.toAccountId),
          categoryId: move(cats, t.categoryId),
          splits: (t.splits || []).map(s => ({...s, categoryId: move(cats, s.categoryId)})),
        }));
      }
      refresh();
      if (message) toast(message);
    });
    queue = job.catch(() => {});
    return job;
  }

  // Spec 8-5: the revision covers the whole ledger, so transaction writes return a new one too.
  function adoptRevision(result) {
    if (result && typeof result.revision === 'string') ctx.revision = result.revision;
  }
  async function createTxs(items, {message = ''} = {}) {
    const result = await fetchJson('/api/ledger/transactions', {
      method: 'POST',
      body: {items},
      error: '거래를 저장하지 못했습니다.',
    });
    adoptRevision(result);
    ctx.txs = [...ctx.txs, ...(result.items || [])];
    refresh();
    if (message) toast(message);
    return result.items || [];
  }
  async function patchTx(id, fields, {message = ''} = {}) {
    const result = await fetchJson('/api/ledger/transactions/' + encodeURIComponent(id), {
      method: 'PATCH',
      body: fields,
      error: '거래를 고치지 못했습니다.',
    });
    adoptRevision(result);
    ctx.txs = ctx.txs.map(t => (t.id === id ? result.item || {...t, ...fields} : t));
    refresh();
    if (message) toast(message);
    return result.item;
  }
  async function removeTx(id, {message = '거래를 지웠습니다.'} = {}) {
    const result = await fetchJson('/api/ledger/transactions/' + encodeURIComponent(id), {
      method: 'DELETE',
      error: '거래를 지우지 못했습니다.',
    });
    adoptRevision(result);
    ctx.txs = ctx.txs.filter(t => t.id !== id);
    refresh();
    if (message) toast(message);
  }
  async function bulkTxs(body, {message = ''} = {}) {
    const result = await fetchJson('/api/ledger/transactions/bulk', {
      method: 'POST',
      body,
      error: '여러 거래를 한꺼번에 처리하지 못했습니다.',
    });
    adoptRevision(result);
    const ids = new Set(body.ids);
    ctx.txs = body.delete
      ? ctx.txs.filter(t => !ids.has(t.id))
      : ctx.txs.map(t => (ids.has(t.id) ? {...t, ...body.patch} : t));
    refresh();
    if (message) toast(message.replace('{count}', result.count ?? ids.size));
    return result;
  }

  // A typed or linked #tab (and back / forward) switches tabs too.
  view?.addEventListener?.('hashchange', () => {
    const id = (view.location.hash || '').replace('#', '') || 'overview';
    if (ctx.ready && id !== ctx.tab && TABS.some(t => t.id === id)) setTab(id, {push: false});
  });

  const ready = load();
  return {ctx, ready, actions};
}
