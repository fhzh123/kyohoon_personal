/* Site-wide date picker.
 * Every <input type="date"> and <input type="month"> on a page is upgraded in place: the original
 * input stays in the form (same name, id, value format YYYY-MM-DD or YYYY-MM, required, min, max),
 * only hidden, and a text field with a calendar button takes its place on screen. Choosing a day
 * writes the value back to the original input and fires its input and change events, so the
 * page's own code does not need to know about the picker. Inputs added later (pages that redraw
 * with innerHTML) are picked up by a MutationObserver. Add data-native-date to keep an input native.
 */
(() => {
  'use strict';
  if (window.KHDatePicker) return;

  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  const WEEKDAY_NAMES = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  const SELECTOR =
    'input[type="date"]:not([data-native-date]),input[type="month"]:not([data-native-date])';
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const pad = n => String(n).padStart(2, '0');

  // ---------------------------------------------------------------- dates as plain strings
  const isoDay = (y, m, d) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
  const isoMonth = (y, m) => `${String(y).padStart(4, '0')}-${pad(m)}`;
  const parts = value => value.split('-').map(Number);
  const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const weekday = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const realDay = (y, m, d) =>
    y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);
  const validValue = (kind, value) => {
    if (kind === 'month') return /^\d{4}-\d{2}$/.test(value) && realDay(...parts(value), 1);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && realDay(...parts(value));
  };
  function todayIso() {
    const now = new Date();
    return isoDay(now.getFullYear(), now.getMonth() + 1, now.getDate());
  }
  function shiftDay(value, days) {
    const [y, m, d] = parts(value);
    const t = new Date(Date.UTC(y, m - 1, d + days));
    return isoDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  /** Same day of the month n months later, clipped to the month's last day. */
  function shiftMonth(value, months) {
    const [y, m, d = 1] = parts(value);
    const index = y * 12 + (m - 1) + months,
      ny = Math.floor(index / 12),
      nm = (index % 12) + 1;
    return isoDay(ny, nm, Math.min(d, daysIn(ny, nm)));
  }

  /** Same month and day in another year (1 to 9999), clipped to the month's last day. */
  function withYear(value, year) {
    const [, m, d = 1] = parts(value);
    const y = Math.min(9999, Math.max(1, year));
    return isoDay(y, m, Math.min(d, daysIn(y, m)));
  }
  /** First year of the decade shown in the years view: 2020 for 2026. */
  const decadeOf = year => Math.floor(year / 10) * 10;

  /** What the field shows: 2026.12.08 (화) or 2026년 12월. */
  function display(kind, value) {
    if (!validValue(kind, value)) return '';
    const [y, m, d] = parts(value);
    if (kind === 'month') return `${y}년 ${m}월`;
    return `${y}.${pad(m)}.${pad(d)} (${WEEKDAYS[weekday(y, m, d)]})`;
  }
  /** Reads what someone typed. Returns '' for an empty field and null when it is not a date. */
  function parseTyped(kind, text, base = todayIso()) {
    const clean = text
      .replace(/\([^)]*\)/g, ' ')
      .replace(/[년월일]/g, ' ')
      .trim();
    if (!clean) return '';
    let match;
    if (kind === 'month') {
      match = clean.match(/^(\d{4})\D*?(\d{1,2})\D*$/) || clean.match(/^(\d{4})(\d{2})$/);
      if (!match) return null;
      const value = isoMonth(+match[1], +match[2]);
      return validValue('month', value) ? value : null;
    }
    let y, m, d;
    if ((match = clean.match(/^(\d{4})(\d{2})(\d{2})$/))) [, y, m, d] = match;
    else if ((match = clean.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D*$/))) [, y, m, d] = match;
    else if ((match = clean.match(/^(\d{1,2})\D+(\d{1,2})\D*$/))) {
      y = parts(base)[0];
      [, m, d] = match;
    } else return null;
    return realDay(+y, +m, +d) ? isoDay(+y, +m, +d) : null;
  }

  // ---------------------------------------------------------------- icons
  const svg = path =>
    `<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">${path}</svg>`;
  const ICON_CALENDAR = svg(
    '<rect x="3" y="4.5" width="14" height="12.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3 8.5h14M7 2.75v3.5M13 2.75v3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  );
  const ICON_PREV = svg(
    '<path d="M12 4.5 6.5 10l5.5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  );
  const ICON_NEXT = svg(
    '<path d="M8 4.5 13.5 10 8 15.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  );
  const ICON_DOWN = svg(
    '<path d="M6 8l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  );

  // ---------------------------------------------------------------- the one popover
  const popover = {el: null, field: null, view: 'days', cursor: '', month: ''};
  const supportsPopover =
    typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;

  function popoverElement() {
    if (popover.el) return popover.el;
    const el = document.createElement('div');
    el.className = 'kh-datepicker';
    el.id = 'kh-datepicker';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'false');
    el.hidden = true;
    if (supportsPopover) el.setAttribute('popover', 'manual');
    el.addEventListener('mousedown', event => {
      // Keep focus where it is when clicking empty parts of the panel.
      if (!event.target.closest('button')) event.preventDefault();
    });
    el.addEventListener('click', onPanelClick);
    el.addEventListener('keydown', onPanelKey);
    popover.el = el;
    return el;
  }

  function bounds(field) {
    const {input, kind} = field;
    const min = validValue(kind, input.min) ? input.min : '',
      max = validValue(kind, input.max) ? input.max : '';
    return {min, max};
  }
  function outside(field, value) {
    const {min, max} = bounds(field);
    const cut = v => v.slice(0, value.length);
    return (min && value < cut(min)) || (max && value > cut(max));
  }

  function open(field, {focusGrid = false} = {}) {
    if (field.input.disabled || field.input.readOnly) return;
    const el = popoverElement();
    if (popover.field && popover.field !== field) close({restore: false});
    // Pages listen for focusin on the original input to remember the old value (Calendar keeps
    // an event's length when its start moves); the original never gets real focus, so say it here.
    field.input.dispatchEvent(new FocusEvent('focusin', {bubbles: true}));
    popover.field = field;
    const value = field.input.value;
    const start = validValue(field.kind, value)
      ? value
      : field.kind === 'month'
        ? todayIso().slice(0, 7)
        : todayIso();
    popover.cursor = field.kind === 'month' ? start + '-01' : start;
    popover.view = field.kind === 'month' ? 'months' : 'days';
    const host = field.wrap.closest('dialog') || document.body;
    if (el.parentNode !== host) host.appendChild(el);
    el.setAttribute('aria-label', field.kind === 'month' ? '월 선택' : '날짜 선택');
    field.text.setAttribute('aria-expanded', 'true');
    field.button.setAttribute('aria-expanded', 'true');
    field.text.setAttribute('aria-controls', el.id);
    field.button.setAttribute('aria-controls', el.id);
    el.hidden = false;
    if (supportsPopover && !el.matches(':popover-open')) el.showPopover();
    render();
    place();
    if (focusGrid) focusCursor();
  }

  function close({restore = true} = {}) {
    const {el, field} = popover;
    if (!el || !field) return;
    if (supportsPopover && el.matches(':popover-open')) el.hidePopover();
    el.hidden = true;
    field.text.setAttribute('aria-expanded', 'false');
    field.button.setAttribute('aria-expanded', 'false');
    popover.field = null;
    if (restore) field.text.focus({preventScroll: true});
  }

  function place() {
    const {el, field} = popover;
    if (!el || !field) return;
    if (!field.wrap.isConnected) return close({restore: false});
    const rect = field.wrap.getBoundingClientRect(),
      vw = document.documentElement.clientWidth,
      vh = window.innerHeight,
      gap = 6;
    el.style.left = '0px';
    el.style.top = '0px';
    const w = el.offsetWidth,
      h = el.offsetHeight;
    let left = Math.min(Math.max(8, rect.left), vw - w - 8);
    let top = rect.bottom + gap;
    if (top + h > vh - 8 && rect.top - gap - h >= 8) top = rect.top - gap - h;
    top = Math.max(8, Math.min(top, vh - h - 8));
    el.style.left = Math.round(Math.max(8, left)) + 'px';
    el.style.top = Math.round(top) + 'px';
  }

  function dayLabel(value) {
    const [y, m, d] = parts(value);
    return `${y}년 ${m}월 ${d}일 ${WEEKDAY_NAMES[weekday(y, m, d)]}`;
  }

  function render() {
    const {el, field, cursor, view} = popover;
    if (!field) return;
    const kind = field.kind,
      selected = field.input.value,
      today = todayIso(),
      [cy, cm] = parts(cursor),
      {min, max} = bounds(field);
    const clearable = !field.input.required;
    let head, body, foot;
    if (view === 'days') {
      const firstWeekday = weekday(cy, cm, 1),
        gridStart = shiftDay(isoDay(cy, cm, 1), -firstWeekday),
        prevDisabled = min && isoMonth(cy, cm) <= min.slice(0, 7),
        nextDisabled = max && isoMonth(cy, cm) >= max.slice(0, 7);
      head = `<button type="button" class="kh-dp-title" data-dp="months" aria-label="${cy}년 ${cm}월, 월 고르기">${cy}년 ${cm}월${ICON_DOWN}</button><div class="kh-dp-nav"><button type="button" class="kh-dp-icon" data-dp="prev" aria-label="이전 달" ${prevDisabled ? 'disabled' : ''}>${ICON_PREV}</button><button type="button" class="kh-dp-icon" data-dp="next" aria-label="다음 달" ${nextDisabled ? 'disabled' : ''}>${ICON_NEXT}</button></div>`;
      const rows = [];
      for (let week = 0; week < 6; week++) {
        const cells = [];
        for (let i = 0; i < 7; i++) {
          const value = shiftDay(gridStart, week * 7 + i),
            [, m, d] = parts(value),
            other = m !== cm,
            off = outside(field, value),
            classes = ['kh-dp-day'];
          if (other) classes.push('is-other');
          if (i === 0) classes.push('is-sun');
          if (i === 6) classes.push('is-sat');
          if (value === today) classes.push('is-today');
          if (value === selected) classes.push('is-selected');
          cells.push(
            `<button type="button" role="gridcell" class="${classes.join(' ')}" data-day="${value}" tabindex="${value === cursor ? 0 : -1}" aria-label="${dayLabel(value)}${value === today ? ', 오늘' : ''}" aria-selected="${value === selected}" ${value === today ? 'aria-current="date"' : ''} ${off ? 'disabled' : ''}>${d}</button>`,
          );
        }
        rows.push(`<div role="row" class="kh-dp-row">${cells.join('')}</div>`);
      }
      body = `<div class="kh-dp-weekdays" aria-hidden="true">${WEEKDAYS.map((w, i) => `<span class="${i === 0 ? 'is-sun' : i === 6 ? 'is-sat' : ''}">${w}</span>`).join('')}</div><div role="grid" class="kh-dp-grid" aria-label="${cy}년 ${cm}월">${rows.join('')}</div>`;
      foot = `${clearable ? '<button type="button" class="kh-dp-text" data-dp="clear">지우기</button>' : '<span></span>'}<button type="button" class="kh-dp-text kh-dp-strong" data-dp="today" ${outside(field, today) ? 'disabled' : ''}>오늘</button>`;
    } else if (view === 'years') {
      // One decade (2020 to 2029) with the year before and after it, dimmed like the days of
      // the next and previous month: 12 years in the same 3 by 4 grid as the months.
      const start = decadeOf(cy),
        minYear = min ? +min.slice(0, 4) : 1,
        maxYear = max ? +max.slice(0, 4) : 9999,
        prevDisabled = start <= 0 || minYear >= start,
        nextDisabled = start + 10 > 9999 || maxYear <= start + 9,
        thisYear = +today.slice(0, 4),
        chosen = validValue(kind, selected) ? +selected.slice(0, 4) : null;
      head = `<span class="kh-dp-title kh-dp-title-static" aria-live="polite">${start} – ${start + 9}</span><div class="kh-dp-nav"><button type="button" class="kh-dp-icon" data-dp="prev-decade" aria-label="이전 10년" ${prevDisabled ? 'disabled' : ''}>${ICON_PREV}</button><button type="button" class="kh-dp-icon" data-dp="next-decade" aria-label="다음 10년" ${nextDisabled ? 'disabled' : ''}>${ICON_NEXT}</button></div>`;
      const years = [];
      for (let y = start - 1; y <= start + 10; y++) {
        if (y < 1 || y > 9999) {
          years.push('<span class="kh-dp-year" aria-hidden="true"></span>');
          continue;
        }
        const classes = ['kh-dp-year'];
        if (y < start || y > start + 9) classes.push('is-other');
        if (y === thisYear) classes.push('is-today');
        if (y === chosen) classes.push('is-selected');
        years.push(
          `<button type="button" role="gridcell" class="${classes.join(' ')}" data-year="${y}" tabindex="${y === cy ? 0 : -1}" aria-label="${y}년${y === thisYear ? ', 올해' : ''}" aria-selected="${y === chosen}" ${y === thisYear ? 'aria-current="date"' : ''} ${y < minYear || y > maxYear ? 'disabled' : ''}>${y}</button>`,
        );
      }
      const rows = [0, 1, 2, 3].map(
        r => `<div role="row" class="kh-dp-row">${years.slice(r * 3, r * 3 + 3).join('')}</div>`,
      );
      body = `<div role="grid" class="kh-dp-grid kh-dp-months kh-dp-years" aria-label="${start}년부터 ${start + 9}년까지">${rows.join('')}</div>`;
      foot = `<button type="button" class="kh-dp-text" data-dp="months">월로 돌아가기</button>${
        kind === 'month'
          ? `<button type="button" class="kh-dp-text kh-dp-strong" data-dp="today" ${outside(field, today.slice(0, 7)) ? 'disabled' : ''}>이번 달</button>`
          : `<button type="button" class="kh-dp-text kh-dp-strong" data-dp="today" ${outside(field, today) ? 'disabled' : ''}>오늘</button>`
      }`;
    } else {
      const prevDisabled = min && cy <= +min.slice(0, 4),
        nextDisabled = (max && cy >= +max.slice(0, 4)) || cy >= 9999;
      head = `<button type="button" class="kh-dp-title" data-dp="years" aria-label="${cy}년, 연도 고르기">${cy}년${ICON_DOWN}</button><div class="kh-dp-nav"><button type="button" class="kh-dp-icon" data-dp="prev-year" aria-label="이전 해" ${prevDisabled ? 'disabled' : ''}>${ICON_PREV}</button><button type="button" class="kh-dp-icon" data-dp="next-year" aria-label="다음 해" ${nextDisabled ? 'disabled' : ''}>${ICON_NEXT}</button></div>`;
      const months = [];
      const thisMonth = today.slice(0, 7),
        chosen = selected.slice(0, 7);
      for (let m = 1; m <= 12; m++) {
        const value = isoMonth(cy, m),
          classes = ['kh-dp-month'];
        if (value === thisMonth) classes.push('is-today');
        if (value === chosen && validValue(kind, selected)) classes.push('is-selected');
        months.push(
          `<button type="button" role="gridcell" class="${classes.join(' ')}" data-month="${value}" tabindex="${m === cm ? 0 : -1}" aria-label="${cy}년 ${m}월${value === thisMonth ? ', 이번 달' : ''}" aria-selected="${classes.includes('is-selected')}" ${value === thisMonth ? 'aria-current="date"' : ''} ${outside(field, value) ? 'disabled' : ''}>${m}월</button>`,
        );
      }
      const rows = [0, 1, 2, 3].map(
        r => `<div role="row" class="kh-dp-row">${months.slice(r * 3, r * 3 + 3).join('')}</div>`,
      );
      body = `<div role="grid" class="kh-dp-grid kh-dp-months" aria-label="${cy}년">${rows.join('')}</div>`;
      foot =
        kind === 'month'
          ? `${clearable ? '<button type="button" class="kh-dp-text" data-dp="clear">지우기</button>' : '<span></span>'}<button type="button" class="kh-dp-text kh-dp-strong" data-dp="today" ${outside(field, thisMonth) ? 'disabled' : ''}>이번 달</button>`
          : `<button type="button" class="kh-dp-text" data-dp="days">날짜로 돌아가기</button><span></span>`;
    }
    el.innerHTML = `<div class="kh-dp-head">${head}</div>${body}<div class="kh-dp-foot">${foot}</div>`;
  }

  function focusCursor() {
    const {el, cursor, view} = popover;
    const key =
      view === 'days'
        ? `[data-day="${cursor}"]`
        : view === 'years'
          ? `[data-year="${+cursor.slice(0, 4)}"]`
          : `[data-month="${cursor.slice(0, 7)}"]`;
    const target =
      el.querySelector(key + ':not([disabled])') ||
      el.querySelector('.kh-dp-grid button:not([disabled])');
    target?.focus({preventScroll: true});
  }

  function commit(field, value) {
    const input = field.input;
    if (input.value !== value) {
      valueSetter.set.call(input, value);
      input.dispatchEvent(new Event('input', {bubbles: true}));
      input.dispatchEvent(new Event('change', {bubbles: true}));
    }
    sync(field);
  }

  function onPanelClick(event) {
    const button = event.target.closest('button');
    const {field} = popover;
    if (!button || !field || button.disabled) return;
    const action = button.dataset.dp;
    const keepFocus = popover.el.contains(document.activeElement);
    if (button.dataset.day) {
      commit(field, button.dataset.day);
      return close();
    }
    if (button.dataset.year) {
      popover.cursor = withYear(popover.cursor, +button.dataset.year);
      popover.view = 'months';
    } else if (button.dataset.month) {
      if (field.kind === 'month') {
        commit(field, button.dataset.month);
        return close();
      }
      popover.cursor =
        button.dataset.month +
        '-' +
        pad(Math.min(parts(popover.cursor)[2], daysIn(...parts(button.dataset.month))));
      popover.view = 'days';
    } else if (action === 'prev' || action === 'next')
      popover.cursor = shiftMonth(popover.cursor, action === 'prev' ? -1 : 1);
    else if (action === 'prev-year' || action === 'next-year')
      popover.cursor = shiftMonth(popover.cursor, action === 'prev-year' ? -12 : 12);
    else if (action === 'prev-decade' || action === 'next-decade')
      popover.cursor = withYear(
        popover.cursor,
        parts(popover.cursor)[0] + (action === 'prev-decade' ? -10 : 10),
      );
    else if (action === 'months') popover.view = 'months';
    else if (action === 'years') popover.view = 'years';
    else if (action === 'days') popover.view = 'days';
    else if (action === 'today') {
      commit(field, field.kind === 'month' ? todayIso().slice(0, 7) : todayIso());
      return close();
    } else if (action === 'clear') {
      commit(field, '');
      return close();
    }
    render();
    place();
    if (keepFocus) {
      const again = action && popover.el.querySelector(`[data-dp="${action}"]:not([disabled])`);
      if (again) again.focus({preventScroll: true});
      else focusCursor();
    }
  }

  function onPanelKey(event) {
    const {field} = popover;
    if (!field) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      return close();
    }
    const inGrid = event.target.closest('.kh-dp-grid');
    if (!inGrid) return;
    if (popover.view === 'years') {
      const yearSteps = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3};
      let delta = null;
      if (event.key in yearSteps) delta = yearSteps[event.key];
      else if (event.key === 'PageUp' || event.key === 'PageDown')
        delta = event.key === 'PageUp' ? -10 : 10;
      if (delta === null) return;
      event.preventDefault();
      const year = parts(popover.cursor)[0] + delta;
      if (year < 1 || year > 9999) return;
      popover.cursor = withYear(popover.cursor, year);
      render();
      place();
      focusCursor();
      return;
    }
    const months = popover.view === 'months';
    const steps = months
      ? {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3}
      : {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7};
    let next = null;
    if (event.key in steps)
      next = months
        ? shiftMonth(popover.cursor, steps[event.key])
        : shiftDay(popover.cursor, steps[event.key]);
    else if (event.key === 'PageUp' || event.key === 'PageDown') {
      const sign = event.key === 'PageUp' ? -1 : 1;
      next = shiftMonth(popover.cursor, sign * (months || event.shiftKey ? 12 : 1));
    } else if (event.key === 'Home' && !months)
      next = shiftDay(popover.cursor, -weekday(...parts(popover.cursor)));
    else if (event.key === 'End' && !months)
      next = shiftDay(popover.cursor, 6 - weekday(...parts(popover.cursor)));
    if (!next) return;
    event.preventDefault();
    if (next.slice(0, 4) < '0001' || next.slice(0, 4) > '9999') return;
    popover.cursor = next;
    render();
    place();
    focusCursor();
  }

  document.addEventListener(
    'pointerdown',
    event => {
      const {el, field} = popover;
      if (!field) return;
      if (el.contains(event.target) || field.wrap.contains(event.target)) return;
      close({restore: false});
    },
    true,
  );
  document.addEventListener('focusin', event => {
    const {el, field} = popover;
    if (!field) return;
    if (el.contains(event.target) || field.wrap.contains(event.target)) return;
    close({restore: false});
  });
  const reposition = () => popover.field && place();
  window.addEventListener('resize', reposition);
  window.addEventListener('scroll', reposition, true);

  // ---------------------------------------------------------------- one field
  function sync(field) {
    const {input, text, button, wrap, kind} = field;
    if (document.activeElement !== text || !field.dirty) fit(field);
    field.dirty = false;
    text.disabled = button.disabled = input.disabled;
    text.readOnly = input.readOnly;
    text.required = input.required;
    text.setCustomValidity('');
    text.removeAttribute('aria-invalid');
    wrap.hidden = input.hidden;
    if (input.readOnly || input.disabled) wrap.dataset.locked = '';
    else delete wrap.dataset.locked;
    if (popover.field === field) render();
  }

  /** Writes the value into the field, leaving out the weekday when the field is too narrow. */
  function fit(field) {
    const {text, input, kind} = field;
    text.value = display(kind, input.value);
    if (
      kind === 'date' &&
      text.value &&
      text.clientWidth &&
      text.scrollWidth > text.clientWidth + 1
    )
      text.value = text.value.replace(/ \(.\)$/, '');
  }
  let fitTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(() => {
      for (const text of document.querySelectorAll('.kh-date-text')) {
        const field = text.parentNode.querySelector('.kh-date-native')?.khDateField;
        if (field && !field.dirty) fit(field);
      }
    }, 120);
  });

  /** Text typed into the field: returns false when it is not a date (and marks the field). */
  function readTyped(field) {
    const value = parseTyped(field.kind, field.text.value);
    if (value === null || (value && outside(field, value))) {
      field.text.setCustomValidity(
        value === null
          ? field.kind === 'month'
            ? '2026.12처럼 연도와 월을 입력해 주세요.'
            : '2026.12.08처럼 날짜를 입력해 주세요.'
          : '고를 수 있는 기간 밖의 날짜입니다.',
      );
      field.text.setAttribute('aria-invalid', 'true');
      return false;
    }
    commit(field, value);
    return true;
  }

  function labelText(input) {
    if (input.getAttribute('aria-label')) return input.getAttribute('aria-label');
    const ids = input.getAttribute('aria-labelledby');
    if (ids)
      return ids
        .split(/\s+/)
        .map(id => document.getElementById(id)?.textContent.trim())
        .filter(Boolean)
        .join(' ');
    return [...(input.labels || [])]
      .map(l => l.textContent.trim())
      .filter(Boolean)
      .join(' ');
  }

  function enhance(input) {
    if (input.dataset.khDate !== undefined || !input.isConnected) return;
    input.dataset.khDate = '';
    const kind = input.type === 'month' ? 'month' : 'date';
    const wrap = document.createElement('span');
    wrap.className = 'kh-date';
    wrap.dataset.kind = kind;
    const text = document.createElement('input');
    text.type = 'text';
    text.className = 'kh-date-text';
    text.autocomplete = 'off';
    text.spellcheck = false;
    text.setAttribute('aria-haspopup', 'dialog');
    text.setAttribute('aria-expanded', 'false');
    text.placeholder = kind === 'month' ? '월 선택' : '날짜 선택';
    // On touch screens the calendar is the way in; skip the on-screen keyboard.
    if (window.matchMedia?.('(pointer: coarse)').matches) text.inputMode = 'none';
    else text.inputMode = 'numeric';
    for (const cls of input.classList) text.classList.add(cls);
    const name = labelText(input);
    if (name) text.setAttribute('aria-label', name);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'kh-date-button';
    button.tabIndex = -1;
    button.setAttribute(
      'aria-label',
      kind === 'month' ? '달력에서 월 고르기' : '달력에서 날짜 고르기',
    );
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
    button.innerHTML = ICON_CALENDAR;

    input.parentNode.insertBefore(wrap, input);
    wrap.append(text, button, input);
    input.classList.add('kh-date-native');
    input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');

    const field = {input, text, button, wrap, kind, dirty: false};
    input.khDateField = field;

    // Code that sets input.value directly updates the field too.
    Object.defineProperty(input, 'value', {
      configurable: true,
      get() {
        return valueSetter.get.call(this);
      },
      set(v) {
        valueSetter.set.call(this, v);
        sync(field);
      },
    });
    for (const prop of ['valueAsDate', 'valueAsNumber']) {
      const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, prop);
      if (d?.set)
        Object.defineProperty(input, prop, {
          configurable: true,
          get() {
            return d.get.call(this);
          },
          set(v) {
            d.set.call(this, v);
            sync(field);
          },
        });
    }
    new MutationObserver(() => sync(field)).observe(input, {
      attributes: true,
      attributeFilter: ['disabled', 'readonly', 'required', 'min', 'max', 'hidden', 'value'],
    });
    input.form?.addEventListener('reset', () => setTimeout(() => sync(field)));
    // A label click or page code that focuses the original lands on the visible field.
    input.addEventListener('focus', () => text.focus());

    text.addEventListener('focus', () =>
      input.dispatchEvent(new FocusEvent('focusin', {bubbles: true})),
    );
    text.addEventListener('input', () => {
      field.dirty = true;
      text.setCustomValidity('');
      text.removeAttribute('aria-invalid');
    });
    text.addEventListener('click', () => {
      if (popover.field === field) return;
      open(field);
    });
    text.addEventListener('blur', () => {
      if (!field.dirty) return;
      if (!readTyped(field)) {
        field.dirty = false;
        fit(field);
        text.setCustomValidity('');
        text.removeAttribute('aria-invalid');
      }
    });
    text.addEventListener('keydown', event => {
      if (event.key === 'Escape' && popover.field === field) {
        event.preventDefault();
        event.stopPropagation();
        return close();
      }
      if (
        event.key === 'ArrowDown' ||
        (event.altKey && event.key === 'ArrowDown') ||
        event.key === 'F4'
      ) {
        event.preventDefault();
        if (field.dirty) readTyped(field);
        if (popover.field !== field) open(field, {focusGrid: true});
        else focusCursor();
        return;
      }
      if (event.key === 'Enter' && field.dirty) {
        if (!readTyped(field)) {
          event.preventDefault();
          text.reportValidity();
        }
        if (popover.field === field) close({restore: false});
      }
    });
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', event => {
      if (popover.field === field) return close();
      if (field.dirty) readTyped(field);
      // A mouse or touch click keeps the focus in the field; arrow keys move into the calendar.
      open(field, {focusGrid: event.detail === 0});
      if (event.detail !== 0) text.focus({preventScroll: true});
    });
    sync(field);
  }

  function scan(root = document) {
    if (root.matches?.(SELECTOR)) enhance(root);
    root.querySelectorAll?.(SELECTOR).forEach(enhance);
  }

  let pending = null;
  const queue = new Set();
  const observer = new MutationObserver(records => {
    for (const record of records)
      for (const node of record.addedNodes) if (node.nodeType === 1) queue.add(node);
    if (pending) return;
    pending = Promise.resolve().then(() => {
      pending = null;
      for (const node of queue) if (node.isConnected) scan(node);
      queue.clear();
      if (popover.field && !popover.field.wrap.isConnected) close({restore: false});
    });
  });

  function start() {
    scan();
    observer.observe(document.documentElement, {childList: true, subtree: true});
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', start, {once: true});
  else start();

  window.KHDatePicker = {enhance, scan, parseTyped, display, close};
})();
