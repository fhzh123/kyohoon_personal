// One navigation shell for every Selectstar (Work) page.
// Server-rendered pages call these functions directly; static pages receive the
// same markup through `node scripts/sync-work-shell.mjs` (checked by tests).

const paths = {
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  book: '<path d="M4 4.5h6a3 3 0 0 1 3 3v12a3 3 0 0 0-3-2.5H4z"/><path d="M20 4.5h-4a3 3 0 0 0-3 3v12a3 3 0 0 1 3-2.5h4z"/>',
  chart: '<path d="M4 4v16h16"/><path d="M8.5 16v-4M12.5 16V8M16.5 16v-6"/>',
  layers:
    '<path d="m12 4 8.5 4.5L12 13 3.5 8.5z"/><path d="m3.5 12.5 8.5 4.5 8.5-4.5"/><path d="m3.5 16.5 8.5 4.5 8.5-4.5"/>',
  wallet:
    '<rect x="3.5" y="5.5" width="17" height="14" rx="2.5"/><path d="M3.5 9.5h17M15.5 14.5h2"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  panel: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  external: '<path d="M8 16 16 8M9 8h7v7"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  key: '<circle cx="8" cy="15" r="4.5"/><path d="m11.3 11.7 8.2-8.2M16 7l3 3"/>',
  users:
    '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M15.5 5.8a3 3 0 0 1 0 5.4M17 14.2a5.5 5.5 0 0 1 3.5 4.8"/>',
};
export const shellIcon = name =>
  `<svg class="ws-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;

// Sub-items carry page hooks (data-view / data-tab) only on their own page, so a
// research link never triggers the team page's tab handler and vice versa.
export const WORK_SECTIONS = [
  {key: 'home', label: 'Selectstar 홈', href: '/work', icon: 'grid'},
  {
    key: 'research',
    label: '연구 로드맵',
    href: '/work/app/index.html',
    icon: 'book',
    hook: 'view',
    items: [
      ['roadmap', '연구 로드맵'],
      ['resources', '담당자 리소스'],
      ['plan', '연간 연구기획'],
      ['overview', '연간 조망'],
      ['backlog', '연구 후보'],
      ['goals', 'L3 연구축'],
      ['notes', '연구 노트'],
      ['settings', '설정'],
    ],
  },
  {
    key: 'team',
    label: '팀 리소스',
    href: '/work/team-resources',
    icon: 'chart',
    hook: 'tab',
    items: [
      ['overview', '과업 배분'],
      ['people', '월별 변화'],
      ['records', '주간 원본 기록', 'record-count'],
    ],
  },
  {
    key: 'demos',
    label: '데모',
    href: '/work/demos',
    icon: 'layers',
    items: [
      ['ontology', 'Ontology', '', '/work/demos/ontology/'],
      ['document-parsing', 'Document Parsing', '', '/work/demos/document-parsing/'],
      ['ax-k2', 'A.X-K2 보고서', '', '/work/demos/ax-k2/'],
    ],
  },
  {
    key: 'expenses',
    label: '품의 사용내역',
    href: '/work/expenses/',
    icon: 'wallet',
    hook: 'tab',
    items: [
      ['report', '품의 분석'],
      ['files', '월별 파일', 'file-count'],
    ],
  },
  // API 키의 주간 사용량. 허용 목록에 있는 계정만 열립니다 (server/work/api-usage.mjs).
  {
    key: 'api-usage',
    label: 'API 관리',
    href: '/work/api-usage',
    icon: 'key',
  },
  // 설문 응답 대시보드. 사이트 주인만 열립니다 (server/work/council.mjs).
  {
    key: 'council',
    label: '노사협의회',
    href: '/work/council',
    icon: 'users',
    hook: 'tab',
    items: [
      ['overview', '한눈에 보기'],
      ['opinions', '주제별 의견', 'opinion-count'],
      ['interviews', '인터뷰 후보', 'interview-count'],
    ],
  },
  // Claude 예약 작업의 실행 기록. 사이트 주인만 열립니다 (server/work/automations.mjs).
  // 작업 목록은 동기화로 바뀌므로 하위 메뉴를 두지 않습니다.
  {
    key: 'automations',
    label: '자동화 관리',
    href: '/work/automations',
    icon: 'clock',
  },
];

export const sectionOf = key => WORK_SECTIONS.find(section => section.key === key);

function subItem(section, [key, label, count, external], active) {
  if (external) {
    return `<a class="ws-sub-link" href="${external}" target="_blank" rel="noopener noreferrer" data-ws-item="${key}"><span>${label}</span>${shellIcon('external')}<span class="sr-only">새 창에서 열림</span></a>`;
  }
  const own = active && section.hook;
  const hook = own
    ? ` data-${section.hook}="${key}"${section.key === 'team' ? ` id="tab-${key}"` : ''}`
    : '';
  const href = active ? `#${key}` : `${section.href}#${key}`;
  const badge = count ? `<span class="ws-count"${own ? ` id="${count}"` : ''}></span>` : '';
  return `<a class="ws-sub-link" href="${href}" data-ws-item="${key}"${hook}><span>${label}</span>${badge}</a>`;
}

