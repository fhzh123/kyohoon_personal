/* Settings > 캘린더: the order of the calendars, the colour of each one, and which AI conference
   deadlines are added to Paper. Saved for the site owner; the Calendar page reads it on every load. */
(() => {
  'use strict';
  const root = document.querySelector('[data-calendar-settings]');
  const palette = window.CalendarPalette;
  if (!root || !palette) return;
  const details = {personal: '직접 입력', work: 'Outlook에서 읽기', paper: '직접 입력', holiday: '대한민국'};
  const esc = value => String(value).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const clone = value => JSON.parse(JSON.stringify(value));
  const arrow = d => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  let saved = null, draft = null, revision = null, defaults = null, catalog = null, busy = false;
  const KIND_HELP = {abstract: '초록, 논문 등록', submission: '논문 제출', supplementary: '부록, 코드', reviews: '리뷰 공개', rebuttal: '리뷰탈, 저자 응답', commitment: 'ARR 커밋', notification: '결과 발표', camera_ready: '최종본 제출', other: '기타'};

  const swatches = id => `<div class="cal-set-colors" role="radiogroup" aria-label="${esc(palette.names[id])} 색">${Object.entries(palette.colors).map(([key, c]) =>
    `<label class="cal-set-color" title="${esc(c.name)}" style="--sw-light:${c.light[0]};--sw-dark:${c.dark[0]}"><input type="radio" name="color-${id}" value="${key}"${draft.colors[id] === key ? ' checked' : ''} aria-label="${esc(c.name)}"><span aria-hidden="true"></span></label>`).join('')}</div>`;
  const row = (id, index) => `<li class="cal-set-row" data-cal="${id}">
      ${index == null ? '<span class="cal-set-rank" aria-hidden="true"></span>' : `<span class="cal-set-rank">${index + 1}</span>`}
      <span class="cal-set-name"><span class="cal-swatch" aria-hidden="true"></span><strong>${esc(palette.names[id])}</strong><small>${esc(details[id])}</small></span>
      ${index == null ? '<span class="cal-set-move"></span>' : `<span class="cal-set-move">
        <button type="button" class="cal-set-step" data-move="${id}" data-dir="-1" aria-label="${esc(palette.names[id])} 위로"${index === 0 ? ' disabled' : ''}>${arrow('m18 15-6-6-6 6')}</button>
        <button type="button" class="cal-set-step" data-move="${id}" data-dir="1" aria-label="${esc(palette.names[id])} 아래로"${index === draft.order.length - 1 ? ' disabled' : ''}>${arrow('m6 9 6 6 6-6')}</button>
      </span>`}
      ${swatches(id)}
    </li>`;
  const changed = () => JSON.stringify(draft) !== JSON.stringify(saved);

  // Conference deadlines: what is unticked is kept as hidden, so a conference added later shows up on its own.
  function deadlineSection() {
    if (!catalog) return '';
    const dl = draft.deadlines, off = !dl.enabled;
    const box = (group, id, label, help, on) => `<label class="cal-set-check"><input type="checkbox" data-dl-${group}="${esc(id)}"${on ? ' checked' : ''}${off ? ' disabled' : ''}><span><b>${esc(label)}</b>${help ? `<small>${esc(help)}</small>` : ''}</span></label>`;
    const groups = catalog.categories.map(cat => {
      const list = catalog.conferences.filter(c => c.categories[0] === cat.id);
      return list.length ? `<div class="cal-set-dl-group"><span class="cal-set-dl-cat">${esc(cat.name)}</span><div>${list.map(c => box('conf', c.id, c.name, '', !dl.hiddenConferences.includes(c.id))).join('')}</div></div>` : '';
    }).join('');
    // To leave out a few, select all and untick them; to keep a few, clear all and tick them.
    // Buttons in a fieldset's legend are not disabled with it, so they say so themselves.
    const total = catalog.conferences.length, hidden = dl.hiddenConferences.length;
    const bulk = `<span class="cal-set-dl-bulk"><button type="button" class="cal-set-bulk" data-dl-all${off || hidden === 0 ? ' disabled' : ''}>전체 선택</button><button type="button" class="cal-set-bulk" data-dl-none${off || hidden >= total ? ' disabled' : ''}>전체 해제</button><small>${total - hidden}/${total}개 선택</small></span>`;
    return `<section class="cal-set-dl" data-cal="paper" aria-labelledby="cal-set-dl-title">
      <h3 id="cal-set-dl-title">학회 마감 연동</h3>
      <p class="paper-subtle">Paper의 AI 컨퍼런스 데드라인 일정을 Paper 캘린더에 읽기 전용으로 보여 줍니다. 데드라인 데이터가 매주 목요일 오전 9시(KST)에 갱신되면 Calendar도 같이 바뀝니다.</p>
      <label class="cal-set-switch"><input type="checkbox" data-dl-enabled${dl.enabled ? ' checked' : ''}><span>Paper 캘린더에 학회 마감 넣기</span></label>
      <fieldset class="cal-set-dl-box"${off ? ' disabled' : ''}><legend class="cal-set-dl-legend">학회${bulk}</legend>${groups}</fieldset>
      <fieldset class="cal-set-dl-box"${off ? ' disabled' : ''}><legend>마감 종류</legend><div class="cal-set-dl-kinds">${catalog.kinds.map(k => box('kind', k.id, k.name, KIND_HELP[k.id], !dl.hiddenKinds.includes(k.id))).join('')}</div></fieldset>
    </section>`;
  }

  function render(focus) {
    root.innerHTML = `<ol class="cal-set-list" aria-label="캘린더 순서">${draft.order.map(row).join('')}</ol>
      <ul class="cal-set-list cal-set-extra">${row('holiday', null)}</ul>
      <div class="cal-set-preview" aria-label="미리보기"><span class="cal-set-preview-label">같은 시각에 겹친 일정</span><div>${draft.order.map(id => `<span class="cal-set-chip" data-cal="${id}"><b>10:00</b>${esc(palette.names[id])}</span>`).join('')}</div></div>
      ${deadlineSection()}
      <div class="cal-set-actions"><button type="button" class="paper-btn primary" data-cal-save${changed() ? '' : ' disabled'}>저장</button><button type="button" class="paper-btn" data-cal-reset>기본값으로</button><span class="paper-subtle" role="status" data-cal-status>${changed() ? '저장하지 않은 변경이 있습니다.' : ''}</span></div>`;
    palette.apply(draft);
    if (focus) root.querySelector(focus)?.focus();
  }
  const status = text => { const n = root.querySelector('[data-cal-status]'); if (n) n.textContent = text; };

  async function api(method, payload) {
    const response = await fetch('/api/calendar/settings', {method, credentials: 'same-origin', headers: {'Content-Type': 'application/json', accept: 'application/json'}, body: payload ? JSON.stringify(payload) : undefined});
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || '캘린더 설정을 처리하지 못했습니다.');
    return result;
  }

  root.addEventListener('click', async event => {
    const t = event.target.closest('button');
    if (!t || busy) return;
    if (t.dataset.move) {
      const i = draft.order.indexOf(t.dataset.move), j = i + Number(t.dataset.dir);
      if (j < 0 || j >= draft.order.length) return;
      [draft.order[i], draft.order[j]] = [draft.order[j], draft.order[i]];
      // Keep the keyboard on the row that moved; at an end, the other arrow is the one left.
      const id = t.dataset.move, dir = t.dataset.dir, edge = j === 0 || j === draft.order.length - 1;
      return render(`[data-move="${id}"][data-dir="${edge ? -dir : dir}"]`);
    }
    if (t.matches('[data-dl-all], [data-dl-none]')) {
      const all = t.matches('[data-dl-all]');
      draft.deadlines.hiddenConferences = all ? [] : catalog.conferences.map(c => c.id);
      // The pressed button turns disabled, so the keyboard moves to the other one.
      return render(all ? '[data-dl-none]' : '[data-dl-all]');
    }
    if (t.matches('[data-cal-reset]')) { draft = clone(defaults || palette.defaults); return render(); }
    if (t.matches('[data-cal-save]')) {
      busy = true; t.disabled = true; status('저장하는 중입니다.');
      try {
        const result = await api('PUT', {config: draft, expectedRevision: revision});
        saved = clone(result.config); draft = clone(result.config); revision = result.revision;
        render(); status('저장했습니다. Calendar에 바로 반영됩니다.');
      } catch (error) { t.disabled = false; status(error.message); }
      finally { busy = false; }
    }
  });
  root.addEventListener('change', event => {
    const t = event.target;
    if (t.matches('[data-dl-enabled]')) { draft.deadlines.enabled = t.checked; return render('[data-dl-enabled]'); }
    for (const [attr, key] of [['dlConf', 'hiddenConferences'], ['dlKind', 'hiddenKinds']]) {
      const id = t.dataset[attr];
      if (!id) continue;
      const hidden = new Set(draft.deadlines[key]);
      if (t.checked) hidden.delete(id); else hidden.add(id);
      // Keep the catalog's order so an unchanged selection compares equal to the saved one.
      const order = key === 'hiddenKinds' ? catalog.kinds.map(k => k.id) : catalog.conferences.map(c => c.id);
      draft.deadlines[key] = order.filter(x => hidden.has(x));
      return render(`[data-${attr === 'dlConf' ? 'dl-conf' : 'dl-kind'}="${id}"]`);
    }
    const input = t.closest('.cal-set-color input');
    if (!input) return;
    draft.colors[input.name.slice('color-'.length)] = input.value;
    render(`[name="${input.name}"][value="${input.value}"]`);
  });

  (async () => {
    try {
      const result = await api('GET');
      saved = clone(result.config); draft = clone(result.config); revision = result.revision;
      defaults = result.defaults ? clone(result.defaults) : null;
      catalog = result.deadlineCatalog || null;
      render();
    } catch (error) {
      root.innerHTML = `<p class="paper-subtle">${esc(error.message)}</p>`;
    } finally { root.setAttribute('aria-busy', 'false'); }
  })();
})();
