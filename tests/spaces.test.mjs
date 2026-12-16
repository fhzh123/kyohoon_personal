import {existsSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {homePage, workPage, demosPage, personalPage} from '../views/pages.mjs';
const source = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
test('all home destinations and tools use unique illustrations', () => {
  const d = new JSDOM(homePage()).window.document;
  assert.deepEqual(
    [...d.querySelectorAll('.home-spaces .space-item > a')].map(a => a.getAttribute('href')),
    ['/today', '/calendar', '/work', '/paper', '/personal'],
  );
  // Every link that changes the mascot: the spaces, and Resume inside Personal's menu.
  const links = [...d.querySelectorAll('.home-spaces a[data-pose]')];
  assert.deepEqual(
    links.map(a => a.getAttribute('href')),
    ['/today', '/calendar', '/work', '/paper', '/personal', '/resume'],
  );
  const poses = links.map(link => link.dataset.pose);
  assert.ok(poses.every(Boolean), 'each destination has a mascot pose');
  assert.equal(new Set(poses).size, links.length, 'each destination has a different mascot pose');
  assert.equal(links[0].dataset.pose, '/mascot/today-planner.webp');
  assert.equal(links[1].dataset.pose, '/mascot/calendar-planner.webp');
  for (const pose of poses)
    assert.ok(existsSync(new URL('../public' + pose, import.meta.url)), pose);
  assert.ok(
    !poses.includes(d.querySelector('[data-default-pose]').getAttribute('src')),
    'the resting pose differs from every space pose',
  );
  const hub = new JSDOM(workPage({mode: 'supabase', role: 'editor'})).window.document;
  assert.deepEqual(
    [...hub.querySelectorAll('a.tool-card')].map(a => a.getAttribute('href')),
    [
      '/work/app/index.html',
      '/work/team-resources',
      '/work/demos',
      '/work/expenses/',
      '/work/api-usage',
      '/work/council',
      '/work/automations',
    ],
  );
  assert.equal(new Set([...hub.querySelectorAll('.space-card-art')].map(x => x.src)).size, 7);
  assert.equal(
    new JSDOM(demosPage()).window.document.querySelectorAll(
      'main a[target="_blank"][rel="noopener noreferrer"]',
    ).length,
    5,
  );
  const personal = new JSDOM(personalPage()).window.document;
  assert.equal(personal.querySelectorAll('.personal-tools .tool-card').length, 5);
  assert.equal(personal.querySelectorAll('.personal-tools .is-pending').length, 0);
  assert.equal(
    personal.querySelector('.personal-tools a').getAttribute('href'),
    '/personal/ledger',
  );
});
test('same-page brand navigation never shows the progress line, opening the journal does', async () => {
  const w = new JSDOM(
    '<a id="brand" href="#roadmap">Atlas</a><a id="open" href="/work/app/index.html?reload=1">Open</a>',
    {url: 'https://fixture.invalid/work/app/index.html', runScripts: 'outside-only'},
  ).window;
  w.eval(await source('public/loading.js'));
  w.document.addEventListener('click', e => e.preventDefault());
  w.document.querySelector('#brand').click();
  assert.equal(w.document.querySelector('.nav-progress'), null);
  w.document.querySelector('#open').click();
  assert.ok(w.document.querySelector('.nav-progress'));
  assert.equal(w.document.querySelector('#research-loading'), null, 'no full-screen loading card');
  w.ResearchAtlas = {};
  w.dispatchEvent(new w.Event('hashchange'));
  assert.equal(w.document.querySelector('.nav-progress'), null);
  w.close();
});
test('the journal page shows placeholders in place, then hands over or shows a retry', async () => {
  const page = await source('work/app/index.html');
  const make = () => {
    const w = new JSDOM(page.replace(/<script[^>]*src=[^>]*><\/script>/g, ''), {
      url: 'https://fixture.invalid/work/app/index.html',
      runScripts: 'outside-only',
    }).window;
    return w;
  };
  let w = make();
  const d = w.document;
  assert.equal(d.querySelector('#research-loading'), null);
  assert.ok(
    d.querySelector('#view-host .rj-skel-gantt'),
    'roadmap placeholders sit where the roadmap goes',
  );
  assert.equal(d.querySelectorAll('#stats .rj-skel-card[aria-hidden=true]').length, 4);
  assert.equal(
    d.querySelector('#stats').hasAttribute('aria-hidden'),
    false,
    'real numbers stay readable later',
  );
  assert.equal(d.querySelector('.app-shell').hasAttribute('inert'), false, 'the menu stays usable');
  assert.equal(d.querySelector('#main').hasAttribute('inert'), true);
  w.eval(await source('public/loading.js'));
  w.ResearchLoading.done();
  assert.equal(d.querySelector('#main').hasAttribute('inert'), false);
  assert.equal(d.body.hasAttribute('aria-busy'), false);
  assert.ok(d.querySelector('#main').classList.contains('rj-arrived'));
  w.close();
  w = make();
  w.eval(await source('public/loading.js'));
  w.ResearchLoading.fail('업무 자료를 불러오지 못했습니다.');
  assert.match(
    w.document.querySelector('.rj-load-error').textContent,
    /업무 자료를 불러오지 못했습니다/,
  );
  assert.ok(w.document.querySelector('[data-loading-retry]'));
  assert.equal(w.document.querySelector('#stats').hidden, true);
  assert.equal(
    w.document.querySelector('#main').hasAttribute('inert'),
    false,
    'the retry button can be pressed',
  );
  w.close();
});
test('system appearance tracks OS changes and manual override persists', async () => {
  const w = new JSDOM('<button data-theme-value="system"></button><p id="appearance-status"></p>', {
    url: 'https://fixture.invalid',
    runScripts: 'outside-only',
  }).window;
  const media = {matches: false, addEventListener: (_, f) => (media.changed = f)};
  w.matchMedia = () => media;
  w.eval(await source('public/theme.js'));
  w.document.querySelector('button').click();
  assert.equal(w.document.documentElement.dataset.theme, 'light');
  media.matches = true;
  media.changed();
  assert.equal(w.document.documentElement.dataset.theme, 'dark');
  w.AtlasTheme.set('light');
  media.changed();
  assert.equal(w.AtlasTheme.get(), 'light');
  assert.equal(w.localStorage.getItem('kyohoon-appearance'), 'light');
  w.close();
});
