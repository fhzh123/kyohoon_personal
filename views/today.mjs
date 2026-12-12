import {shell, privateHeader, footer} from './pages.mjs';

// Today: one day on one screen. today.js fills every list from /api/today; until then each list
// shows a skeleton line so the page keeps its shape while it loads.
const icon = d =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const PLUS = 'M12 5v14M5 12h14';
const CLOSE = 'M18 6 6 18M6 6l12 12';
const LEFT = 'm15 18-6-6 6-6';
const RIGHT = 'm9 18 6-6-6-6';
const skeleton = n =>
  Array.from({length: n}, () => '<li class="td-skel" aria-hidden="true"><span></span></li>').join(
    '',
  );

const section = ({
  id,
  title,
  action = '',
  body,
  extra = '',
}) => `<section class="td-section td-${id}" aria-labelledby="td-${id}-title" data-td-section="${id}">
  <div class="td-section-head"><h2 id="td-${id}-title">${title}</h2>${action}</div>${body}${extra}</section>`;

const editButton = (what, label) =>
  `<button type="button" class="td-text-btn" data-td-edit="${what}">${label}</button>`;

export function todayPage(access) {
  return shell(
    'Today',
    `
<link rel="stylesheet" href="/calendar/calendar.css">
<link rel="stylesheet" href="/today/today.css">
<div class="cal-shell td-shell site-frame">${privateHeader('/', 'today', access)}
<main id="main" class="td-app" data-td-app aria-busy="true">
  <header class="td-head">
    <div class="td-date">
      <div class="td-date-title">
        <h1 data-td-title><span class="td-day-num" data-td-daynum></span><span class="td-day-name" data-td-dayname></span></h1>
        <img class="td-mascot" src="/mascot/today-planner.webp" alt="" width="84" height="84" decoding="async">
      </div>
      <ol class="td-week" aria-label="이번 주" data-td-week></ol>
    </div>
    <p class="td-clock"><time data-td-clock></time></p>
  </header>
  <p class="td-banner" role="status" data-td-banner hidden></p>
  <p class="td-bills" data-td-bills hidden></p>

  <nav class="td-links" aria-labelledby="td-links-title">
    <h2 id="td-links-title" class="sr-only">자주 가는 링크</h2>
    <ul data-td-links><li class="td-skel td-skel-chip" aria-hidden="true"><span></span></li><li class="td-skel td-skel-chip" aria-hidden="true"><span></span></li></ul>
    ${editButton('links', '링크 편집')}
  </nav>

  <div class="td-grid">
    <div class="td-col td-col-do">
      ${section({
        id: 'routine',
        title: '<span data-td-routine-title>요일 할 일</span>',
        action: `<span class="td-count" data-td-routine-count></span>${editButton('routines', '편집')}`,
        body: `<ul class="td-list" data-td-routines>${skeleton(3)}</ul>`,
      })}
      ${section({
        id: 'morning',
        title: '할 일',
        action: '<span class="td-count" data-td-morning-count></span>',
        body: `<ul class="td-list" data-td-morning>${skeleton(2)}</ul>`,
        extra: `<form class="td-add" data-td-add="morning"><label class="sr-only" for="td-morning-input">할 일 추가</label><input id="td-morning-input" name="title" maxlength="300" autocomplete="off" placeholder="오늘 할 일을 적고 Enter"><button type="submit" class="td-icon-btn" aria-label="할 일 추가">${icon(PLUS)}</button></form>`,
      })}
      ${section({
        id: 'dated',
        title: '기한 있는 할 일',
        action: '<span class="td-count" data-td-dated-count></span>',
        body: `<ul class="td-list" data-td-dated>${skeleton(2)}</ul>`,
        extra: `<form class="td-add td-add-dated" data-td-add="dated"><label class="sr-only" for="td-dated-input">기한 있는 할 일 추가</label><input id="td-dated-input" name="title" maxlength="300" autocomplete="off" placeholder="잊으면 안 되는 일"><label class="sr-only" for="td-dated-day">기한</label><input id="td-dated-day" name="day" type="date" required><button type="submit" class="td-icon-btn" aria-label="기한 있는 할 일 추가">${icon(PLUS)}</button></form>`,
      })}
    </div>
    <div class="td-col td-col-see">
      ${section({
        id: 'schedule',
        title: '<span data-td-schedule-title>오늘 일정</span>',
        action: `<div class="td-sched-nav"><button type="button" class="td-icon-btn" data-td-sched-nav="-1" aria-label="이전 날 일정">${icon(LEFT)}</button><button type="button" class="td-text-btn td-sched-today" data-td-sched-today hidden>오늘</button><button type="button" class="td-icon-btn" data-td-sched-nav="1" aria-label="다음 날 일정">${icon(RIGHT)}</button><a class="td-text-btn" href="/calendar">Calendar</a></div>`,
        body: `<div class="td-allday" data-td-allday hidden></div><div class="td-timeline" data-td-timeline><div class="td-skel-block" aria-hidden="true"></div></div><p class="td-note" data-td-schedule-note hidden></p>`,
      })}
      ${section({
        id: 'deadlines',
        title: '관심 학회 마감',
        action: '<a class="td-text-btn" href="/paper#deadlines">전체 마감</a>',
        body: `<p class="td-sub">별표한 학회 중 2주 안에 마감이 있는 곳</p><ul class="td-dl-list" data-td-deadlines>${skeleton(1)}</ul>`,
      })}
    </div>
  </div>

  <dialog class="td-dialog" data-td-dialog="routines" aria-labelledby="td-routines-dialog-title">
    <form data-td-form="routines" novalidate>
      <header><h2 id="td-routines-dialog-title">요일 할 일 편집</h2><button type="button" class="td-icon-btn" data-td-close aria-label="닫기">${icon(CLOSE)}</button></header>
      <p class="td-dialog-help">요일마다 반복해서 확인할 일을 적어 두면, 그 요일의 Today에 체크리스트로 나옵니다.</p>
      <div class="td-tabs" role="tablist" aria-label="요일" data-td-tabs></div>
      <ul class="td-edit-list" data-td-edit-list></ul>
      <button type="button" class="td-text-btn td-edit-add" data-td-edit-add>${icon(PLUS)}<span>할 일 추가</span></button>
      <p class="td-error" role="alert" data-td-error hidden></p>
      <footer><button type="button" class="btn btn--secondary" data-td-close>취소</button><button type="submit" class="btn btn--primary">저장</button></footer>
    </form>
  </dialog>
  <dialog class="td-dialog" data-td-dialog="links" aria-labelledby="td-links-dialog-title">
    <form data-td-form="links" novalidate>
      <header><h2 id="td-links-dialog-title">링크 편집</h2><button type="button" class="td-icon-btn" data-td-close aria-label="닫기">${icon(CLOSE)}</button></header>
      <p class="td-dialog-help">팀장 회의록처럼 매일 여는 페이지를 이름과 주소로 넣어 주세요. 위에서부터 순서대로 보입니다.</p>
      <ul class="td-edit-list td-edit-links" data-td-edit-list></ul>
      <button type="button" class="td-text-btn td-edit-add" data-td-edit-add>${icon(PLUS)}<span>링크 추가</span></button>
      <p class="td-error" role="alert" data-td-error hidden></p>
      <footer><button type="button" class="btn btn--secondary" data-td-close>취소</button><button type="submit" class="btn btn--primary">저장</button></footer>
    </form>
  </dialog>
  <div class="td-toast" role="status" aria-live="polite" data-td-toast hidden></div>
</main>
${footer()}</div>
<script src="/calendar/calendar-palette.js" defer></script>
<script src="/today/today.js" defer></script>`,
    'today',
  );
}
