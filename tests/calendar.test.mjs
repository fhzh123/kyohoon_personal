import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {createHandler} from '../server/app.mjs';
import {homePage} from '../views/pages.mjs';
import {calendarPage} from '../views/calendar.mjs';

async function request(handler, url) {
  const req = Readable.from([]);
  Object.assign(req, {url, method: 'GET', headers: {host: 'www.kyohoon.app'}, socket: {remoteAddress: '203.0.113.9'}});
  const res = {status: 0, headers: {}, text: '', setHeader(n, v) { this.headers[n.toLowerCase()] = v; }, writeHead(s, v) { this.status = s; for (const [n, x] of Object.entries(v)) this.setHeader(n, x); }, end(v) { this.text = v == null ? '' : String(v); }};
  await handler(req, res);
  return res;
}
const source = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('calendar asks for sign-in everywhere except the local dev server', async () => {
  for (const env of [{VERCEL: '1', VERCEL_ENV: 'preview'}, {VERCEL: '1', VERCEL_ENV: 'production'}]) {
    const page = await request(createHandler({environment: env}), '/calendar');
    // Signed-out visitors still open the page: what Calendar is and a login that comes back here.
    assert.equal(page.status, 200, env.VERCEL_ENV);
    assert.match(page.text, /data-login-gate="calendar"/);
    assert.match(page.text, /href="\/login\?next=%2Fcalendar"/);
    assert.doesNotMatch(page.text, /data-cal-app/);
  }
  const local = await request(createHandler({environment: {NODE_ENV: 'development'}}), '/calendar');
  assert.equal(local.status, 200);
  assert.match(local.text, /data-cal-app/);
});

test('every visitor sees the Calendar link except Selectstar-only accounts', () => {
  const links = html => [...new JSDOM(html).window.document.querySelectorAll('.home-spaces a')].map(a => a.getAttribute('href'));
  assert.ok(links(homePage()).includes('/calendar'));
  assert.ok(links(homePage({authenticated: true, markdownAllowed: true, manageHome: true})).includes('/calendar'));
  assert.ok(links(homePage({authenticated: true, markdownAllowed: false})).includes('/calendar'));
  assert.ok(!links(homePage({authenticated: true, selectstarOnly: true, markdownAllowed: false})).includes('/calendar'));
});

test('calendar renders all four views from the sample schedule', async () => {
  const w = new JSDOM(calendarPage(null), {url: 'https://fixture.invalid/calendar?view=month&date=2026-11-28', runScripts: 'outside-only'}).window;
  w.matchMedia = () => ({matches: false});
  w.eval(await source('public/calendar/calendar-palette.js'));
  w.eval(await source('public/calendar/calendar-data.js'));
  w.eval(await source('public/calendar/calendar.js'));
  const d = w.document;
  assert.equal(d.querySelector('[data-cal-title]').textContent, '2026년 11월');
  assert.ok(d.querySelectorAll('.cal-week').length >= 5);
  for (const [view, selector] of [['day', '.cal-agenda'], ['week', '.cal-col'], ['year', '.cal-ymonth']]) {
    d.querySelector(`[data-view-btn="${view}"]`).click();
    assert.ok(d.querySelector(selector), view);
    assert.match(w.location.search, new RegExp(`view=${view}`));
  }
  assert.equal(d.querySelectorAll('.cal-ymonth').length, 12);
  w.close();
});

test('while the events load the page shows a skeleton, never the sample schedule', async () => {
  const w = new JSDOM(calendarPage(null), {url: 'https://fixture.invalid/calendar?view=month&date=2026-11-28', runScripts: 'outside-only'}).window;
  w.matchMedia = () => ({matches: false});
  let answer;
  w.fetch = () => new Promise(resolve => { answer = resolve; });
  w.eval(await source('public/calendar/calendar-palette.js'));
  w.eval(await source('public/calendar/calendar-data.js'));
  w.eval(await source('public/calendar/calendar.js'));
  const d = w.document;
  try {
    assert.ok(d.querySelectorAll('.cal-month .cal-skel').length > 0, 'placeholders in the month');
    assert.equal(d.querySelectorAll('.cal-month .cal-event:not([data-cal="holiday"])').length, 0, 'no sample events');
    assert.ok(d.querySelector('[data-upcoming] .cal-skel'));
    assert.equal(d.querySelector('[data-cal-view]').getAttribute('aria-busy'), 'true');
    for (const view of ['week', 'day', 'year']) {
      d.querySelector(`[data-view-btn="${view}"]`).click();
      assert.ok(d.querySelector('.cal-skel, .cal-year[data-loading]'), view);
    }
    d.querySelector('[data-view-btn="month"]').click();
    const start = new Date(2026, 10, 27, 19), end = new Date(2026, 10, 27, 21);
    const personal = {id: 'own:1', uid: '1', cal: 'personal', tag: 't3', title: '친구 저녁', allDay: false, start: start.toISOString(), end: end.toISOString(), revision: 'r', editable: true};
    const config = JSON.parse(JSON.stringify(w.CalendarPalette.defaults));
    answer({ok: true, json: async () => ({connected: false, calendars: [], fetchedAt: null, errors: [], store: {ready: true, tags: true}, events: [personal], settings: {config, revision: null}})});
    await new Promise(r => setTimeout(r, 20));
    assert.equal(d.querySelectorAll('.cal-skel').length, 0);
    assert.equal(d.querySelector('[data-cal-view]').hasAttribute('aria-busy'), false);
    const chip = d.querySelector('.cal-event[data-event="own:1"]');
    assert.equal(chip.dataset.tag, 't3');
    assert.equal(d.querySelectorAll('.cal-month .cal-event:not([data-cal="holiday"])').length, 1, 'only the real event');
    // Each Personal category can be hidden on its own.
    const t3 = d.querySelector('[data-sources] input[value="personal:t3"]');
    assert.ok(t3 && d.querySelector('[data-sources] input[value="personal:t2"]'));
    t3.checked = false;
    t3.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.equal(d.querySelector('.cal-event[data-event="own:1"]'), null);
  } finally { w.close(); }
});

