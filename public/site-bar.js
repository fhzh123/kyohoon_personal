(() => {
  'use strict';
  // Esc closes the open space dropdown in the menu bar (site-bar.css opens it on
  // hover and keyboard focus); focus inside it goes back to the space's own link.
  // It stays closed until the pointer and focus have left that space.
  const nav = document.querySelector('.home-spaces');
  // The Selectstar demos page loads this file twice (page shell and Work shell).
  if (!nav || nav.dataset.escape) return;
  nav.dataset.escape = 'on';
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const focused =
      nav.contains(document.activeElement) && document.activeElement.closest('.has-menu');
    const item = focused || nav.querySelector('.has-menu:hover');
    if (!item) return;
    item.dataset.menuClosed = '';
    if (focused) item.querySelector(':scope > a').focus();
  });
  const reopen = event => {
    const item = event.target.closest('.has-menu');
    if (item && !item.contains(event.relatedTarget)) delete item.dataset.menuClosed;
  };
  nav.addEventListener('pointerout', reopen);
  nav.addEventListener('focusout', reopen);
})();
