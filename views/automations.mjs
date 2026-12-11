// 자동화 관리 화면. 서버가 기록을 읽어 완성된 HTML로 보냅니다 (server/work/automations.mjs).
import {workSidebar, workTopbar, WORK_SHELL_ASSETS} from './work-shell.mjs';
import {workSiteBar} from './pages.mjs';
import {scheduleText} from '../server/work/cron.mjs';

export const RUN_STATUS = {
  success: '완료',
  skipped: '할 일 없음',
  warning: '확인 필요',
  failed: '실패',
};
export const STEP_STATUS = {done: '완료', skipped: '건너뜀', failed: '실패', pending: '못 감'};

const escape = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
  );
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const kst = ms => new Date(ms + 9 * 3_600_000);
const pad = n => String(n).padStart(2, '0');
const clockText = ms => `${pad(kst(ms).getUTCHours())}:${pad(kst(ms).getUTCMinutes())}`;
export const dateText = ms => {
  const d = kst(ms);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${WEEKDAYS[d.getUTCDay()]}) ${clockText(ms)}`;
};
export const agoText = (ms, now) => {
  const minutes = Math.round((now - ms) / 60_000);
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  return `${Math.round(hours / 24)}일 전`;
};
const untilText = (ms, now) => {
  const hours = Math.round((ms - now) / 3_600_000);
  if (hours < 1) return '곧';
  if (hours < 24) return `${hours}시간 뒤`;
  return `${Math.round(hours / 24)}일 뒤`;
};
const durationText = run => {
  if (!run.finishedAt || run.finishedAt < run.startedAt) return '';
  const minutes = Math.max(1, Math.round((run.finishedAt - run.startedAt) / 60_000));
  return minutes < 60
    ? `${minutes}분 걸림`
    : `${Math.floor(minutes / 60)}시간 ${minutes % 60}분 걸림`;
};
const badge = status =>
  `<span class="au-badge" data-status="${status}">${escape(RUN_STATUS[status] || status)}</span>`;
const external = (href, label) =>
  `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(label)}<span aria-hidden="true">↗</span><span class="sr-only">새 창에서 열림</span></a>`;

// 이번 회차 상태: 결과 기록이 있으면 아무것도 덧붙이지 않습니다.
function dueLine(job, now) {
  if (job.due === 'missing')
    return `<p class="au-alert" role="status"><strong>실행 안 됨</strong> ${escape(dateText(job.previous))} 예약 회차가 실행된 흔적이 없습니다. 예약 작업이 꺼졌거나 실행이 실패했을 수 있어요.</p>`;
  if (job.due === 'fired')
    return `<p class="au-wait">${escape(dateText(job.lastFiredAt))}에 실행됐습니다. 결과 요약은 아직 없어요. 이 작업은 결과를 남기는 단계가 없거나, 동기화가 결과를 읽지 못했습니다.</p>`;
  if (job.due === 'waiting')
    return `<p class="au-wait">${escape(dateText(job.previous))} 회차는 다음 동기화 때 확인합니다 (${escape(agoText(job.previous, now))} 예약).</p>`;
  if (job.due === 'off') return '<p class="au-wait">지금은 꺼져 있는 예약 작업입니다.</p>';
  return '';
}
const STATE = {
  missing: ['missing', '실행 안 됨'],
  fired: ['fired', '실행됨'],
  off: ['none', '꺼짐'],
};

function overview(board, now) {
  const tile = job => {
    const latest = job.latest;
    const [kind, label] = STATE[job.due] || [];
    const state = kind
      ? `<span class="au-badge" data-status="${kind}">${label}</span>`
      : latest
        ? badge(latest.status)
        : '<span class="au-badge" data-status="none">기록 전</span>';
    return `<a class="au-tile" href="#${job.id}">
  <span class="au-tile-name">${escape(job.name)}</span>
  <span class="au-tile-state">${state}${latest ? `<span>${escape(agoText(latest.startedAt, now))}</span>` : ''}</span>
  <span class="au-tile-title">${latest?.title ? escape(latest.title) : '&nbsp;'}</span>
  <span class="au-tile-next">${job.next ? `다음 실행 ${escape(dateText(job.next))} (${escape(untilText(job.next, now))})` : job.enabled ? '다음 실행 시각을 알 수 없음' : '꺼져 있음'}</span>
