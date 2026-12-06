/* Settings > 캘린더: the order of the calendars, the colour of each one, how the month view sorts a day, the three Personal categories,
   and which AI conference deadlines are added to Paper. Saved for the site owner; the Calendar page reads it on every load. */
(() => {
  'use strict';
  const root = document.querySelector('[data-calendar-settings]');
  const palette = window.CalendarPalette;
  if (!root || !palette) return;
  const details = {
    personal: '직접 입력',
    work: 'Outlook에서 읽기',
    paper: '직접 입력',
    holiday: '대한민국',
  };
  const esc = value =>
    String(value).replace(
      /[&<>"']/g,
      c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
    );
  const clone = value => JSON.parse(JSON.stringify(value));
  const arrow = d =>
    `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  let saved = null,
    draft = null,
    revision = null,
    defaults = null,
    catalog = null,
    busy = false;
  const KIND_HELP = {
    abstract: '초록, 논문 등록',
    submission: '논문 제출',
    supplementary: '부록, 코드',
    reviews: '리뷰 공개',
    rebuttal: '리뷰탈, 저자 응답',
    commitment: 'ARR 커밋',
    notification: '결과 발표',
    camera_ready: '최종본 제출',
    other: '기타',
  };

  const colorGroup = (name, current, label) =>
    `<div class="cal-set-colors" role="radiogroup" aria-label="${esc(label)}">${Object.entries(
      palette.colors,
    )
      .map(
        ([key, c]) =>
          `<label class="cal-set-color" title="${esc(c.name)}" style="--sw-light:${c.light[0]};--sw-dark:${c.dark[0]}"><input type="radio" name="${name}" value="${key}"${current === key ? ' checked' : ''} aria-label="${esc(c.name)}"><span aria-hidden="true"></span></label>`,
      )
      .join('')}</div>`;
  const swatches = id => colorGroup(`color-${id}`, draft.colors[id], `${palette.names[id]} 색`);
  const row = (id, index) => `<li class="cal-set-row" data-cal="${id}">
      ${index == null ? '<span class="cal-set-rank" aria-hidden="true"></span>' : `<span class="cal-set-rank">${index + 1}</span>`}
      <span class="cal-set-name"><span class="cal-swatch" aria-hidden="true"></span><strong>${esc(palette.names[id])}</strong><small>${esc(details[id])}</small></span>
      ${
        index == null
          ? '<span class="cal-set-move"></span>'
          : `<span class="cal-set-move">
        <button type="button" class="cal-set-step" data-move="${id}" data-dir="-1" aria-label="${esc(palette.names[id])} 위로"${index === 0 ? ' disabled' : ''}>${arrow('m18 15-6-6-6 6')}</button>
        <button type="button" class="cal-set-step" data-move="${id}" data-dir="1" aria-label="${esc(palette.names[id])} 아래로"${index === draft.order.length - 1 ? ' disabled' : ''}>${arrow('m6 9 6 6 6-6')}</button>
      </span>`
      }
      ${swatches(id)}
    </li>`;
  const changed = () => JSON.stringify(draft) !== JSON.stringify(saved);

  // Personal categories: each Personal event picks one. The first uses the Personal colour above,
  // the other two have their own. Fixed anniversaries (birthdays, the wedding anniversary) are in the second.
  function tagSection() {
    const rows = draft.personalTags
      .map(
        (t, i) => `<li class="cal-set-row cal-set-tag" data-cal="personal" data-tag="${t.id}">
      <span class="cal-set-rank">${i + 1}</span>
      <span class="cal-set-name"><span class="cal-swatch" aria-hidden="true"></span><input class="cal-set-tag-name" type="text" maxlength="20" value="${esc(t.name)}" data-tag-name="${t.id}" aria-label="분류 ${i + 1} 이름" autocomplete="off"></span>
      <span class="cal-set-move"></span>
      ${i === 0 ? '<span class="cal-set-tag-same">Personal 색을 씁니다</span>' : colorGroup(`tag-color-${t.id}`, t.color, `분류 ${i + 1} 색`)}
    </li>`,
      )
      .join('');
    return `<section class="cal-set-tags" aria-labelledby="cal-set-tags-title">
      <h3 id="cal-set-tags-title">Personal 분류</h3>
      <p class="paper-subtle">Personal 일정마다 아래 분류 중 하나를 고르면 그 색으로 보입니다. 생일과 결혼기념일 같은 고정 기념일은 2번 분류로 들어갑니다.</p>
      <ul class="cal-set-list">${rows}</ul>
    </section>`;
  }

  // Conference deadlines: what is unticked is kept as hidden, so a conference added later shows up on its own.
  function deadlineSection() {
    if (!catalog) return '';
    const dl = draft.deadlines,
      off = !dl.enabled;
    const box = (group, id, label, help, on) =>
      `<label class="cal-set-check"><input type="checkbox" data-dl-${group}="${esc(id)}"${on ? ' checked' : ''}${off ? ' disabled' : ''}><span><b>${esc(label)}</b>${help ? `<small>${esc(help)}</small>` : ''}</span></label>`;
    const groups = catalog.categories
      .map(cat => {
        const list = catalog.conferences.filter(c => c.categories[0] === cat.id);
        return list.length
          ? `<div class="cal-set-dl-group"><span class="cal-set-dl-cat">${esc(cat.name)}</span><div>${list.map(c => box('conf', c.id, c.name, '', !dl.hiddenConferences.includes(c.id))).join('')}</div></div>`
          : '';
      })
      .join('');
    // To leave out a few, select all and untick them; to keep a few, clear all and tick them.
    // Buttons in a fieldset's legend are not disabled with it, so they say so themselves.
    const total = catalog.conferences.length,
      hidden = dl.hiddenConferences.length;
    const bulk = `<span class="cal-set-dl-bulk"><button type="button" class="cal-set-bulk" data-dl-all${off || hidden === 0 ? ' disabled' : ''}>전체 선택</button><button type="button" class="cal-set-bulk" data-dl-none${off || hidden >= total ? ' disabled' : ''}>전체 해제</button><small>${total - hidden}/${total}개 선택</small></span>`;
    return `<section class="cal-set-dl" data-cal="paper" aria-labelledby="cal-set-dl-title">
      <h3 id="cal-set-dl-title">학회 마감 연동</h3>
      <p class="paper-subtle">Paper의 AI 컨퍼런스 데드라인 일정을 Paper 캘린더에 읽기 전용으로 보여 줍니다. 데드라인 데이터가 매주 목요일 오전 9시(KST)에 갱신되면 Calendar도 같이 바뀝니다.</p>
      <label class="cal-set-switch"><input type="checkbox" data-dl-enabled${dl.enabled ? ' checked' : ''}><span>Paper 캘린더에 학회 마감 넣기</span></label>
      <fieldset class="cal-set-dl-box"${off ? ' disabled' : ''}><legend class="cal-set-dl-legend">학회${bulk}</legend>${groups}</fieldset>
      <fieldset class="cal-set-dl-box"${off ? ' disabled' : ''}><legend>마감 종류</legend><div class="cal-set-dl-kinds">${catalog.kinds.map(k => box('kind', k.id, k.name, KIND_HELP[k.id], !dl.hiddenKinds.includes(k.id))).join('')}</div></fieldset>
    </section>`;
  }

  // Month view: a day's timed events grouped by the calendar order above, or in plain time order.
  // The preview is one month cell with the same four events, so the choice shows what it does.
  const SORT_SAMPLE = [
    {cal: 'personal', at: '19:00'},
    {cal: 'work', at: '13:00'},
    {cal: 'paper', at: '14:00'},
    {cal: 'work', at: '15:00'},
  ];
  function sortSection() {
    const mode = draft.monthSort === 'time' ? 'time' : 'calendar';
    const rank = id => draft.order.indexOf(id);
    const sample = SORT_SAMPLE.slice().sort(
      (a, b) =>
        (mode === 'time' ? 0 : rank(a.cal) - rank(b.cal)) ||
        a.at.localeCompare(b.at) ||
        rank(a.cal) - rank(b.cal),
    );
    const option = (value, label, help) =>
      `<label class="cal-set-radio"><input type="radio" name="month-sort" value="${value}"${mode === value ? ' checked' : ''}><span><b>${label}</b><small>${help}</small></span></label>`;
    return `<section class="cal-set-sort" aria-labelledby="cal-set-sort-title">
      <h3 id="cal-set-sort-title">월간 보기 정렬</h3>
      <p class="paper-subtle">월간 달력의 하루 칸에 시간이 정해진 일정을 어떤 순서로 쌓을지 고릅니다.</p>
      <div class="cal-set-sort-body">
        <div class="cal-set-sort-options" role="radiogroup" aria-label="월간 보기 정렬">
          ${option('calendar', '캘린더 순서대로', `${draft.order.map(id => esc(palette.names[id])).join(', ')} 순서로 묶고, 같은 캘린더 안에서는 시간순`)}
          ${option('time', '시간순으로만', '캘린더와 상관없이 시작 시간이 이른 일정부터')}
        </div>
        <div class="cal-set-preview" aria-label="미리보기"><span class="cal-set-preview-label">하루 칸 미리보기</span><div class="cal-set-cell">${sample.map(x => `<span class="cal-set-chip" data-cal="${x.cal}"><b>${x.at}</b>${esc(palette.names[x.cal])}</span>`).join('')}</div></div>
      </div>
    </section>`;
  }

  function render(focus) {
    root.innerHTML = `<ol class="cal-set-list" aria-label="캘린더 순서">${draft.order.map(row).join('')}</ol>
      <ul class="cal-set-list cal-set-extra">${row('holiday', null)}</ul>
      ${sortSection()}
      ${tagSection()}
      ${deadlineSection()}
      <div class="cal-set-actions"><button type="button" class="paper-btn primary" data-cal-save${changed() && namesOk() ? '' : ' disabled'}>저장</button><button type="button" class="paper-btn" data-cal-reset>기본값으로</button><span class="paper-subtle" role="status" data-cal-status>${changed() ? '저장하지 않은 변경이 있습니다.' : ''}</span></div>`;
    palette.apply(draft);
    if (focus) root.querySelector(focus)?.focus();
  }
  const namesOk = () => draft.personalTags.every(t => t.name.trim());
  const status = text => {
    const n = root.querySelector('[data-cal-status]');
    if (n) n.textContent = text;
  };

  async function api(method, payload) {
    const response = await fetch('/api/calendar/settings', {
      method,
      credentials: 'same-origin',
      headers: {'Content-Type': 'application/json', accept: 'application/json'},
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || '캘린더 설정을 처리하지 못했습니다.');
    return result;
  }

  root.addEventListener('click', async event => {
    const t = event.target.closest('button');
    if (!t || busy) return;
    if (t.dataset.move) {
      const i = draft.order.indexOf(t.dataset.move),
        j = i + Number(t.dataset.dir);
      if (j < 0 || j >= draft.order.length) return;
      [draft.order[i], draft.order[j]] = [draft.order[j], draft.order[i]];
      // Keep the keyboard on the row that moved; at an end, the other arrow is the one left.
      const id = t.dataset.move,
        dir = t.dataset.dir,
        edge = j === 0 || j === draft.order.length - 1;
      return render(`[data-move="${id}"][data-dir="${edge ? -dir : dir}"]`);
    }
    if (t.matches('[data-dl-all], [data-dl-none]')) {
      const all = t.matches('[data-dl-all]');
      draft.deadlines.hiddenConferences = all ? [] : catalog.conferences.map(c => c.id);
      // The pressed button turns disabled, so the keyboard moves to the other one.
      return render(all ? '[data-dl-none]' : '[data-dl-all]');
    }
    if (t.matches('[data-cal-reset]')) {
      draft = clone(defaults || palette.defaults);
      return render();
    }
    if (t.matches('[data-cal-save]')) {
      busy = true;
      t.disabled = true;
      status('저장하는 중입니다.');
      try {
        draft.personalTags.forEach(x => {
          x.name = x.name.trim();
        });
        const result = await api('PUT', {config: draft, expectedRevision: revision});
        saved = clone(result.config);
        draft = clone(result.config);
        revision = result.revision;
        render();
        status('저장했습니다. Calendar에 바로 반영됩니다.');
      } catch (error) {
        t.disabled = false;
        status(error.message);
      } finally {
        busy = false;
      }
    }
  });
  root.addEventListener('change', event => {
    const t = event.target;
    if (t.matches('[data-dl-enabled]')) {
      draft.deadlines.enabled = t.checked;
      return render('[data-dl-enabled]');
    }
    if (t.name === 'month-sort') {
      draft.monthSort = t.value;
      return render(`[name="month-sort"][value="${t.value}"]`);
    }
    for (const [attr, key] of [
      ['dlConf', 'hiddenConferences'],
      ['dlKind', 'hiddenKinds'],
    ]) {
      const id = t.dataset[attr];
      if (!id) continue;
      const hidden = new Set(draft.deadlines[key]);
      if (t.checked) hidden.delete(id);
      else hidden.add(id);
      // Keep the catalog's order so an unchanged selection compares equal to the saved one.
      const order =
        key === 'hiddenKinds' ? catalog.kinds.map(k => k.id) : catalog.conferences.map(c => c.id);
      draft.deadlines[key] = order.filter(x => hidden.has(x));
      return render(`[data-${attr === 'dlConf' ? 'dl-conf' : 'dl-kind'}="${id}"]`);
    }
    const input = t.closest('.cal-set-color input');
    if (!input) return;
    if (input.name.startsWith('tag-color-'))
      draft.personalTags.find(x => x.id === input.name.slice('tag-color-'.length)).color =
        input.value;
    else draft.colors[input.name.slice('color-'.length)] = input.value;
    render(`[name="${input.name}"][value="${input.value}"]`);
  });

  // Typing a category name only updates the save button, so the field keeps its focus.
  root.addEventListener('input', event => {
    const id = event.target.dataset.tagName;
    if (!id) return;
    draft.personalTags.find(x => x.id === id).name = event.target.value;
    const ok = namesOk();
    root.querySelector('[data-cal-save]').disabled = !(changed() && ok);
    status(
      !ok ? '분류 이름을 비워 둘 수 없습니다.' : changed() ? '저장하지 않은 변경이 있습니다.' : '',
    );
  });

  (async () => {
    try {
      const result = await api('GET');
      saved = clone(result.config);
      draft = clone(result.config);
      revision = result.revision;
      defaults = result.defaults ? clone(result.defaults) : null;
      catalog = result.deadlineCatalog || null;
      render();
    } catch (error) {
      root.innerHTML = `<p class="paper-subtle">${esc(error.message)}</p>`;
    } finally {
      root.setAttribute('aria-busy', 'false');
    }
  })();
})();
