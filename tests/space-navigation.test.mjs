import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
import {
  homePage,
  workPage,
  demosPage,
  personalPage,
  markdownPage,
  loginPage,
  withWorkSiteBar,
} from '../views/pages.mjs';
import {siteSpaces, siteMenuId} from '../views/navigation.mjs';
import {calendarPage} from '../views/calendar.mjs';
import {todayPage} from '../views/today.mjs';
import {galleryPage} from '../views/gallery.mjs';
import {paperPage} from '../views/paper.mjs';
import {settingsPage} from '../views/settings.mjs';
import {travelPage} from '../views/travel.mjs';
import {demoRoutes} from '../server/work/demos.mjs';
const source = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const check = (html, parent, icon) => {
  const w = new JSDOM(html),
    nav = w.window.document.querySelector('[data-space-navigation]');
  assert.ok(nav);
  const links = [...nav.querySelectorAll('a')];
  assert.deepEqual(
    links.map(a => a.getAttribute('href')),
    [parent, '/'],
  );
  assert.deepEqual(
    links.map(a => a.textContent.trim()),
    ['', ''],
  );
  assert.equal(links[0].querySelector('img').getAttribute('src'), '/icons/ui-' + icon + '.svg');
  for (const link of links) {
    assert.equal(link.className, 'space-nav-button');
    assert.ok(link.getAttribute('aria-label'));
    assert.equal(link.title, link.getAttribute('aria-label'));
  }
  w.window.close();
};
// Top-level pages carry the home page's menu bar with their own space marked.
const bar = (html, current, {selectstarOnly = false} = {}) => {
  const w = new JSDOM(html),
    d = w.window.document,
    header = d.querySelector('.site-header.site-bar');
  assert.ok(header);
  assert.ok(header.querySelector('.wordmark[href="/"]'));
  assert.equal(
    d.querySelector('[data-space-navigation]'),
    null,
    'the menu bar replaces the icon shortcuts',
  );
  const expected = ['/today', '/calendar', '/work', '/paper', '/personal'];
  assert.deepEqual(
    [...header.querySelectorAll('.home-spaces .space-item > a')].map(a => a.getAttribute('href')),
    expected,
  );
  assert.deepEqual(
    [...header.querySelectorAll('.home-spaces .space-item > a[aria-current]')].map(a =>
      a.getAttribute('href'),
    ),
    current ? [current] : [],
  );
  assert.ok(
    header.querySelector('.home-spaces a[data-pose]') === null,
    'mascot poses stay on the home page',
  );
  assert.ok(
    d.querySelector('.site-frame > .site-bar') || d.querySelector('.md-shell > .site-bar'),
    'header sits in the shared frame',
  );
  w.window.close();
};
test('Selectstar, Paper and Personal keep the home menu bar and mark the current space', () => {
  bar(workPage({mode: 'supabase', role: 'editor'}), '/work');
  bar(workPage({mode: 'local', role: 'editor'}), '/work');
  bar(workPage({mode: 'supabase', role: 'selectstar_reader'}), '/work', {selectstarOnly: true});
  bar(paperPage(), '/paper');
  bar(personalPage(), '/personal');
  bar(personalPage({role: 'editor', isOwner: true}), '/personal');
  bar(travelPage(null), '/personal');
  bar(travelPage({role: 'editor'}), '/personal');
  bar(settingsPage(), '');
  bar(settingsPage({authenticated: true, manageHome: true}), '');
});
test('Work tool pages open with the site menu bar above their sidebar shell', async () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true},
    reader = {role: 'selectstar_reader', mode: 'supabase'};
  const pages = [
    ['/work/demos', demosPage(owner)],
    ...(await Promise.all(
      ['work/app/index.html', 'work/expenses/index.html', 'views/team-resources.html'].map(
        async p => ['/' + p, withWorkSiteBar(await source(p), owner)],
      ),
    )),
  ];
  for (const [name, html] of pages) {
    const d = new JSDOM(html).window.document,
      site = d.querySelector('.ws-site');
    assert.ok(site?.nextElementSibling?.matches('.ws-app'), name);
    assert.equal(
      site.querySelector('.home-spaces .space-item > a[aria-current]')?.getAttribute('href'),
      '/work',
      name,
    );
    // The demos page is itself one of Selectstar's pages, marked inside its dropdown.
    assert.equal(
      site.querySelector('.space-menu a[aria-current="page"]')?.getAttribute('href') ?? null,
      name === '/work/demos' ? '/work/demos' : null,
      name,
    );
    assert.deepEqual(
      [...site.querySelectorAll('.home-spaces .space-item > a')].map(a => a.getAttribute('href')),
      ['/today', '/calendar', '/work', '/paper', '/personal'],
      name,
    );
    assert.ok(site.querySelector('form[action="/api/auth/logout"]'), name);
    assert.ok(d.querySelector('#ws-sidebar'), name);
    assert.equal(d.querySelector('.ws-topbar [data-space-navigation]'), null, name);
  }
  // Same top-level spaces for every account (CLAUDE.md: menus are not hidden).
  const readerBar = new JSDOM(withWorkSiteBar(await source('work/expenses/index.html'), reader))
    .window.document;
  assert.deepEqual(
    [...readerBar.querySelectorAll('.ws-site .home-spaces .space-item > a')].map(a =>
      a.getAttribute('href'),
    ),
    ['/today', '/calendar', '/work', '/paper', '/personal'],
  );
  // Signed-out visitors (the public demos page) get a log in button that comes back here.
  assert.ok(
    new JSDOM(demosPage()).window.document.querySelector(
      '.ws-site a.header-login[href="/login?next=%2Fwork%2Fdemos"]',
    ),
  );
});
test('Settings marks the space it was opened from, only for safe same-origin paths', async () => {
  // A space's home marks it as the page; one of its pages (Resume is Personal's) as inside it.
  for (const [path, expected, mark] of [
    ['/work', '/work', 'page'],
    ['/work/app/index.html', '/work', 'true'],
    ['/paper#review', '/paper', 'page'],
    ['/personal/', '/personal', 'page'],
    ['/personal/travel', '/personal', 'true'],
    ['/resume', '/personal', 'true'],
    ['/resume/extra', null],
    ['https://outside.invalid/work', null],
    ['//outside.invalid/paper', null],
  ]) {
    const w = new JSDOM(settingsPage({authenticated: true}), {
      url: 'https://fixture.invalid/settings?returnTo=' + encodeURIComponent(path),
      runScripts: 'outside-only',
    }).window;
    w.eval(await source('public/space-navigation.js'));
    const marked = [...w.document.querySelectorAll('.home-spaces a[aria-current]')];
    assert.deepEqual(
      marked.map(a => [a.getAttribute('href'), a.getAttribute('aria-current')]),
      expected ? [[expected, mark]] : [],
      path,
    );
    w.close();
  }
});
test('demos are served as built, without the site navigation bar', async () => {
  const route = demoRoutes({
    authorize: async () => null,
    rootDir: fileURLToPath(new URL('..', import.meta.url)),
    send: (res, status, body) => {
      res.status = status;
      res.body = String(body);
    },
  });
  for (const name of ['ontology', 'document-parsing']) {
    const res = {};
    await route(
      {method: 'GET', headers: {}},
      res,
      new URL('https://fixture.invalid/work/demos/' + name + '/'),
    );
    assert.equal(res.status, 200);
    assert.equal(res.body, await source('work/demos/' + name + '/index.html'));
    assert.doesNotMatch(res.body, /space-navigation|demo-spacebar/);
  }
});
test('Resume does not receive the shared navigation code or stylesheet', async () => {
  const html = await source('public/resume/index.html');
  assert.equal(html.includes('space-navigation'), false);
  const login = new JSDOM(loginPage({configured: false, next: '/'})).window.document;
  const nav = login.querySelector('[data-space-navigation]');
  assert.ok(nav);
  assert.equal(nav.querySelectorAll('a').length, 1);
});
const statusText = html => {
  const d = new JSDOM(html).window.document;
  return [...d.querySelectorAll('.space-status')].map(n => n.textContent.trim());
};
const paperLanding = async access => {
  const w = new JSDOM(paperPage(access), {
    url: 'https://fixture.invalid/paper',
    runScripts: 'outside-only',
  }).window;
  w.PAPER_PREVIEW = {
    projects: [],
    settings: {provider: 'openai', models: {openai: 'x'}, keys: {openai: {configured: false}}},
    defaults: {},
  };
  w.scrollTo = () => {};
  w.eval(await source('public/kh-util.js'));
  w.eval(await source('public/paper.js'));
  await new Promise(r => setTimeout(r, 25));
  const d = w.document,
    out = {
      status: [...d.querySelectorAll('#paper-app .space-status')].map(n => n.textContent.trim()),
      text: d.getElementById('paper-app').textContent,
      inHero: !!d.querySelector('.space-hero > div > .space-status'),
      cards: [...d.querySelectorAll('#paper-app .space-cards .space-card')].map(c => [
        '/paper#' + c.dataset.action.replace(/^choose-/, ''),
        c.querySelector('.space-card-name').textContent,
      ]),
    };
  w.close();
  return out;
};
test('Personal and Paper hubs show the same connection status as Selectstar', async () => {
  const cases = [
    [{mode: 'supabase', role: 'editor'}, '연결됨 · 편집 가능'],
    [{mode: 'supabase', role: 'reader'}, '연결됨 · 읽기 전용'],
    [{mode: 'local', role: 'editor'}, '로컬 개발 미리보기 · localhost 전용'],
  ];
  for (const [access, text] of cases) {
    assert.deepEqual(statusText(workPage(access)), [text]);
    assert.deepEqual(statusText(personalPage(access)), [text]);
    const paper = await paperLanding(access);
    assert.deepEqual(paper.status, [text]);
    assert.ok(paper.inHero);
  }
  assert.deepEqual(statusText(personalPage(null)), []);
  assert.deepEqual(statusText(personalPage()), []);
  assert.deepEqual((await paperLanding(null)).status, []);
});
test('Paper choice screen no longer shows the navigation hint', async () => {
  const paper = await paperLanding({mode: 'supabase', role: 'editor'});
  assert.ok(paper.text.includes('논문 리뷰 준비'));
  assert.equal(paper.text.includes('작업을 선택하면 해당 화면으로 이동합니다.'), false);
  assert.equal((await source('public/paper.js')).includes('작업을 선택하면'), false);
});

