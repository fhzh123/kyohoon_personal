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
})();