test('signed out on the dev server, the sample appears once the server says so', async () => {
  const w = new JSDOM(calendarPage(null), {url: 'https://fixture.invalid/calendar?view=month&date=2026-11-28', runScripts: 'outside-only'}).window;
  w.matchMedia = () => ({matches: false});
  w.fetch = async () => ({ok: false, status: 401, json: async () => ({})});
  w.eval(await source('public/calendar/calendar-palette.js'));
  w.eval(await source('public/calendar/calendar-data.js'));
  w.eval(await source('public/calendar/calendar.js'));
  await new Promise(r => setTimeout(r, 20));
  const d = w.document;
  try {
    assert.equal(d.querySelectorAll('.cal-skel').length, 0);
    assert.ok(d.querySelectorAll('.cal-month .cal-event:not([data-cal="holiday"])').length > 0);
    assert.match(d.querySelector('[data-source-note]').textContent, /예시 일정/);
  } finally { w.close(); }
});

test('the editor offers the Personal categories only for Personal', async () => {
  const w = new JSDOM(calendarPage(null), {url: 'https://fixture.invalid/calendar?view=month&date=2026-11-28', runScripts: 'outside-only'}).window;
  w.matchMedia = () => ({matches: false});
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event('close')); };
  const sent = [];
  w.fetch = async (url, options = {}) => {
    if (options.method === 'POST') {
      const body = JSON.parse(options.body);
      sent.push(body);
      return {ok: true, json: async () => ({event: {...body, id: 'own:2', uid: '2', revision: 'r', editable: true}})};
    }
    const config = JSON.parse(JSON.stringify(w.CalendarPalette.defaults));
    config.personalTags[2].name = '친구';
    return {ok: true, json: async () => ({connected: false, calendars: [], fetchedAt: null, errors: [], store: {ready: true, tags: true}, events: [], settings: {config, revision: null}})};
  };
  w.eval(await source('public/calendar/calendar-palette.js'));
  w.eval(await source('public/calendar/calendar-data.js'));
  w.eval(await source('public/calendar/calendar.js'));
  await new Promise(r => setTimeout(r, 20));
  const d = w.document;
  try {
    d.querySelector('[data-new-event]').click();
    const tags = d.querySelector('[data-editor-tags]');
    assert.equal(tags.hidden, false);
    assert.deepEqual([...tags.querySelectorAll('label')].map(l => l.textContent.trim()), ['기본', '기념일', '친구']);
    const paper = d.querySelector('[name="cal"][value="paper"]');
    paper.checked = true;
    paper.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.equal(tags.hidden, true);
    const personal = d.querySelector('[name="cal"][value="personal"]');
    personal.checked = true;
    personal.dispatchEvent(new w.Event('change', {bubbles: true}));
    tags.querySelector('[value="t3"]').checked = true;
    d.querySelector('[name="title"]').value = '친구 저녁';
    d.querySelector('[data-editor-form]').dispatchEvent(new w.Event('submit', {cancelable: true}));
    await new Promise(r => setTimeout(r, 20));
    assert.equal(sent[0].tag, 't3');
  } finally { w.close(); }
});

test('settings name the three Personal categories and colour the last two', async () => {
  const {DEFAULT_CALENDAR_SETTINGS} = await import('../server/calendar/routes.mjs');
  const w = new JSDOM('<div data-calendar-settings></div>', {url: 'https://fixture.invalid/settings', runScripts: 'outside-only'}).window;
  const puts = [];
  w.fetch = async (url, options = {}) => {
    if (options.method === 'PUT') { const body = JSON.parse(options.body); puts.push(body); return {ok: true, json: async () => ({config: body.config, revision: '3f0c1f8e-2b8a-4c43-9d55-0f0f0f0f0f0f'})}; }
    return {ok: true, json: async () => ({config: DEFAULT_CALENDAR_SETTINGS, revision: null, defaults: DEFAULT_CALENDAR_SETTINGS, deadlineCatalog: null})};
  };
  w.eval(await source('public/calendar/calendar-palette.js'));
  w.eval(await source('public/calendar/calendar-settings.js'));
  await new Promise(r => setTimeout(r, 20));
  const d = w.document;
  try {
    const names = [...d.querySelectorAll('[data-tag-name]')];
    assert.deepEqual(names.map(n => n.value), ['기본', '기념일', '약속']);
    assert.equal(d.querySelectorAll('[name="tag-color-t1"]').length, 0, 'the first uses the Personal colour');
    assert.equal(d.querySelector('[name="tag-color-t2"]:checked').value, 'pink');
    assert.equal(d.querySelector('[name="tag-color-t3"]:checked').value, 'navy');
    names[2].value = '';
    names[2].dispatchEvent(new w.Event('input', {bubbles: true}));
    assert.ok(d.querySelector('[data-cal-save]').disabled, 'an empty name cannot be saved');
    names[2].value = '친구';
    names[2].dispatchEvent(new w.Event('input', {bubbles: true}));
    const teal = d.querySelector('[name="tag-color-t3"][value="teal"]');
    teal.checked = true;
    teal.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.match(d.getElementById('cal-colors').textContent, /--cal-personal-t3: #0e7490/);
    d.querySelector('[data-cal-save]').click();
    await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(puts[0].config.personalTags[2], {id: 't3', name: '친구', color: 'teal'});
  } finally { w.close(); }
});