// Space dropdowns: each top-level space lists its own pages, the same for every visitor.
const menus = html => {
  const d = new JSDOM(html).window.document;
  return Object.fromEntries(
    [...d.querySelectorAll('.home-spaces .space-item')].map(item => [
      item.querySelector(':scope > a').getAttribute('href'),
      [...item.querySelectorAll('.space-menu a')].map(a => a.getAttribute('href')),
    ]),
  );
};
test('space dropdowns list the same pages for every visitor, signed in or not', () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true},
    editor = {role: 'editor', mode: 'supabase'},
    reader = {role: 'selectstar_reader', mode: 'supabase'};
  const all = {
    '/work': [
      '/work/app/index.html',
      '/work/team-resources',
      '/work/demos',
      '/work/expenses/',
      '/work/api-usage',
      '/work/council',
      '/work/automations',
    ],
    '/paper': ['/paper#library', '/paper#rebuttal', '/paper#review', '/paper#deadlines'],
    '/personal': [
      '/personal/ledger',
      '/personal/travel',
      '/personal/gallery',
      '/personal/markdown',
      '/resume',
    ],
  };
  // Pages that need an account ask for a sign-in when opened; the menu hides nothing.
  assert.deepEqual(menus(personalPage(owner)), {'/today': [], '/calendar': [], ...all});
  assert.deepEqual(menus(personalPage(editor)), {'/today': [], '/calendar': [], ...all});
  assert.deepEqual(menus(personalPage(reader)), {'/today': [], '/calendar': [], ...all});
  assert.deepEqual(menus(personalPage(null)), {'/today': [], '/calendar': [], ...all});
  // A space without pages of its own gets no dropdown at all.
  const d = new JSDOM(personalPage(owner)).window.document;
  for (const href of ['/today', '/calendar'])
    assert.equal(d.querySelector(`.space-item > a[href="${href}"]`).nextElementSibling, null);
});
// Site rule (CLAUDE.md, "메뉴는 숨기지 않습니다"): a page that needs an account still shows
// in the menu and on its space's home for everyone; opening it asks for a sign-in.
test("each dropdown matches its space's home cards for every visitor, signed in or not", () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true},
    editor = {role: 'editor', mode: 'supabase'},
    reader = {role: 'reader', mode: 'supabase'};
  const cards = html =>
    [...new JSDOM(html).window.document.querySelectorAll('.space-cards a.space-card')].map(a =>
      a.getAttribute('href'),
    );
  const full = cards(personalPage(owner));
  assert.ok(full.includes('/personal/ledger') && full.includes('/personal/markdown'));
  for (const access of [owner, editor, reader, null]) {
    assert.deepEqual(menus(personalPage(access))['/personal'], full, JSON.stringify(access));
    assert.deepEqual(cards(personalPage(access)), full, JSON.stringify(access));
  }
  assert.deepEqual(menus(workPage(owner))['/work'], cards(workPage(owner)));
  assert.deepEqual(cards(workPage(editor)), cards(workPage(owner)));
});
test('home shortcuts offer the same tools signed in or not; locked ones lead to the sign-in', () => {
  const tools = html =>
    [
      ...new JSDOM(html).window.document.querySelectorAll(
        'template[data-desk-options] [data-tool], [data-desk-tools] [data-tool]',
      ),
    ].map(li => li.dataset.tool);
  const offered = html => new Set(tools(html));
  const out = homePage();
  // Signed out: every locked shortcut goes through /login and comes back.
  for (const a of new JSDOM(out).window.document.querySelectorAll('[data-desk-tools] a'))
    if (/로그인 후 이용/.test(a.textContent))
      assert.match(a.getAttribute('href'), /^\/login\?next=%2F/);
  // A member who is not the owner still gets the owner's tools offered (they open the "can't open" page).
  const member = homePage({
    authenticated: true,
    markdownAllowed: false,
    manageHome: true,
    access: {role: 'editor', mode: 'supabase'},
  });
  const owner = homePage({
    authenticated: true,
    markdownAllowed: true,
    manageHome: true,
    access: {role: 'editor', mode: 'supabase', isOwner: true},
  });
  assert.deepEqual([...offered(member)], [...offered(owner)]);
  assert.ok(offered(owner).has('markdown'));
  // Default home shows 5 shortcuts and offers every space feature in the options template.
  const ownerDoc = new JSDOM(owner).window.document;
  assert.equal(ownerDoc.querySelectorAll('[data-desk-tools] > li').length, 5);
  assert.equal(ownerDoc.querySelector('[data-desk-edit]'), null);
  const offeredHrefs = new Set(
    [...ownerDoc.querySelector('template[data-desk-options]').content.querySelectorAll('a')].map(
      a => a.getAttribute('href'),
    ),
  );
  for (const href of [
    '/today',
    '/calendar',
    '/work/app/index.html',
    '/work/team-resources',
    '/work/demos',
    '/work/expenses/',
    '/work/api-usage',
    '/work/council',
    '/work/automations',
    '/paper#rebuttal',
    '/paper#review',
    '/paper#deadlines',
    '/paper#library',
    '/personal/travel',
    '/personal/gallery',
    '/personal/markdown',
    '/personal/ledger',
    '/resume',
  ]) {
    assert.ok(offeredHrefs.has(href), 'home shortcuts include ' + href);
  }
});
test('home shortcuts preserve custom user order and 이어쓰기 resumes the last visited feature in this browser', async () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true};
  const w = new JSDOM(
    homePage({authenticated: true, markdownAllowed: true, manageHome: true, access: owner}),
    {
      url: 'https://fixture.invalid/',
      runScripts: 'outside-only',
    },
  ).window;
  w.localStorage.setItem(
    'kyohoon-home-shortcuts-full',
    JSON.stringify(['ledger', 'travel', 'today']),
  );
  w.localStorage.setItem(
    'kyohoon-last-feature',
    JSON.stringify({
      href: '/personal/ledger',
      title: '가계부',
      detail: 'Personal',
      visitedAt: Date.UTC(2026, 11, 12, 0, 15),
    }),
  );
  w.fetch = async () => Response.json({});
  w.eval(await source('public/home.js'));
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(
    [...w.document.querySelectorAll('[data-desk-tools] > li')].map(li => li.dataset.tool),
    ['ledger', 'travel', 'today'],
  );
  const recentLink = w.document.querySelector('[data-desk-recent] a');
  assert.equal(recentLink.getAttribute('href'), '/personal/ledger');
  assert.equal(recentLink.querySelector('strong').textContent, '가계부');
  assert.match(recentLink.querySelector('small').textContent, /Personal · .*방문/);
  w.close();
});
test("Paper's dropdown opens its views by hash, named and ordered as its landing cards", async () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true};
  const d = new JSDOM(paperPage(owner)).window.document;
  // The name is the link's text after its decorative icon.
  const links = [...d.querySelectorAll('.has-menu[data-space="paper"] .space-menu a')].map(a => [
    a.getAttribute('href'),
    a.lastChild.textContent,
  ]);
  assert.deepEqual(links, (await paperLanding(owner)).cards);
  // On Paper itself Paper is the current space; the hash views are not pages of their own.
  assert.equal(siteMenuId('/paper'), 'paper');
  assert.equal(
    d.querySelector('.space-item > a[href="/paper"]').getAttribute('aria-current'),
    'page',
  );
  assert.equal(d.querySelector('.space-menu a[aria-current]'), null);
});
test('every dropdown entry starts with a one-colour line icon that screen readers skip', () => {
  const d = new JSDOM(personalPage({role: 'editor', mode: 'supabase', isOwner: true})).window
    .document;
  const entries = [...d.querySelectorAll('.space-menu a')];
  assert.ok(entries.length >= 13);
  for (const a of entries) {
    const icon = a.firstElementChild;
    const href = a.getAttribute('href');
    assert.equal(icon?.tagName.toLowerCase(), 'svg', href);
    assert.equal(icon.getAttribute('class'), 'space-menu-icon');
    assert.equal(icon.getAttribute('aria-hidden'), 'true');
    // Drawn in the link's colour, never a fixed or multicolour fill.
    assert.equal(icon.getAttribute('stroke'), 'currentColor');
    assert.equal(icon.getAttribute('fill'), 'none');
    assert.ok(icon.children.length, href + ' has a shape');
    assert.ok(a.lastChild.textContent.trim(), 'the name follows the icon');
    assert.doesNotMatch(a.textContent, /\p{Extended_Pictographic}/u, 'no colour emoji');
  }
  // Every name in the menus is Korean now; Resume reads 이력서 like its Personal card.
  assert.equal(d.querySelector('.space-menu a[href="/resume"]').lastChild.textContent, '이력서');
});
test('Resume sits under Personal, keeps /resume and marks Personal as the space', () => {
  assert.equal(siteMenuId('/resume'), 'resume');
  assert.equal(siteMenuId('/work/expenses/index.html'), 'expenses');
  assert.equal(siteMenuId('/personal/'), 'personal');
  const d = new JSDOM(siteSpaces({current: 'resume'})).window.document;
  assert.equal(d.querySelector('.space-item > a[href="/resume"]'), null);
  assert.equal(d.querySelector('a[href="/personal"]').getAttribute('aria-current'), 'true');
  const resume = d.querySelector(
    '.space-item[data-space="personal"] .space-menu a[href="/resume"]',
  );
  assert.equal(resume.getAttribute('aria-current'), 'page');
  assert.equal(d.querySelectorAll('[aria-current="page"]').length, 1);
  // Personal's subpages work the same way.
  const md = new JSDOM(siteSpaces({current: 'markdown'})).window.document;
  assert.equal(md.querySelector('a[href="/personal"]').getAttribute('aria-current'), 'true');
  assert.equal(
    md.querySelector('a[href="/personal/markdown"]').getAttribute('aria-current'),
    'page',
  );
  // The home mascot keeps its Resume pose, now on the link inside Personal.
  const home = new JSDOM(siteSpaces({poses: true})).window.document;
  assert.equal(
    home.querySelector('.space-menu a[href="/resume"]').dataset.pose,
    '/mascot/resume-hover.webp',
  );
  // The Personal home lists Resume like its other pages.
  const hub = new JSDOM(personalPage()).window.document;
  assert.ok(hub.querySelector('.personal-tools a.space-card[href="/resume"]'));
});
test('every page with the menu bar loads the dropdown styles and Esc script', async () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true};
  const pages = {
    home: homePage({authenticated: true, manageHome: true, access: owner}),
    today: todayPage(owner),
    calendar: calendarPage(owner),
    work: workPage(owner),
    demos: demosPage(owner),
    paper: paperPage(owner),
    personal: personalPage(owner),
    travel: travelPage(owner),
    gallery: galleryPage(owner),
    markdown: markdownPage(owner),
    settings: settingsPage({authenticated: true, manageHome: true}),
    journal: withWorkSiteBar(await source('work/app/index.html'), owner),
    expenses: withWorkSiteBar(await source('work/expenses/index.html'), owner),
    team: withWorkSiteBar(await source('views/team-resources.html'), owner),
    council: withWorkSiteBar(await source('views/council.html'), owner),
  };
  for (const [name, html] of Object.entries(pages)) {
    assert.match(html, /<nav class="home-spaces"/, name);
    assert.match(html, /href="\/site-bar\.css"/, name);
    assert.equal(html.match(/src="\/site-bar\.js"/g)?.length, 1, name + ': loaded once');
  }
});
test('dropdowns open on hover with fine pointers, on keyboard focus, and rest under reduced motion', async () => {
  const css = await source('public/site-bar.css');
  const block = css.slice(css.indexOf('/* Space dropdowns.'));
  assert.match(block, /\.home-spaces \.space-menu \{\s*display: none;/, 'phones get plain links');
  assert.match(block, /@media \(min-width: 761px\)/);
  assert.match(
    block,
    /@media \(hover: hover\) and \(pointer: fine\)[\s\S]*\.has-menu:hover > \.space-menu/,
  );
  assert.match(block, /\.has-menu:has\(:focus-visible\) > \.space-menu/);
  assert.match(block, /\[data-menu-closed\] > \.space-menu/);
  // Pointing at another space hides a menu the keyboard opened, so two never overlap.
  assert.match(
    block,
    /\.home-spaces:has\(\.space-item:hover\) \.has-menu:not\(:hover\):has\(:focus-visible\) > \.space-menu \{\s*opacity: 0;\s*pointer-events: none;/,
  );
  assert.match(block, /@media \(prefers-reduced-motion: reduce\)/);
  // The space links themselves keep the bar's styles; the menu's links do not inherit them.
  assert.doesNotMatch(css, /\.home-spaces a\b/);
});
const keyboard = async () => {
  const w = new JSDOM(`<body>${siteSpaces()}<a id="out" href="/x">out</a></body>`, {
    runScripts: 'outside-only',
  }).window;
  w.eval(await source('public/site-bar.js'));
  const d = w.document,
    item = d.querySelector('.has-menu[data-space="personal"]'),
    top = item.querySelector(':scope > a'),
    press = (key, target = d.activeElement) => {
      const event = new w.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true});
      target.dispatchEvent(event);
      return event;
    };
  return {w, d, item, top, press};
};
test('Esc closes the open dropdown and returns focus to its space; ArrowDown opens it again', async () => {
  const {w, d, item, top, press} = await keyboard();
  item.querySelector('.space-menu a').focus();
  press('Escape');
  assert.ok(item.hasAttribute('data-menu-closed'));
  assert.equal(d.activeElement, top, 'focus back on the space link, and the menu stays closed');
  // ArrowDown on the space link reopens the menu and moves into it.
  assert.ok(press('ArrowDown').defaultPrevented);
  assert.equal(item.hasAttribute('data-menu-closed'), false);
  assert.equal(d.activeElement, item.querySelector('.space-menu a'));
  // Esc again, then leaving the space and coming back opens it on the way in.
  press('Escape');
  d.getElementById('out').focus();
  assert.equal(item.hasAttribute('data-menu-closed'), false);
  press('Escape', d.getElementById('out'));
  top.focus();
  assert.equal(item.hasAttribute('data-menu-closed'), false);
  w.close();
});
test('Esc leaves the menu alone when something else handled it first', async () => {
  const {w, item, press} = await keyboard();
  const inner = item.querySelector('.space-menu a');
  inner.focus();
  inner.addEventListener('keydown', e => e.preventDefault(), {once: true});
  press('Escape');
  assert.equal(item.hasAttribute('data-menu-closed'), false);
  w.close();
});
test('Paper puts the address back when it refuses a move made while another is still opening', async () => {
  const w = new JSDOM(paperPage({mode: 'supabase', role: 'editor'}), {
    url: 'https://fixture.invalid/paper',
    runScripts: 'outside-only',
  }).window;
  w.PAPER_PREVIEW = {
    projects: [],
    settings: {provider: 'openai', models: {openai: 'x'}, keys: {openai: {configured: false}}},
    defaults: {},
  };
  w.scrollTo = () => {};
  w.eval(await source('public/kh-util.js'));
  w.eval(await source('public/paper.js'));
  await new Promise(r => setTimeout(r, 25));
  const go = hash => {
    w.history.pushState(null, '', hash);
    w.dispatchEvent(new w.PopStateEvent('popstate'));
  };
  go('#review');
  go('#deadlines'); // refused: the move to #review is still opening
  assert.equal(w.location.hash, '#review');
  await new Promise(r => setTimeout(r, 25));
  assert.equal(w.location.hash, '#review');
  assert.match(w.document.getElementById('paper-app').textContent, /논문 리뷰 준비/);
  w.close();
});
