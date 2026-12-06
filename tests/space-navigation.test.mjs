import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
import {workPage, demosPage, personalPage, loginPage, withWorkSiteBar} from '../views/pages.mjs';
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
    '/resume',
    '/personal',
  ];
  assert.deepEqual(
    [...header.querySelectorAll('.home-spaces a')].map(a => a.getAttribute('href')),
    expected,
  );
  assert.deepEqual(
    [...header.querySelectorAll('.home-spaces a[aria-current="page"]')].map(a =>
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
      site.querySelector('.home-spaces a[aria-current="page"]')?.getAttribute('href'),
      '/work',
      name,
    );
    assert.deepEqual(
      [...site.querySelectorAll('.home-spaces a')].map(a => a.getAttribute('href')),
      ['/today', '/calendar', '/work', '/paper', '/resume', '/personal'],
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
    [...readerBar.querySelectorAll('.ws-site .home-spaces a')].map(a => a.getAttribute('href')),
    ['/work', '/resume', '/personal'],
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
