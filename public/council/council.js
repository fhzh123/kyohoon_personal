// 노사협의회 설문 대시보드 화면. 데이터는 /api/council에서 받고, 분류 규칙은 analysis.js에 있습니다.
import {
  QUESTIONS,
  TOPICS,
  OTHER_TOPIC,
  topicLabel,
  normalizeResponse,
  buildOpinions,
  wordFrequencies,
  markdownTable,
} from './analysis.js';

const $ = (selector, root = document) => root.querySelector(selector);
const esc = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
  );
const view = $('#view');
const ALL_TOPICS = [...TOPICS, OTHER_TOPIC];
const INTERVIEW = {
  candidate: {label: '결정 대기', hint: '신호가 있어 올라온 의견'},
  need: {label: '인터뷰 필요', hint: '직접 이야기를 들어 볼 의견'},
  done: {label: '인터뷰 완료', hint: ''},
  none: {label: '필요 없음', hint: ''},
};
const TABS = {overview: '한눈에 보기', opinions: '주제별 의견', interviews: '인터뷰 후보'};

const state = {
  responses: [],
  reviews: {},
  opinions: [],
  push: null,
  sheetUrl: null,
  filter: {topic: 'all', department: 'all', question: 'all', search: '', word: '', memos: false},
  hoverTopic: null,
};

const dateText = iso => {
  if (!iso) return '날짜 없음';
  const d = new Date(iso);
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'long',
    day: 'numeric',
  }).format(d);
};
const timeText = iso =>
  iso
    ? new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(iso))
    : '';

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    el.hidden = true;
  }, 2200);
}

async function load() {
  view.setAttribute('aria-busy', 'true');
  try {
    const response = await fetch('/api/council', {
      credentials: 'same-origin',
      headers: {Accept: 'application/json'},
    });
    if (response.status === 401) {
      location.href = '/login?next=%2Fwork%2Fcouncil';
      return;
    }
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.json();
    state.responses = data.responses
      .map(normalizeResponse)
      .sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));
    state.reviews = data.reviews || {};
    state.push = data.push || null;
    state.sheetUrl = data.sheetUrl;
    rebuild();
  } catch {
    view.innerHTML =
      '<div class="cc-empty"><p>응답을 불러오지 못했습니다. 연결을 확인하고 새로고침을 눌러 주세요.</p></div>';
  } finally {
    view.removeAttribute('aria-busy');
  }
}

function rebuild() {
  state.opinions = buildOpinions(state.responses, state.reviews);
  const last = state.responses.at(-1);
  $('#last-response').innerHTML = last
    ? `마지막 응답 <b>${esc(timeText(last.submittedAt))}</b>`
    : '아직 응답이 없습니다';
  const link = $('#sheet-link');
  if (state.sheetUrl) {
    link.href = state.sheetUrl;
    link.hidden = false;
  }
  const opinionCount = document.getElementById('opinion-count');
  if (opinionCount) opinionCount.textContent = String(state.opinions.filter(o => !o.filler).length);
  const interviewCount = document.getElementById('interview-count');
  if (interviewCount)
    interviewCount.textContent = String(
      state.opinions.filter(o => o.interview === 'candidate' || o.interview === 'need').length,
    );
  render();
}

const currentTab = () => (location.hash.slice(1) in TABS ? location.hash.slice(1) : 'overview');

function render() {
  const tab = currentTab();
  const crumb = document.getElementById('council-crumb');
  if (crumb) crumb.textContent = TABS[tab];
  if (!state.responses.length) {
    view.innerHTML = `<div class="cc-empty"><img src="/mascot/labor-council.webp" alt="" width="160" height="160"><h2>아직 들어온 응답이 없습니다</h2><p>구글 시트에 연결 스크립트를 붙이면 새 응답이 이곳에 바로 쌓입니다.</p><button type="button" class="cc-button" data-action="open-notify">연결 방법 보기</button></div>`;
    return;
  }
  view.innerHTML =
    tab === 'opinions' ? opinionsView() : tab === 'interviews' ? interviewsView() : overviewView();
  if (tab === 'overview') layoutCloud();
}

/* ---------- 한눈에 보기 ---------- */

function counts(list, key) {
  const map = new Map();
  for (const item of list) map.set(item[key], (map.get(item[key]) || 0) + 1);
  return map;
}

