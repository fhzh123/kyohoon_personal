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
// Resume, Personal. Paper is hidden for the company reader account, Calendar for the
// company reader too. Today appears for the owner, and for visitors who have not
// signed in yet, so they can open it and sign in from there; other members never see it.
const SITE_SPACES = [
  {id: 'today', href: '/today', title: 'Today', pose: 'today-planner.webp'},
  {id: 'calendar', href: '/calendar', title: 'Calendar', pose: 'calendar-planner.webp'},
  {id: 'work', href: '/work', title: 'Selectstar', pose: 'selectstar-hover.webp'},
  {id: 'paper', href: '/paper', title: 'Paper', pose: 'paper-pose.webp'},
  {id: 'resume', href: '/resume', title: 'Resume', pose: 'resume-hover.webp'},
  {id: 'personal', href: '/personal', title: 'Personal', pose: 'personal-pose.webp'},
];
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
  return `<nav class="home-spaces" aria-label="홈페이지 공간">${spaces.map(s => `<a href="${s.href}"${poses && s.pose ? ` data-pose="/mascot/${s.pose}"` : ''}${s.id === current ? ' aria-current="page"' : ''}>${s.title}</a>`).join('')}</nav>`;
}
