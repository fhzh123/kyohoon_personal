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
const bar = (html, current, {selectstarOnly = false, owner = false, signedOut = false} = {}) => {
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
  const expected = [
    ...(owner || signedOut ? ['/today'] : []),
    ...(selectstarOnly ? [] : ['/calendar']),
    '/work',
    ...(selectstarOnly ? [] : ['/paper']),
    '/personal',
  ];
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
  bar(workPage({mode: 'local', role: 'editor'}), '/work', {owner: true});
  bar(workPage({mode: 'supabase', role: 'selectstar_reader'}), '/work', {selectstarOnly: true});
  bar(paperPage(), '/paper', {signedOut: true});
  bar(personalPage(), '/personal', {signedOut: true});
  bar(personalPage({role: 'editor', isOwner: true}), '/personal', {owner: true});
  bar(travelPage(null), '/personal', {signedOut: true});
  bar(travelPage({role: 'editor'}), '/personal');
  bar(settingsPage(), '', {signedOut: true});
  bar(settingsPage({authenticated: true, manageHome: true}), '', {owner: true});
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
  // Same links as the home page for each account: the company reader sees no Paper, Calendar or Today.
  const readerBar = new JSDOM(withWorkSiteBar(await source('work/expenses/index.html'), reader))
    .window.document;
  assert.deepEqual(
    [...readerBar.querySelectorAll('.ws-site .home-spaces .space-item > a')].map(a =>
      a.getAttribute('href'),
    ),
    ['/work', '/personal'],
  );
  // Signed-out visitors (the public demos page) get a log in button that comes back here.
  assert.ok(
    new JSDOM(demosPage()).window.document.querySelector(
      '.ws-site a.header-login[href="/login?next=%2Fwork%2Fdemos"]',
    ),
  );
});
test('Settings marks the space it was opened from, only for safe same-origin paths', async () => {
  for (const [path, expected] of [
    ['/work/app/index.html', '/work'],
    ['/paper#review', '/paper'],
    ['/personal/travel', '/personal'],
    ['/resume', null],
    ['https://outside.invalid/work', null],
    ['//outside.invalid/paper', null],
  ]) {
    const w = new JSDOM(settingsPage({authenticated: true}), {
      url: 'https://fixture.invalid/settings?returnTo=' + encodeURIComponent(path),
      runScripts: 'outside-only',
    }).window;
    w.eval(await source('public/space-navigation.js'));
    assert.equal(
      w.document.querySelector('.home-spaces a[aria-current="page"]')?.getAttribute('href') || null,
      expected,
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

// Space dropdowns: each top-level space lists its own pages, only those this visitor can open.
const menus = html => {
  const d = new JSDOM(html).window.document;
  return Object.fromEntries(
    [...d.querySelectorAll('.home-spaces .space-item')].map(item => [
      item.querySelector(':scope > a').getAttribute('href'),
      [...item.querySelectorAll('.space-menu a')].map(a => a.getAttribute('href')),
    ]),
  );
};
test('space dropdowns list only the pages each visitor can open', () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true},
    editor = {role: 'editor', mode: 'supabase'},
    reader = {role: 'selectstar_reader', mode: 'supabase'};
  const work = ['/work/app/index.html', '/work/team-resources', '/work/demos', '/work/expenses/'];
  const paper = ['/paper#rebuttal', '/paper#review', '/paper#deadlines', '/paper#library'];
  assert.deepEqual(menus(personalPage(owner)), {
    '/today': [],
    '/calendar': [],
    '/work': [...work, '/work/council'],
    '/paper': paper,
    '/personal': ['/personal/travel', '/personal/gallery', '/personal/markdown', '/resume'],
  });
  assert.deepEqual(menus(personalPage(editor)), {
    '/calendar': [],
    '/work': work,
    '/paper': paper,
    '/personal': ['/personal/travel', '/personal/gallery', '/resume'],
  });
  assert.deepEqual(menus(personalPage(reader)), {
    '/work': work,
    '/personal': ['/personal/travel', '/personal/gallery', '/resume'],
  });
  // Signed out: only what opens without an account (the demos, Personal's public pages).
  assert.deepEqual(menus(personalPage(null)), {
    '/today': [],
    '/calendar': [],
    '/work': ['/work/demos'],
    '/paper': [], // Paper asks for an account first, so none of its views is listed.
    '/personal': ['/personal/travel', '/personal/gallery', '/resume'],
  });
  // A space without pages of its own gets no dropdown at all.
  const d = new JSDOM(personalPage(owner)).window.document;
  for (const href of ['/today', '/calendar'])
    assert.equal(d.querySelector(`.space-item > a[href="${href}"]`).nextElementSibling, null);
});
test("each dropdown matches its space's home cards for the owner", () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true};
  const cards = html =>
    [...new JSDOM(html).window.document.querySelectorAll('.space-cards a.space-card')].map(a =>
      a.getAttribute('href'),
    );
  assert.deepEqual(menus(personalPage(owner))['/personal'], cards(personalPage(owner)));
  assert.deepEqual(menus(workPage(owner))['/work'], cards(workPage(owner)));
});
test("Paper's dropdown opens its views by hash, named and ordered as its landing cards", async () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true};
  const d = new JSDOM(paperPage(owner)).window.document;
  const links = [...d.querySelectorAll('.has-menu[data-space="paper"] .space-menu a')].map(a => [
    a.getAttribute('href'),
    a.textContent,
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
test('Resume sits under Personal, keeps /resume and marks Personal as the space', () => {
  assert.equal(siteMenuId('/resume'), 'resume');
  assert.equal(siteMenuId('/work/expenses/index.html'), 'expenses');
  assert.equal(siteMenuId('/personal/'), 'personal');
  const d = new JSDOM(siteSpaces({current: 'resume', signedOut: true})).window.document;
  assert.equal(d.querySelector('.space-item > a[href="/resume"]'), null);
  assert.equal(d.querySelector('a[href="/personal"]').getAttribute('aria-current'), 'true');
  const resume = d.querySelector(
    '.space-item[data-space="personal"] .space-menu a[href="/resume"]',
  );
  assert.equal(resume.getAttribute('aria-current'), 'page');
  assert.equal(d.querySelectorAll('[aria-current="page"]').length, 1);
  // Personal's subpages work the same way, even one the visitor may not open (Markdown, signed out).
  const md = new JSDOM(siteSpaces({current: 'markdown', signedOut: true})).window.document;
  assert.equal(md.querySelector('a[href="/personal"]').getAttribute('aria-current'), 'true');
  assert.equal(md.querySelector('a[href="/personal/markdown"]'), null);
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
    assert.match(html, /src="\/site-bar\.js"/, name);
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
  assert.match(block, /@media \(prefers-reduced-motion: reduce\)/);
  // The space links themselves keep the bar's styles; the menu's links do not inherit them.
  assert.doesNotMatch(css, /\.home-spaces a\b/);
});
test('Esc closes the open dropdown and returns focus to its space', async () => {
  const w = new JSDOM(
    `<body>${siteSpaces({signedOut: true})}<a id="out" href="/x">out</a></body>`,
    {runScripts: 'outside-only'},
  ).window;
  w.eval(await source('public/site-bar.js'));
  w.eval(await source('public/site-bar.js')); // the demos page loads it twice
  const d = w.document,
    item = d.querySelector('.has-menu[data-space="personal"]'),
    inner = item.querySelector('.space-menu a');
  inner.focus();
  let handled = 0;
  d.addEventListener('keydown', () => handled++);
  d.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
  assert.equal(handled, 1);
  assert.ok(item.hasAttribute('data-menu-closed'));
  assert.equal(d.activeElement, item.querySelector(':scope > a'));
  // Leaving the space lets it open again next time.
  d.getElementById('out').focus();
  assert.equal(item.hasAttribute('data-menu-closed'), false);
  w.close();
});
