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
// Personal. Paper is hidden for the company reader account, Calendar for the
// company reader too. Today appears for the owner, and for visitors who have not
// signed in yet, so they can open it and sign in from there; other members never see it.
// Resume lives under Personal; its address stays /resume.
const SITE_SPACES = [
  {id: 'today', href: '/today', title: 'Today', pose: 'today-planner.webp'},
  {id: 'calendar', href: '/calendar', title: 'Calendar', pose: 'calendar-planner.webp'},
  {id: 'work', href: '/work', title: 'Selectstar', pose: 'selectstar-hover.webp'},
  {id: 'paper', href: '/paper', title: 'Paper', pose: 'paper-pose.webp'},
  {id: 'personal', href: '/personal', title: 'Personal', pose: 'personal-pose.webp'},
];

// Each space's dropdown: the pages its home shows as cards, in the same order, kept to
// every visitor sees them all; a page that needs an account asks for a sign-in when opened.
// The emoji sits before the name; it is decoration, so screen readers read only the name.
const SPACE_MENUS = {
  work: [
    {id: 'journal', href: '/work/app/index.html', title: '연구일지', emoji: '📓'},
    {id: 'team-resources', href: '/work/team-resources', title: '팀 리소스', emoji: '🗂️'},
    {id: 'demos', href: '/work/demos', title: '데모', emoji: '🧪'},
    {id: 'expenses', href: '/work/expenses/', title: '품의 사용내역', emoji: '🧾'},
    {id: 'council', href: '/work/council', title: '노사협의회', emoji: '🤝'},
  ],
  // Paper is one page with hash routes (public/paper.js restoreRoute); names as on its landing cards.
  paper: [
    {id: 'paper-rebuttal', href: '/paper#rebuttal', title: '논문 리뷰탈 준비', emoji: '✍️'},
    {id: 'paper-review', href: '/paper#review', title: '논문 리뷰 준비', emoji: '🔍'},
    {
      id: 'paper-deadlines',
      href: '/paper#deadlines',
      title: 'AI 컨퍼런스 데드라인',
      emoji: '⏰',
    },
    {id: 'paper-library', href: '/paper#library', title: '논문 아카이브', emoji: '📚'},
  ],
  personal: [
    {id: 'travel', href: '/personal/travel', title: '여행의 흔적', emoji: '✈️'},
    {id: 'gallery', href: '/personal/gallery', title: '갤러리', emoji: '🖼️'},
    {id: 'markdown', href: '/personal/markdown', title: '마크다운 에디터', emoji: '📝'},
    // The home mascot still puts on its Resume pose when this link is pointed at.
    {id: 'resume', href: '/resume', title: '이력서', emoji: '📄', pose: 'resume-hover.webp'},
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

export function siteSpaces({
  current = '',
  selectstarOnly = false,
  owner = false,
  signedOut = false,
  poses = false,
} = {}) {
  const spaces = SITE_SPACES.filter(s =>
    s.id === 'paper' || s.id === 'calendar'
      ? !selectstarOnly
      : s.id === 'today'
        ? owner || signedOut
        : true,
  );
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
          `<li><a href="${m.href}"${pose(m)}${m.id === current ? ' aria-current="page"' : ''}><span class="space-menu-emoji" aria-hidden="true">${m.emoji}</span>${m.title}</a></li>`,
      )
      .join('');
    return `<div class="space-item has-menu" data-space="${s.id}">${top}<div class="space-menu"><ul aria-label="${s.title}">${links}</ul></div></div>`;
  };
  return `<nav class="home-spaces" aria-label="홈페이지 공간">${spaces.map(item).join('')}</nav>`;
}