function overviewView() {
  const ops = state.opinions.filter(o => !o.filler);
  const departments = [...new Set(state.responses.map(r => r.department))];
  const waiting = ops.filter(o => o.interview === 'candidate').length;
  const planned = ops.filter(o => o.interview === 'need').length;
  const done = ops.filter(o => o.interview === 'done').length;
  const unsorted = ops.filter(o => o.topic === 'other').length;
  const byTopic = counts(ops, 'topic');
  const topics = ALL_TOPICS.map(t => ({
    ...t,
    count: byTopic.get(t.key) || 0,
    flagged: ops.filter(o => o.topic === t.key && ['candidate', 'need'].includes(o.interview))
      .length,
  }))
    .filter(t => t.count || t.key !== 'other')
    .sort((a, b) => b.count - a.count);
  const max = Math.max(1, ...topics.map(t => t.count));

  const summary = `<section class="cc-summary" aria-label="요약">
    <div><span>응답</span><strong>${state.responses.length}<small>건</small></strong><p>${departments.length}개 부서에서 보냈습니다</p></div>
    <div><span>나눈 의견</span><strong>${ops.length}<small>개</small></strong><p>번호나 줄머리로 나뉜 답은 따로 셌습니다</p></div>
    <div><span>인터뷰 결정 대기</span><strong>${waiting}<small>개</small></strong><p>${planned ? `인터뷰 예정 ${planned}개` : '아직 정한 인터뷰가 없습니다'}${done ? `, 완료 ${done}개` : ''}</p></div>
    <div><span>분류 전</span><strong>${unsorted}<small>개</small></strong><p>${unsorted ? '주제를 직접 골라 주세요' : '모든 의견에 주제가 붙었습니다'}</p></div>
  </section>`;

  const bars = `<section class="cc-panel cc-topics" aria-labelledby="topics-title">
    <header><h2 id="topics-title">주제별 의견 수</h2><p>주제를 누르면 그 주제의 의견 표로 갑니다.</p></header>
    <ol class="cc-bars">${topics
      .map(
        t => `<li><a href="#opinions" data-topic-link="${t.key}" data-hover-topic="${t.key}">
      <span class="cc-bar-label">${esc(t.label)}</span>
      <span class="cc-bar-track"><span class="cc-bar" style="--w:${(t.count / max) * 100}%"></span></span>
      <span class="cc-bar-value">${t.count}</span>
      <span class="cc-bar-flag">${t.flagged ? `<i class="cc-dot cc-dot--candidate" aria-hidden="true"></i>인터뷰 ${t.flagged}` : ''}</span>
    </a></li>`,
      )
      .join('')}</ol>
  </section>`;

  const cloud = `<section class="cc-panel cc-cloud" aria-labelledby="cloud-title">
    <header><h2 id="cloud-title">자주 나온 말</h2><p>의견마다 한 번씩 셌습니다. 낱말을 누르면 그 말이 들어간 의견만 봅니다.</p></header>
    <div class="cc-cloud-field" id="cloud" role="list" aria-label="자주 나온 낱말"></div>
  </section>`;

  return `${summary}<div class="cc-grid">${bars}${cloud}</div><div class="cc-grid cc-grid--lower">${heatmap(ops, departments)}${timeline()}</div>`;
}

function heatmap(ops, departments) {
  const topics = ALL_TOPICS.filter(t => ops.some(o => o.topic === t.key));
  const cell = (topic, dept) => ops.filter(o => o.topic === topic && o.department === dept).length;
  const max = Math.max(1, ...topics.flatMap(t => departments.map(d => cell(t.key, d))));
  const step = n => (n === 0 ? 0 : Math.min(5, Math.ceil((n / max) * 5)));
  return `<section class="cc-panel" aria-labelledby="matrix-title">
    <header><h2 id="matrix-title">주제와 부서</h2><p>칸의 숫자는 그 부서가 낸 의견 수입니다. 진할수록 많습니다.</p></header>
    <div class="cc-matrix-wrap"><table class="cc-matrix">
      <thead><tr><th scope="col"><span class="sr-only">주제</span></th>${departments.map(d => `<th scope="col">${esc(d)}</th>`).join('')}</tr></thead>
      <tbody>${topics
        .map(
          t =>
            `<tr><th scope="row">${esc(t.label)}</th>${departments
              .map(d => {
                const n = cell(t.key, d);
                return `<td data-step="${step(n)}" data-tip="${esc(`${d}, ${t.label}: 의견 ${n}개`)}">${n || ''}</td>`;
              })
              .join('')}</tr>`,
        )
        .join('')}</tbody>
    </table></div>
  </section>`;
}