</a>`;
  };
  return `<section class="au-overview" aria-label="한눈에 보기">${board.map(tile).join('')}</section>`;
}

function runEntry(run, index) {
  const facts = run.facts.length
    ? `<dl class="au-facts">${run.facts.map(f => `<div><dt>${escape(f.label)}</dt><dd>${escape(f.value)}</dd></div>`).join('')}</dl>`
    : '';
  const steps = run.steps.length
    ? `<ol class="au-run-steps">${run.steps.map(s => `<li data-status="${s.status}"><span class="au-step-mark">${escape(STEP_STATUS[s.status])}</span><span><b>${escape(s.name)}</b>${s.note ? ` <span class="au-note">${escape(s.note)}</span>` : ''}</span></li>`).join('')}</ol>`
    : '';
  const links = [
    ...run.links.map(l => external(l.url, l.label)),
    ...(run.sessionUrl ? [external(run.sessionUrl, '실행 세션')] : []),
  ];
  const meta = [dateText(run.startedAt), durationText(run)].filter(Boolean).map(escape).join(', ');
  return `<li class="au-run">
  <details${index === 0 ? ' open' : ''}>
    <summary><span class="au-run-head">${badge(run.status)}<span class="au-run-title">${escape(run.title || dateText(run.startedAt))}</span></span><span class="au-run-meta">${meta}</span></summary>
    <div class="au-run-body">
      ${run.summary ? `<p class="au-summary">${escape(run.summary)}</p>` : ''}
      ${facts}${steps}
      ${links.length ? `<p class="au-links">${links.join('')}</p>` : ''}
    </div>
  </details>
</li>`;
}

function jobSection(job, now) {
  const runs = job.runs.length
    ? `<ol class="au-runs">${job.runs.map(runEntry).join('')}</ol>`
    : '<p class="au-empty">아직 남은 실행 결과가 없습니다. 동기화가 실행 결과를 읽으면 여기에 쌓입니다.</p>';
  const steps = job.steps.length
    ? `<ol class="au-steps">${job.steps.map(s => `<li><b>${escape(s.name)}</b>${s.detail ? `<span>${escape(s.detail)}</span>` : ''}</li>`).join('')}</ol>`
    : '<p class="au-empty">단계 설명은 다음 동기화 때 프롬프트를 읽고 채웁니다.</p>';
  const meta = [
    ['일정', scheduleText(job.cron)],
    ['실행 위치', job.runsOn],
    ['결과물', job.output],
  ].filter(([, value]) => value);
  return `<section class="au-job${job.enabled ? '' : ' is-off'}" id="${job.id}" aria-labelledby="${job.id}-title">
  <header class="au-job-head">
    <div>
      <h2 id="${job.id}-title">${escape(job.name)}</h2>
      ${job.description ? `<p>${escape(job.description)}</p>` : ''}
    </div>
    <dl class="au-job-meta">${meta.map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
  </header>
  ${dueLine(job, now)}
  <div class="au-job-body">
    <div class="au-flow">
      <h3>진행 단계</h3>
      ${steps}
    </div>
    <div class="au-history">
      <h3>최근 실행</h3>
      ${runs}
    </div>
  </div>
</section>`;
}

export function automationsPage({access, board, now, unavailable = false}) {
  const notice = unavailable
    ? '<p class="au-alert" role="status"><strong>목록을 불러오지 못했습니다</strong> 잠시 뒤 새로고침해 주세요.</p>'
    : '';
  const synced = Math.max(0, ...board.map(job => job.syncedAt || 0));
  const empty =
    !board.length && !unavailable
      ? '<p class="au-empty">아직 동기화된 예약 작업이 없습니다. "자동화 목록 동기화" 예약 작업이 처음 돌면 여기에 채워집니다.</p>'
      : '';
  const footer =
    '<div class="ws-foot-mascot"><img src="/mascot/automation-hub.webp" alt="" width="44" height="44"><p>예약 작업 목록은 매일 자동으로 맞춥니다.</p></div>';
  return `<!doctype html>
<html lang="ko" data-theme="light">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="light dark">
<title>자동화 관리 | Selectstar</title><link rel="icon" href="/mascot/face-icon.png"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<script src="/theme.js"></script>
<link rel="preload" as="style" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"><link rel="preload" as="style" href="https://cdn.jsdelivr.net/gh/wanteddev/wanted-sans@v1.0.3/packages/wanted-sans/fonts/webfonts/variable/split/WantedSansVariable.min.css"><link rel="stylesheet" href="/typography.css">
${WORK_SHELL_ASSETS}
<link rel="stylesheet" href="/automations.css">
</head>
<body data-surface="automations" data-work-shell>
<a class="skip-link" href="#main">본문으로 건너뛰기</a>
${workSiteBar(access, '/work/automations')}
<div class="ws-app">
${workSidebar('automations', {footer})}
<div class="ws-main">
${workTopbar('automations')}
<main id="main" class="ws-content au-main">
  <div class="ws-heading">
    <div>
      <h1>자동화 관리</h1>
      <p>Claude 예약 작업이 잘 돌았는지, 어떤 단계로 진행되는지 봅니다. 예약을 추가하거나 고치면 다음 동기화 때 반영됩니다.</p>
    </div>
    <div class="ws-heading-meta"><span>${synced ? `마지막 동기화 ${escape(dateText(synced))}` : `${escape(dateText(now))} 기준`}</span></div>
  </div>
  ${notice}
  ${empty}
  ${board.length ? overview(board, now) : ''}
  ${board.map(job => jobSection(job, now)).join('')}
</main>
</div>
</div>
</body>
</html>`;
}