function sectionEntry(section, active) {
  const current = section.key === active;
  const items = section.items || [];
  const subId = `ws-sub-${section.key}`;
  const link = `<a class="ws-nav-link" href="${section.href}"${current ? ' aria-current="page"' : ''}>${shellIcon(section.icon)}<span class="ws-nav-label">${section.label}</span></a>`;
  // The first row also holds the fold button (wide screens), where other rows keep their chevron.
  const fold =
    section.key === 'home'
      ? `<button class="ws-nav-toggle ws-fold" type="button" data-ws-toggle aria-controls="ws-sidebar" aria-expanded="true" aria-label="사이드바 닫기" title="사이드바 닫기 (Ctrl+\\)">${shellIcon('panel')}</button>`
      : '';
  if (!items.length)
    return `<li class="ws-nav-item${current ? ' is-current' : ''}" data-ws-section="${section.key}"><div class="ws-nav-row">${link}${fold}</div></li>`;
  const toggle = `<button class="ws-nav-toggle" type="button" aria-expanded="${current}" aria-controls="${subId}" aria-label="${section.label} 하위 메뉴 ${current ? '접기' : '펼치기'}">${shellIcon('chevron')}</button>`;
  const list = `<div class="ws-sub" id="${subId}"${current ? '' : ' hidden'}><div class="ws-sub-list"${section.key === 'research' && current ? ' id="navigation"' : ''}>${items.map(item => subItem(section, item, current)).join('')}</div></div>`;
  return `<li class="ws-nav-item${current ? ' is-current' : ''}" data-ws-section="${section.key}"><div class="ws-nav-row">${link}${toggle}</div>${list}</li>`;
}

/** Left sidebar shared by every Work page. `footer` is page-specific markup. */
export function workSidebar(active, {footer = ''} = {}) {
  return `<aside class="ws-sidebar" id="ws-sidebar" aria-label="Selectstar 메뉴">
  <div class="ws-sidebar-head"><a class="ws-brand" href="/" aria-label="Kyohoon Jin 홈"><img src="/mascot/face-icon.png" alt="" width="32" height="32"><span><strong>Kyohoon Jin</strong></span></a><button class="ws-drawer-close" type="button" data-ws-close aria-label="메뉴 닫기">${shellIcon('close')}</button></div>
  <nav class="ws-nav" aria-label="워크스페이스"><ul>${WORK_SECTIONS.map(section => sectionEntry(section, active)).join('')}</ul></nav>
  ${footer ? `<div class="ws-sidebar-foot">${footer}</div>` : ''}
</aside><div class="ws-scrim" data-ws-close hidden></div>`;
}

/**
 * Small bar at the top of the page column. On small screens it shows the menu
 * button (opens the sidebar drawer) and the page name. On wide screens it is
 * hidden while the sidebar is open (the fold button sits in the sidebar) and
 * shows only the open-sidebar button while the sidebar is folded. Settings, log in or out and the way home live
 * in the site menu bar above it (views/pages.mjs workSiteBar), as on every other page.
 */
export function workTopbar(active, {crumb = '', crumbId = '', actions = ''} = {}) {
  const section = sectionOf(active);
  const trail = [`<a href="/work">Selectstar</a>`];
  if (section && section.key !== 'home')
    trail.push(
      crumb
        ? `<a href="${section.href}">${section.label}</a>`
        : `<strong>${section.label}</strong>`,
    );
  if (crumb) trail.push(`<strong${crumbId ? ` id="${crumbId}"` : ''}>${crumb}</strong>`);
  return `<header class="ws-topbar">
  <button class="ws-menu-button" type="button" data-ws-toggle aria-controls="ws-sidebar" aria-expanded="true" aria-label="사이드바 닫기" title="사이드바 닫기 (Ctrl+\\)">${shellIcon('panel')}</button>
  <nav class="ws-crumbs" aria-label="현재 위치">${trail.join('<span aria-hidden="true">/</span>')}</nav>
  ${actions ? `<div class="ws-actions topbar-actions"><div class="ws-page-actions">${actions}</div></div>` : ''}
</header>`;
}

// site-bar.css and auth.css style the site menu bar the server puts above the shell.
// The inline line applies a folded sidebar before the first paint, so it never flashes open.
export const WORK_SHELL_ASSETS =
  '<script>try{if(localStorage.getItem("kyohoon-work-sidebar")==="closed")document.documentElement.classList.add("ws-side-closed")}catch(e){}</script><link rel="stylesheet" href="/work-shell.css"><link rel="stylesheet" href="/kh-system.css"><link rel="stylesheet" href="/kh-site.css"><link rel="stylesheet" href="/auth.css"><link rel="stylesheet" href="/site-bar.css"><script src="/site-bar.js" defer></script><script src="/work-shell.js" defer></script>';
