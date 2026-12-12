// Today: routines for the weekday, to-dos for the day, to-dos with a due date, quick links,
// today's Outlook and Personal schedule in one timeline, and starred conferences with a deadline in two weeks.
// Everything comes from /api/today. Dates and times are Korea time, as on the rest of the site.
(() => {
  'use strict';
  const app = document.querySelector('[data-td-app]');
  if (!app) return;
  const KST = 'Asia/Seoul',
    DAY = 864e5,
    HOUR_PX = 52;
  const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri'];
  const WEEK_NAMES = {mon: '월요일', tue: '화요일', wed: '수요일', thu: '목요일', fri: '금요일'};
  const SHORT = ['일', '월', '화', '수', '목', '금', '토'];
  const $ = (s, root = app) => root.querySelector(s);
  const {esc} = KH;
  const svg = (d, size = 16, width = 1.9) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const CHECK = 'm5 12.5 4.5 4.5L19 7.5',
    CLOSE = 'M18 6 6 18M6 6l12 12',
    OUT = 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5';

  const parts = (instant, opts) =>
    Object.fromEntries(
      new Intl.DateTimeFormat('ko-KR', {timeZone: KST, ...opts})
        .formatToParts(new Date(instant))
        .map(p => [p.type, p.value]),
    );
  const kstDay = instant => new Date(instant).toLocaleDateString('sv-SE', {timeZone: KST});
  const hm = instant => {
    const p = parts(instant, {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
    return p.hour + ':' + p.minute;
  };
  const dayStart = day => Date.parse(day + 'T00:00:00+09:00');
  const addDays = (day, n) => kstDay(dayStart(day) + n * DAY + 12 * 36e5);
  const weekdayOf = day => new Date(day + 'T00:00:00Z').getUTCDay();
  const monthDay = day => {
    const [, m, d] = day.split('-').map(Number);
    return m + '월 ' + d + '일';
  };
  const shortDate = day => monthDay(day) + ' (' + SHORT[weekdayOf(day)] + ')';
  const between = (a, b) => Math.round((dayStart(b) - dayStart(a)) / DAY);
  const newId = () => Math.random().toString(36).slice(2, 10);

  let data = null,
    busy = false,
    clockTimer = null,
    scheduleDay = null,
    scheduleReq = 0;
  const scheduleCache = new Map();

  // ---------------------------------------------------------------- requests
  async function api(url, method = 'GET', body) {
    try {
      return await KH.fetchJson(url, {method, body, error: '저장하지 못했습니다.'});
    } catch (error) {
      if (error.status !== 401) throw error;
      location.href = '/login?next=%2Ftoday';
      throw new Error('로그인이 필요합니다.');
    }
  }
  let toastTimer = null;
  function toast(text) {
    const t = $('[data-td-toast]');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      t.hidden = true;
    }, 4200);
  }
  const ready = () => data?.store?.ready === true;

  // ---------------------------------------------------------------- header
  function drawHead() {
    const today = data.today,
      [, m, d] = today.split('-').map(Number);
    $('[data-td-daynum]').textContent = m + '월 ' + d + '일';
    $('[data-td-dayname]').textContent = SHORT[weekdayOf(today)] + '요일';
    document.title = 'Today, ' + m + '월 ' + d + '일 | Kyohoon Jin';
    // Monday to Sunday of this week. Weekdays with a routine show how many there are.
    const offset = (weekdayOf(today) + 6) % 7,
      monday = addDays(today, -offset);
    $('[data-td-week]').innerHTML = Array.from({length: 7}, (_, i) => {
      const day = addDays(monday, i),
        key = WEEK[i],
        n = key ? data.config.routines[key].length : 0;
      const state = day === today ? ' aria-current="date"' : '';
      return `<li${state} class="${i > 4 ? 'is-weekend' : ''}${day < today ? ' is-past' : ''}"><span>${SHORT[(i + 1) % 7]}</span><b>${Number(day.slice(8))}</b>${key && n ? `<i title="${WEEK_NAMES[key]} 할 일 ${n}개"></i><span class="sr-only">할 일 ${n}개</span>` : ''}</li>`;
    }).join('');
    tickClock();
  }
  function tickClock() {
    const now = Date.now(),
      c = $('[data-td-clock]');
    c.textContent = '지금 ' + hm(now);
    c.dateTime = new Date(now).toISOString();
    if (data && kstDay(now) !== data.today && !busy) load(); // past midnight: a new day
    drawNow();
  }

  function drawBanner() {
    const b = $('[data-td-banner]');
    if (ready()) {
      b.hidden = true;
      return;
    }
    b.textContent =
      data.store.code === 'store_missing'
        ? '할 일과 링크를 저장할 공간이 아직 만들어지지 않았습니다. 일정과 학회 마감은 그대로 볼 수 있습니다.'
        : (data.store.message || 'Today 저장소에 연결하지 못했습니다.') +
          ' 일정과 학회 마감은 그대로 볼 수 있습니다.';
    b.hidden = false;
    for (const el of app.querySelectorAll(
      '[data-td-add] input, [data-td-add] button, [data-td-edit]',
    ))
      el.disabled = true;
  }

  // ---------------------------------------------------------------- links
  // Each link shows the mark of its site instead of the address: Notion, the company (any
  // address with "selectstar" in it), GitHub, or a globe for everything else.
  const GLOBE =
    'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20';
  function linkSite(url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return {kind: 'web', name: ''};
    }
    const h = u.hostname.toLowerCase();
    if (u.protocol === 'notion:' || /(^|\.)notion\.(so|site|com)$/.test(h))
      return {kind: 'notion', name: 'Notion'};
    if (h.includes('selectstar')) return {kind: 'selectstar', name: 'Selectstar'};
    if (
      /(^|\.)github\.(com|io)$/.test(h) ||
      h === 'githubusercontent.com' ||
      h.endsWith('.githubusercontent.com')
    )
      return {kind: 'github', name: 'GitHub'};
    return {kind: 'web', name: h.replace(/^www\./, '')};
  }
  function linkMark(site) {
    if (site.kind === 'notion')
      return '<img class="td-link-mark is-brand" src="/icons/notion.svg" width="22" height="22" alt="" aria-hidden="true">';
    if (site.kind === 'github')
      return '<img class="td-link-mark is-brand" src="/icons/github.svg" width="22" height="22" alt="" aria-hidden="true">';
    if (site.kind === 'selectstar')
      return '<img class="td-link-mark is-brand" src="/icons/selectstar-mark.png" width="22" height="22" alt="" aria-hidden="true">';
    return `<span class="td-link-mark" aria-hidden="true">${svg(GLOBE, 15, 1.8)}</span>`;
  }
  function drawLinks() {
    const list = data.config.links;
    $('[data-td-links]').innerHTML = list.length
      ? list
          .map(l => {
            const site = linkSite(l.url);
            return `<li><a class="td-link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer"${site.name ? ` title="${esc(site.name)}"` : ''}>${linkMark(site)}<span>${esc(l.title)}</span>${site.name ? `<span class="sr-only">${esc(site.name)},</span>` : ''}${svg(OUT, 13, 2)}<span class="sr-only">새 창에서 열림</span></a></li>`;
          })
          .join('')
      : `<li class="td-links-empty">팀장 회의록처럼 매일 여는 페이지를 링크로 모아 둘 수 있습니다.</li>`;
  }

  // ---------------------------------------------------------------- checklists
  const checkbox = (checked, label, attrs) =>
    `<button type="button" class="td-check" role="checkbox" aria-checked="${checked}" aria-label="${esc(label)}" ${attrs}><span class="td-box">${svg(CHECK, 14, 2.6)}</span></button>`;

  function drawRoutines() {
    const key = data.weekday,
      list = key ? data.config.routines[key] : [],
      done = list.filter(r => data.checks.includes(r.id)).length;
    $('[data-td-routine-title]').textContent = key ? WEEK_NAMES[key] + ' 할 일' : '요일 할 일';
    $('[data-td-routine-count]').textContent = list.length ? done + ' / ' + list.length : '';
    const ul = $('[data-td-routines]');
    if (!key) {
      const next = WEEK_NAMES.mon,
        n = data.config.routines.mon.length;
      ul.innerHTML = `<li class="td-empty">주말에는 정해진 할 일이 없습니다.${n ? ` 다음 ${next}에는 ${n}개가 있습니다.` : ''}</li>`;
      return;
    }
    ul.innerHTML = list.length
      ? list
          .map(r => {
            const on = data.checks.includes(r.id);
            return `<li class="td-item${on ? ' is-done' : ''}">${checkbox(on, r.title, `data-td-routine="${esc(r.id)}"`)}<span class="td-item-title">${esc(r.title)}</span></li>`;
          })
          .join('')
      : `<li class="td-empty">${WEEK_NAMES[key]}에 반복할 일이 아직 없습니다. 편집에서 추가해 주세요.</li>`;
    ul.closest('section').classList.toggle('is-complete', list.length > 0 && done === list.length);
  }

  function taskRow(t, meta = '') {
    return `<li class="td-item${t.done ? ' is-done' : ''}" data-task="${esc(t.id)}">${checkbox(t.done, t.title, `data-td-task="${esc(t.id)}"`)}<span class="td-item-title">${esc(t.title)}</span>${meta}<button type="button" class="td-icon-btn td-remove" data-td-remove="${esc(t.id)}" aria-label="${esc(t.title)} 삭제">${svg(CLOSE, 14, 2)}</button></li>`;
  }

  function drawMorning() {
    const mine = data.tasks.filter(t => t.kind === 'morning' && t.day === data.today);
    const done = mine.filter(t => t.done).length;
    $('[data-td-morning-count]').textContent = mine.length ? done + ' / ' + mine.length : '';
    $('[data-td-morning]').innerHTML = mine.length
      ? mine.map(t => taskRow(t)).join('')
      : `<li class="td-empty">오늘 할 일을 적어 두면 하루 동안 여기서 체크할 수 있습니다. 끝내지 못한 일은 다음 날로 넘어갑니다.</li>`;
  }

  function due(day) {
    const n = between(data.today, day);
    if (n < 0) return {text: -n + '일 지남', tone: 'over'};
    if (n === 0) return {text: '오늘까지', tone: 'today'};
    if (n === 1) return {text: '내일까지', tone: 'soon'};
    return {text: 'D-' + n, tone: n <= 3 ? 'soon' : 'later'};
  }
  function drawDated() {
    const open = data.tasks
      .filter(t => t.kind === 'dated' && !t.done)
      .sort((a, b) => a.day.localeCompare(b.day));
    const closed = data.tasks.filter(t => t.kind === 'dated' && t.done);
    $('[data-td-dated-count]').textContent = open.length ? open.length + '개 남음' : '';
    const row = t => {
      const d = due(t.day);
      return taskRow(
        t,
        `<span class="td-due" data-tone="${t.done ? 'done' : d.tone}"><b>${t.done ? '완료' : d.text}</b><small>${shortDate(t.day)}</small></span>`,
      );
    };
    $('[data-td-dated]').innerHTML =
      open.length || closed.length
        ? open.map(row).join('') + closed.map(row).join('')
        : `<li class="td-empty">기한이 있는 일을 적어 두면 남은 날짜와 함께 보여 줍니다.</li>`;
    const input = $('#td-dated-day');
    if (!input.value) input.value = addDays(data.today, 7);
    input.min = data.today;
  }

  // ---------------------------------------------------------------- schedule
  function scheduleTitleText(day) {
    if (!data || day === data.today) return '오늘 일정';
    const diff = between(data.today, day);
    if (diff === 1) return '내일 일정 · ' + shortDate(day);
    if (diff === -1) return '어제 일정 · ' + shortDate(day);
    return shortDate(day) + ' 일정';
  }
  function minutes(e, day) {
    const start = dayStart(day);
    return [
      Math.max(0, (Date.parse(e.start) - start) / 6e4),
      Math.min(1440, (Date.parse(e.end) - start) / 6e4),
    ];
  }
  // Events that overlap share a cluster and split the lane into columns.
  function columns(list) {
    const out = [],
      sorted = [...list].sort((a, b) => a.m[0] - b.m[0] || b.m[1] - a.m[1]);
    let cluster = [],
      clusterEnd = -1;
    const flush = () => {
      const cols = Math.max(...cluster.map(x => x.col)) + 1;
      cluster.forEach(x => {
        x.cols = cols;
      });
      cluster = [];
    };
    for (const e of sorted) {
      if (e.m[0] >= clusterEnd && cluster.length) flush();
      const used = new Set(cluster.filter(x => x.m[1] > e.m[0]).map(x => x.col));
      let col = 0;
      while (used.has(col)) col++;
      e.col = col;
      cluster.push(e);
      out.push(e);
      clusterEnd = Math.max(clusterEnd, e.m[1]);
    }
    if (cluster.length) flush();
    return out;
  }
  let range = null;
  function drawSchedule() {
    const viewDay = scheduleDay || data.today;
    const isToday = viewDay === data.today;
    const titleEl = $('[data-td-schedule-title]');
    if (titleEl) titleEl.textContent = scheduleTitleText(viewDay);
    const todayBtn = $('[data-td-sched-today]');
    if (todayBtn) todayBtn.hidden = isToday;
    const s = isToday ? data.schedule : scheduleCache.get(viewDay);
    const now = Date.now();
    if (!s) {
      $('[data-td-allday]').hidden = true;
      $('[data-td-timeline]').innerHTML = '<div class="td-skel-block" aria-hidden="true"></div>';
      $('[data-td-schedule-note]').hidden = true;
      range = null;
      return;
    }
    window.CalendarPalette?.apply({colors: s.colors, personalTags: s.personalTags});
    // The first answer may come before Outlook and Google do. With nothing to show yet, the
    // placeholder stays until the second answer arrives (see load).
    if (s.refreshing && !s.events.length) {
      $('[data-td-allday]').hidden = true;
      $('[data-td-timeline]').innerHTML = '<div class="td-skel-block" aria-hidden="true"></div>';
      $('[data-td-schedule-note]').hidden = true;
      range = null;
      return;
    }
    const allDay = s.events.filter(e => e.allDay),
      timed = s.events
        .filter(e => !e.allDay)
        .map(e => ({...e, m: minutes(e, viewDay)}))
        .filter(e => e.m[1] > e.m[0]);
    const box = $('[data-td-allday]');
    box.hidden = !allDay.length;
    box.innerHTML = allDay
      .map(
        e =>
          `<span class="td-chip" data-cal="${esc(e.cal)}"${e.tag ? ` data-tag="${esc(e.tag)}"` : ''}>${esc(e.title)}</span>`,
      )
      .join('');
    // 9 to 18 at least, stretched to every event and (on today) to the current time.
    const nowMin = isToday ? (now - dayStart(data.today)) / 6e4 : 0;
    const first = Math.min(9 * 60, ...timed.map(e => e.m[0])),
      last = Math.min(
        1440,
        Math.max(18 * 60, isToday ? nowMin + 30 : 0, ...timed.map(e => e.m[1])),
      );
    range = [Math.floor(first / 60), Math.min(24, Math.ceil(last / 60))];
    const hours = range[1] - range[0],
      top = m => ((m - range[0] * 60) / 60) * HOUR_PX;
    // Outlook and Personal share one lane: each event's own color tells them apart.
    const lane = () => {
      const list = columns(timed);
      const items = list
        .map(e => {
          const h = Math.max(top(e.m[1]) - top(e.m[0]), 24),
            past = Date.parse(e.end) <= now;
          const short = h < 44,
            roomy = h >= 66;
          return `<article class="td-event${past ? ' is-past' : ''}${short ? ' is-short' : ''}" data-cal="${esc(e.cal)}"${e.tag ? ` data-tag="${esc(e.tag)}"` : ''} style="top:${top(e.m[0]).toFixed(1)}px;height:${h.toFixed(1)}px;left:calc(${e.col} / ${e.cols} * 100%);width:calc(100% / ${e.cols} - 3px)" title="${esc(hm(e.start) + ' ' + e.title + (e.place ? ', ' + e.place : ''))}">
          <time>${hm(e.start)}</time><strong>${esc(e.title)}</strong>${e.place && roomy ? `<span>${esc(e.place)}</span>` : ''}</article>`;
        })
        .join('');
      return `<div class="td-lane">${list.length ? '' : '<p class="td-lane-empty">일정 없음</p>'}${items}</div>`;
    };
    $('[data-td-timeline]').innerHTML = `<div class="td-axis" style="height:${hours * HOUR_PX}px">
        <ol class="td-hours" aria-hidden="true">${Array.from({length: hours + 1}, (_, i) => `<li style="top:${i * HOUR_PX}px"><span>${String(range[0] + i).padStart(2, '0')}:00</span></li>`).join('')}</ol>
        <div class="td-lanes">${lane()}</div>
        <div class="td-now" data-td-now hidden><span></span></div>
      </div>`;
    const note = $('[data-td-schedule-note]'),
      lines = [];
    if (s.unavailable) lines.push('일정을 불러오지 못했습니다. 잠시 후 새로고침해 주세요.');
    else if (!s.connected)
      lines.push('Outlook 게시 링크가 아직 연결되지 않아 Selectstar 일정은 비어 있습니다.');
    for (const e of s.errors || [])
      lines.push(
        (e.cal === 'work' ? 'Selectstar' : e.cal === 'personal' ? 'Personal' : 'Paper') +
          ' Outlook: ' +
          e.message,
      );
    note.hidden = !lines.length;
    note.textContent = lines.join(' ');
    drawNow();
  }
  function drawNow() {
    const line = $('[data-td-now]');
    if (!line || !range) return;
    if ((scheduleDay || data.today) !== data.today) {
      line.hidden = true;
      return;
    }
    const m = (Date.now() - dayStart(data.today)) / 6e4;
    const inside = m >= range[0] * 60 && m <= range[1] * 60;
    line.hidden = !inside;
    if (inside) {
      line.style.top = (((m - range[0] * 60) / 60) * HOUR_PX).toFixed(1) + 'px';
      line.querySelector('span').textContent = hm(Date.now());
    }
  }
  async function viewScheduleDay(day) {
    if (!data) return;
    scheduleDay = day;
    if (day === data.today || scheduleCache.has(day)) {
      drawSchedule();
      return;
    }
    const seq = ++scheduleReq;
    drawSchedule();
    try {
      const res = await api('/api/today/schedule?day=' + encodeURIComponent(day));
      if (res?.schedule) scheduleCache.set(day, res.schedule);
      if (seq === scheduleReq && scheduleDay === day) drawSchedule();
    } catch {
      if (seq === scheduleReq && scheduleDay === day) {
        scheduleCache.set(day, {connected: false, errors: [], events: [], unavailable: true});
        drawSchedule();
      }
    }
  }

  // ---------------------------------------------------------------- deadlines
  function drawDeadlines() {
    const list = data.deadlines.items,
      now = Date.now(),
      ul = $('[data-td-deadlines]');
    if (!data.config.stars.length) {
      ul.innerHTML = `<li class="td-empty">Paper의 AI 컨퍼런스 데드라인에서 학회에 별표를 하면, 2주 안에 다가오는 마감을 여기서 알려 줍니다. <a class="td-inline-link" href="/paper#deadlines">학회 고르기</a></li>`;
      return;
    }
    if (!list.length) {
      ul.innerHTML = `<li class="td-empty">별표한 학회 ${data.config.stars.length}곳 모두 2주 안에는 마감이 없습니다.</li>`;
      return;
    }
    ul.innerHTML = list
      .map(d => {
        const day = kstDay(d.at),
          n = between(data.today, day),
          ms = Date.parse(d.at) - now;
        const left =
          n === 0
            ? ms < 36e5
              ? Math.max(1, Math.round(ms / 6e4)) + '분'
              : Math.floor(ms / 36e5) + '시간'
            : 'D-' + n;
        const org = d.organizer,
          tile = org?.tile
            ? org.tile
                .split(' ')
                .map(t => ' is-' + esc(t))
                .join('')
            : '';
        const mark = org?.logo
          ? `<span class="td-org${tile}"><img src="${esc(org.logo)}" alt="" width="24" height="24"></span>`
          : `<span class="td-org"><b>${esc((org?.name || d.name).split(' ')[0])}</b></span>`;
        const body = `${mark}<span class="td-dl-main"><strong>${esc(d.name)} ${d.year} <span>${esc(d.kindName)}</span></strong><small>${esc(d.label)}</small></span><span class="td-dl-when"><b>${left}</b><small>${shortDate(day)} ${hm(d.at)}</small></span>`;
        return `<li data-urgency="${n <= 3 ? 'soon' : 'near'}">${d.link ? `<a href="${esc(d.link)}" target="_blank" rel="noopener noreferrer">${body}<span class="sr-only">학회 홈페이지, 새 창에서 열림</span></a>` : `<div>${body}</div>`}</li>`;
      })
      .join('');
  }

  // ---------------------------------------------------------------- bills (from the ledger)
  // One line under the date: bills and card payments due today or tomorrow, and overdue ones.
  // The server leaves `bills` out (null) when the ledger cannot be read; then the line stays hidden.
  const won = n => '₩' + Math.round(n).toLocaleString('ko-KR');
  function drawBills() {
    const box = $('[data-td-bills]'),
      bills = data.bills;
    if (!box) return;
    if (!bills?.items?.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const parts = bills.items.map(b => {
      const n = between(data.today, b.date);
      const when = n === 0 ? '오늘' : n === 1 ? '내일' : -n + '일 지남';
      const amount = b.amount == null ? '' : ' ' + won(b.amount);
      const note = b.autopay ? ' (자동이체)' : b.status === 'partial' ? ' (일부 납부)' : '';
      return `<span class="td-bill${n < 0 ? ' is-overdue' : ''}">${when} ${esc(b.name)}${amount}${note}</span>`;
    });
    box.innerHTML = `<a class="td-bills-link" href="${esc(bills.link || '/personal/ledger#bills')}"><span class="td-bills-label">납부</span>${parts.join('<span class="td-bills-sep" aria-hidden="true">·</span>')}</a>`;
    box.hidden = false;
  }

  function drawAll() {
    drawHead();
    drawLinks();
    drawRoutines();
    drawMorning();
    drawDated();
    drawSchedule();
    drawDeadlines();
    drawBills();
    drawBanner();
    app.setAttribute('aria-busy', 'false');
  }

  // Two steps: `?fast=1` answers with what the server has on hand (to-dos, links, and the
  // schedule it already fetched), so the page fills at once. When the schedule was still being
  // fetched, a second request waits for it and only the schedule is redrawn.
  let scheduleTurn = 0;
  async function refreshSchedule() {
    const turn = ++scheduleTurn;
    try {
      const fresh = await api('/api/today');
      if (turn !== scheduleTurn || !data || fresh.today !== data.today) return;
      data.schedule = fresh.schedule;
      drawSchedule();
      // The ledger's bills come with the follow-up when the first answer did not wait for them.
      if (data.billsPending) {
        data.bills = fresh.bills;
        data.billsPending = false;
        drawBills();
      }
    } catch {
      if (turn !== scheduleTurn || !data) return;
      data.schedule = {
        ...data.schedule,
        refreshing: false,
        unavailable: !data.schedule.events.length,
      };
      drawSchedule();
    }
  }
  async function load() {
    busy = true;
    try {
      data = await api('/api/today?fast=1');
      drawAll();
      if (data.schedule.refreshing || data.billsPending) refreshSchedule();
      else scheduleTurn++;
    } catch (error) {
      if (!data) {
        app.setAttribute('aria-busy', 'false');
        const b = $('[data-td-banner]');
        b.textContent = error.message || 'Today를 불러오지 못했습니다.';
        b.hidden = false;
        for (const s of app.querySelectorAll('.td-skel, .td-skel-block')) s.remove();
      }
    } finally {
      busy = false;
    }
  }

  // ---------------------------------------------------------------- actions
  async function toggleRoutine(id) {
    const on = !data.checks.includes(id);
    data.checks = on ? [...data.checks, id] : data.checks.filter(x => x !== id);
    drawRoutines();
    try {
      data.checks = (
        await api('/api/today/checks', 'POST', {day: data.today, routineId: id, checked: on})
      ).checks;
    } catch (error) {
      data.checks = on ? data.checks.filter(x => x !== id) : [...data.checks, id];
      toast(error.message);
    }
    drawRoutines();
  }
  const redrawTasks = () => {
    drawMorning();
    drawDated();
  };
  async function patchTask(id, fields) {
    const t = data.tasks.find(x => x.id === id);
    if (!t) return;
    const before = {...t};
    Object.assign(t, fields);
    redrawTasks();
    try {
      Object.assign(t, (await api('/api/today/tasks/' + id, 'PATCH', fields)).task);
    } catch (error) {
      Object.assign(t, before);
      toast(error.message);
    }
    redrawTasks();
  }
  async function removeTask(id) {
    const i = data.tasks.findIndex(x => x.id === id);
    if (i < 0) return;
    const [t] = data.tasks.splice(i, 1);
    redrawTasks();
    try {
      await api('/api/today/tasks/' + id, 'DELETE');
      toast('"' + t.title + '"을 지웠습니다.');
    } catch (error) {
      data.tasks.splice(i, 0, t);
      redrawTasks();
      toast(error.message);
    }
  }
  async function addTask(form) {
    const kind = form.dataset.tdAdd,
      title = form.title.value.trim();
    if (!title) {
      form.title.focus();
      return;
    }
    const day = kind === 'morning' ? data.today : form.day.value;
    if (!day) {
      form.day.focus();
      return;
    }
    form.querySelector('button').disabled = true;
    try {
      const {task} = await api('/api/today/tasks', 'POST', {kind, title, day});
      data.tasks.push(task);
      form.title.value = '';
      redrawTasks();
      form.title.focus();
    } catch (error) {
      toast(error.message);
    } finally {
      form.querySelector('button').disabled = false;
    }
  }

  // ---------------------------------------------------------------- editors
  let draft = null,
    tab = 'mon';
  const dialog = name => $(`[data-td-dialog="${name}"]`);
  function editRow(kind, item) {
    if (kind === 'links')
      return `<li data-id="${esc(item.id)}"><input name="title" value="${esc(item.title)}" maxlength="60" placeholder="이름" aria-label="링크 이름"><input name="url" value="${esc(item.url)}" maxlength="2000" placeholder="https://www.notion.so/..." aria-label="링크 주소" inputmode="url"><button type="button" class="td-icon-btn" data-td-edit-remove aria-label="이 링크 삭제">${svg(CLOSE, 14, 2)}</button></li>`;
    return `<li data-id="${esc(item.id)}"><input name="title" value="${esc(item.title)}" maxlength="120" placeholder="할 일" aria-label="할 일"><button type="button" class="td-icon-btn" data-td-edit-remove aria-label="이 할 일 삭제">${svg(CLOSE, 14, 2)}</button></li>`;
  }
  function readRows(d) {
    return [...d.querySelectorAll('[data-td-edit-list] li')].map(li => ({
      id: li.dataset.id,
      title: li.querySelector('[name=title]').value,
      ...(li.querySelector('[name=url]') ? {url: li.querySelector('[name=url]').value} : {}),
    }));
  }
  function drawEditor(name) {
    const d = dialog(name);
    if (name === 'routines') {
      d.querySelector('[data-td-tabs]').innerHTML = WEEK.map(
        k =>
          `<button type="button" role="tab" aria-selected="${k === tab}" data-td-tab="${k}">${WEEK_NAMES[k].slice(0, 1)}<span>${draft.routines[k].length}</span></button>`,
      ).join('');
      d.querySelector('[data-td-edit-list]').innerHTML = draft.routines[tab]
        .map(r => editRow(name, r))
        .join('');
    } else
      d.querySelector('[data-td-edit-list]').innerHTML = draft.links
        .map(l => editRow(name, l))
        .join('');
    d.querySelector('[data-td-error]').hidden = true;
  }
  const keepRows = name => {
    const d = dialog(name),
      rows = readRows(d);
    if (name === 'routines') draft.routines[tab] = rows;
    else draft.links = rows;
  };
  function openEditor(name) {
    draft = JSON.parse(JSON.stringify(data.config));
    tab = data.weekday || 'mon';
    drawEditor(name);
    const d = dialog(name);
    d.showModal();
    d.querySelector('[data-td-edit-list] input')?.focus();
  }
  async function saveEditor(name, form) {
    keepRows(name);
    const clean = list => list.filter(x => x.title.trim() || x.url?.trim());
    const config = {
      ...draft,
      routines: Object.fromEntries(WEEK.map(k => [k, clean(draft.routines[k])])),
      links: clean(draft.links),
    };
    const error = form.querySelector('[data-td-error]'),
      save = form.querySelector('[type=submit]');
    save.disabled = true;
    try {
      const out = await api('/api/today/config', 'PUT', {config});
      data.config = out.config;
      data.revision = out.revision;
      dialog(name).close();
      drawAll();
      toast(name === 'links' ? '링크를 저장했습니다.' : '요일 할 일을 저장했습니다.');
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    } finally {
      save.disabled = false;
    }
  }

  app.addEventListener('click', e => {
    const t = e.target.closest('button, a');
    if (!t || t.disabled) return;
    if (t.dataset.tdRoutine) toggleRoutine(t.dataset.tdRoutine);
    else if (t.dataset.tdTask) {
      const task = data.tasks.find(x => x.id === t.dataset.tdTask);
      if (task) patchTask(task.id, {done: !task.done});
    } else if (t.dataset.tdRemove) removeTask(t.dataset.tdRemove);
    else if (t.dataset.tdSchedNav) {
      if (data) viewScheduleDay(addDays(scheduleDay || data.today, Number(t.dataset.tdSchedNav)));
    } else if ('tdSchedToday' in t.dataset) {
      if (data) viewScheduleDay(data.today);
    } else if (t.dataset.tdEdit) openEditor(t.dataset.tdEdit);
    else if ('tdClose' in t.dataset) t.closest('dialog').close();
    else if (t.dataset.tdTab) {
      keepRows('routines');
      tab = t.dataset.tdTab;
      drawEditor('routines');
    } else if ('tdEditAdd' in t.dataset) {
      const name = t.closest('dialog').dataset.tdDialog;
      keepRows(name);
      const item = name === 'links' ? {id: newId(), title: '', url: ''} : {id: newId(), title: ''};
      if (name === 'links') draft.links.push(item);
      else draft.routines[tab].push(item);
      drawEditor(name);
      [...dialog(name).querySelectorAll('[data-td-edit-list] li')]
        .at(-1)
        ?.querySelector('input')
        ?.focus();
    } else if ('tdEditRemove' in t.dataset) t.closest('li').remove();
  });
  app.addEventListener('submit', e => {
    e.preventDefault();
    const form = e.target;
    if (form.dataset.tdAdd) addTask(form);
    else if (form.dataset.tdForm) saveEditor(form.dataset.tdForm, form);
  });
  app.addEventListener('keydown', e => {
    // Enter in an editor row adds the next row instead of saving the whole form.
    if (e.key === 'Enter' && e.target.matches('[data-td-edit-list] input') && !e.isComposing) {
      e.preventDefault();
      e.target.closest('dialog').querySelector('[data-td-edit-add]').click();
    }
  });

  load();
  clockTimer = setInterval(tickClock, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && data && !busy) load();
  });
})();
