import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {homePage, privateHeader, workSiteBar} from '../views/pages.mjs';
import {workTopbar} from '../views/work-shell.mjs';

test('every page uses the same logout button: an icon and the word 로그아웃', () => {
  const home = new JSDOM(homePage({authenticated: true})).window.document;
  const paper = JSDOM.fragment(privateHeader('/paper'));
  const work = JSDOM.fragment(workSiteBar({role: 'editor', mode: 'supabase', isOwner: true}));
  for (const [name, root] of [
    ['home', home],
    ['paper', paper],
    ['work', work],
  ]) {
    const button = root.querySelector('form[action="/api/auth/logout"] button');
    assert.ok(button.querySelector('img[src="/icons/ui-log-out.svg"]'), name);
    assert.equal(button.textContent.trim(), '로그아웃', name);
  }
  // The Selectstar breadcrumb bar no longer carries its own log out, settings or home buttons.
  const topbar = JSDOM.fragment(workTopbar('research'));
  assert.equal(topbar.querySelector('form, [data-global-settings], [data-space-navigation]'), null);
});

test('the home header carries the space links and the settings button', () => {
  for (const authenticated of [true, false]) {
    const header = new JSDOM(homePage({authenticated})).window.document.querySelector(
      '.site-header',
    );
    for (const href of ['/resume', '/work', '/paper', '/personal', '/calendar'])
      assert.ok(header.querySelector(`.home-spaces a[href="${href}"]`), href);
    assert.ok(header.querySelector('[data-global-settings]'));
  }
});

test('Resume projects link the ontology and document parsing demos inside Selectstar', async () => {
  const data = await readFile(new URL('../resume/src/projectsData.js', import.meta.url), 'utf8');
  assert.match(
    data,
    /title: '전문가의 워크플로우가 포함된 온톨로지 구축',\n  period: 'Aug 2026 - '/,
  );
  // The demo is a button in the project's 추가 정보, not a link on the card.
  assert.match(data, /externalLinks: \[\{\s*name: '데모', url: '\/work\/demos\/ontology\/'\s*\}\]/);
  assert.match(
    data,
    /externalLinks: \[\{\s*name:\s*'데모', url:\s*'\/work\/demos\/document-parsing\/'\s*\}\]/,
  );
  assert.doesNotMatch(data, /\bdemo: '/);
  assert.doesNotMatch(data, /document-parsing\.kyohoon-jin\.chatgpt\.site/);
  const experience = await readFile(
    new URL('../resume/src/experienceData.js', import.meta.url),
    'utf8',
  );
  const dates = [
    ...experience
      .split('const experienceEN_')[0]
      .matchAll(/\((\d{4}\.\d{2}) - (\d{4}\.\d{2})? ?\)/g),
  ].map(m => m[1] + (m[2] ? '~' + m[2] : '~'));
  assert.deepEqual(
    dates,
    ['2026.08~', '2026.01~2026.08', '2025.03~2026.08', '2025.03~2025.12'],
    'Selectstar work is listed newest first',
  );
});
