// 상단바 내 정보 카드: 버튼을 누르면 열리고, 바깥을 누르거나 Esc를 누르면 닫힙니다.
(() => {
  'use strict';
  const menu = document.querySelector('[data-profile-menu]');
  if (!menu || menu.dataset.ready) return;
  menu.dataset.ready = '1';
  const trigger = menu.querySelector('[data-profile-trigger]');
  const card = menu.querySelector('[data-profile-card]');
  if (!trigger || !card) return;
  let closeTimer;

  function open() {
    clearTimeout(closeTimer);
    card.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => requestAnimationFrame(() => card.setAttribute('data-open', '')));
  }
  function close({focus = false} = {}) {
    if (card.hidden) return;
    trigger.setAttribute('aria-expanded', 'false');
    card.removeAttribute('data-open');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    closeTimer = setTimeout(
      () => {
        card.hidden = true;
      },
      reduce ? 0 : 180,
    );
    if (focus) trigger.focus();
  }

  trigger.addEventListener('click', () =>
    trigger.getAttribute('aria-expanded') === 'true' ? close() : open(),
  );
  document.addEventListener('pointerdown', event => {
    if (!menu.contains(event.target)) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !card.hidden) close({focus: true});
  });
  menu.addEventListener('focusout', event => {
    if (event.relatedTarget && !menu.contains(event.relatedTarget)) close();
  });
})();
