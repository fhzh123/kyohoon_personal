import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {readFile, mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {JSDOM} from 'jsdom';
import {
  calendarRoutes,
  validateCalendarSettings,
  DEFAULT_CALENDAR_SETTINGS,
} from '../server/calendar/routes.mjs';
import {deadlineEvents} from '../server/calendar/deadlines.mjs';
import {calendarPage} from '../views/calendar.mjs';

const DAY = 864e5;
const NOW = Date.UTC(2026, 10, 28, 3);
// Two editions of one conference, written the way deadlines.json writes them.
const data = {
  generatedAt: '2026-11-26T00:00:00.000Z',
  schedule: 'Every Thursday 09:00 KST',
  conferences: [
    {
      id: 'icml',
      name: 'ICML',
      categories: ['ml'],
      editions: [
        {
          year: 2027,
          link: 'https://icml.cc/Conferences/2027',
          place: 'Seoul, Korea',
          deadlines: [
            {
              kind: 'abstract',
              label: 'Abstract',
              date: '2027-01-23 23:59:59',
              timezone: 'AoE',
              at: '2027-01-24T11:59:59.000Z',
              dateOnly: false,
              note: '',
            },
            {
              kind: 'submission',
              label: 'Paper submission',
              date: '2027-01-28 23:59:59',
              timezone: 'AoE',
              at: '2027-01-29T11:59:59.000Z',
              dateOnly: false,
              note: '',
            },
            {
              kind: 'rebuttal',
              label: 'Rebuttal period start',
              date: '2027-03-20',
              timezone: 'AoE',
              at: '2027-03-21T11:59:59.000Z',
              dateOnly: true,
              note: '',
            },
            {
              kind: 'rebuttal',
              label: 'Rebuttal period end',
              date: '2027-03-27 23:59:59',
              timezone: 'AoE',
              at: '2027-03-28T11:59:59.000Z',
              dateOnly: false,
              note: '',
            },
            {
              kind: 'notification',
              label: 'Notification',
              date: null,
              timezone: 'AoE',
              at: null,
              dateOnly: false,
              note: '',
            },
          ],
        },
      ],
    },
    {
      id: 'acl',
      name: 'ACL',
      categories: ['nlp'],
      editions: [
        {
          year: 2026,
          link: 'javascript:alert(1)',
          deadlines: [
            {
              kind: 'submission',
              label: 'ARR submission',
              date: '2026-02-15 23:59:59',
              timezone: 'UTC-12',
              at: '2026-02-16T11:59:59.000Z',
              dateOnly: false,
              note: '',
            },
            {
              kind: 'camera_ready',
              label: 'Camera-ready',
              date: '2029-01-01 23:59:59',
              timezone: 'UTC',
              at: '2029-01-01T23:59:59.000Z',
              dateOnly: false,
              note: '',
            },
          ],
        },
      ],
    },
  ],
};

test('deadlines become read-only all-day Paper events on their Korea-time date', () => {
  const list = deadlineEvents(data, {from: NOW - 400 * DAY, to: NOW + 400 * DAY});
  assert.deepEqual(
    list.map(e => e.title),
    [
      'ICML Abstract',
      'ICML Submission',
      'ICML Rebuttal 시작',
      'ICML Rebuttal 종료',
      'ACL Submission',
    ],
  );
  const [abstract] = list;
  // Jan 23 23:59 AoE is Jan 24 20:59 in Seoul.
  assert.deepEqual(
    [
      abstract.cal,
      abstract.origin,
      abstract.editable,
      abstract.allDay,
      abstract.start,
      abstract.end,
    ],
    ['paper', 'deadline', false, true, '2027-01-24', '2027-01-25'],
  );
  assert.equal(abstract.deadline.kst, '20:59');
  assert.equal(abstract.deadline.original, '2027-01-23 23:59 AoE (UTC-12)');
  assert.equal(abstract.deadline.link, 'https://icml.cc/Conferences/2027');
  // No announced time: 23:59 AoE, shown as such with no extra note, and 20:59 the next day in Seoul.
  assert.equal(list[2].deadline.original, '2027-03-20 23:59 AoE (UTC-12)');
  assert.equal(list[2].deadline.kst, '20:59');
  assert.equal(list[2].start, '2027-03-21');
  assert.equal(list.at(-1).deadline.link, undefined, 'only http(s) links reach the page');
  assert.equal(new Set(list.map(e => e.id)).size, list.length);
  // A deadline without a date (TBA) and one outside the window are left out.
  assert.ok(!list.some(e => /Notification|Camera/.test(e.title)));
});

test('settings turn deadlines off or leave out conferences and kinds', () => {
  const window = {from: NOW - 400 * DAY, to: NOW + 400 * DAY};
  assert.equal(
    deadlineEvents(data, {
      ...window,
      settings: {enabled: false, hiddenConferences: [], hiddenKinds: []},
    }).length,
    0,
  );
  assert.deepEqual(
    deadlineEvents(data, {
      ...window,
      settings: {enabled: true, hiddenConferences: ['acl'], hiddenKinds: ['rebuttal']},
    }).map(e => e.title),
    ['ICML Abstract', 'ICML Submission'],
  );
  const clean = validateCalendarSettings({
    ...DEFAULT_CALENDAR_SETTINGS,
    deadlines: {enabled: true, hiddenConferences: ['acl', 'acl', 'gone'], hiddenKinds: ['other']},
  });
  assert.deepEqual(clean.deadlines, {
    enabled: true,
    hiddenConferences: ['acl'],
    hiddenKinds: ['other'],
  });
  assert.throws(
    () => validateCalendarSettings({...DEFAULT_CALENDAR_SETTINGS, deadlines: {enabled: 'yes'}}),
    /학회 마감/,
  );
  assert.throws(
    () =>
      validateCalendarSettings({
        ...DEFAULT_CALENDAR_SETTINGS,
        deadlines: {enabled: true, hiddenKinds: [1]},
      }),
    /학회 마감/,
  );
});

test('the events API adds the deadlines the settings allow, read from the deadline data', async () => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'cal-dl-'));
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
    readDeadlines: async () => data,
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
  const first = await call('GET', '/api/calendar/events');
  assert.equal(first.body.events.filter(e => e.origin === 'deadline').length, 5);
  assert.equal(first.body.deadlines.generatedAt, data.generatedAt);
  const settings = await call('GET', '/api/calendar/settings');
  assert.deepEqual(
    settings.body.deadlineCatalog.conferences.map(c => c.id),
    ['icml', 'acl'],
  );
  const config = {
    ...settings.body.config,
    deadlines: {enabled: true, hiddenConferences: ['icml'], hiddenKinds: []},
  };
  assert.equal(
    (await call('PUT', '/api/calendar/settings', {config, expectedRevision: null})).status,
    200,
  );
  const after = await call('GET', '/api/calendar/events');
  assert.deepEqual(
    after.body.events.filter(e => e.origin === 'deadline').map(e => e.title),
    ['ACL Submission'],
  );
  // A user's own Paper events are never mixed up with them.
  assert.equal(
    (await call('PATCH', '/api/calendar/entries/deadline:acl-2026-submission-2026-02-16', {}))
      .status,
    404,
  );
});

