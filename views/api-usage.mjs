// API 관리 화면. 서버가 주간 사용량(board)을 읽어 완성된 HTML로 보냅니다 (server/work/api-usage.mjs).
// 스크립트 없이 동작합니다. 기간은 ?view=week|month&at= 링크, 별명은 폼 전송, 막대의 자세한 값은 CSS 툴팁입니다.
// null은 "콘솔에서 확인하지 못함"이라 0으로 보이면 안 됩니다.
import {workSidebar, workTopbar, WORK_SHELL_ASSETS} from './work-shell.mjs';
import {workSiteBar} from './pages.mjs';

const PAGE = '/work/api-usage';
const FIRST_DAY = '2026-10-01';
const CHART_SIZE = 13;
// 색은 제공자를 따라갑니다. 순서를 바꾸면 api-usage.css의 색 검증도 다시 해야 합니다.
const PROVIDERS = [
  {key: 'claude', name: 'Claude'},
  {key: 'gemini', name: 'Gemini'},
  {key: 'openai', name: 'OpenAI'},
];
const nameOf = key => PROVIDERS.find(p => p.key === key)?.name || key;

const escape = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
  );

const known = value => typeof value === 'number' && Number.isFinite(value);
const none = (text = '확인 안 됨') => `<span class="ku-none">${text}</span>`;

