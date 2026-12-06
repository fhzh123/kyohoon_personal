// Paper > 논문 아카이브. paper.js가 #library 화면을 열 때 PaperLibrary.render(app, paperId)를 부릅니다.
// 카드 그리드(그림 중심)와 표 보기, 키워드, 학회, 연도, 상태 필터와 전체 검색, 논문 한 편의 메모 화면을 맡습니다.
// 저장은 /api/paper/library, 그림은 브라우저에서 줄여 /api/paper/library/figure로 올립니다.
(() => {
  'use strict';
  const STORE = 'paper-library-view';
  const STATUS = [
    ['backlog', 'Backlog'],
    ['scheming', 'Scheming'],
    ['reading', 'Reading'],
    ['review', 'Review'],
  ];
  const STATUS_NAME = Object.fromEntries(STATUS);
  const SORTS = [
    ['added', '최근 추가'],
    ['updated', '최근 수정'],
    ['year', '발표 연도'],
    ['title', '제목'],
  ];
  const esc = s =>
    String(s ?? '').replace(
      /[&<>"']/g,
      c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
    );
  const norm = s =>
    String(s ?? '')
      .normalize('NFKC')
      .toLowerCase();
  const keyOf = s => norm(s).replace(/[\s_\-–—/.]+/g, '');
  const clone = x => JSON.parse(JSON.stringify(x));
  const $ = s => document.querySelector(s);
  const preview = () => !!window.PAPER_LIBRARY_PREVIEW;
  const ICON = {
    search:
      '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m13 13 4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    grid: '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="11" y="3" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="3" y="11" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="11" y="11" width="6" height="6" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    list: '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    graph:
      '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="5" cy="6" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="15" cy="5" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="10" cy="15" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M7 6.5 13 5.5M6 8l3 5.3M14 7l-3 6.2" stroke="currentColor" stroke-width="1.4"/></svg>',
    out: '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M4 2h6v6M10 2 3 9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    image:
      '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="10" r="1.8" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="m4 18 5.5-5 4 3.5 3-2.5 4 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
  };

  let root = null,
    rows = [],
    loaded = false,
    role = 'editor',
    route = null,
    cur = null,
    dirty = false,
    saveTimer = null,
    pending = null,
    conflict = false;
  let state = {
    view: 'grid',
    size: 'm',
    sort: 'added',
    status: 'all',
    keywords: [],
    venues: [],
    years: [],
    query: '',
    railOpen: false,
    allKeywords: false,
    allVenues: false,
  };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (saved && typeof saved === 'object') {
      if (['grid', 'list'].includes(saved.view)) state.view = saved.view;
      if (['s', 'm', 'l'].includes(saved.size)) state.size = saved.size;
      if (SORTS.some(([k]) => k === saved.sort)) state.sort = saved.sort;
    }
  } catch {}
  const remember = () => {
    try {
      localStorage.setItem(
        STORE,
        JSON.stringify({view: state.view, size: state.size, sort: state.sort}),
      );
    } catch {}
  };

  function notice(message, error = false) {
    const node = $('#paper-status');
    if (!node) return;
    node.textContent = message;
    node.classList.toggle('error', error);
    node.hidden = false;
    clearTimeout(notice.t);
    notice.t = setTimeout(() => (node.hidden = true), error ? 12000 : 4000);
  }
  async function api(path, method = 'GET', body) {
    if (preview()) {
      if (path === '/api/paper/library' && method === 'GET')
        return clone(window.PAPER_LIBRARY_PREVIEW);
      if (path === '/api/paper/library/paper')
        return {
          paper: {
            id: body.paper.id,
            data: clone(body.paper),
            revision: crypto.randomUUID(),
            updated_at: new Date().toISOString(),
          },
        };
      if (path === '/api/paper/library/delete' || path === '/api/paper/library/figure/delete')
        return {deleted: true};
      throw Error('미리보기에서는 주소 불러오기와 그림 저장을 하지 않습니다.');
    }
    const r = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body ? {'Content-Type': 'application/json'} : {},
      ...(body ? {body: JSON.stringify(body)} : {}),
    });
    const value = await r.json().catch(() => ({error: '서버 응답을 확인해 주세요.'}));
    if (!r.ok)
      throw Object.assign(Error(value.error || '요청에 실패했습니다.'), {status: r.status});
    return value;
  }
  const figUrl = p =>
    !p
      ? ''
      : /^(data:|blob:|\/)/.test(p)
        ? p
        : '/api/paper/library/figure?path=' + encodeURIComponent(p);
  const readOnly = () => role !== 'editor';

  // ---- 데이터 요약 ----
  const papers = () => rows.map(r => r.data);
  function tally(list, pick) {
    const m = new Map();
    for (const p of list)
      for (const v of pick(p)) {
        if (v === '' || v === null || v === undefined) continue;
        const k = typeof v === 'string' ? keyOf(v) : v;
        const e = m.get(k) || {value: v, count: 0};
        e.count++;
        m.set(k, e);
      }
    return [...m.values()].sort(
      (a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)),
    );
  }
  const hay = new WeakMap();
  function haystack(p) {
    let h = hay.get(p);
    if (!h) {
      h = norm(
        [
          p.title,
          p.authors,
          p.venue,
          p.year,
          p.keywords.join(' '),
          p.tldr,
          p.summary,
          p.takeaways,
          p.note,
          p.abstract,
          p.figure?.caption,
        ].join('\n'),
      );
      hay.set(p, h);
    }
    return h;
  }
  function matches(p, except) {
    if (except !== 'status' && state.status !== 'all' && p.status !== state.status) return false;
    if (except !== 'keywords' && state.keywords.length) {
      const mine = new Set(p.keywords.map(keyOf));
      if (!state.keywords.every(k => mine.has(keyOf(k)))) return false;
    }
    if (
      except !== 'venues' &&
      state.venues.length &&
      !state.venues.some(v => keyOf(v) === keyOf(p.venue))
    )
      return false;
    if (except !== 'years' && state.years.length && !state.years.includes(p.year)) return false;
    if (state.query.trim()) {
      const h = haystack(p);
      if (
        !norm(state.query)
          .split(/\s+/)
          .filter(Boolean)
          .every(t => h.includes(t))
      )
        return false;
    }
    return true;
  }
  function sorted(list) {
    const row = new Map(rows.map(r => [r.data.id, r]));
    const by = {
      added: (a, b) => String(b.addedAt).localeCompare(String(a.addedAt)),
      updated: (a, b) =>
        String(row.get(b.id)?.updated_at).localeCompare(String(row.get(a.id)?.updated_at)),
      year: (a, b) =>
        (b.year || 0) - (a.year || 0) || String(b.addedAt).localeCompare(String(a.addedAt)),
      title: (a, b) => a.title.localeCompare(b.title),
    };
    return list.slice().sort(by[state.sort]);
  }
  const venueLine = p => [p.venue, p.year].filter(Boolean).join(' ');
  const stage = s => {
    const i = STATUS.findIndex(([k]) => k === s);
    return (
      '<span class="lib-stage" data-stage="' +
      (i + 1) +
      '"><i></i><i></i><i></i><i></i><span>' +
      esc(STATUS_NAME[s]) +
      '</span></span>'
    );
  };

  // ---- 그리드 / 표 ----
  function renderIndex() {
    const all = papers(),
      statusCounts = Object.fromEntries(
        STATUS.map(([k]) => [k, all.filter(p => p.status === k && matches(p, 'status')).length]),
      );
    const active = state.keywords.length + state.venues.length + state.years.length;
    root.innerHTML =
      '<div class="lib">' +
      '<button type="button" class="paper-back" data-lib="home">← Paper</button>' +
      '<section class="paper-welcome paper-workspace-welcome lib-welcome"><div><h1>논문 아카이브</h1><p>그림으로 기억하고, 키워드로 다시 찾습니다.</p></div><img src="/mascot/paper-archive.webp" alt="" width="148" height="148"></section>' +
      (preview()
        ? '<p class="paper-preview-note">예시 논문으로 구성한 미리보기입니다. 바꾼 내용은 이 화면에서만 유지됩니다.</p>'
        : '') +
      '<div class="lib-bar">' +
      '<label class="lib-search">' +
      ICON.search +
      '<span class="sr-only">논문 검색</span><input id="lib-search" type="search" autocomplete="off" placeholder="' +
      (window.matchMedia?.('(max-width: 639px)').matches
        ? '제목, 초록, 메모 검색'
        : '제목, 저자, 초록, 메모에서 찾기') +
      '" value="' +
      esc(state.query) +
      '"><kbd aria-hidden="true">/</kbd></label>' +
      (readOnly()
        ? ''
        : '<button type="button" class="paper-btn primary" data-lib="add">논문 추가</button>') +
      '</div>' +
      '<div class="lib-controls">' +
      '<div class="paper-tabs" role="tablist" aria-label="읽기 상태">' +
      [
        ['all', '전체', STATUS.reduce((n, [k]) => n + statusCounts[k], 0)],
        ...STATUS.map(([k, n]) => [k, n, statusCounts[k]]),
      ]
        .map(
          ([k, label, count]) =>
            '<button type="button" role="tab" class="paper-tab" aria-selected="' +
            (state.status === k) +
            '" data-lib-status="' +
            k +
            '">' +
            esc(label) +
            '<span>' +
            count +
            '</span></button>',
        )
        .join('') +
      '</div>' +
      '<div class="lib-tools">' +
      '<button type="button" class="lib-filter-toggle" data-lib="rail" aria-expanded="' +
      state.railOpen +
      '">필터' +
      (active ? ' <b>' + active + '</b>' : '') +
      '</button>' +
      '<label class="lib-sort"><span class="sr-only">정렬</span><select id="lib-sort">' +
      SORTS.map(
        ([k, n]) =>
          '<option value="' +
          k +
          '"' +
          (state.sort === k ? ' selected' : '') +
          '>' +
          n +
          '</option>',
      ).join('') +
      '</select></label>' +
      (state.view === 'grid'
        ? '<div class="lib-size" role="group" aria-label="그림 크기">' +
          [
            ['s', '작게'],
            ['m', '보통'],
            ['l', '크게'],
          ]
            .map(
              ([k, n]) =>
                '<button type="button" data-lib-size="' +
                k +
                '" aria-pressed="' +
                (state.size === k) +
                '" aria-label="그림 ' +
                n +
                '" title="그림 ' +
                n +
                '"><i data-size="' +
                k +
                '"></i></button>',
            )
            .join('') +
          '</div>'
        : '') +
      '<div class="lib-views" role="group" aria-label="보기 방식">' +
      '<button type="button" data-lib-view="grid" aria-pressed="' +
      (state.view === 'grid') +
      '">' +
      ICON.grid +
      '<span>그리드</span></button>' +
      '<button type="button" data-lib-view="list" aria-pressed="' +
      (state.view === 'list') +
      '">' +
      ICON.list +
      '<span>리스트</span></button>' +
      '<span class="lib-view-soon" aria-disabled="true" tabindex="0" title="논문끼리 인용, 같은 문제, 같은 방법으로 잇는 그래프 보기를 준비하고 있습니다.">' +
      ICON.graph +
      '<span>그래프</span><small>준비 중</small></span>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="lib-body"><aside class="lib-rail' +
      (state.railOpen ? ' open' : '') +
      '" aria-label="필터">' +
      rail() +
      '</aside><section class="lib-results" aria-live="polite">' +
      results() +
      '</section></div>' +
      '</div>';
    root.setAttribute('aria-busy', 'false');
  }
  function rail() {
    const kw = tally(
        papers().filter(p => matches(p, 'keywords')),
        p => p.keywords,
      ),
      selectedKw = new Set(state.keywords.map(keyOf));
    for (const k of state.keywords)
      if (!kw.some(e => keyOf(e.value) === keyOf(k))) kw.push({value: k, count: 0});
    const venues = tally(
        papers().filter(p => matches(p, 'venues')),
        p => [p.venue],
      ),
      selectedVenue = new Set(state.venues.map(keyOf));
    const yearList = papers().filter(p => matches(p, 'years')),
      years = tally(yearList, p => [p.year]);
    const kwShown = state.allKeywords ? kw : kw.slice(0, 12),
      vShown = state.allVenues ? venues : venues.slice(0, 8);
    const allYears = papers()
      .map(p => p.year)
      .filter(Boolean);
    let hist = '';
    if (allYears.length) {
      const max = Math.max(...allYears),
        min = Math.max(Math.min(...allYears), max - 11),
        count = new Map(years.map(e => [e.value, e.count])),
        top = Math.max(1, ...count.values());
      const span = [];
      for (let y = min; y <= max; y++) span.push(y);
      hist =
        '<div class="lib-years" role="group" aria-label="발표 연도">' +
        span
          .map(y => {
            const n = count.get(y) || 0,
              on = state.years.includes(y);
            return (
              '<button type="button" data-lib-year="' +
              y +
              '" aria-pressed="' +
              on +
              '" title="' +
              y +
              '년 ' +
              n +
              '편"' +
              (n || on ? '' : ' disabled') +
              '><i style="--h:' +
              (n ? Math.max(10, Math.round((n / top) * 100)) : 3) +
              '%"></i><span>' +
              (y === min || y === max || on ? String(y).slice(2) : '') +
              '</span><span class="sr-only">' +
              y +
              '년 ' +
              n +
              '편</span></button>'
            );
          })
          .join('') +
        '</div>' +
        (Math.min(...allYears) < min
          ? '<p class="lib-rail-note">' + min + '년 이전 논문은 검색으로 찾을 수 있습니다.</p>'
          : '');
    }
    const facet = (items, selected, attr) =>
      items
        .map(
          e =>
            '<button type="button" class="lib-facet" ' +
            attr +
            '="' +
            esc(e.value) +
            '" aria-pressed="' +
            selected.has(keyOf(e.value)) +
            '"><span>' +
            esc(e.value) +
            '</span><small>' +
            e.count +
            '</small></button>',
        )
        .join('');
    return (
      '<div class="lib-rail-group"><div class="lib-rail-head"><h2>키워드</h2>' +
      (readOnly() || !kw.length
        ? ''
        : '<button type="button" class="lib-link" data-lib="keywords">정리</button>') +
      '</div>' +
      (kw.length
        ? '<div class="lib-facets">' +
          facet(kwShown, selectedKw, 'data-lib-kw') +
          '</div>' +
          (kw.length > 12
            ? '<button type="button" class="lib-link" data-lib="more-kw">' +
              (state.allKeywords ? '접기' : '전체 ' + kw.length + '개 보기') +
              '</button>'
            : '')
        : '<p class="lib-rail-note">논문에 키워드를 붙이면 여기서 골라 볼 수 있습니다.</p>') +
      (state.keywords.length > 1
        ? '<p class="lib-rail-note">고른 키워드를 모두 가진 논문만 보입니다.</p>'
        : '') +
      '</div>' +
      '<div class="lib-rail-group"><div class="lib-rail-head"><h2>발표 연도</h2></div>' +
      (hist || '<p class="lib-rail-note">아직 없습니다.</p>') +
      '</div>' +
      '<div class="lib-rail-group"><div class="lib-rail-head"><h2>학회와 저널</h2></div>' +
      (venues.length
        ? '<div class="lib-facets">' +
          facet(vShown, selectedVenue, 'data-lib-venue') +
          '</div>' +
          (venues.length > 8
            ? '<button type="button" class="lib-link" data-lib="more-venue">' +
              (state.allVenues ? '접기' : '전체 ' + venues.length + '곳 보기') +
              '</button>'
            : '')
        : '<p class="lib-rail-note">아직 없습니다.</p>') +
      '</div>'
    );
  }
  function results() {
    const list = sorted(papers().filter(p => matches(p)));
    const chips = [
      ...state.keywords.map(v => ['kw', v, v]),
      ...state.venues.map(v => ['venue', v, v]),
      ...state.years.map(v => ['year', v, v + '년']),
    ];
    const head =
      '<div class="lib-summary"><p><b>' +
      list.length +
      '</b>편' +
      (list.length !== rows.length ? ' <span>전체 ' + rows.length + '편 중</span>' : '') +
      '</p>' +
      (chips.length || state.query
        ? '<div class="lib-chips">' +
          chips
            .map(
              ([kind, v, label]) =>
                '<button type="button" class="lib-chip" data-lib-unset="' +
                kind +
                '" data-value="' +
                esc(v) +
                '" aria-label="' +
                esc(label) +
                ' 필터 빼기">' +
                esc(label) +
                '<span aria-hidden="true">×</span></button>',
            )
            .join('') +
          '<button type="button" class="lib-link" data-lib="clear">모두 지우기</button></div>'
        : '') +
      '</div>';
    if (!rows.length)
      return (
        '<div class="lib-empty"><img src="/mascot/paper-archive.webp" alt="" width="132" height="132"><h2>아직 담아 둔 논문이 없습니다.</h2><p>arXiv나 ACL Anthology, OpenReview 주소를 붙여 넣으면 제목, 저자, 초록을 채우고<br>arXiv 논문은 그림 후보도 가져옵니다.</p>' +
        (readOnly()
          ? ''
          : '<button type="button" class="paper-btn primary" data-lib="add">첫 논문 추가</button>') +
        '</div>'
      );
    if (!list.length)
      return (
        head +
        '<div class="lib-empty is-small"><h2>조건에 맞는 논문이 없습니다.</h2><p>검색어나 필터를 줄여 보세요.</p><button type="button" class="paper-btn" data-lib="clear">필터 모두 지우기</button></div>'
      );
    if (state.view === 'list') return head + table(list);
    return (
      head +
      '<div class="lib-grid" data-size="' +
      state.size +
      '">' +
      list.map(card).join('') +
      '</div>'
    );
  }
  function plate(p, size) {
    const f = p.figure;
    return (
      '<div class="lib-plate' +
      (f ? '' : ' is-empty') +
      '"' +
      (f
        ? ' style="--ar:' + (f.width && f.height ? (f.width / f.height).toFixed(3) : '1.6') + '"'
        : '') +
      '>' +
      (f
        ? '<img src="' +
          esc(figUrl(size === 'full' ? f.full : f.thumb)) +
          '" alt="' +
          esc(f.caption || p.title + ' 대표 그림') +
          '" loading="lazy" decoding="async" draggable="false">'
        : '<span>' + ICON.image + '<span>그림 없음</span></span>') +
      '</div>'
    );
  }
  function card(p) {
    const kws = p.keywords.slice(0, 3),
      more = p.keywords.length - kws.length;
    return (
      '<article class="lib-card" data-lib-open="' +
      esc(p.id) +
      '" data-lib-drop="' +
      esc(p.id) +
      '" tabindex="0" role="link" aria-label="' +
      esc(p.title) +
      ' 열기">' +
      plate(p) +
      '<div class="lib-card-meta"><span>' +
      esc(venueLine(p) || '학회 미입력') +
      '</span>' +
      stage(p.status) +
      '</div>' +
      '<h2>' +
      esc(p.title) +
      '</h2>' +
      (kws.length
        ? '<p class="lib-card-keys">' +
          kws.map(k => '<span>' + esc(k) + '</span>').join('') +
          (more > 0 ? '<span class="is-more">+' + more + '</span>' : '') +
          '</p>'
        : '') +
      '</article>'
    );
  }
  function table(list) {
    return (
      '<div class="lib-table-wrap"><table class="lib-table"><thead><tr><th scope="col"><span class="sr-only">그림</span></th><th scope="col">제목</th><th scope="col">키워드</th><th scope="col">학회</th><th scope="col">연도</th><th scope="col">상태</th></tr></thead><tbody>' +
      list
        .map(
          p =>
            '<tr data-lib-open="' +
            esc(p.id) +
            '" data-lib-drop="' +
            esc(p.id) +
            '" tabindex="0" aria-label="' +
            esc(p.title) +
            ' 열기"><td class="lib-td-fig">' +
            plate(p) +
            '</td><td class="lib-td-title"><strong>' +
            esc(p.title) +
            '</strong>' +
            (p.tldr
              ? '<span>' + esc(p.tldr) + '</span>'
              : p.authors
                ? '<span>' + esc(p.authors) + '</span>'
                : '') +
            '</td><td class="lib-td-keys">' +
            p.keywords.map(k => '<span>' + esc(k) + '</span>').join('') +
            '</td><td>' +
            esc(p.venue) +
            '</td><td class="lib-td-year">' +
            esc(p.year || '') +
            '</td><td>' +
            stage(p.status) +
            '</td></tr>',
        )
        .join('') +
      '</tbody></table></div>'
    );
  }
  function refreshIndex(keepFocus) {
    const railNode = root.querySelector('.lib-rail'),
      res = root.querySelector('.lib-results');
    if (!railNode || !res) {
      renderIndex();
      return;
    }
    // 필터를 누른 뒤에도 키보드 위치를 잃지 않게, 같은 항목에 다시 초점을 둡니다.
    const f = keepFocus ? document.activeElement : null,
      attr = f && ['data-lib-kw', 'data-lib-venue', 'data-lib-year'].find(a => f.hasAttribute?.(a)),
      value = attr ? f.getAttribute(attr) : null;
    railNode.innerHTML = rail();
    res.innerHTML = results();
    const all = papers();
    for (const b of root.querySelectorAll('[data-lib-status]')) {
      const k = b.dataset.libStatus;
      b.lastChild.textContent = all.filter(
        p => (k === 'all' || p.status === k) && matches(p, 'status'),
      ).length;
    }
    const active = state.keywords.length + state.venues.length + state.years.length,
      t = root.querySelector('.lib-filter-toggle');
    if (t) t.innerHTML = '필터' + (active ? ' <b>' + active + '</b>' : '');
    if (attr)
      [...railNode.querySelectorAll('[' + attr + ']')]
        .find(n => n.getAttribute(attr) === value)
        ?.focus();
  }

  // ---- 논문 한 편 ----
  function openPaper(id, push = true) {
    const row = rows.find(r => r.data.id === id);
    if (!row) {
      renderIndex();
      notice('논문을 찾지 못했습니다. 목록으로 돌아왔습니다.', true);
      return;
    }
    cur = clone(row);
    dirty = false;
    conflict = false;
    if (push) go('#library/' + id);
    renderDetail();
    window.scrollTo?.(0, 0);
  }
  function renderDetail() {
    const p = cur.data,
      ro = readOnly();
    const field = (key, label, hint, multi) =>
      '<label class="lib-note"><span class="lib-note-label">' +
      label +
      '</span>' +
      (multi
        ? '<textarea data-lib-field="' +
          key +
          '" rows="' +
          ({summary: 6, tldr: 1}[key] || 3) +
          '"' +
          (key === 'tldr' ? ' maxlength="500"' : '') +
          ' placeholder="' +
          esc(hint) +
          '"' +
          (ro ? ' readonly' : '') +
          '>' +
          esc(p[key]) +
          '</textarea>'
        : '<input data-lib-field="' +
          key +
          '" placeholder="' +
          esc(hint) +
          '" value="' +
          esc(p[key]) +
          '"' +
          (ro ? ' readonly' : '') +
          ' maxlength="' +
          (key === 'tldr' ? 500 : 2000) +
          '">') +
      '</label>';
    root.innerHTML =
      '<div class="lib lib-detail-page">' +
      '<button type="button" class="paper-back" data-lib="index">← 논문 아카이브</button>' +
      '<header class="lib-detail-head">' +
      '<h1>' +
      esc(p.title) +
      '</h1>' +
      (p.authors ? '<p class="lib-authors">' + esc(p.authors) + '</p>' : '') +
      '<div class="lib-detail-meta">' +
      '<span class="lib-venue-line">' +
      esc(venueLine(p) || '학회 미입력') +
      '</span>' +
      (p.url
        ? '<a class="lib-link" href="' +
          esc(p.url) +
          '" target="_blank" rel="noopener noreferrer">원문 열기 ' +
          ICON.out +
          '</a>'
        : '') +
      '<button type="button" class="lib-link" data-lib="bibtex">BibTeX 복사</button>' +
      (ro ? '' : '<button type="button" class="lib-link" data-lib="edit">정보 수정</button>') +
      '<span class="lib-save" data-lib-save role="status">' +
      (ro ? '읽기 전용' : '자동 저장됨') +
      '</span>' +
      '</div>' +
      '<div class="lib-stages" role="radiogroup" aria-label="읽기 상태">' +
      STATUS.map(
        ([k, n], i) =>
          '<button type="button" role="radio" aria-checked="' +
          (p.status === k) +
          '" data-lib-set-status="' +
          k +
          '" class="' +
          (STATUS.findIndex(([s]) => s === p.status) >= i ? 'is-done' : '') +
          '"' +
          (ro ? ' disabled' : '') +
          '><i></i><span>' +
          n +
          '</span></button>',
      ).join('') +
      '</div>' +
      '</header>' +
      '<div class="lib-detail">' +
      '<div class="lib-detail-figure">' +
      '<figure class="lib-figure" data-lib-drop="' +
      esc(p.id) +
      '">' +
      (p.figure
        ? '<button type="button" class="lib-figure-zoom" data-lib="zoom" aria-label="그림 크게 보기">' +
          plate(p, 'full') +
          '</button>'
        : '<div class="lib-figure-empty">' +
          ICON.image +
          '<p>' +
          (ro
            ? '대표 그림이 없습니다.'
            : '논문에서 기억하고 싶은 그림을 캡처해<br>여기에 붙여 넣거나(Ctrl+V) 끌어다 놓으세요.') +
          '</p></div>') +
      (p.figure || !ro
        ? '<figcaption><input data-lib-caption placeholder="그림 설명 (예: Figure 2. 전체 구조)" value="' +
          esc(p.figure?.caption || '') +
          '"' +
          (ro || !p.figure ? ' readonly' : '') +
          ' maxlength="1000" aria-label="그림 설명"></figcaption>'
        : '') +
      '</figure>' +
      (ro
        ? ''
        : '<div class="lib-figure-actions"><label class="paper-btn quiet" for="lib-figure-file">' +
          (p.figure ? '그림 바꾸기' : '그림 파일 고르기') +
          '</label><input id="lib-figure-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>' +
          (p.ids?.arxiv
            ? '<button type="button" class="paper-btn quiet" data-lib="arxiv-figures">arXiv 그림에서 고르기</button>'
            : '') +
          (p.figure
            ? '<button type="button" class="paper-btn quiet" data-lib="remove-figure">그림 빼기</button>'
            : '') +
          '</div><div class="lib-candidates" id="lib-candidates" hidden></div>') +
      '<details class="lib-abstract"' +
      (p.abstract && !p.summary ? ' open' : '') +
      '><summary>Abstract' +
      (p.abstract ? '' : ' <small>비어 있음</small>') +
      '</summary><textarea data-lib-field="abstract" rows="9" placeholder="초록을 붙여 넣으세요."' +
      (ro ? ' readonly' : '') +
      '>' +
      esc(p.abstract) +
      '</textarea></details>' +
      '</div>' +
      '<div class="lib-notes">' +
      field('tldr', '한 줄 요약', '이 논문을 한 문장으로', true) +
      '<div class="lib-note"><span class="lib-note-label" id="lib-kw-label">키워드</span>' +
      keywordEditor('detail', p.keywords) +
      '</div>' +
      field('summary', '요약', '무엇을 풀려고 했고, 어떻게 풀었고, 결과가 어땠는지', true) +
      field('takeaways', '내 연구에 쓸 점', '가져올 아이디어, 인용할 곳, 따라 해 볼 실험', true) +
      field('note', '비고', '짧은 메모') +
      '<div class="lib-related"><div><h2>연결된 논문</h2><span class="lib-soon">준비 중</span></div><p>인용 관계와 같은 문제, 같은 방법으로 논문을 잇는 그래프 보기와 함께 열립니다. 지금 붙여 둔 키워드가 그 연결의 바탕이 됩니다.</p></div>' +
      (ro
        ? ''
        : '<div class="lib-detail-foot"><button type="button" class="paper-btn quiet danger" data-lib="delete">이 논문 지우기</button></div>') +
      '</div>' +
      '</div>' +
      '</div>';
    root.setAttribute('aria-busy', 'false');
    for (const t of root.querySelectorAll('.lib-notes textarea')) grow(t);
  }
  const grow = t => {
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight + 2, 900) + 'px';
  };
  function saveState(text, error = false) {
    const n = root?.querySelector('[data-lib-save]');
    if (n) {
      n.textContent = text;
      n.classList.toggle('is-dirty', dirty || error);
    }
  }
  function mark() {
    if (readOnly()) return;
    dirty = true;
    saveState('저장 대기 중');
    clearTimeout(saveTimer);
    if (!conflict)
      saveTimer = setTimeout(
        () =>
          flush().catch(e => {
            saveState(
              conflict ? '다른 곳에서 바뀜, 새로고침 필요' : '저장 실패, 다시 시도합니다',
              true,
            );
            notice(e.message, true);
            if (!conflict) saveTimer = setTimeout(mark, 5000);
          }),
        700,
      );
  }
  async function flush() {
    if (pending) {
      await pending;
      return flush();
    }
    if (!cur || !dirty || readOnly()) return;
    if (conflict) throw Error('다른 탭이나 기기에서 먼저 저장했습니다. 새로고침해 주세요.');
    clearTimeout(saveTimer);
    const target = cur;
    pending = (async () => {
      while (dirty && cur === target) {
        const snap = clone(target.data);
        saveState('저장 중');
        const r = await api('/api/paper/library/paper', 'PUT', {
          paper: snap,
          expectedRevision: target.revision,
        });
        target.revision = r.paper.revision;
        target.updated_at = r.paper.updated_at;
        upsert(r.paper);
        dirty = JSON.stringify(snap) !== JSON.stringify(target.data);
        saveState(dirty ? '저장 중' : '자동 저장됨');
      }
    })();
    try {
      await pending;
    } catch (e) {
      if (e.status === 409) conflict = true;
      throw e;
    } finally {
      pending = null;
    }
  }
  function upsert(row) {
    rows = [row, ...rows.filter(r => r.data.id !== row.data.id)];
  }

  // ---- 키워드 입력 ----
  // 같은 말을 다르게 적은 키워드("multi agent", "Multi-agent")는 이미 있는 이름으로 맞춥니다.
  function canonical(value) {
    const v = value.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!v) return '';
    const hit = tally(papers(), p => p.keywords).find(e => keyOf(e.value) === keyOf(v));
    return hit ? hit.value : v;
  }
  function keywordEditor(scope, list) {
    return (
      '<div class="lib-kw-editor" data-lib-kw-scope="' +
      scope +
      '">' +
      list
        .map(
          k =>
            '<span class="lib-kw">' +
            esc(k) +
            (readOnly()
              ? ''
              : '<button type="button" data-lib-kw-remove="' +
                esc(k) +
                '" aria-label="' +
                esc(k) +
                ' 키워드 빼기">×</button>') +
            '</span>',
        )
        .join('') +
      (readOnly()
        ? ''
        : '<input class="lib-kw-input" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="lib-kw-list-' +
          scope +
          '" aria-labelledby="lib-kw-label" placeholder="' +
          (list.length ? '키워드 더하기' : '키워드를 적고 Enter') +
          '" maxlength="60"><div class="lib-kw-list" id="lib-kw-list-' +
          scope +
          '" role="listbox" hidden></div>') +
      '</div>'
    );
  }
  function kwList(scope) {
    return scope === 'detail' ? cur.data.keywords : draft?.keywords;
  }
  function suggest(input) {
    const box = input.closest('.lib-kw-editor'),
      scope = box.dataset.libKwScope,
      list = box.querySelector('.lib-kw-list'),
      have = new Set(kwList(scope).map(keyOf)),
      q = keyOf(input.value);
    const options = tally(papers(), p => p.keywords)
      .filter(e => !have.has(keyOf(e.value)) && (!q || keyOf(e.value).includes(q)))
      .slice(0, 7);
    const typed = input.value.trim();
    const exact = options.some(e => keyOf(e.value) === q);
    const items = [
      ...options.map(e => ({
        value: e.value,
        label: esc(e.value) + '<small>' + e.count + '</small>',
      })),
      ...(typed && !exact && !have.has(q)
        ? [{value: typed, label: '새 키워드 <b>' + esc(typed) + '</b>'}]
        : []),
    ];
    list.innerHTML = items
      .map(
        (e, i) =>
          '<button type="button" role="option" tabindex="-1" id="lib-kw-' +
          scope +
          '-' +
          i +
          '" data-lib-kw-add="' +
          esc(e.value) +
          '" aria-selected="' +
          (i === 0 && !!typed) +
          '">' +
          e.label +
          '</button>',
      )
      .join('');
    const show = items.length > 0 && document.activeElement === input;
    list.hidden = !show;
    input.setAttribute('aria-expanded', String(show));
    input.setAttribute(
      'aria-activedescendant',
      typed && items.length ? 'lib-kw-' + scope + '-0' : '',
    );
  }
  function addKeyword(scope, value) {
    const v = canonical(value);
    if (!v) return;
    const list = kwList(scope);
    if (list.some(k => keyOf(k) === keyOf(v))) return;
    if (list.length >= 30) {
      notice('키워드는 30개까지 붙일 수 있습니다.', true);
      return;
    }
    list.push(v);
    redrawKeywords(scope);
    if (scope === 'detail') mark();
  }
  function removeKeyword(scope, value) {
    const list = kwList(scope),
      i = list.findIndex(k => k === value);
    if (i < 0) return;
    list.splice(i, 1);
    redrawKeywords(scope);
    if (scope === 'detail') mark();
  }
  function redrawKeywords(scope) {
    const box = document.querySelector('[data-lib-kw-scope="' + scope + '"]');
    if (!box) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = keywordEditor(scope, kwList(scope));
    box.replaceWith(wrap.firstChild);
    document.querySelector('[data-lib-kw-scope="' + scope + '"] .lib-kw-input')?.focus();
  }

  // ---- 그림 ----
  // 붙여 넣거나 고른 그림을 흰 바탕에 얹어 두 크기(목록용, 크게 보기용)로 줄입니다.
  async function prepareFigure(blob) {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(blob.type))
      throw Error('PNG, JPG, WebP, GIF 그림만 쓸 수 있습니다.');
    if (blob.size > 25_000_000) throw Error('그림 파일이 너무 큽니다.');
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(Error('그림을 읽지 못했습니다.'));
        i.src = url;
      });
      const w = img.naturalWidth,
        h = img.naturalHeight;
      if (!w || !h) throw Error('그림을 읽지 못했습니다.');
      const encode = async (maxW, maxH, quality) => {
        const scale = Math.min(1, maxW / w, maxH / h),
          c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w * scale));
        c.height = Math.max(1, Math.round(h * scale));
        const x = c.getContext('2d');
        x.fillStyle = '#fff';
        x.fillRect(0, 0, c.width, c.height);
        x.imageSmoothingQuality = 'high';
        x.drawImage(img, 0, 0, c.width, c.height);
        let out = await new Promise(r => c.toBlob(r, 'image/webp', quality));
        if (!out || out.type !== 'image/webp')
          out = await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
        if (!out) throw Error('그림을 줄이지 못했습니다.');
        return out;
      };
      return {
        thumb: await encode(960, 760, 0.86),
        full: await encode(2400, 2400, 0.9),
        width: w,
        height: h,
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  async function uploadFigure(paperId, prepared) {
    const put = async (kind, blob) => {
      const ticket = await api('/api/paper/library/figure/upload', 'POST', {
        paperId,
        kind,
        type: blob.type,
        size: blob.size,
      });
      if (ticket.local) {
        const base64 = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result).split(',')[1]);
          r.onerror = () => reject(Error('그림을 읽지 못했습니다.'));
          r.readAsDataURL(blob);
        });
        await api('/api/paper/library/figure', 'POST', {path: ticket.path, base64});
        return ticket.path;
      }
      const r = await fetch(ticket.uploadUrl, {
        method: 'PUT',
        credentials: 'omit',
        headers: {'Content-Type': blob.type, 'x-upsert': 'false'},
        body: blob,
      });
      if (!r.ok) throw Error('그림을 올리지 못했습니다. 연결을 확인하고 다시 시도해 주세요.');
      return ticket.path;
    };
    if (preview()) {
      const read = b =>
        new Promise(r => {
          const f = new FileReader();
          f.onload = () => r(f.result);
          f.readAsDataURL(b);
        });
      return {
        thumb: await read(prepared.thumb),
        full: await read(prepared.full),
        width: prepared.width,
        height: prepared.height,
      };
    }
    const [thumb, full] = await Promise.all([
      put('thumb', prepared.thumb),
      put('full', prepared.full),
    ]);
    return {thumb, full, width: prepared.width, height: prepared.height};
  }
  // 이미 저장된 논문의 그림을 바꿉니다(상세 화면, 또는 카드에 끌어다 놓기).
  async function setFigure(paperId, blob, caption) {
    if (readOnly()) return;
    const editing = cur && cur.data.id === paperId;
    if (!editing && !rows.some(r => r.data.id === paperId)) return;
    notice('그림을 올리고 있습니다.');
    const prepared = await prepareFigure(blob),
      uploaded = await uploadFigure(paperId, prepared);
    if (editing) {
      const old = cur.data.figure;
      cur.data.figure = {...uploaded, caption: caption ?? old?.caption ?? ''};
      mark();
      await flush();
      cleanup(paperId, old);
      if (cur?.data.id === paperId) renderDetail();
    } else {
      const row = rows.find(r => r.data.id === paperId),
        old = row.data.figure,
        next = clone(row.data);
      next.figure = {...uploaded, caption: caption ?? old?.caption ?? ''};
      const r = await api('/api/paper/library/paper', 'PUT', {
        paper: next,
        expectedRevision: row.revision,
      });
      upsert(r.paper);
      cleanup(paperId, old);
      refreshIndex();
    }
    notice('그림을 바꿨습니다.');
  }
  function cleanup(paperId, old) {
    if (old && !preview())
      api('/api/paper/library/figure/delete', 'POST', {
        paperId,
        paths: [old.thumb, old.full],
      }).catch(() => {});
  }
  async function remoteBlob(src) {
    const r = await fetch('/api/paper/library/remote-figure?src=' + encodeURIComponent(src), {
      credentials: 'same-origin',
    });
    if (!r.ok) {
      const v = await r.json().catch(() => ({}));
      throw Error(v.error || 'arXiv에서 그림을 가져오지 못했습니다.');
    }
    return r.blob();
  }
  function candidateStrip(list, attr) {
    return (
      '<p class="lib-candidates-head">arXiv 논문의 그림 ' +
      list.length +
      '개 중 하나를 고르세요.</p><div class="lib-candidate-row">' +
      list
        .map(
          (f, i) =>
            '<button type="button" class="lib-candidate" ' +
            attr +
            '="' +
            i +
            '" title="' +
            esc(f.caption) +
            '"><img src="/api/paper/library/remote-figure?src=' +
            encodeURIComponent(f.src) +
            '" alt="' +
            esc(f.caption || '그림 ' + (i + 1)) +
            '" loading="lazy"><span>' +
            esc((f.caption.match(/^(Figure|Fig\.)\s*\d+/i) || ['그림 ' + (i + 1)])[0]) +
            '</span></button>',
        )
        .join('') +
      '</div>'
    );
  }

  // ---- 논문 추가와 정보 수정 ----
  let draft = null,
    draftFigure = null,
    draftCandidates = [];
  function dialogEl() {
    return $('#paper-dialog');
  }
  function showDialog(html) {
    const d = dialogEl();
    d.innerHTML = html;
    d.classList.add('lib-dialog');
    if (typeof d.showModal === 'function' && !d.open) d.showModal();
    else d.setAttribute('open', '');
    d.addEventListener('close', () => d.classList.remove('lib-dialog'), {once: true});
  }
  function closeDialog() {
    const d = dialogEl();
    if (d.open) d.close();
    draft = null;
    draftFigure = null;
    draftCandidates = [];
  }
  function blank() {
    return {
      id: crypto.randomUUID(),
      title: '',
      authors: '',
      url: '',
      venue: '',
      year: null,
      keywords: [],
      status: 'backlog',
      tldr: '',
      summary: '',
      takeaways: '',
      note: '',
      abstract: '',
      figure: null,
      ids: {arxiv: '', doi: ''},
      addedAt: new Date().toISOString(),
    };
  }
  function metaFields(p) {
    const venues = tally(papers(), x => [x.venue]).map(e => e.value);
    return (
      '<label class="paper-field"><span>제목</span><input name="title" required maxlength="500" value="' +
      esc(p.title) +
      '"></label>' +
      '<label class="paper-field"><span>저자</span><input name="authors" maxlength="3000" value="' +
      esc(p.authors) +
      '" placeholder="쉼표로 구분"></label>' +
      '<div class="lib-pair"><label class="paper-field"><span>학회 또는 저널</span><input name="venue" list="lib-venues" maxlength="120" value="' +
      esc(p.venue) +
      '" placeholder="ACL, ICLR, arXiv"><datalist id="lib-venues">' +
      venues.map(v => '<option value="' + esc(v) + '">').join('') +
      '</datalist></label>' +
      '<label class="paper-field"><span>발표 연도</span><input name="year" inputmode="numeric" pattern="(19|20|21)[0-9]{2}" maxlength="4" value="' +
      esc(p.year ?? '') +
      '"></label></div>'
    );
  }
  function showAdd(url = '') {
    draft = blank();
    draftFigure = null;
    draftCandidates = [];
    draft.url = url;
    showDialog(
      '<form id="lib-add-form" class="lib-add" novalidate><h2 id="paper-dialog-title">논문 추가</h2>' +
        '<div class="paper-field"><span class="lib-field-label">논문 주소</span><div class="lib-url-row"><input name="url" type="url" inputmode="url" value="' +
        esc(url) +
        '" placeholder="https://arxiv.org/abs/…" aria-label="논문 주소"><button type="button" class="paper-btn" data-lib="lookup">정보 불러오기</button></div><small class="paper-subtle" id="lib-lookup-state">arXiv, DOI, ACL Anthology, OpenReview 주소는 제목, 저자, 학회, 초록을 채웁니다.</small></div>' +
        '<div class="lib-drop" data-lib-drop="draft" tabindex="0"><div class="lib-drop-inner" id="lib-draft-figure">' +
        ICON.image +
        '<p><b>대표 그림</b>을 붙여 넣거나(Ctrl+V) 끌어다 놓으세요.</p><label class="lib-link" for="lib-draft-file">파일 고르기</label></div><input id="lib-draft-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden></div>' +
        '<div class="lib-candidates" id="lib-draft-candidates" hidden></div>' +
        '<div id="lib-draft-meta">' +
        metaFields(draft) +
        '</div>' +
        '<div class="paper-field"><span class="lib-field-label" id="lib-kw-label">키워드</span>' +
        keywordEditor('draft', draft.keywords) +
        '</div>' +
        '<div class="paper-field"><span class="lib-field-label">읽기 상태</span><div class="lib-stages is-compact" role="radiogroup" aria-label="읽기 상태">' +
        STATUS.map(
          ([k, n], i) =>
            '<button type="button" role="radio" aria-checked="' +
            (draft.status === k) +
            '" data-lib-draft-status="' +
            k +
            '" class="' +
            (i === 0 ? 'is-done' : '') +
            '"><i></i><span>' +
            n +
            '</span></button>',
        ).join('') +
        '</div></div>' +
        '<div class="paper-actions"><button type="button" class="paper-btn" data-lib="close">취소</button><button type="submit" class="paper-btn primary">아카이브에 추가</button></div></form>',
    );
    if (url) lookup();
    else dialogEl().querySelector('input[name=url]').focus();
  }
  function readMeta(form, p) {
    const f = new FormData(form),
      yearText = String(f.get('year') || '').trim();
    const next = {
      ...p,
      title: String(f.get('title') || '').trim(),
      authors: String(f.get('authors') || '').trim(),
      venue: String(f.get('venue') || '').trim(),
      year: yearText ? Number(yearText) : null,
    };
    if (f.has('url')) next.url = String(f.get('url') || '').trim();
    if (!next.title) throw Error('제목을 적어 주세요.');
    if (
      next.year !== null &&
      (!Number.isInteger(next.year) || next.year < 1900 || next.year > 2100)
    )
      throw Error('발표 연도를 네 자리 숫자로 적어 주세요.');
    if (next.url && !/^https?:\/\/\S+$/i.test(next.url))
      throw Error('주소는 https://로 시작하게 적어 주세요.');
    return next;
  }
  async function lookup() {
    const form = $('#lib-add-form');
    if (!form) return;
    const url = form.elements.url.value.trim(),
      stateNode = $('#lib-lookup-state'),
      button = form.querySelector('[data-lib="lookup"]');
    if (!url) {
      stateNode.textContent = '주소를 먼저 적어 주세요.';
      return;
    }
    button.disabled = true;
    stateNode.textContent = '정보를 불러오는 중입니다.';
    try {
      const {paper: m} = await api('/api/paper/library/lookup', 'POST', {url});
      if (!draft) return;
      Object.assign(draft, readMetaLoose(form), {
        title: m.title || draft.title,
        authors: m.authors || draft.authors,
        venue: m.venue || draft.venue,
        year: m.year || draft.year,
        abstract: m.abstract || draft.abstract,
        url: m.url || url,
        ids: {arxiv: m.ids?.arxiv || '', doi: m.ids?.doi || ''},
      });
      $('#lib-draft-meta').innerHTML = metaFields(draft);
      form.elements.url.value = draft.url;
      const dup = rows.find(
        r =>
          (draft.ids.arxiv && r.data.ids?.arxiv === draft.ids.arxiv) ||
          (draft.ids.doi && r.data.ids?.doi === draft.ids.doi) ||
          keyOf(r.data.title) === keyOf(draft.title),
      );
      stateNode.textContent =
        (m.source ? m.source + '에서 ' : '') +
        '정보를 채웠습니다.' +
        (m.abstract ? ' 초록도 함께 저장합니다.' : '') +
        (dup ? ' 이미 아카이브에 같은 논문이 있습니다.' : '');
      if (m.suggestedKeywords?.length) {
        stateNode.insertAdjacentHTML(
          'beforeend',
          '<span class="lib-suggest">OpenReview 키워드: ' +
            m.suggestedKeywords
              .slice(0, 8)
              .map(
                k =>
                  '<button type="button" class="lib-chip is-add" data-lib-kw-suggest="' +
                  esc(k) +
                  '">' +
                  esc(k) +
                  '</button>',
              )
              .join('') +
            '</span>',
        );
      }
      draftCandidates = m.figures || [];
      const box = $('#lib-draft-candidates');
      if (box) {
        box.hidden = !draftCandidates.length || !!draftFigure;
        box.innerHTML = draftCandidates.length
          ? candidateStrip(draftCandidates, 'data-lib-pick-draft')
          : '';
      }
    } catch (e) {
      stateNode.textContent = e.message;
    } finally {
      button.disabled = false;
    }
  }
  function readMetaLoose(form) {
    const f = new FormData(form),
      y = Number(String(f.get('year') || '').trim());
    return {
      title: String(f.get('title') || '').trim(),
      authors: String(f.get('authors') || '').trim(),
      venue: String(f.get('venue') || '').trim(),
      year: Number.isInteger(y) && y > 1899 ? y : null,
    };
  }
  async function setDraftFigure(blob, caption = '') {
    const zone = $('#lib-draft-figure');
    if (!zone) return;
    zone.innerHTML = '<p>그림을 준비하고 있습니다.</p>';
    try {
      draftFigure = {prepared: await prepareFigure(blob), caption};
      const url = URL.createObjectURL(draftFigure.prepared.thumb);
      zone.innerHTML =
        '<img src="' +
        url +
        '" alt="고른 대표 그림"><label class="lib-link" for="lib-draft-file">다른 그림 고르기</label>';
      zone.closest('.lib-drop').classList.add('has-figure');
      const box = $('#lib-draft-candidates');
      if (box) box.hidden = true;
    } catch (e) {
      zone.innerHTML =
        ICON.image +
        '<p>' +
        esc(e.message) +
        '</p><label class="lib-link" for="lib-draft-file">파일 고르기</label>';
    }
  }
  async function submitAdd(form) {
    const next = readMeta(form, draft);
    next.keywords = draft.keywords.slice();
    const submit = form.querySelector('[type=submit]');
    submit.disabled = true;
    try {
      if (draftFigure) {
        notice('그림을 올리고 있습니다.');
        next.figure = {
          ...(await uploadFigure(next.id, draftFigure.prepared)),
          caption: draftFigure.caption || '',
        };
      }
      const r = await api('/api/paper/library/paper', 'PUT', {paper: next, expectedRevision: null});
      upsert(r.paper);
      closeDialog();
      refreshIndex();
      notice('아카이브에 추가했습니다.');
    } finally {
      submit.disabled = false;
    }
  }
  function showEdit() {
    showDialog(
      '<form id="lib-edit-form" novalidate><h2 id="paper-dialog-title">논문 정보 수정</h2>' +
        metaFields(cur.data) +
        '<label class="paper-field"><span>논문 주소</span><input name="url" maxlength="2000" value="' +
        esc(cur.data.url) +
        '"></label><div class="paper-actions"><button type="button" class="paper-btn" data-lib="close">취소</button><button type="submit" class="paper-btn primary">적용</button></div></form>',
    );
  }
  // 키워드 정리: 이름을 바꾸면 그 키워드가 붙은 모든 논문에 반영되고, 이미 있는 이름으로 바꾸면 합쳐집니다.
  function showKeywords() {
    const list = tally(papers(), p => p.keywords);
    showDialog(
      '<form id="lib-kw-form" class="lib-kw-manage"><h2 id="paper-dialog-title">키워드 정리</h2><p class="paper-subtle">이름을 바꾸면 그 키워드가 붙은 논문 모두에 반영됩니다. 이미 있는 이름으로 바꾸면 두 키워드가 하나로 합쳐집니다.</p><div class="lib-kw-rows">' +
        list
          .map(
            e =>
              '<div class="lib-kw-row"><input value="' +
              esc(e.value) +
              '" data-lib-kw-old="' +
              esc(e.value) +
              '" maxlength="60" aria-label="' +
              esc(e.value) +
              ' 이름"><span>' +
              e.count +
              '편</span><button type="button" class="paper-btn quiet" data-lib-kw-delete="' +
              esc(e.value) +
              '" aria-label="' +
              esc(e.value) +
              ' 지우기">지우기</button></div>',
          )
          .join('') +
        '</div><div class="paper-actions"><button type="button" class="paper-btn" data-lib="close">닫기</button><button type="submit" class="paper-btn primary">바꾼 이름 적용</button></div></form>',
    );
  }
  async function applyKeywordChanges(changes) {
    // changes: [[old, new|null]]
    const touched = [];
    for (const row of rows) {
      let list = row.data.keywords.slice(),
        changed = false;
      for (const [from, to] of changes) {
        const i = list.findIndex(k => k === from);
        if (i < 0) continue;
        changed = true;
        list.splice(i, 1);
        if (to && !list.some(k => keyOf(k) === keyOf(to))) list.splice(i, 0, to);
      }
      if (changed) touched.push([row, list]);
    }
    let done = 0;
    for (const [row, list] of touched) {
      const next = {...clone(row.data), keywords: list};
      const r = await api('/api/paper/library/paper', 'PUT', {
        paper: next,
        expectedRevision: row.revision,
      });
      upsert(r.paper);
      done++;
    }
    state.keywords = state.keywords
      .map(k => {
        const c = changes.find(([from]) => from === k);
        return c ? c[1] : k;
      })
      .filter(Boolean);
    return done;
  }

  function bibtex(p) {
    const first =
      (p.authors.split(',')[0] || 'anon')
        .trim()
        .split(/\s+/)
        .pop()
        .replace(/[^A-Za-z]/g, '')
        .toLowerCase() || 'anon';
    const word = (p.title.match(/[A-Za-z]{3,}/) || ['paper'])[0].toLowerCase();
    const arxivOnly = /^arxiv$/i.test(p.venue) || (!p.venue && p.ids?.arxiv);
    const lines = [
      '  title = {' + p.title + '}',
      p.authors &&
        '  author = {' +
          p.authors
            .split(',')
            .map(a => a.trim())
            .filter(Boolean)
            .join(' and ') +
          '}',
      arxivOnly
        ? p.ids?.arxiv && '  journal = {arXiv preprint arXiv:' + p.ids.arxiv + '}'
        : p.venue && '  booktitle = {' + p.venue + '}',
      p.year && '  year = {' + p.year + '}',
      p.ids?.doi && '  doi = {' + p.ids.doi + '}',
      p.url && '  url = {' + p.url + '}',
    ].filter(Boolean);
    return (
      '@' +
      (arxivOnly ? 'article' : 'inproceedings') +
      '{' +
      first +
      (p.year || '') +
      word +
      ',\n' +
      lines.join(',\n') +
      '\n}'
    );
  }
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      notice('BibTeX를 복사했습니다.');
    } catch {
      showDialog(
        '<h2 id="paper-dialog-title">BibTeX</h2><textarea class="lib-bib" readonly>' +
          esc(text) +
          '</textarea><div class="paper-actions"><button type="button" class="paper-btn" data-lib="close">닫기</button></div>',
      );
      dialogEl().querySelector('textarea').select();
    }
  }

  // ---- 이동 ----
  function go(hash, replace = false) {
    const url = location.pathname + location.search + hash;
    if (url !== location.pathname + location.search + location.hash)
      history[replace ? 'replaceState' : 'pushState']({paper: true}, '', url);
    window.AtlasTheme?.refresh?.();
  }
  async function load() {
    const data = await api('/api/paper/library');
    rows = data.papers || [];
    role = data.role || 'editor';
    loaded = true;
  }
  async function render(app, paperId = null) {
    root = app;
    route = paperId;
    if (!loaded) {
      root.setAttribute('aria-busy', 'true');
      root.innerHTML =
        '<div class="paper-loading" role="status">논문 아카이브를 불러오는 중입니다.</div>';
      try {
        await load();
      } catch (e) {
        root.innerHTML =
          '<button type="button" class="paper-back" data-lib="home">← Paper</button><div class="paper-empty"><h2>논문 아카이브를 불러오지 못했습니다.</h2><p>' +
          esc(e.message) +
          '</p><button type="button" class="paper-btn" data-lib="retry">다시 불러오기</button></div>';
        root.setAttribute('aria-busy', 'false');
        return;
      }
    }
    if (paperId) openPaper(paperId, false);
    else {
      cur = null;
      renderIndex();
    }
  }
  function active() {
    return !!root && root.isConnected && !!root.querySelector('.lib');
  }
  function leave() {
    clearTimeout(saveTimer);
    const wait = flush().catch(e => notice(e.message, true));
    cur = null;
    return wait;
  }

  // ---- 이벤트 ----
  async function guard(fn, button) {
    try {
      if (button) button.disabled = true;
      await fn();
    } catch (e) {
      notice(e.message || '작업을 마치지 못했습니다.', true);
    } finally {
      if (button) button.disabled = false;
    }
  }
  document.addEventListener('click', e => {
    const d = dialogEl();
    if (!active() && !(d?.open && d.classList.contains('lib-dialog'))) return;
    const n = e.target.closest(
      '[data-lib],[data-lib-open],[data-lib-status],[data-lib-view],[data-lib-size],[data-lib-kw],[data-lib-venue],[data-lib-year],[data-lib-unset],[data-lib-set-status],[data-lib-draft-status],[data-lib-kw-add],[data-lib-kw-remove],[data-lib-kw-suggest],[data-lib-kw-delete],[data-lib-pick],[data-lib-pick-draft]',
    );
    if (!n || !(root?.contains(n) || d?.contains(n))) return;
    if (n.closest('.lib-view-soon')) return;
    const ds = n.dataset;
    if (ds.libOpen) {
      guard(async () => {
        openPaper(ds.libOpen);
      });
      return;
    }
    if (ds.libStatus) {
      state.status = ds.libStatus;
      for (const b of root.querySelectorAll('[data-lib-status]'))
        b.setAttribute('aria-selected', String(b === n));
      refreshIndex();
      return;
    }
    if (ds.libView) {
      state.view = ds.libView;
      remember();
      renderIndex();
      return;
    }
    if (ds.libSize) {
      state.size = ds.libSize;
      remember();
      for (const b of root.querySelectorAll('[data-lib-size]'))
        b.setAttribute('aria-pressed', String(b === n));
      root.querySelector('.lib-grid')?.setAttribute('data-size', state.size);
      return;
    }
    const toggle = (list, v, eq) => {
      const i = list.findIndex(x => eq(x, v));
      if (i < 0) list.push(v);
      else list.splice(i, 1);
    };
    if ('libKw' in ds) {
      toggle(state.keywords, ds.libKw, (a, b) => keyOf(a) === keyOf(b));
      refreshIndex(true);
      return;
    }
    if ('libVenue' in ds) {
      toggle(state.venues, ds.libVenue, (a, b) => keyOf(a) === keyOf(b));
      refreshIndex(true);
      return;
    }
    if (ds.libYear) {
      toggle(state.years, Number(ds.libYear), (a, b) => a === b);
      refreshIndex(true);
      return;
    }
    if (ds.libUnset) {
      const v = ds.value;
      if (ds.libUnset === 'kw') state.keywords = state.keywords.filter(k => k !== v);
      if (ds.libUnset === 'venue') state.venues = state.venues.filter(k => k !== v);
      if (ds.libUnset === 'year') state.years = state.years.filter(k => String(k) !== v);
      refreshIndex();
      return;
    }
    if (ds.libSetStatus && cur) {
      cur.data.status = ds.libSetStatus;
      const i = STATUS.findIndex(([k]) => k === ds.libSetStatus);
      root.querySelectorAll('[data-lib-set-status]').forEach((b, j) => {
        b.setAttribute('aria-checked', String(j === i));
        b.classList.toggle('is-done', j <= i);
      });
      mark();
      return;
    }
    if (ds.libDraftStatus && draft) {
      draft.status = ds.libDraftStatus;
      const i = STATUS.findIndex(([k]) => k === ds.libDraftStatus);
      d.querySelectorAll('[data-lib-draft-status]').forEach((b, j) => {
        b.setAttribute('aria-checked', String(j === i));
        b.classList.toggle('is-done', j <= i);
      });
      return;
    }
    if ('libKwAdd' in ds) {
      const scope = n.closest('.lib-kw-editor').dataset.libKwScope;
      addKeyword(scope, ds.libKwAdd);
      return;
    }
    if ('libKwRemove' in ds) {
      const scope = n.closest('.lib-kw-editor').dataset.libKwScope;
      removeKeyword(scope, ds.libKwRemove);
      return;
    }
    if ('libKwSuggest' in ds) {
      addKeyword('draft', ds.libKwSuggest);
      n.remove();
      return;
    }
    if ('libKwDelete' in ds) {
      const row = n.closest('.lib-kw-row');
      row.classList.toggle('is-deleted');
      n.textContent = row.classList.contains('is-deleted') ? '되살리기' : '지우기';
      return;
    }
    if ('libPick' in ds) {
      const f = n.closest('.lib-candidates')._list?.[Number(ds.libPick)];
      if (f && cur)
        guard(async () => {
          setFigure(cur.data.id, await remoteBlob(f.src), f.caption).catch(e =>
            notice(e.message, true),
          );
        }, n);
      return;
    }
    if ('libPickDraft' in ds) {
      const f = draftCandidates[Number(ds.libPickDraft)];
      if (f) guard(async () => setDraftFigure(await remoteBlob(f.src), f.caption), n);
      return;
    }
    const a = ds.lib;
    if (!a) return;
    e.preventDefault();
    if (a === 'close') {
      closeDialog();
      return;
    }
    if (a === 'home') {
      guard(async () => {
        await leave();
        root.dispatchEvent(new CustomEvent('paper-library-home', {bubbles: true}));
      });
      return;
    }
    if (a === 'index') {
      guard(async () => {
        await flush();
        cur = null;
        go('#library');
        renderIndex();
        window.scrollTo?.(0, 0);
      });
      return;
    }
    if (a === 'retry') {
      loaded = false;
      render(root, route);
      return;
    }
    if (a === 'add') {
      showAdd();
      return;
    }
    if (a === 'lookup') {
      lookup();
      return;
    }
    if (a === 'rail') {
      state.railOpen = !state.railOpen;
      root.querySelector('.lib-rail')?.classList.toggle('open', state.railOpen);
      n.setAttribute('aria-expanded', String(state.railOpen));
      return;
    }
    if (a === 'more-kw') {
      state.allKeywords = !state.allKeywords;
      refreshIndex();
      return;
    }
    if (a === 'more-venue') {
      state.allVenues = !state.allVenues;
      refreshIndex();
      return;
    }
    if (a === 'clear') {
      state.keywords = [];
      state.venues = [];
      state.years = [];
      state.query = '';
      state.status = 'all';
      renderIndex();
      return;
    }
    if (a === 'keywords') {
      showKeywords();
      return;
    }
    if (a === 'edit') {
      showEdit();
      return;
    }
    if (a === 'bibtex' && cur) {
      copy(bibtex(cur.data));
      return;
    }
    if (a === 'zoom' && cur?.data.figure) {
      showDialog(
        '<div class="lib-zoom"><img src="' +
          esc(figUrl(cur.data.figure.full)) +
          '" alt="' +
          esc(cur.data.figure.caption || cur.data.title) +
          '">' +
          (cur.data.figure.caption ? '<p>' + esc(cur.data.figure.caption) + '</p>' : '') +
          '<div class="paper-actions"><button type="button" class="paper-btn" data-lib="close">닫기</button></div></div>',
      );
      dialogEl().classList.add('is-zoom');
      dialogEl().addEventListener('close', () => dialogEl().classList.remove('is-zoom'), {
        once: true,
      });
      return;
    }
    if (a === 'remove-figure' && cur) {
      if (!confirm('대표 그림을 뺄까요?')) return;
      const old = cur.data.figure;
      cur.data.figure = null;
      mark();
      guard(async () => {
        await flush();
        cleanup(cur.data.id, old);
        renderDetail();
      });
      return;
    }
    if (a === 'arxiv-figures' && cur) {
      guard(async () => {
        const box = $('#lib-candidates');
        box.hidden = false;
        box.innerHTML = '<p class="lib-candidates-head">arXiv에서 그림을 찾고 있습니다.</p>';
        const {paper: m} = await api('/api/paper/library/lookup', 'POST', {
          url: 'https://arxiv.org/abs/' + cur.data.ids.arxiv,
        });
        box._list = m.figures || [];
        box.innerHTML = box._list.length
          ? candidateStrip(box._list, 'data-lib-pick')
          : '<p class="lib-candidates-head">이 논문은 arXiv HTML 판이 없어 그림을 가져올 수 없습니다. 그림을 캡처해 붙여 넣어 주세요.</p>';
      }, n);
      return;
    }
    if (a === 'delete' && cur) {
      if (!confirm('이 논문과 메모를 지울까요? 되돌릴 수 없습니다.')) return;
      guard(async () => {
        clearTimeout(saveTimer);
        await flush().catch(() => {});
        await api('/api/paper/library/delete', 'POST', {
          id: cur.data.id,
          expectedRevision: cur.revision,
        });
        rows = rows.filter(r => r.data.id !== cur.data.id);
        cur = null;
        dirty = false;
        go('#library', true);
        renderIndex();
        notice('논문을 지웠습니다.');
      });
      return;
    }
  });
  document.addEventListener('keydown', e => {
    if (!active()) return;
    const t = e.target;
    if (
      e.key === '/' &&
      !e.ctrlKey &&
      !e.metaKey &&
      !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) &&
      !t.isContentEditable &&
      !dialogEl()?.open
    ) {
      const s = $('#lib-search');
      if (s) {
        e.preventDefault();
        s.focus();
        s.select();
      }
      return;
    }
    const row = t.closest?.('[data-lib-open]');
    if (row && (e.key === 'Enter' || e.key === ' ') && t === row) {
      e.preventDefault();
      openPaper(row.dataset.libOpen);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 's' && cur) {
      e.preventDefault();
      flush()
        .then(() => notice('저장했습니다.'))
        .catch(err => notice(err.message, true));
    }
  });
  // 키워드 입력은 대화상자 안에서도 동작해야 해서 document에서 받습니다.
  document.addEventListener('keydown', e => {
    const input = e.target.closest?.('.lib-kw-input');
    if (!input) return;
    const box = input.closest('.lib-kw-editor'),
      scope = box.dataset.libKwScope,
      list = box.querySelector('.lib-kw-list'),
      opts = [...list.querySelectorAll('[role=option]')];
    let i = opts.findIndex(o => o.getAttribute('aria-selected') === 'true');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!opts.length) return;
      e.preventDefault();
      i = e.key === 'ArrowDown' ? (i + 1) % opts.length : i <= 0 ? opts.length - 1 : i - 1;
      opts.forEach((o, j) => o.setAttribute('aria-selected', String(j === i)));
      input.setAttribute('aria-activedescendant', opts[i].id);
      opts[i].scrollIntoView?.({block: 'nearest'});
      return;
    }
    if (e.key === 'Enter' || (e.key === ',' && input.value.trim())) {
      e.preventDefault();
      const pick = i >= 0 && !list.hidden ? opts[i].dataset.libKwAdd : input.value;
      addKeyword(scope, pick);
      return;
    }
    if (e.key === 'Backspace' && !input.value) {
      const l = kwList(scope);
      if (l.length) {
        e.preventDefault();
        removeKeyword(scope, l[l.length - 1]);
      }
      return;
    }
    if (e.key === 'Escape' && !list.hidden) {
      e.preventDefault();
      e.stopPropagation();
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('focusin', e => {
    if (e.target.classList?.contains('lib-kw-input')) suggest(e.target);
  });
  document.addEventListener('focusout', e => {
    if (e.target.classList?.contains('lib-kw-input'))
      setTimeout(() => {
        const box = e.target.closest('.lib-kw-editor');
        if (box && !box.contains(document.activeElement)) {
          const l = box.querySelector('.lib-kw-list');
          if (l) l.hidden = true;
          e.target.setAttribute('aria-expanded', 'false');
        }
      }, 150);
  });
  document.addEventListener('input', e => {
    const n = e.target;
    if (n.classList?.contains('lib-kw-input')) {
      suggest(n);
      return;
    }
    if (!active()) return;
    if (n.id === 'lib-search') {
      state.query = n.value;
      refreshIndex();
      return;
    }
    if (cur && n.dataset.libField) {
      cur.data[n.dataset.libField] = n.value;
      if (n.tagName === 'TEXTAREA' && n.closest('.lib-notes')) grow(n);
      if (n.dataset.libField === 'abstract') {
        const s = n.closest('details')?.querySelector('summary small');
        if (s) s.remove();
      }
      mark();
      return;
    }
    if (cur && 'libCaption' in n.dataset && cur.data.figure) {
      cur.data.figure.caption = n.value;
      mark();
    }
  });
  document.addEventListener('change', e => {
    const n = e.target;
    if (n.id === 'lib-sort' && active()) {
      state.sort = n.value;
      remember();
      refreshIndex();
      return;
    }
    if (n.id === 'lib-figure-file' && n.files[0] && cur) {
      guard(() => setFigure(cur.data.id, n.files[0]));
      n.value = '';
      return;
    }
    if (n.id === 'lib-draft-file' && n.files[0]) {
      setDraftFigure(n.files[0]);
      n.value = '';
    }
  });
  document.addEventListener('submit', e => {
    const f = e.target;
    if (f.id === 'lib-add-form') {
      e.preventDefault();
      guard(() => submitAdd(f));
      return;
    }
    if (f.id === 'lib-edit-form') {
      e.preventDefault();
      try {
        const next = readMeta(f, cur.data);
        cur.data = next;
        closeDialog();
        mark();
        renderDetail();
      } catch (err) {
        notice(err.message, true);
      }
      return;
    }
    if (f.id === 'lib-kw-form') {
      e.preventDefault();
      const changes = [];
      for (const row of f.querySelectorAll('.lib-kw-row')) {
        const input = row.querySelector('input'),
          from = input.dataset.libKwOld;
        if (row.classList.contains('is-deleted')) changes.push([from, null]);
        else {
          const to = input.value.trim().replace(/\s+/g, ' ');
          if (to && to !== from) {
            const hit = tally(papers(), p => p.keywords).find(
              x => x.value !== from && keyOf(x.value) === keyOf(to),
            );
            changes.push([from, hit ? hit.value : to]);
          }
        }
      }
      if (!changes.length) {
        closeDialog();
        return;
      }
      if (
        changes.some(([, to]) => to === null) &&
        !confirm('지우기로 표시한 키워드를 모든 논문에서 뺄까요?')
      )
        return;
      guard(async () => {
        const n = await applyKeywordChanges(changes);
        closeDialog();
        refreshIndex();
        notice('논문 ' + n + '편의 키워드를 정리했습니다.');
      }, f.querySelector('[type=submit]'));
    }
  });
  // 붙여 넣기: 그림은 지금 보는 논문(또는 추가 중인 논문)의 대표 그림으로, 주소는 새 논문 추가로 받습니다.
  document.addEventListener('paste', e => {
    const d = dialogEl(),
      inDialog = d?.open && d.classList.contains('lib-dialog');
    if (!active() && !inDialog) return;
    const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    const typing = /^(INPUT|TEXTAREA)$/.test(e.target.tagName);
    if (file) {
      if (inDialog && $('#lib-add-form')) {
        e.preventDefault();
        setDraftFigure(file);
        return;
      }
      if (!inDialog && cur && !readOnly()) {
        e.preventDefault();
        guard(() => setFigure(cur.data.id, file));
        return;
      }
      return;
    }
    if (inDialog || typing || cur || readOnly()) return;
    const text = (e.clipboardData?.getData('text') || '').trim();
    if (/^https?:\/\/\S+$/.test(text) || /^10\.\d{4,9}\/\S+$/.test(text)) {
      e.preventDefault();
      showAdd(text);
    }
  });
  // 끌어다 놓기: 카드나 표의 줄, 상세 화면의 그림 자리, 추가 창의 그림 자리.
  const dropTarget = e => e.target.closest?.('[data-lib-drop]');
  document.addEventListener('dragover', e => {
    const t = dropTarget(e);
    if (!t || readOnly() || ![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    document.querySelectorAll('.is-drop').forEach(x => x !== t && x.classList.remove('is-drop'));
    t.classList.add('is-drop');
  });
  document.addEventListener('dragleave', e => {
    const t = dropTarget(e);
    if (t && !t.contains(e.relatedTarget)) t.classList.remove('is-drop');
  });
  document.addEventListener('drop', e => {
    const t = dropTarget(e);
    if (!t) return;
    t.classList.remove('is-drop');
    const file = [...(e.dataTransfer?.files || [])].find(f => f.type.startsWith('image/'));
    if (!file || readOnly()) return;
    e.preventDefault();
    if (t.dataset.libDrop === 'draft') {
      setDraftFigure(file);
      return;
    }
    guard(() => setFigure(t.dataset.libDrop, file));
  });
  window.addEventListener('beforeunload', e => {
    if (dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && dirty) flush().catch(() => {});
  });

  window.PaperLibrary = {
    render,
    leave,
    flush: () =>
      flush().catch(e => {
        notice(e.message, true);
        throw e;
      }),
    _bibtex: bibtex,
  };
})();
