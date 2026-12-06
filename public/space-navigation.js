(() => {
  'use strict';
  // Settings belongs to the space from which it was opened. Keep every
  // destination on this origin and select from a fixed set of root paths.
  if (document.body?.dataset.surface !== 'settings') return;
  let section = '',
    inside = false;
  try {
    const u = new URL(new URLSearchParams(location.search).get('returnTo') || '/', location.origin);
    if (u.origin === location.origin) {
      if (/^\/work(?:\/|$)/.test(u.pathname)) section = 'work';
      else if (/^\/paper(?:\/|$)/.test(u.pathname)) section = 'paper';
      else if (/^\/(?:personal(?:\/|$)|resume\/?$)/.test(u.pathname)) section = 'personal';
      // Opened from one of the space's own pages (Resume sits under Personal).
      inside = !!section && !new RegExp('^/' + section + '/?$').test(u.pathname);
    }
  } catch {}
  // The menu bar marks the space Settings was opened from: as the page for the space's
  // home, as the space you are inside for one of its pages.
  if (section)
    document
      .querySelector('.site-bar .home-spaces .space-item > a[href="/' + section + '"]')
      ?.setAttribute('aria-current', inside ? 'true' : 'page');
  const host = document.querySelector('[data-space-navigation]');
  if (!host) return;
  const spaces = {
    work: ['/work', 'Work 홈', 'briefcase-business'],
    paper: ['/paper', 'Paper 홈', 'book-open'],
    personal: ['/personal', 'Personal 홈', 'user-round'],
  };
  host.querySelector('[data-space-parent]')?.remove();
  host.dataset.spaceNavigation = section;
  if (!section) return;
  const [href, label, icon] = spaces[section],
    link = document.createElement('a');
  link.className = 'space-nav-button';
  link.href = href;
  link.dataset.spaceParent = '';
  link.setAttribute('aria-label', label);
  link.title = label;
  const img = document.createElement('img');
  img.src = '/icons/ui-' + icon + '.svg';
  img.width = img.height = 20;
  img.alt = '';
  img.setAttribute('aria-hidden', 'true');
  link.append(img);
  host.prepend(link);
})();