const md = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const clip = week => ({
  start: week.start < FIRST_DAY ? FIRST_DAY : week.start,
  end: week.end,
});
const rangeText = week => `${md(clip(week).start)} ~ ${md(clip(week).end)}`;
const stamp = ms => {
  const d = new Date(ms + 9 * 3_600_000);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

const dollars = value =>
  value > 0 && value < 0.01
    ? '$0.01 미만'
    : `$${value.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
const costText = m =>
  known(m?.costUsd) ? `${dollars(m.costUsd)}${m.costPartial ? ' 이상' : ''}` : '확인 안 됨';
const cost = m => (known(m?.costUsd) ? costText(m) : none());
const compact = new Intl.NumberFormat('ko-KR', {notation: 'compact', maximumFractionDigits: 1});
const count = value =>
  known(value)
    ? `<span title="${value.toLocaleString('ko-KR')}">${compact.format(value)}</span>`
    : none();

// 금액을 다 아는 두 기간만 비교합니다. 진행 중인 기간은 비교하지 않습니다.
function change(current, previous, complete, before) {
  const usable = m => known(m?.costUsd) && !m.costPartial;
  if (!complete || !usable(current) || !usable(previous) || previous.costUsd === 0) return '';
  const rate = Math.round(((current.costUsd - previous.costUsd) / previous.costUsd) * 100);
  if (rate === 0) return `${before}와 비슷`;
  return `${before}보다 ${Math.abs(rate)}% ${rate > 0 ? '증가' : '감소'}`;
}

const WORDS = {
  week: {one: '주', total: '주간', before: '전주', prev: '이전 주', next: '다음 주'},
  month: {one: '달', total: '월간', before: '전월', prev: '이전 달', next: '다음 달'},
};
const title = (unit, p) => (unit === 'month' ? `${Number(p.start.slice(5, 7))}월` : rangeText(p));
const href = (unit, p) => `${PAGE}?view=${unit}&at=${encodeURIComponent(p.start)}`;

function syncLine(syncs) {
  const items = PROVIDERS.map(({key, name}) => {
    const sync = syncs.find(s => s.provider === key);
    // 아직 수집하지 않은 제공자는 through가 null입니다.
    const through = sync?.through ? `${md(sync.through)}까지 ` : '';
    // 한 번도 수집하지 않은 제공자는 '못 함'이 아니라 '수집 전'입니다.
    const [status, label] =
      sync?.status === 'unavailable' && sync.syncedAt
        ? ['unavailable', '수집 못 함']
        : !through
          ? ['none', '아직 수집 전']
          : {
              ready: ['ready', `${through}수집`],
              partial: ['partial', `${through}일부만 수집`],
            }[sync.status] || ['none', '상태 모름'];
    const note = sync?.note ? `<span class="ku-sync-note">${escape(sync.note)}</span>` : '';
    return `<li data-status="${status}"><b>${name}</b><span class="ku-state">${escape(label)}</span>${note}</li>`;
  });
  return `<ul class="ku-syncs" aria-label="제공자별 수집 상태">${items.join('')}</ul>`;
}

function periodHead(unit, periods, index) {
  const period = periods[index];
  const w = WORDS[unit];
  const step = (to, label, arrow) =>
    to
      ? `<a class="ku-step" href="${href(unit, to)}" aria-label="${label} ${title(unit, to)}">${arrow}</a>`
      : `<span class="ku-step" aria-hidden="true">${arrow}</span>`;
  const delta = change(period.total, periods[index - 1]?.total, period.complete, w.before);
  const notes = [
    period.complete ? '' : `아직 끝나지 않은 ${w.one}`,
    period.collected < period.days ? `${period.days}일 중 ${period.collected}일만 수집` : '',
    delta,
  ].filter(Boolean);
  const tab = (key, label) =>
    `<a href="${PAGE}?view=${key}"${key === unit ? ' aria-current="true"' : ''}>${label}</a>`;
  return `<section class="ku-week" aria-labelledby="ku-week-title">
  <nav class="ku-unit" aria-label="보는 단위">${tab('week', '주별')}${tab('month', '월별')}</nav>
  <div class="ku-week-pick">
    ${step(periods[index - 1], w.prev, '‹')}
    <h2 id="ku-week-title">${title(unit, period)}</h2>
    ${step(periods[index + 1], w.next, '›')}
  </div>
  <p class="ku-total">${
    known(period.total?.costUsd)
      ? `${dollars(period.total.costUsd)}${period.total.costPartial ? ' <small>이상</small>' : ''}`
      : '금액 확인 안 됨'
  }</p>
  <p class="ku-total-note">${notes.join(', ')}</p>
</section>`;
}

// 세로축 눈금: 1, 2, 2.5, 5 곱하기 10의 거듭제곱 중 최댓값을 덮는 가장 작은 값.
function ceiling(max) {
  const base = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map(step => step * base).find(value => value >= max);
}

function chart(unit, weeks, selected) {
  const w = WORDS[unit];
  const stack = week => PROVIDERS.reduce((sum, p) => sum + (week.totals?.[p.key]?.costUsd || 0), 0);
  const max = Math.max(0, ...weeks.map(stack));
  if (!max)
    return `<p class="ku-empty">금액을 확인한 ${w.one}이 없어 그래프를 그리지 않았습니다.</p>`;
  const top = ceiling(max);
  const tick = value => `$${value.toLocaleString('en-US', {maximumFractionDigits: 2})}`;
  const columns = weeks.map((week, i) => {
    const current = week.start === selected;
    const missing = PROVIDERS.filter(p => !known(week.totals?.[p.key]?.costUsd));
    const unsure = missing.length > 0 || week.total?.costPartial;
    const segments = PROVIDERS.map(({key}) => {
      const value = week.totals?.[key]?.costUsd;
      return value > 0
        ? `<span class="ku-seg" data-p="${key}" style="height:${((value / top) * 100).toFixed(2)}%"></span>`
        : '';
    }).join('');
    const rows = PROVIDERS.map(
      p =>
        `<span class="ku-tip-row"><i data-p="${p.key}"></i>${p.name}<b>${costText(week.totals?.[p.key])}</b></span>`,
    ).join('');
    const spoken = `${title(unit, week)}${week.complete ? '' : ' 진행 중'}, 합계 ${costText(week.total)}, ${PROVIDERS.map(p => `${p.name} ${costText(week.totals?.[p.key])}`).join(', ')}`;
    const side = i < 2 ? ' is-first' : i >= weeks.length - 2 ? ' is-last' : '';
    return `<li class="ku-col${side}${week.complete ? '' : ' is-open'}">
    <a href="${href(unit, week)}"${current ? ' aria-current="true"' : ''} aria-label="${escape(spoken)}">
      <span class="ku-bar">${segments}${unsure ? `<span class="ku-unsure" style="bottom:${((stack(week) / top) * 100).toFixed(2)}%">?</span>` : ''}</span>
      <span class="ku-x">${unit === 'month' ? title(unit, week) : md(clip(week).start)}</span>
      <span class="ku-tip" aria-hidden="true"><strong>${title(unit, week)}${week.complete ? '' : ' 진행 중'}</strong>${rows}</span>
    </a>
  </li>`;
  });
  const flags = [
    weeks.some(w => !w.complete) ? `빗금은 진행 중인 ${w.one}입니다.` : '',
    weeks.some(w => w.total?.costPartial || PROVIDERS.some(p => !known(w.totals?.[p.key]?.costUsd)))
      ? `?가 붙은 ${w.one}은 금액을 확인하지 못한 항목이 있어 실제보다 낮게 보입니다.`
      : '',
  ].filter(Boolean);
  return `<div class="ku-plot">
  <div class="ku-y" aria-hidden="true"><span>${tick(top)}</span><span>${tick(top / 2)}</span><span>$0</span></div>
  <ol class="ku-cols">${columns.join('')}</ol>
</div>
<ul class="ku-legend">${PROVIDERS.map(p => `<li><i data-p="${p.key}"></i>${p.name}</li>`).join('')}</ul>
${flags.length ? `<p class="ku-foot">${flags.join(' ')}</p>` : ''}`;
}

const table = (caption, heads, rows, className = '') =>
  `<table class="ku-table ${className}"><caption class="sr-only">${caption}</caption>
  <thead><tr>${heads.map(head => `<th scope="col">${head}</th>`).join('')}</tr></thead>
  <tbody>${rows.join('')}</tbody></table>`;
// 좁은 화면에서는 data-label이 열 이름을 대신합니다.
const row = (title, cells) =>
  `<tr><th scope="row">${title}</th>${cells.map(([label, value]) => `<td data-label="${label}">${value}</td>`).join('')}</tr>`;
// 금액이 먼저이고, 요청과 토큰은 있으면 흐리게 곁들입니다.
const usageCells = m => [
  ['금액', cost(m)],
  ['요청', count(m?.requests)],
  ['입력 토큰', count(m?.inputTokens)],
  ['출력 토큰', count(m?.outputTokens)],
];
const USAGE_HEADS = ['금액', '요청', '입력 토큰', '출력 토큰'];

const dot = key => `<i class="ku-dot" data-p="${escape(key)}"></i>`;

// 수집이 아직 닿지 않은 기간은 "확인 안 됨"이 아니라 "수집 전"입니다.
const notYet = (syncs, provider, period) => {
  const through = syncs.find(s => s.provider === provider)?.through;
  return !through || through < clip(period).start;
};

function providerTable(period, syncs) {
  const rows = PROVIDERS.map(({key, name}) => {
    const m = period.totals?.[key];
    const empty =
      !m || [m.costUsd, m.requests, m.inputTokens, m.outputTokens].every(v => !known(v));
    const cells =
      empty && notYet(syncs, key, period)
        ? USAGE_HEADS.map(label => [label, none('수집 전')])
        : usageCells(m);
    return row(`${dot(key)}${name}`, cells);
  });
  return table('선택한 기간의 제공자별 사용량', ['제공자', ...USAGE_HEADS], rows, 'is-money');
}

// 키 이름은 끝 4자리입니다. 별명이 있으면 그 아래에 보입니다.
function keyName(key, context) {
  const note = key.alias || key.label;
  return `${dot(key.provider)}<span class="ku-key"><b>${escape(key.last4 || '????')}</b><span>${note ? `${escape(note)}, ` : ''}${escape(nameOf(key.provider))}</span>
  <details class="ku-edit"><summary>별명</summary>
    <form method="post" action="${PAGE}/key">
      <input type="hidden" name="provider" value="${escape(key.provider)}"><input type="hidden" name="id" value="${escape(key.id)}">
      <input type="hidden" name="view" value="${context.unit}"><input type="hidden" name="at" value="${context.at}">
      <label>별명 <input type="text" name="alias" maxlength="40" value="${escape(key.alias || '')}"></label>
      <label><input type="checkbox" name="ours" value="1"${key.ours ? ' checked' : ''}> 우리 팀 키</label>
      <button type="submit">저장</button>
    </form>
  </details></span>`;
}

function keyTable(keys, {unit, at, period, previous, caption}) {
  const w = WORDS[unit];
  const rows = keys.map(key => {
    const m = key.periods?.[period.start];
    const name = keyName(key, {unit, at});
    const blank =
      !m || [m.costUsd, m.requests, m.inputTokens, m.outputTokens].every(v => !known(v));
    if (blank)
      return `<tr><th scope="row">${name}</th><td class="ku-blank" colspan="5">${m ? '이 기간의 값을 콘솔에서 확인하지 못했습니다' : '이 기간의 기록이 없습니다'}</td></tr>`;
    const delta = change(m, previous && key.periods?.[previous.start], period.complete, w.before);
    const [money, ...rest] = usageCells(m);
    return row(name, [
      money,
      [
        `${w.before} 대비`,
        delta
          ? delta.replace(`${w.before}보다 `, '').replace(`${w.before}와 `, '')
          : none('비교 불가'),
      ],
      ...rest,
    ]);
  });
  return table(
    caption,
    ['키', '금액', `${w.before} 대비`, '요청', '입력 토큰', '출력 토큰'],
    rows,
    'is-keys',
  );
}

function unattributedSection(items, period) {
  const rows = items
    .filter(item => item.periods?.[period.start])
    .map(item =>
      row(
        `${dot(item.provider)}${escape(nameOf(item.provider))}`,
        usageCells(item.periods[period.start]),
      ),
    );
  if (!rows.length) return '';
  return `<section class="ku-section" aria-labelledby="ku-rest-title">
  <h2 id="ku-rest-title">키별로 나뉘지 않은 사용량</h2>
  <p class="ku-sub">콘솔에서 어느 키인지 알 수 없는 사용량입니다. 팀의 것인지 확인할 수 없어 위 합계에 넣지 않았습니다.</p>
  ${table('키별로 나뉘지 않은 사용량', ['제공자', ...USAGE_HEADS], rows, 'is-money')}
</section>`;
}

function periodTable(unit, periods) {
  const w = WORDS[unit];
  const rows = [...periods]
    .reverse()
    .map(p =>
      row(`<a href="${href(unit, p)}">${title(unit, p)}</a>${p.complete ? '' : ' 진행 중'}`, [
        ...PROVIDERS.map(provider => [provider.name, cost(p.totals?.[provider.key])]),
        ['합계', cost(p.total)],
      ]),
    );
  return `<details class="ku-all">
  <summary>${w.total} 금액을 표로 보기</summary>
  ${table(`${w.total} 제공자별 금액`, [w.one, ...PROVIDERS.map(p => p.name), '합계'], rows)}
</details>`;
}

function content(board) {
  const {
    unit = 'week',
    periods = [],
    keys = [],
    unknown = [],
    unattributed = [],
    syncs = [],
  } = board || {};
  const index = periods.findIndex(p => p.start === board?.selected);
  if (index < 0)
    return `${syncLine(syncs)}<p class="ku-empty">아직 수집한 사용량이 없습니다. 첫 수집이 끝나면 사용량이 여기에 나옵니다.</p>`;
  const period = periods[index];
  const context = {unit, at: period.start, period, previous: periods[index - 1]};
  const unsorted = unknown.reduce((sum, k) => sum + (k.periods[period.start]?.costUsd || 0), 0);
  return `${syncLine(syncs)}
  <div class="ku-lead">
    ${periodHead(unit, periods, index)}
    <section class="ku-trend" aria-labelledby="ku-trend-title">
      <h2 id="ku-trend-title">${WORDS[unit].total} 금액 (USD)</h2>
      ${chart(unit, periods.slice(Math.max(0, Math.min(index - 6, periods.length - CHART_SIZE))).slice(0, CHART_SIZE), period.start)}
      ${periodTable(unit, periods)}
    </section>
  </div>
  <section class="ku-section" aria-labelledby="ku-key-title">
    <h2 id="ku-key-title">키별</h2>
    <p class="ku-sub">금액이 큰 순서입니다. 표에는 활성 키만 있어 합계와 다를 수 있습니다.</p>
    ${keys.length ? keyTable(keys, {...context, caption: '선택한 기간의 키별 사용량'}) : '<p class="ku-empty">AI연구1팀의 활성 키가 아직 없습니다.</p>'}
  </section>
  ${
    unknown.length
      ? `<section class="ku-section" aria-labelledby="ku-unknown-title">
    <h2 id="ku-unknown-title">팀을 확인 못 한 키 ${dollars(unsorted)}</h2>
    <p class="ku-sub">위 합계에 넣지 않았습니다. 우리 키라면 "별명"을 열어 "우리 팀 키"를 켜고 저장하세요.</p>
    ${keyTable(unknown, {...context, caption: '팀을 확인하지 못한 키'})}
  </section>`
      : ''
  }
  <section class="ku-section" aria-labelledby="ku-provider-title">
    <h2 id="ku-provider-title">제공자별</h2>
    ${providerTable(period, syncs)}
  </section>
  ${unattributedSection(unattributed, period)}`;
}

export function apiUsagePage({access, board, now, unavailable = false, saveFailed = false}) {
  const synced = Math.max(0, ...(board?.syncs || []).map(sync => sync.syncedAt || 0));
  const footer =
    '<div class="ws-foot-mascot"><img src="/mascot/api-usage.webp" alt="" width="44" height="44"><p>주는 월요일부터 일요일까지(UTC)입니다.</p></div>';
  return `<!doctype html>
<html lang="ko" data-theme="light">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="light dark">
<title>API 관리 | Selectstar</title><link rel="icon" href="/mascot/face-icon.png"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<script src="/theme.js"></script>
<link rel="preload" as="style" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"><link rel="preload" as="style" href="https://cdn.jsdelivr.net/gh/wanteddev/wanted-sans@v1.0.3/packages/wanted-sans/fonts/webfonts/variable/split/WantedSansVariable.min.css"><link rel="stylesheet" href="/typography.css">
${WORK_SHELL_ASSETS}
<link rel="stylesheet" href="/work/app/api-usage.css">
</head>
<body data-surface="api-usage" data-work-shell>
<a class="skip-link" href="#main">본문으로 건너뛰기</a>
${workSiteBar(access, PAGE)}
<div class="ws-app">
${workSidebar('api-usage', {footer})}
<div class="ws-main">
${workTopbar('api-usage')}
<main id="main" class="ws-content ku-main">
  <div class="ws-heading">
    <div>
      <h1>API 관리</h1>
      <p>AI연구1팀의 Claude, Gemini, OpenAI API 키를 주별, 월별로 얼마나 썼는지 봅니다.</p>
    </div>
    <div class="ws-heading-meta"><span>${synced ? `마지막 수집 ${stamp(synced)}` : `${stamp(now)} 기준`}</span></div>
  </div>
  ${saveFailed ? '<p class="ku-alert" role="status"><strong>저장하지 못했습니다</strong> 잠시 뒤 다시 저장해 주세요.</p>' : ''}
  ${
    unavailable
      ? '<p class="ku-alert" role="status"><strong>사용량을 불러오지 못했습니다</strong> 잠시 뒤 새로고침해 주세요.</p>'
      : content(board)
  }
</main>
</div>
</div>
</body>
</html>`;
}