function weekStart(date) {
  const seoul = new Date(new Date(date).toLocaleString('en-US', {timeZone: 'Asia/Seoul'}));
  const day = (seoul.getDay() + 6) % 7;
  seoul.setHours(0, 0, 0, 0);
  seoul.setDate(seoul.getDate() - day);
  return seoul;
}

function timeline() {
  const dated = state.responses.filter(r => r.submittedAt);
  if (!dated.length) return '';
  const first = weekStart(dated[0].submittedAt),
    last = weekStart(new Date());
  const weeks = [];
  for (let d = new Date(first); d <= last && weeks.length < 26; d.setDate(d.getDate() + 7))
    weeks.push(new Date(d));
  const key = d => d.toISOString().slice(0, 10);
  const byWeek = counts(
    dated.map(r => ({week: key(weekStart(r.submittedAt))})),
    'week',
  );
  const max = Math.max(1, ...byWeek.values());
  const label = d => `${d.getMonth() + 1}월 ${d.getDate()}일 주`;
  return `<section class="cc-panel" aria-labelledby="weeks-title">
    <header><h2 id="weeks-title">응답이 들어온 주</h2><p>월요일부터 일요일까지 한 주로 묶었습니다.</p></header>
    <div class="cc-weeks" role="list">${weeks
      .map(w => {
        const n = byWeek.get(key(w)) || 0;
        return `<div class="cc-week" role="listitem" data-tip="${esc(`${label(w)}: 응답 ${n}건`)}" tabindex="0"><span class="cc-week-plot"><span class="cc-week-count">${n || ''}</span><span class="cc-week-bar${n ? '' : ' is-zero'}" style="--h:${(n / max) * 100}%"></span></span><span class="cc-week-label">${w.getMonth() + 1}/${w.getDate()}</span></div>`;
      })
      .join('')}</div>
  </section>`;
}

// 낱말 구름: 가운데서부터 나선을 따라 빈자리를 찾아 놓습니다. 크기는 빈도, 진하기는 세 단계입니다.
function layoutCloud() {
  const field = $('#cloud');
  if (!field) return;
  const words = wordFrequencies(
    state.opinions.filter(o => !o.filler),
    44,
  );
  if (!words.length) {
    field.innerHTML = '<p class="cc-muted">아직 셀 만한 낱말이 없습니다.</p>';
    return;
  }
  const width = field.clientWidth,
    height = field.clientHeight;
  const max = words[0].count,
    min = words.at(-1).count;
  const small = width < 520 ? 13 : 15,
    big = width < 520 ? 38 : 56;
  const canvas = layoutCloud.canvas || (layoutCloud.canvas = document.createElement('canvas'));
  const ctx = canvas.getContext('2d');
  const family = getComputedStyle(field).fontFamily;
  const placed = [];
  const html = [];
  const hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  words.forEach((w, i) => {
    const t = max === min ? 1 : Math.sqrt((w.count - min) / (max - min));
    const size = Math.round(small + (big - small) * t);
    const weight = t > 0.66 ? 700 : t > 0.3 ? 600 : 500;
    ctx.font = `${weight} ${size}px ${family}`;
    const box = {w: Math.ceil(ctx.measureText(w.word).width) + 10, h: Math.ceil(size * 1.25)};
    for (let step = 0; step < 1400; step++) {
      const angle = step * 0.32,
        radius = 2.2 * angle;
      const x = width / 2 + radius * Math.cos(angle) * 1.9 - box.w / 2;
      const y = height / 2 + radius * Math.sin(angle) - box.h / 2;
      const rect = {x, y, ...box};
      if (x < 0 || y < 0 || x + box.w > width || y + box.h > height) continue;
      if (placed.some(p => hit(p, rect))) continue;
      placed.push(rect);
      const tier = t > 0.66 ? 1 : t > 0.3 ? 2 : 3;
      html.push(
        `<button type="button" role="listitem" class="cc-word" data-tier="${tier}" data-topic="${w.topic}" data-word="${esc(w.word)}" style="left:${x}px;top:${y}px;font-size:${size}px;font-weight:${weight}" data-tip="${esc(`${w.word}: 의견 ${w.count}개`)}">${esc(w.word)}</button>`,
      );
      break;
    }
  });
  field.innerHTML = html.join('');
}

/* ---------- 주제별 의견 ---------- */

// NFC, so Hangul stored as separate jamo still matches what a keyboard types.
const searchText = text => String(text ?? '').normalize('NFC');

