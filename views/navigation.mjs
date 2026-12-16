const spaces = {
  work: {href: '/work', label: 'Work 홈', icon: 'briefcase-business'},
  paper: {href: '/paper', label: 'Paper 홈', icon: 'book-open'},
  personal: {href: '/personal', label: 'Personal 홈', icon: 'user-round'},
};
export function spaceNavigation(section = '', className = '') {
  const parent = spaces[section];
  const link = (href, label, icon, kind) =>
    `<a class="space-nav-button" href="${href}" aria-label="${label}" title="${label}" ${kind === 'parent' ? 'data-space-parent' : ''}><img src="/icons/ui-${icon}.svg" width="20" height="20" alt="" aria-hidden="true"></a>`;
  return `<nav class="space-navigation ${className}" data-space-navigation="${parent ? section : ''}" aria-label="홈 이동">${parent ? link(parent.href, parent.label, parent.icon, 'parent') : ''}${link('/', '전체 홈', 'house', 'home')}</nav>`;
}

// The home page's menu bar: the same space links on every top-level page, so
// moving between Today, Calendar, Selectstar and the rest never needs a detour
// through home. The order is the owner's day: Today, Calendar, Selectstar, Paper,
// Personal.
//
// Site rule (CLAUDE.md, "메뉴는 숨기지 않습니다"): every space and every page stays in
// the menu whether or not the visitor is signed in, and whatever their account may
// open. A page that needs an account sends a signed-out visitor to /login?next=…
// and back again afterwards; an account that may not open it gets the "이 페이지를 열
// 수 없어요" page. The pages and their APIs guard the data, never the menu.
// The company reader account (selectstar_reader) sees the same menu; only its home
// shortcuts leave out the tools it cannot open (views/pages.mjs, HOME_TOOLS).
// Resume lives under Personal; its address stays /resume.
// Every space stays in the top menu for every visitor; pages and APIs enforce access.
const COMPANY_HIDDEN = new Set();
const SITE_SPACES = [
  {id: 'today', href: '/today', title: 'Today', pose: 'today-planner.webp'},
  {id: 'calendar', href: '/calendar', title: 'Calendar', pose: 'calendar-planner.webp'},
  {id: 'work', href: '/work', title: 'Selectstar', pose: 'selectstar-hover.webp'},
  {id: 'paper', href: '/paper', title: 'Paper', pose: 'paper-pose.webp'},
  {id: 'personal', href: '/personal', title: 'Personal', pose: 'personal-pose.webp'},
];

// Each space's dropdown: the pages its home shows as cards, in the same order. Every
// visitor sees them all; a page that needs an account asks for a sign-in when opened.
// A one-colour line icon sits before the name. It draws in the link's own colour
// (cobalt on hover, light in dark mode) and is decoration, so screen readers read only
// the name. The shapes are Lucide's (lucide-static 1.88.0, ISC licence), the same
// family as the /icons/ui-*.svg buttons, kept inline so the menu needs no extra requests.
const MENU_ICONS = {
  'notebook-pen':
    '<path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4"/><path d="M2 6h4"/><path d="M2 10h4"/><path d="M2 14h4"/><path d="M2 18h4"/><path d="M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z"/>',
  'folder-open':
    '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  'flask-conical':
    '<path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/>',
  'receipt-text':
    '<path d="M13 16H8"/><path d="M14 8H8"/><path d="M16 12H8"/><path d="M4 3a1 1 0 0 1 1-1 1.3 1.3 0 0 1 .7.2l.933.6a1.3 1.3 0 0 0 1.4 0l.934-.6a1.3 1.3 0 0 1 1.4 0l.933.6a1.3 1.3 0 0 0 1.4 0l.933-.6a1.3 1.3 0 0 1 1.4 0l.934.6a1.3 1.3 0 0 0 1.4 0l.933-.6A1.3 1.3 0 0 1 19 2a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1 1.3 1.3 0 0 1-.7-.2l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.934.6a1.3 1.3 0 0 1-1.4 0l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-1.4 0l-.934-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-.7.2 1 1 0 0 1-1-1z"/>',
  handshake:
    '<path d="m11 17 2 2a1 1 0 1 0 3-3"/><path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4"/><path d="m21 3 1 11h-2"/><path d="M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3"/><path d="M3 4h8"/>',
  // Lucide calendar-clock.
  'key-round':
    '<path d="M2.6 17.4A2 2 0 0 0 2 18.8V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.2a2 2 0 0 0 1.4-.6l.8-.8a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  'calendar-clock':
    '<path d="M16 14v2.2l1.6 1"/><path d="M16 2v4"/><path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5"/><path d="M3 10h5"/><path d="M8 2v4"/><circle cx="16" cy="16" r="6"/>',
  'pen-line':
    '<path d="M13 21h8"/><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  'alarm-clock':
    '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M5 3 2 6"/><path d="m22 6-3-3"/><path d="M6.38 18.7 4 21"/><path d="M17.64 18.67 20 21"/>',
  'library-big':
    '<rect width="8" height="18" x="3" y="3" rx="1"/><path d="M7 3v18"/><path d="M20.4 18.9c.2.5-.1 1.1-.6 1.3l-1.9.7c-.5.2-1.1-.1-1.3-.6L11.1 5.1c-.2-.5.1-1.1.6-1.3l1.9-.7c.5-.2 1.1.1 1.3.6Z"/>',
  plane:
    '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2"/>',
  image:
    '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  'square-pen':
    '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"/>',
  wallet:
    '<rect x="3.5" y="5.5" width="17" height="14" rx="2.5"/><path d="M3.5 9.5h17M15.5 14.5h2"/>',
  'file-text':
    '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
};
const menuIcon = name =>
  `<svg class="space-menu-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${MENU_ICONS[name]}</svg>`;
