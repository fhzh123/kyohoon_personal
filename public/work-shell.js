/* Work shell: sub-menu folding, the small-screen drawer and the current sub-item. */
(() => {
  'use strict';
  const sidebar = document.getElementById('ws-sidebar');
  if (!sidebar) return;
  const KEY = 'kyohoon-work-nav-open';
  const read = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    } catch {
      return {};
    }
  };
  const write = value => {
    try {
      localStorage.setItem(KEY, JSON.stringify(value));
    } catch {}
  };
  const aliases = {calendar: 'roadmap', gantt: 'roadmap', references: 'roadmap'};

  function setOpen(item, open, remember = true) {
    const toggle = item.querySelector('.ws-nav-toggle'),
      sub = item.querySelector('.ws-sub');
    if (!toggle || !sub) return;
    sub.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    const label = item.querySelector('.ws-nav-label')?.textContent || '';
    toggle.setAttribute('aria-label', `${label} 하위 메뉴 ${open ? '접기' : '펼치기'}`);
    if (remember) {
      const saved = read();
      saved[item.dataset.wsSection] = open;
      write(saved);
    }
  }
  const saved = read();
  for (const item of sidebar.querySelectorAll('.ws-nav-item')) {
    if (!item.classList.contains('is-current') && saved[item.dataset.wsSection] === true)
      setOpen(item, true, false);
  }
  sidebar.addEventListener('click', event => {
    const toggle = event.target.closest('.ws-nav-toggle');
    if (toggle) {
      const item = toggle.closest('.ws-nav-item');
      setOpen(item, toggle.getAttribute('aria-expanded') !== 'true');
      return;
    }
    if (event.target.closest('a') && document.body.classList.contains('ws-drawer-open'))
      closeDrawer();
  });

  // Current sub-item follows the hash, which every Work page keeps in sync.
  const current = sidebar.querySelector('.ws-nav-item.is-current');
  function setActive(key) {
    if (!current) return;
    const links = [...current.querySelectorAll('.ws-sub-link:not([target])')];
    if (!links.length) return;
    const match = links.find(link => link.dataset.wsItem === key) || links[0];
    for (const link of links) {
      const on = link === match;
      link.classList.toggle('is-active', on);
      if (on) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }
  const fromHash = () => {
    const key = decodeURIComponent(location.hash.slice(1));
    return aliases[key] || key;
  };
  setActive(fromHash());
  window.addEventListener('hashchange', () => setActive(fromHash()));
  window.WorkShell = {setActive};

  // The site menu bar sits above the shell and scrolls away. Tell the CSS how tall
  // it is and how much of it is still on screen, so the sticky sidebar fills the
  // rest of the window and its footer stays in view.
  const site = document.querySelector('.ws-site');
  if (site) {
    const top = document.documentElement;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const box = site.getBoundingClientRect();
      top.style.setProperty('--ws-site-h', `${box.height}px`);
      top.style.setProperty('--ws-site-shown', `${Math.max(0, box.bottom)}px`);
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    addEventListener('scroll', queue, {passive: true});
    addEventListener('resize', queue);
    measure();
  }

  // One sidebar button. On wide screens it folds the sidebar away so the page gets
  // the whole frame (remembered, like Notion; Ctrl or Cmd + \ does the same).
  // On narrow screens the sidebar is a drawer and the button opens it.
  const STATE = 'kyohoon-work-sidebar',
    root = document.documentElement;
  const scrim = document.querySelector('.ws-scrim'),
    toggles = [...document.querySelectorAll('[data-ws-toggle]')];
  const toggle = document.querySelector('.ws-topbar [data-ws-toggle]'),
    opener = document.querySelector('.ws-site-open'),
    folder = sidebar.querySelector('.ws-fold');
  const narrow = matchMedia('(max-width: 900px)');
  function label() {
    const open = narrow.matches
      ? document.body.classList.contains('ws-drawer-open')
      : !root.classList.contains('ws-side-closed');
    const text = narrow.matches
      ? open
        ? '메뉴 닫기'
        : '메뉴 열기'
      : open
        ? '사이드바 닫기'
        : '사이드바 열기';
    for (const button of toggles) {
      button.setAttribute('aria-expanded', String(open));
      button.setAttribute('aria-label', text);
      button.title = narrow.matches ? text : `${text} (Ctrl+\\)`;
    }
  }
  function fold(closed) {
    root.classList.toggle('ws-side-closed', closed);
    try {
      localStorage.setItem(STATE, closed ? 'closed' : 'open');
    } catch {}
    label();
    // Keep focus on a visible button: the open button when folded, the fold button when open.
    if (document.activeElement?.matches('[data-ws-toggle]')) (closed ? opener : folder)?.focus();
  }
  function openDrawer() {
    document.body.classList.add('ws-drawer-open');
    if (scrim) scrim.hidden = false;
    label();
    sidebar.querySelector('.ws-drawer-close')?.focus();
  }
  function closeDrawer() {
    if (!document.body.classList.contains('ws-drawer-open')) return;
    document.body.classList.remove('ws-drawer-open');
    if (scrim) scrim.hidden = true;
    label();
    toggle?.focus();
  }
  for (const button of toggles)
    button.addEventListener('click', event => {
      event.stopPropagation();
      if (narrow.matches) openDrawer();
      else fold(!root.classList.contains('ws-side-closed'));
    });
  narrow.addEventListener?.('change', () => {
    closeDrawer();
    label();
  });
  document.addEventListener('click', event => {
    if (event.target.closest('[data-ws-close]')) closeDrawer();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeDrawer();
    if (event.key === '\\' && (event.ctrlKey || event.metaKey) && !narrow.matches) {
      event.preventDefault();
      fold(!root.classList.contains('ws-side-closed'));
    }
  });
  label();
})();
