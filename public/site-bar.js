(() => {
  'use strict';
  // Esc closes the open space dropdown in the menu bar (site-bar.css opens it on
  // hover and keyboard focus); focus inside it goes back to the space's own link.
  // It stays closed while the pointer or focus is still in that space; ArrowDown on
  // the space's link, or coming back into the space later, opens it again.
  const nav = document.querySelector('.home-spaces');
  if (!nav) return;
  let returning = false;
  const reopen = item => delete item.dataset.menuClosed;
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const active = document.activeElement;
    const focused = nav.contains(active) ? active.closest('.has-menu') : null;
    // A pointer-opened menu closes only when no dialog or other menu has the focus.
    const free = !active || active === document.body || nav.contains(active);
    const item = focused || (free ? nav.querySelector('.has-menu:hover') : null);
    if (!item) return;
    item.dataset.menuClosed = '';
    if (!focused) return;
    returning = true;
    item.querySelector(':scope > a').focus();
    returning = false;
  });
  nav.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown') return;
    const item = event.target.closest('.has-menu');
    if (!item || event.target !== item.querySelector(':scope > a')) return;
    event.preventDefault();
    reopen(item);
    item.querySelector('.space-menu a')?.focus();
  });
  nav.addEventListener('focusin', event => {
    const item = event.target.closest('.has-menu');
    if (item && !returning) reopen(item);
  });
  // Leaving the space clears the flag, unless the other input is still inside it.
  nav.addEventListener('pointerout', event => {
    const item = event.target.closest('.has-menu');
    if (item && !item.contains(event.relatedTarget) && !item.contains(document.activeElement))
      reopen(item);
  });
  nav.addEventListener('focusout', event => {
    const item = event.target.closest('.has-menu');
    if (item && !item.contains(event.relatedTarget) && !item.matches(':hover')) reopen(item);
  });

  // Remember the last visited feature in this browser so Home's "이어쓰기" resumes it per device.
  const FEATURE_ROUTES = {
    '/today': {href: '/today', title: 'Today', detail: '오늘 할 일'},
    '/calendar': {href: '/calendar', title: 'Calendar', detail: '일정 관리'},
    '/work/app': {href: '/work/app/index.html', title: '연구 로드맵', detail: 'Selectstar'},
    '/work/team-resources': {
      href: '/work/team-resources',
      title: '팀 리소스',
      detail: 'Selectstar',
    },
    '/work/demos': {href: '/work/demos', title: '데모', detail: 'Selectstar'},
    '/work/expenses': {href: '/work/expenses/', title: '품의 사용내역', detail: 'Selectstar'},
    '/work/council': {href: '/work/council', title: '노사협의회', detail: 'Selectstar'},
    '/work/automations': {href: '/work/automations', title: '자동화 관리', detail: 'Selectstar'},
    '/personal/ledger': {href: '/personal/ledger', title: '가계부', detail: 'Personal'},
    '/personal/travel': {href: '/personal/travel', title: '여행의 흔적', detail: 'Personal'},
    '/personal/gallery': {href: '/personal/gallery', title: '마스코트 갤러리', detail: 'Personal'},
    '/personal/markdown': {
      href: '/personal/markdown',
      title: '마크다운 에디터',
      detail: 'Personal',
    },
    '/resume': {href: '/resume', title: '이력서', detail: 'Personal'},
  };
  const PAPER_VIEWS = {
    rebuttal: {title: '논문 리뷰탈', detail: 'Paper'},
    review: {title: '논문 리뷰', detail: 'Paper'},
    deadlines: {title: 'AI 컨퍼런스 데드라인', detail: 'Paper'},
    library: {title: '논문 아카이브', detail: 'Paper'},
  };
  function resolveFeature() {
    const pathname = (window.location?.pathname || '/').replace(/\/(?:index\.html)?$/, '') || '/';
    if (pathname === '/paper') {
      const hash = String(window.location?.hash || '');
      const key = hash.replace(/^#/, '').split('/')[0];
      const view = PAPER_VIEWS[key];
      return view
        ? {href: '/paper' + hash, title: view.title, detail: view.detail}
        : {href: '/paper', title: 'Paper', detail: '논문 작업'};
    }
    return FEATURE_ROUTES[pathname] || null;
  }
  function rememberFeature() {
    if (!document.querySelector('[data-profile-menu]')) return;
    const feature = resolveFeature();
    if (!feature) return;
    try {
      localStorage.setItem(
        'kyohoon-last-feature',
        JSON.stringify({...feature, visitedAt: Date.now()}),
      );
    } catch {}
  }
  rememberFeature();
  window.addEventListener('hashchange', rememberFeature);
})();