const SPACE_MENUS = {
  work: [
    {id: 'journal', href: '/work/app/index.html', title: '연구 로드맵', icon: 'notebook-pen'},
    {id: 'team-resources', href: '/work/team-resources', title: '팀 리소스', icon: 'folder-open'},
    {id: 'demos', href: '/work/demos', title: '데모', icon: 'flask-conical'},
    {id: 'expenses', href: '/work/expenses/', title: '품의 사용내역', icon: 'receipt-text'},
    {id: 'api-usage', href: '/work/api-usage', title: 'API 관리', icon: 'key-round'},
    {id: 'council', href: '/work/council', title: '노사협의회', icon: 'handshake'},
    {id: 'automations', href: '/work/automations', title: '자동화 관리', icon: 'calendar-clock'},
  ],
  // Paper is one page with hash routes (public/paper.js restoreRoute); names as on its landing cards.
  paper: [
    {id: 'paper-library', href: '/paper#library', title: '논문 아카이브', icon: 'library-big'},
    {id: 'paper-rebuttal', href: '/paper#rebuttal', title: '논문 리뷰탈 준비', icon: 'pen-line'},
    {id: 'paper-review', href: '/paper#review', title: '논문 리뷰 준비', icon: 'search'},
    {
      id: 'paper-deadlines',
      href: '/paper#deadlines',
      title: 'AI 컨퍼런스 데드라인',
      icon: 'alarm-clock',
    },
  ],
  personal: [
    {id: 'ledger', href: '/personal/ledger', title: '가계부', icon: 'wallet'},
    {id: 'travel', href: '/personal/travel', title: '여행의 흔적', icon: 'plane'},
    {id: 'gallery', href: '/personal/gallery', title: '갤러리', icon: 'image'},
    {id: 'markdown', href: '/personal/markdown', title: '마크다운 에디터', icon: 'square-pen'},
    // The home mascot still puts on its Resume pose when this link is pointed at.
    {id: 'resume', href: '/resume', title: '이력서', icon: 'file-text', pose: 'resume-hover.webp'},
  ],
};

// The menu entry for a page: a space id, or the id of a page inside a space. Hash
// entries (Paper's views) share their space's page, so the space stays current there.
export function siteMenuId(pathname = '') {
  const path = pathname.replace(/\/(?:index\.html)?$/, '') || '/';
  for (const items of Object.values(SPACE_MENUS))
    for (const item of items)
      if (!item.href.includes('#') && path === item.href.replace(/\/(?:index\.html)?$/, ''))
        return item.id;
  return SITE_SPACES.find(s => s.href === path)?.id || '';
}

export function siteSpaces({current = '', selectstarOnly = false, poses = false} = {}) {
  const spaces = SITE_SPACES.filter(s => !selectstarOnly || !COMPANY_HIDDEN.has(s.id));
  const pose = s => (poses && s.pose ? ` data-pose="/mascot/${s.pose}"` : '');
  const item = s => {
    const menu = SPACE_MENUS[s.id] || [];
    const inside = menu.some(m => m.id === current);
    // The space you are in reads as the page; when one of its own pages is open, that
    // page is the page and the space only says you are inside it.
    const mark = s.id === current ? ' aria-current="page"' : inside ? ' aria-current="true"' : '';
    const top = `<a href="${s.href}"${pose(s)}${mark}>${s.title}</a>`;
    if (!menu.length) return `<div class="space-item">${top}</div>`;
    const links = menu
      .map(
        m =>
          `<li><a href="${m.href}"${pose(m)}${m.id === current ? ' aria-current="page"' : ''}>${menuIcon(m.icon)}${m.title}</a></li>`,
      )
      .join('');
    return `<div class="space-item has-menu" data-space="${s.id}">${top}<div class="space-menu"><ul aria-label="${s.title}">${links}</ul></div></div>`;
  };
  return `<nav class="home-spaces" aria-label="홈페이지 공간">${spaces.map(item).join('')}</nav>`;
}