function filtered() {
  const f = state.filter;
  const needle = searchText(f.search).trim();
  return state.opinions.filter(
    o =>
      (f.memos || !o.filler) &&
      (f.department === 'all' || o.department === f.department) &&
      (f.question === 'all' || o.question === f.question) &&
      (!f.word || o.text.includes(f.word)) &&
      (!needle ||
        searchText(`${o.text} ${o.context} ${o.note} ${o.department} ${o.name}`).includes(needle)),
  );
}

function interviewSelect(o) {
  return `<label class="cc-status" data-status="${o.interview}"><span class="sr-only">인터뷰 상태</span><i class="cc-dot cc-dot--${o.interview}" aria-hidden="true"></i>
    <select data-review="interview" data-id="${esc(o.id)}">${Object.entries(INTERVIEW)
      .map(
        ([k, v]) =>
          `<option value="${k}"${k === o.interview ? ' selected' : ''}>${v.label}</option>`,
      )
      .join('')}</select></label>`;
}

function opinionRow(o) {
  const also = o.also.filter(k => k !== o.topic).map(topicLabel);
  return `<tr class="${o.filler ? 'is-filler' : ''}" id="op-${esc(o.id.replace(/[^A-Za-z0-9_-]/g, '-'))}">
    <td class="cc-col-dept"><strong>${esc(o.department)}</strong><span>${esc(o.name || '이름 없음')}</span><span>${esc(dateText(o.submittedAt))}</span></td>
    <td class="cc-col-text">
      ${o.context ? `<span class="cc-context">${esc(o.context)}</span>` : ''}
      ${o.title ? `<strong class="cc-title">${esc(o.title)}</strong>` : ''}
      <p>${esc(o.text)}</p>
      <div class="cc-row-meta">
        <span>${esc(o.questionLabel)}</span>
        ${o.filler ? '<span>짧은 메모</span>' : ''}
        ${also.length ? `<span>함께 걸친 주제: ${esc(also.join(', '))}</span>` : ''}
        <label class="cc-topic-pick"><span>주제</span><select data-review="topic" data-id="${esc(o.id)}">${ALL_TOPICS.map(t => `<option value="${t.key}"${t.key === o.topic ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select></label>
        ${o.topicEdited ? '<span class="cc-edited">직접 고침</span>' : ''}
      </div>
    </td>
    <td class="cc-col-note"><label><span class="sr-only">비고</span><textarea rows="2" data-review="note" data-id="${esc(o.id)}" placeholder="비고">${esc(o.note)}</textarea></label></td>
    <td class="cc-col-status">${interviewSelect(o)}${o.reasons.length ? `<ul class="cc-reasons">${o.reasons.map(r => `<li>${esc(r.label)}</li>`).join('')}</ul>` : ''}</td>
  </tr>`;
}

function opinionsView() {
  const f = state.filter;
  const list = filtered();
  const departments = [...new Set(state.responses.map(r => r.department))];
  const memoCount = state.opinions.filter(o => o.filler).length;
  const groups = ALL_TOPICS.map(t => ({...t, items: list.filter(o => o.topic === t.key)})).filter(
    g => g.items.length && (f.topic === 'all' || f.topic === g.key),
  );
  const chips = `<div class="cc-chips" role="group" aria-label="주제 고르기">
    <button type="button" data-filter-topic="all" aria-pressed="${f.topic === 'all'}">전체 <span>${list.length}</span></button>
    ${ALL_TOPICS.map(t => {
      const n = list.filter(o => o.topic === t.key).length;
      return n
        ? `<button type="button" data-filter-topic="${t.key}" aria-pressed="${f.topic === t.key}">${esc(t.label)} <span>${n}</span></button>`
        : '';
    }).join('')}
  </div>`;
  const controls = `<div class="cc-filters">
    ${chips}
    <div class="cc-filter-row">
      <label><span>부서</span><select data-filter="department"><option value="all">모든 부서</option>${departments.map(d => `<option${d === f.department ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
      <label><span>문항</span><select data-filter="question"><option value="all">모든 문항</option>${QUESTIONS.map(q => `<option value="${q.key}"${q.key === f.question ? ' selected' : ''}>${esc(q.label)}</option>`).join('')}</select></label>
      <label class="cc-search"><span class="sr-only">의견 검색</span><input type="search" data-filter="search" value="${esc(f.search)}" placeholder="의견, 비고, 이름에서 찾기"></label>
      ${memoCount ? `<label class="cc-check"><input type="checkbox" data-filter="memos"${f.memos ? ' checked' : ''}> 짧은 메모 ${memoCount}개도 보기</label>` : ''}
      ${f.word ? `<button type="button" class="cc-word-chip" data-action="clear-word">‘${esc(f.word)}’이 들어간 의견만 보는 중 <span aria-hidden="true">✕</span><span class="sr-only">조건 지우기</span></button>` : ''}
    </div>
  </div>`;
  if (!groups.length)
    return `${controls}<div class="cc-empty"><p>조건에 맞는 의견이 없습니다. 조건을 지워 보세요.</p></div>`;
  return `${controls}${groups
    .map(
      g => `<section class="cc-group" id="topic-${g.key}" aria-labelledby="group-${g.key}">
    <header><h2 id="group-${g.key}">${esc(g.label)} <span>${g.items.length}</span></h2><button type="button" class="cc-text-button" data-copy-topic="${g.key}">정리용 표 복사</button></header>
    <div class="cc-table-wrap"><table class="cc-table">
      <thead><tr><th scope="col">부서</th><th scope="col">근로자 의견</th><th scope="col">비고</th><th scope="col">인터뷰</th></tr></thead>
      <tbody>${g.items.map(opinionRow).join('')}</tbody>
    </table></div>
  </section>`,
    )
    .join('')}`;
}

/* ---------- 인터뷰 후보 ---------- */

function interviewCard(o) {
  return `<article class="cc-card" data-status="${o.interview}">
    <header><div><strong>${esc(o.department)}</strong><span>${esc(o.name || '이름 없음')}</span></div><time datetime="${esc(o.submittedAt || '')}">${esc(dateText(o.submittedAt))}</time></header>
    ${o.context ? `<span class="cc-context">${esc(o.context)}</span>` : ''}
    ${o.title ? `<strong class="cc-title">${esc(o.title)}</strong>` : ''}
    <p class="cc-card-text">${esc(o.text)}</p>
    <div class="cc-card-meta"><span>${esc(topicLabel(o.topic))}</span><span>${esc(o.questionLabel)}</span></div>
    ${o.reasons.length ? `<ul class="cc-reasons">${o.reasons.map(r => `<li>${esc(r.label)}</li>`).join('')}</ul>` : ''}
    <footer>
      ${o.email ? `<a class="cc-mail" href="mailto:${esc(o.email)}">${esc(o.email)}</a>` : '<span class="cc-muted">연락처 없음</span>'}
      <div class="cc-card-actions" role="group" aria-label="인터뷰 상태 바꾸기">
        ${['need', 'none', 'done'].map(k => `<button type="button" data-set-interview="${k}" data-id="${esc(o.id)}" aria-pressed="${o.interview === k}">${INTERVIEW[k].label}</button>`).join('')}
      </div>
    </footer>
  </article>`;
}

function interviewsView() {
  const ops = state.opinions.filter(o => !o.filler);
  const lanes = [
    {
      key: 'candidate',
      title: '결정 대기',
      note: '고충 문항이거나, 직접 겪은 일과 감정이 실린 표현처럼 이야기를 더 들어 볼 신호가 있는 의견입니다.',
    },
    {key: 'need', title: '인터뷰 예정', note: '직접 만나 이야기를 듣기로 한 의견입니다.'},
    {
      key: 'done',
      title: '인터뷰 완료',
      note: '비고에 들은 내용을 남겨 두면 정리할 때 함께 복사됩니다.',
    },
  ];
  return `<p class="cc-lede">신호는 보조 자료입니다. 후보가 아닌 의견도 주제별 의견 표의 인터뷰 칸에서 바로 올릴 수 있습니다.</p>
  <div class="cc-lanes">${lanes
    .map(l => {
      const items = ops.filter(o => o.interview === l.key);
      return `<section class="cc-lane" aria-labelledby="lane-${l.key}">
    <header><h2 id="lane-${l.key}"><i class="cc-dot cc-dot--${l.key}" aria-hidden="true"></i>${l.title} <span>${items.length}</span></h2><p>${l.note}</p></header>
    ${items.length ? items.map(interviewCard).join('') : '<p class="cc-lane-empty">비어 있습니다.</p>'}
  </section>`;
    })
    .join('')}</div>`;
}

/* ---------- 저장 ---------- */

async function saveReview(id, patch) {
  const opinion = state.opinions.find(o => o.id === id);
  if (!opinion) return;
  const previous = state.reviews[id];
  const next = {
    topic:
      patch.topic !== undefined
        ? patch.topic === opinion.suggestedTopic
          ? null
          : patch.topic
        : (previous?.topic ?? null),
    interview: patch.interview !== undefined ? patch.interview : (previous?.interview ?? null),
    note: patch.note !== undefined ? patch.note : (previous?.note ?? ''),
  };
  state.reviews[id] = next;
  const quiet = Object.keys(patch).length === 1 && patch.note !== undefined;
  if (quiet) opinion.note = next.note;
  else rebuild();
  try {
    const response = await fetch('/api/council/review', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({opinionId: id, ...next}),
    });
    if (!response.ok) throw new Error();
    toast('저장했습니다.');
  } catch {
    if (previous) state.reviews[id] = previous;
    else delete state.reviews[id];
    rebuild();
    toast('저장하지 못했습니다. 다시 시도해 주세요.');
  }
}

/* ---------- 새 응답 알림 ---------- */

const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () =>
  matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const keyBytes = key => {
  const s = (key + '='.repeat((4 - (key.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
};

async function currentSubscription() {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration('/work/council');
  return registration ? registration.pushManager.getSubscription() : null;
}

async function renderNotify() {
  const body = $('#notify-body');
  const subscription = await currentSubscription().catch(() => null);
  const devices = state.push?.devices ?? 0;
  const prepared = Boolean(state.push?.prepared);
  let action;
  if (!state.push?.publicKey)
    action =
      '<p class="cc-callout">먼저 1단계에서 연결 스크립트를 만들면 이 버튼을 쓸 수 있습니다.</p><button type="button" class="cc-button" disabled>이 기기에서 알림 받기</button>';
  else if (isIOS() && !standalone())
    action =
      '<p class="cc-callout">아이폰과 아이패드는 이 페이지를 홈 화면에 추가한 뒤, 홈 화면 아이콘으로 열어야 알림을 받을 수 있습니다. Safari 아래쪽의 공유 버튼에서 "홈 화면에 추가"를 누르세요.</p>';
  else if (!pushSupported())
    action =
      '<p class="cc-callout">이 브라우저는 웹 알림을 지원하지 않습니다. 크롬, 엣지, 사파리 최신 버전에서 열어 주세요.</p>';
  else if (Notification.permission === 'denied')
    action =
      '<p class="cc-callout">이 브라우저에서 알림이 막혀 있습니다. 주소창 왼쪽의 사이트 설정에서 알림을 허용으로 바꾼 뒤 다시 열어 주세요.</p>';
  else
    action = subscription
      ? '<p class="cc-ok"><i class="cc-dot cc-dot--done" aria-hidden="true"></i>이 기기는 알림을 받고 있습니다.</p><button type="button" class="cc-button cc-button--quiet" data-action="unsubscribe">이 기기 알림 끄기</button>'
      : '<button type="button" class="cc-button" data-action="subscribe">이 기기에서 알림 받기</button>';
  const script = state.script
    ? `<label class="cc-script-label" for="notify-script">연결 스크립트</label>
       <textarea id="notify-script" class="cc-script" readonly rows="6" spellcheck="false">${esc(state.script)}</textarea>
       <div class="cc-script-actions"><button type="button" class="cc-button" data-action="copy-script">스크립트 복사</button></div>
       <ol class="cc-steps">
         <li><strong>설문 응답 시트 열기</strong><span>${state.sheetUrl ? `<a href="${esc(state.sheetUrl)}" target="_blank" rel="noopener">구글 시트</a>를 열고` : '구글 시트를 열고'} 위쪽 메뉴의 확장 프로그램, Apps Script를 누릅니다.</span></li>
         <li><strong>붙여 넣고 저장</strong><span>원래 있던 글을 모두 지우고 복사한 스크립트를 붙여 넣은 뒤 저장(디스크 아이콘)을 누릅니다.</span></li>
         <li><strong>setup 실행</strong><span>위쪽 함수 목록에서 setup을 고르고 실행을 누릅니다. 권한 확인 창이 뜨면 본인 계정을 고르고 허용합니다. "확인되지 않은 앱" 경고가 나오면 고급, 이동을 누르면 됩니다.</span></li>
       </ol>
       <p class="cc-muted">이 스크립트는 이 창을 닫으면 다시 볼 수 없습니다. 잃어버리면 새로 만들면 되고, 그때는 시트에도 새 스크립트를 다시 붙여야 합니다.</p>`
    : `<p>${prepared ? '시트와 이미 연결해 두었습니다. 스크립트를 잃어버렸거나 시트를 바꿨을 때만 새로 만드세요. 새로 만들면 예전 스크립트는 더 이상 동작하지 않습니다.' : '버튼을 누르면 이 사이트 전용 연결 스크립트가 만들어집니다. 그 스크립트를 구글 시트에 한 번 붙여 넣으면 끝입니다.'}</p>
       <button type="button" class="cc-button${prepared ? ' cc-button--quiet' : ''}" data-action="prepare">${prepared ? '연결 스크립트 새로 만들기' : '연결 스크립트 만들기'}</button>`;
  body.innerHTML = `
    <p>새 응답이 들어오면 휴대폰이나 컴퓨터에 알림이 옵니다. 사이트가 시트를 계속 들여다보는 방식이 아니라, 응답이 들어온 그 순간 시트 쪽에서 사이트를 한 번 불러 주는 방식이라 낭비가 없습니다. 알림에는 응답 내용 없이 "새 응답이 들어왔습니다"와 전체 건수만 나옵니다.</p>
    <section class="cc-notify-step" aria-labelledby="notify-step-sheet">
      <h3 id="notify-step-sheet">1. 구글 시트와 연결 (한 번만)</h3>
      ${script}
    </section>
    <section class="cc-notify-step" aria-labelledby="notify-step-device">
      <h3 id="notify-step-device">2. 기기마다 알림 켜기</h3>
      <p>알림을 받을 기기에서 이 창을 열고 버튼을 누릅니다. 휴대폰은 홈 화면에 추가한 아이콘으로 열어 주세요.</p>
      ${action}
      <p class="cc-muted">지금 알림을 받는 기기: ${devices}대</p>
    </section>`;
}

async function prepare() {
  if (state.push?.prepared && !confirmPrepare()) return;
  try {
    const response = await fetch('/api/council/prepare', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'},
      body: '{}',
    });
    if (!response.ok) throw new Error();
    const data = await response.json();
    state.script = data.script;
    state.push = {...(state.push || {devices: 0}), ...data.push};
    toast('연결 스크립트를 만들었습니다.');
  } catch {
    toast('스크립트를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  }
  await renderNotify();
  $('#notify-script')?.focus();
}

// 다시 만들면 시트에 붙인 예전 스크립트가 끊기므로 버튼을 한 번 더 누르게 합니다.
let prepareArmed = 0;
function confirmPrepare() {
  if (Date.now() - prepareArmed < 6000) return true;
  prepareArmed = Date.now();
  toast('한 번 더 누르면 새로 만듭니다. 예전 스크립트는 끊깁니다.');
  return false;
}

async function copyScript() {
  const area = $('#notify-script');
  if (!area) return;
  try {
    await navigator.clipboard.writeText(area.value);
  } catch {
    area.select();
    document.execCommand('copy');
  }
  toast('스크립트를 복사했습니다.');
}

async function subscribe() {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      toast('알림이 허용되지 않았습니다.');
      return renderNotify();
    }
    const registration = await navigator.serviceWorker.register('/council-sw.js', {
      scope: '/work/council',
    });
    await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(state.push.publicKey),
    });
    const label = `${isIOS() ? 'iOS' : /Android/.test(navigator.userAgent) ? 'Android' : '컴퓨터'} ${new Date().toISOString().slice(0, 10)}`;
    const response = await fetch('/api/council/push', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({subscription: subscription.toJSON(), label}),
    });
    if (!response.ok) throw new Error();
    state.push.devices += 1;
    toast('이 기기에서 알림을 받습니다.');
  } catch {
    toast('알림을 켜지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  }
  renderNotify();
}

async function unsubscribe() {
  const subscription = await currentSubscription();
  if (subscription) {
    await fetch('/api/council/push', {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({endpoint: subscription.endpoint}),
    }).catch(() => null);
    await subscription.unsubscribe();
    state.push.devices = Math.max(0, state.push.devices - 1);
  }
  toast('이 기기 알림을 껐습니다.');
  renderNotify();
}

/* ---------- 이벤트 ---------- */

// 비밀값이 든 스크립트는 창을 닫으면 메모리에서도 지웁니다.
$('#notify')?.addEventListener('close', () => {
  state.script = null;
});

const tip = Object.assign(document.createElement('div'), {className: 'cc-tip', hidden: true});
tip.setAttribute('role', 'tooltip');
document.body.append(tip);
function showTip(target) {
  tip.textContent = target.dataset.tip;
  tip.hidden = false;
  const box = target.getBoundingClientRect(),
    own = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(innerWidth - own.width - 8, box.left + box.width / 2 - own.width / 2))}px`;
  tip.style.top = `${Math.max(8, box.top - own.height - 8)}px`;
}
document.addEventListener('pointerover', e => {
  const t = e.target.closest('[data-tip]');
  if (t) showTip(t);
});
document.addEventListener('pointerout', e => {
  if (e.target.closest('[data-tip]')) tip.hidden = true;
});
document.addEventListener('focusin', e => {
  const t = e.target.closest('[data-tip]');
  if (t) showTip(t);
  else tip.hidden = true;
});

view.addEventListener('pointerover', e => {
  const topic = e.target.closest('[data-hover-topic]')?.dataset.hoverTopic || null;
  if (topic === state.hoverTopic) return;
  state.hoverTopic = topic;
  const cloud = $('#cloud');
  if (cloud) cloud.dataset.focus = topic || '';
  for (const word of view.querySelectorAll('.cc-word'))
    word.classList.toggle('is-dim', Boolean(topic) && word.dataset.topic !== topic);
});

document.addEventListener('click', async e => {
  const el = e.target.closest('button, a');
  if (!el) return;
  if (el.dataset.topicLink) {
    state.filter = {...state.filter, topic: el.dataset.topicLink, word: ''};
    return;
  }
  if (el.classList.contains('cc-word')) {
    state.filter = {...state.filter, topic: 'all', word: el.dataset.word};
    location.hash = 'opinions';
    return;
  }
  if (el.dataset.filterTopic) {
    state.filter.topic = el.dataset.filterTopic;
    render();
    return;
  }
  if (el.dataset.setInterview) {
    saveReview(el.dataset.id, {interview: el.dataset.setInterview});
    return;
  }
  if (el.dataset.copyTopic) {
    const items = filtered().filter(o => o.topic === el.dataset.copyTopic && !o.filler);
    await navigator.clipboard.writeText(markdownTable(items)).then(
      () => toast('마크다운 표를 복사했습니다. 노션에 붙여 넣으세요.'),
      () => toast('복사하지 못했습니다.'),
    );
    return;
  }
  const action = el.dataset.action;
  if (action === 'reload') load();
  if (action === 'clear-word') {
    state.filter.word = '';
    render();
  }
  if (action === 'notify' || action === 'open-notify') {
    await renderNotify();
    $('#notify').showModal();
  }
  if (action === 'close-notify') $('#notify').close();
  if (action === 'prepare') await prepare();
  if (action === 'copy-script') await copyScript();
  if (action === 'subscribe') subscribe();
  if (action === 'unsubscribe') unsubscribe();
});

view.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.review === 'topic') saveReview(el.dataset.id, {topic: el.value});
  if (el.dataset.review === 'interview') saveReview(el.dataset.id, {interview: el.value});
  if (el.dataset.review === 'note') saveReview(el.dataset.id, {note: el.value});
  if (el.dataset.filter === 'department' || el.dataset.filter === 'question') {
    state.filter[el.dataset.filter] = el.value;
    render();
  }
  if (el.dataset.filter === 'memos') {
    state.filter.memos = el.checked;
    render();
  }
});
view.addEventListener('input', e => {
  if (e.target.dataset.filter !== 'search') return;
  state.filter.search = e.target.value;
  clearTimeout(view.searchTimer);
  view.searchTimer = setTimeout(refreshOpinions, 220);
});

// Redraws the opinions under the filters but leaves the search box itself in place. Replacing the
// box while a Korean syllable is still being composed breaks it apart into loose jamo.
function refreshOpinions() {
  const live = view.querySelector('.cc-filters');
  if (currentTab() !== 'opinions' || !live) {
    render();
    return;
  }
  const next = document.createElement('div');
  next.innerHTML = opinionsView();
  const fresh = next.querySelector('.cc-filters');
  live.querySelector('.cc-chips')?.replaceWith(fresh.querySelector('.cc-chips'));
  fresh.remove();
  while (live.nextSibling) live.nextSibling.remove();
  view.append(...next.childNodes);
}

window.addEventListener('hashchange', () => {
  render();
  window.scrollTo({top: 0});
});
new ResizeObserver(() => {
  if (currentTab() === 'overview') layoutCloud();
}).observe(view);
load();
