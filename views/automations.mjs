// 자동화 관리 화면. 서버가 기록을 읽어 완성된 HTML로 보냅니다 (server/work/automations.mjs).
import {workSidebar, workTopbar, WORK_SHELL_ASSETS} from './work-shell.mjs';
import {workSiteBar} from './pages.mjs';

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
const scheduleText = ({day, hour, minute}) =>
  `매주 ${WEEKDAYS[day]}요일 ${pad(hour)}:${pad(minute)}`;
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

// 이번 회차 상태: 기록이 있으면 그 결과, 없으면 기다리는 중인지 놓쳤는지.
function dueLine(job, now) {
  if (job.due === 'recorded') return '';
  if (job.due === 'missing')
    return `<p class="au-alert" role="status"><strong>기록 없음</strong> ${escape(dateText(job.previous))} 예약 회차의 실행 기록이 없습니다. 작업이 돌지 않았거나, 기록 단계까지 가지 못했을 수 있어요.</p>`;
  return `<p class="au-wait">${escape(dateText(job.previous))} 회차를 실행 중이거나 기록을 기다리는 중입니다 (${escape(agoText(job.previous, now))} 시작 예정).</p>`;
}

function overview(board, now) {
  const tile = job => {
    const latest = job.latest;
    const state =
      job.due === 'missing'
        ? '<span class="au-badge" data-status="missing">기록 없음</span>'
        : latest
          ? badge(latest.status)
          : '<span class="au-badge" data-status="none">기록 전</span>';
    return `<a class="au-tile" href="#${job.id}">
  <span class="au-tile-name">${escape(job.name)}</span>
  <span class="au-tile-state">${state}${latest ? `<span>${escape(agoText(latest.startedAt, now))}</span>` : ''}</span>
  <span class="au-tile-title">${latest?.title ? escape(latest.title) : '&nbsp;'}</span>
  <span class="au-tile-next">다음 실행 ${escape(dateText(job.next))} (${escape(untilText(job.next, now))})</span>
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

function jobSection(job, board, now) {
  const before = job.after ? board.find(other => other.id === job.after) : null;
  const output = job.outputHref
    ? `<a href="${escape(job.outputHref)}">${escape(job.output)}</a>`
    : escape(job.output);
  const runs = job.runs.length
    ? `<ol class="au-runs">${job.runs.map(runEntry).join('')}</ol>`
    : '<p class="au-empty">아직 남은 실행 기록이 없습니다. 작업이 기록 단계까지 마치면 여기에 쌓입니다.</p>';
  return `<section class="au-job" id="${job.id}" aria-labelledby="${job.id}-title">
  <header class="au-job-head">
    <div>
      <h2 id="${job.id}-title">${escape(job.name)}</h2>
      <p>${escape(job.description)}</p>
    </div>
    <dl class="au-job-meta">
      <div><dt>일정</dt><dd>${escape(scheduleText(job.schedule))}</dd></div>
      <div><dt>실행 위치</dt><dd>${escape(job.runsOn)}</dd></div>
      <div><dt>결과물</dt><dd>${output}</dd></div>
      ${before ? `<div><dt>앞 작업</dt><dd><a href="#${before.id}">${escape(before.name)}</a></dd></div>` : ''}
    </dl>
  </header>
  ${dueLine(job, now)}
  <div class="au-job-body">
    <div class="au-flow">
      <h3>진행 단계</h3>
      <ol class="au-steps">${job.steps.map(([name, detail]) => `<li><b>${escape(name)}</b><span>${escape(detail)}</span></li>`).join('')}</ol>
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
    ? '<p class="au-alert" role="status"><strong>기록을 불러오지 못했습니다</strong> 잠시 뒤 새로고침해 주세요. 일정과 단계 설명은 그대로 볼 수 있습니다.</p>'
    : '';
  const footer =
    '<div class="ws-foot-mascot"><img src="/mascot/automation-hub.webp" alt="" width="44" height="44"><p>각 작업이 끝나면서 남긴 기록입니다.</p></div>';
  return `<!doctype html>
<html lang="ko" data-theme="light">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="light dark">
<title>자동화 관리 | Selectstar</title><link rel="icon" href="/mascot/face-icon.png">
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
      <p>Claude 예약 작업으로 돌아가는 Selectstar 업무입니다. 회차마다 결과와 단계별 진행을 남깁니다.</p>
    </div>
    <div class="ws-heading-meta"><span>${escape(dateText(now))} 기준</span></div>
  </div>
  ${notice}
  ${overview(board, now)}
  ${board.map(job => jobSection(job, board, now)).join('')}
</main>
</div>
</div>
</body>
</html>`;
}
