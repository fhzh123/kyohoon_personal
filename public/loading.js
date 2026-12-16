(() => {
  'use strict';
  // The research journal draws its own frame with grey placeholders (work/app/index.html), so
  // there is no loading screen. This file only:
  //  - on the journal page, keeps the content inert until the code starts, then fades it in,
  //    and puts an error with a retry in the panel's place if it cannot start;
  //  - on other pages, draws a thin line at the top while the browser waits for the journal.
  let delayed;
  const journal = () => document.querySelector('#view-host');
  const main = () => document.querySelector('#main');
  function show() {
    if (!journal()) {
      progress();
      return;
    }
    main()?.setAttribute('inert', '');
    document.body.setAttribute('aria-busy', 'true');
    clearTimeout(delayed);
    delayed = setTimeout(
      () => fail('연결이 지연되고 있습니다. 다시 시도하거나 Selectstar 홈으로 돌아가 주세요.'),
      20000,
    );
  }
  function progress() {
    if (document.querySelector('.nav-progress')) return;
    const line = document.createElement('div');
    line.className = 'nav-progress';
    line.setAttribute('aria-hidden', 'true');
    document.body.append(line);
  }
  // Kept for the journal's start-up code, which reports its steps; the frame shows no text.
  function stage() {}
  function done() {
    clearTimeout(delayed);
    document.querySelector('.nav-progress')?.remove();
    const area = main();
    if (area?.hasAttribute('inert')) {
      area.removeAttribute('inert');
      area.classList.add('rj-arrived');
    }
    document.body.removeAttribute('aria-busy');
  }
  function fail(message) {
    clearTimeout(delayed);
    const host = journal();
    if (!host) return;
    const stats = document.querySelector('#stats');
    if (stats) stats.hidden = true;
    host.innerHTML =
      '<section class="rj-load-error" role="alert"><h2>연구 로드맵을 열지 못했습니다</h2><p></p><div class="loading-actions"><button type="button" data-loading-retry>다시 시도</button><a href="/work">Selectstar 홈으로</a></div></section>';
    host.querySelector('p').textContent = message;
    main()?.removeAttribute('inert');
    document.body.removeAttribute('aria-busy');
  }
  document.addEventListener('click', event => {
    if (event.target.closest('[data-loading-retry]')) {
      location.reload();
      return;
    }
    const link = event.target.closest('a[href]');
    if (
      !link ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      link.target === '_blank' ||
      link.hasAttribute('download')
    )
      return;
    const url = new URL(link.href, location.href);
    if (
      url.origin === location.origin &&
      url.pathname === location.pathname &&
      url.search === location.search
    )
      return;
    if (url.origin === location.origin && url.pathname === '/work/app/index.html' && !journal())
      progress();
  });
  // Coming back with the back button restores this page as it was left: take the line away.
  window.addEventListener('pageshow', event => {
    if (event.persisted) document.querySelector('.nav-progress')?.remove();
  });
  window.addEventListener('hashchange', () => {
    if (window.ResearchAtlas) done();
  });
  window.ResearchLoading = {show, stage, done, fail};
  const start = () => {
    if (journal() && document.body.hasAttribute('aria-busy')) show();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