test('the real deadline file gives Calendar the same moments as the deadline page', async () => {
  const real = JSON.parse(
    await readFile(new URL('../server/deadlines/deadlines.json', import.meta.url), 'utf8'),
  );
  const list = deadlineEvents(real, {from: -Infinity, to: Infinity});
  const expected = real.conferences.flatMap(c =>
    c.editions.flatMap(e => e.deadlines.filter(d => d.at)),
  );
  assert.equal(list.length, expected.length);
  for (const e of list)
    assert.equal(
      e.start,
      new Date(e.deadline.at).toLocaleDateString('sv-SE', {timeZone: 'Asia/Seoul'}),
    );
  assert.equal(new Set(list.map(e => e.id)).size, list.length);
});

test('the calendar draws deadlines like Outlook events, explains them and can hide them apart from Paper', async () => {
  // The browser places a deadline at its moment in local time, as Outlook does; the site is used in Korea.
  const zone = process.env.TZ;
  process.env.TZ = 'Asia/Seoul';
  const w = new JSDOM(calendarPage(null), {
    url: 'https://fixture.invalid/calendar?view=month&date=2027-01-01',
    runScripts: 'outside-only',
  }).window;
  w.matchMedia = () => ({matches: false});
  const own = {
    id: 'own:1',
    uid: '1',
    cal: 'paper',
    title: '실험 정리',
    allDay: true,
    start: '2027-01-24',
    end: '2027-01-25',
    revision: 'r',
    editable: true,
  };
  const events = [own, ...deadlineEvents(data, {from: NOW - 400 * DAY, to: NOW + 400 * DAY})];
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
  const source = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
  w.eval(await source('public/calendar/calendar-palette.js'));
  w.eval(await source('public/calendar/calendar-data.js'));
  w.eval(await source('public/kh-util.js'));
  w.eval(await source('public/calendar/calendar.js'));
  await new Promise(r => setTimeout(r, 20));
  const d = w.document;
  try {
    const bar = d.querySelector('.cal-event[data-origin="deadline"]');
    assert.ok(bar, 'deadline drawn');
    // In the month view it is a timed chip like an Outlook event (dot, Korea time, title), not an outlined bar.
    assert.equal(
      d.querySelector('.cal-month .cal-event[data-origin="deadline"][data-kind="bar"]'),
      null,
    );
    const chip = d.querySelector('.cal-month .cal-event[data-origin="deadline"][data-kind="chip"]');
    assert.equal(chip.querySelector('.cal-event-time')?.textContent, '20:59');
    assert.ok(
      chip
        .querySelector('.cal-event-time')
        .compareDocumentPosition(chip.querySelector('.cal-event-title')) &
        w.Node.DOCUMENT_POSITION_FOLLOWING,
    );
    assert.equal(d.querySelector('.cal-flag'), null);
    // The week view puts it in the time grid at that moment, inside one day.
    const cell = [...chip.closest('.cal-week').querySelectorAll('.cal-cell')].find(
      c => c.style.gridColumn === chip.style.gridColumn,
    );
    cell.querySelector('.cal-date').click();
    d.querySelector('[data-view-btn="week"]').click();
    const block = d.querySelector('.cal-col .cal-event[data-origin="deadline"][data-kind="block"]');
    assert.ok(block, 'deadline in the time grid');
    assert.ok(Math.abs(parseFloat(block.style.top) - (20 + 59 / 60) * 48) < 1, block.style.top); // 20:59 KST
    assert.equal(
      d.querySelectorAll(`.cal-col .cal-event[data-event="${block.dataset.event}"]`).length,
      1,
    );
    d.querySelector('[data-view-btn="month"]').click();
    d.querySelector('.cal-month .cal-event[data-origin="deadline"]').click();
    const pop = d.querySelector('[data-cal-pop]');
    assert.match(pop.textContent, /학회 마감/);
    assert.equal(pop.querySelector('h2').textContent, 'ICML 2027 Abstract');
    assert.match(pop.textContent, /20:59 KST/);
    assert.match(pop.textContent, /AoE \(UTC-12\)/);
    assert.equal(pop.querySelector('[data-pop-edit]'), null);
    assert.ok(pop.querySelector('a[href="/paper#deadlines"]'));
    const toggle = d.querySelector('[data-sources] input[value="deadline"]');
    assert.ok(toggle);
    toggle.checked = false;
    toggle.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.equal(d.querySelector('.cal-event[data-origin="deadline"]'), null);
    assert.ok(
      d.querySelector('.cal-event[data-cal="paper"]:not([data-origin])'),
      'own Paper events stay',
    );
  } finally {
    w.close();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
