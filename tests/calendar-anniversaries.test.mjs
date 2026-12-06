import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {readFile, mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {JSDOM} from 'jsdom';
import {calendarRoutes, DEFAULT_CALENDAR_SETTINGS} from '../server/calendar/routes.mjs';
import {anniversaryEvents} from '../server/calendar/anniversaries.mjs';
import {deadlineCatalog} from '../server/calendar/deadlines.mjs';
import {calendarPage} from '../views/calendar.mjs';

const DAY = 864e5;
const NOW = Date.UTC(2026, 10, 28, 3);
const source = p => readFile(new URL('../' + p, import.meta.url), 'utf8');

test('the birthdays and the wedding anniversary come back every year in Personal and cannot be edited', () => {
  const list = anniversaryEvents({from: NOW - 400 * DAY, to: NOW + 400 * DAY});
  assert.deepEqual(
    list.map(e => `${e.start} ${e.title}`),
    [
      '2025-11-08 아내 생일',
      '2025-11-11 내 생일',
      '2026-05-30 결혼기념일',
      '2026-11-08 아내 생일',
      '2026-11-11 내 생일',
      '2027-05-30 결혼기념일',
      '2027-11-08 아내 생일',
      '2027-11-11 내 생일',
    ],
  );
  for (const e of list) {
    // All of them are in the second Personal category (기념일, pink by default).
    assert.deepEqual(
      [e.cal, e.tag, e.origin, e.editable, e.allDay],
      ['personal', 't2', 'anniversary', false, true],
    );
    assert.equal(Date.parse(e.end) - Date.parse(e.start), DAY);
  }
  // A window that ends at midnight Korea time on Nov 8 (Nov 7 15:00 UTC) leaves that day out.
  assert.deepEqual(
    anniversaryEvents({from: Date.UTC(2026, 10, 1), to: Date.UTC(2026, 10, 7, 15)}),
    [],
  );
  assert.equal(
    anniversaryEvents({from: Date.UTC(2026, 10, 1), to: Date.UTC(2026, 10, 7, 15, 1)}).length,
    1,
  );
});

test('the events API always adds them, and they cannot be changed or deleted through it', async () => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'cal-ann-'));
  const routes = calendarRoutes({
    authorize: async () => ({mode: 'local', role: 'editor'}),
    send: (res, status, value) => {
      res.status = status;
      res.body = value;
    },
    body: async req => req.payload ?? '',
    environment: {},
    rootDir,
    clock: () => NOW,
    readDeadlines: async () => null,
  });
  const call = async (method, url, payload) => {
    const req = Object.assign(Readable.from([]), {
      method,
      url,
      headers: {},
      payload: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const res = {};
    await routes(req, res, new URL('https://x.invalid' + url));
    return res;
  };
  const {body} = await call('GET', '/api/calendar/events');
  const mine = body.events.filter(e => e.origin === 'anniversary');
  assert.equal(mine.length, 8);
  assert.equal((await call('PATCH', `/api/calendar/entries/${mine[0].id}`, {})).status, 404);
  assert.equal((await call('DELETE', `/api/calendar/entries/${mine[0].id}`)).status, 404);
});

test('the calendar shows a birthday without edit or delete buttons', async () => {
  const w = new JSDOM(calendarPage(null), {
    url: 'https://fixture.invalid/calendar?view=month&date=2026-11-01',
    runScripts: 'outside-only',
  }).window;
  w.matchMedia = () => ({matches: false});
  const events = anniversaryEvents({from: NOW - 400 * DAY, to: NOW + 400 * DAY});
  w.fetch = async () => ({
    ok: true,
    json: async () => ({
      connected: false,
      calendars: [],
      fetchedAt: null,
      errors: [],
      store: {ready: true},
      events,
      settings: {config: DEFAULT_CALENDAR_SETTINGS, revision: null},
    }),
  });
  w.eval(await source('public/calendar/calendar-palette.js'));
  w.eval(await source('public/calendar/calendar-data.js'));
  w.eval(await source('public/kh-util.js'));
  w.eval(await source('public/calendar/calendar.js'));
  await new Promise(r => setTimeout(r, 20));
  const d = w.document;
  try {
    const bar = d.querySelector('.cal-month .cal-event[data-event="anniversary:my-birthday-2026"]');
    assert.ok(bar, 'birthday drawn on Nov 11');
    assert.equal(bar.dataset.cal, 'personal');
    assert.equal(bar.dataset.tag, 't2');
    assert.equal(
      bar.closest('.cal-week').querySelector('[data-day="2026-11-11"]')?.style.gridColumn,
      bar.style.gridColumn.split(' ')[0],
    );
    bar.click();
    const pop = d.querySelector('[data-cal-pop]');
    assert.equal(pop.querySelector('h2').textContent, '내 생일');
    assert.equal(pop.querySelector('[data-pop-edit]'), null);
    assert.equal(pop.querySelector('[data-pop-delete]'), null);
    assert.match(pop.textContent, /매년/);
    assert.match(pop.querySelector('.cal-pop-cal').textContent, /Personal\s*기념일/);
  } finally {
    w.close();
  }
});

test('settings select or clear every conference at once', async () => {
  const w = new JSDOM('<div data-calendar-settings></div>', {
    url: 'https://fixture.invalid/settings',
    runScripts: 'outside-only',
  }).window;
  const catalog = deadlineCatalog(JSON.parse(await source('server/deadlines/deadlines.json')));
  const ids = catalog.conferences.map(c => c.id);
  const config = {
    ...DEFAULT_CALENDAR_SETTINGS,
    deadlines: {enabled: true, hiddenConferences: [ids[0]], hiddenKinds: []},
  };
  w.fetch = async () => ({
    ok: true,
    json: async () => ({
      config,
      revision: null,
      defaults: DEFAULT_CALENDAR_SETTINGS,
      deadlineCatalog: catalog,
    }),
  });
  w.eval(await source('public/calendar/calendar-palette.js'));
  w.eval(await source('public/kh-util.js'));
  w.eval(await source('public/calendar/calendar-settings.js'));
  await new Promise(r => setTimeout(r, 20));
  const d = w.document;
  const boxes = () => [...d.querySelectorAll('[data-dl-conf]')];
  try {
    assert.equal(boxes().filter(b => b.checked).length, ids.length - 1);
    d.querySelector('[data-dl-all]').click();
    assert.ok(boxes().every(b => b.checked));
    assert.ok(d.querySelector('[data-dl-all]').disabled, 'nothing left to select');
    assert.equal(d.activeElement, d.querySelector('[data-dl-none]'));
    d.querySelector('[data-dl-none]').click();
    assert.ok(boxes().every(b => !b.checked));
    assert.ok(d.querySelector('[data-dl-none]').disabled);
    assert.match(
      d.querySelector('.cal-set-dl-bulk').textContent,
      new RegExp(`0/${ids.length}개 선택`),
    );
    // Then tick just one; the draft keeps it as the only conference shown.
    const one = boxes()[2];
    one.checked = true;
    one.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.deepEqual(
      boxes()
        .filter(b => b.checked)
        .map(b => b.dataset.dlConf),
      [ids[2]],
    );
    assert.ok(!d.querySelector('[data-cal-save]').disabled);
    // Turned off, the buttons are off too, even though they sit in the fieldset's legend.
    const enabled = d.querySelector('[data-dl-enabled]');
    enabled.checked = false;
    enabled.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.ok(
      d.querySelector('[data-dl-all]').disabled && d.querySelector('[data-dl-none]').disabled,
    );
  } finally {
    w.close();
  }
});
