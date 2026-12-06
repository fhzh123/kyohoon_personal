import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {readFile, mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  calendarRoutes,
  validateEntry,
  validateCalendarSettings,
  rowToEvent,
  resetTagColumnCheck,
  PALETTE_KEYS,
  DEFAULT_CALENDAR_SETTINGS,
} from '../server/calendar/routes.mjs';

const owner = {mode: 'local', role: 'editor'};

async function setup(access = owner) {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'cal-store-'));
  const routes = calendarRoutes({
    authorize: async () => access,
    send: (res, status, value) => {
      res.status = status;
      res.body = value;
    },
    body: async req => req.payload ?? '',
    environment: {},
    rootDir,
    clock: () => Date.UTC(2026, 10, 28, 3),
  });
  return async (method, url, payload) => {
    const req = Object.assign(Readable.from([]), {
      method,
      url,
      headers: {},
      payload: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const res = {};
    assert.equal(await routes(req, res, new URL('https://x.invalid' + url)), true);
    return res;
  };
}

test('an all-day event keeps its dates and a timed one its instant', () => {
  const allDay = validateEntry({
    cal: 'paper',
    title: ' 마감 ',
    allDay: true,
    start: '2026-12-01',
    end: '2026-12-02',
  });
  assert.equal(allDay.title, '마감');
  assert.equal(allDay.starts_at, '2026-11-30T15:00:00.000Z'); // midnight in Seoul
  const back = rowToEvent({id: 'a', ...allDay, revision: 'r'});
  assert.deepEqual(
    [back.start, back.end, back.allDay, back.editable],
    ['2026-12-01', '2026-12-02', true, true],
  );
  const timed = validateEntry({
    cal: 'personal',
    title: 'PT',
    start: '2026-11-28T19:00:00+09:00',
    end: '2026-11-28T20:00:00+09:00',
  });
  assert.equal(rowToEvent({id: 'b', ...timed, revision: 'r'}).start, '2026-11-28T10:00:00.000Z');
});

test('events are checked before they are stored', () => {
  const base = {cal: 'personal', title: 'x', allDay: true, start: '2026-12-01', end: '2026-12-02'};
  assert.throws(() => validateEntry({...base, cal: 'work'}), /Personal이나 Paper/);
  assert.throws(() => validateEntry({...base, title: '  '}), /제목/);
  assert.throws(() => validateEntry({...base, title: 'x'.repeat(201)}), /200자/);
  assert.throws(() => validateEntry({...base, start: '2026-02-30'}), /날짜/);
  assert.throws(() => validateEntry({...base, end: '2026-12-01'}), /늦어야/);
  assert.throws(
    () => validateEntry({...base, allDay: false, start: 'tomorrow', end: 'later'}),
    /시간/,
  );
  assert.throws(() => validateEntry({...base, end: '2028-12-01'}), /400일/);
});

test('calendar settings need every calendar once and colours from the palette', async () => {
  assert.deepEqual(validateCalendarSettings(DEFAULT_CALENDAR_SETTINGS), DEFAULT_CALENDAR_SETTINGS);
  assert.deepEqual(DEFAULT_CALENDAR_SETTINGS.order, ['personal', 'work', 'paper']);
  assert.throws(
    () =>
      validateCalendarSettings({
        ...DEFAULT_CALENDAR_SETTINGS,
        order: ['personal', 'personal', 'paper'],
      }),
    /순서/,
  );
  assert.throws(
    () =>
      validateCalendarSettings({
        ...DEFAULT_CALENDAR_SETTINGS,
        colors: {...DEFAULT_CALENDAR_SETTINGS.colors, work: '#ff0000'},
      }),
    /색상/,
  );
  // The browser palette and the server list must name the same colours.
  const context = {window: {}};
  vm.runInNewContext(
    await readFile(new URL('../public/calendar/calendar-palette.js', import.meta.url), 'utf8'),
    context,
  );
  assert.deepEqual(Object.keys(context.window.CalendarPalette.colors), PALETTE_KEYS);
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.window.CalendarPalette.defaults)),
    DEFAULT_CALENDAR_SETTINGS,
  );
});

test('the owner adds, edits and deletes events; stale edits are refused', async () => {
  const call = await setup();
  const created = await call('POST', '/api/calendar/entries', {
    cal: 'personal',
    title: '수영',
    start: '2026-11-29T07:00:00+09:00',
    end: '2026-11-29T08:00:00+09:00',
    place: '구민 수영장',
  });
  assert.equal(created.status, 201);
  const {uid, revision} = created.body.event;
  const listed = await call('GET', '/api/calendar/events');
  assert.equal(listed.body.store.ready, true);
  assert.deepEqual(
    listed.body.events.filter(e => !e.origin).map(e => e.title),
    ['수영'],
  );
  assert.deepEqual(listed.body.settings.config, DEFAULT_CALENDAR_SETTINGS);
  const edit = {
    cal: 'paper',
    title: '리뷰',
    start: '2026-11-29T07:00:00+09:00',
    end: '2026-11-29T09:00:00+09:00',
  };
  const edited = await call('PATCH', '/api/calendar/entries/' + uid, {
    ...edit,
    expectedRevision: revision,
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.event.cal, 'paper');
  assert.equal(
    (await call('PATCH', '/api/calendar/entries/' + uid, {...edit, expectedRevision: revision}))
      .status,
    409,
  );
  assert.equal((await call('DELETE', '/api/calendar/entries/' + uid)).status, 200);
  assert.equal((await call('DELETE', '/api/calendar/entries/' + uid)).status, 404);
  assert.equal((await call('PATCH', '/api/calendar/entries/not-a-uuid', edit)).status, 404);
  assert.equal((await call('POST', '/api/calendar/entries', {...edit, cal: 'work'})).status, 400);
});

test('settings save with a revision check', async () => {
  const call = await setup();
  const first = await call('GET', '/api/calendar/settings');
  assert.equal(first.body.revision, null);
  // A row saved before the deadline settings existed reads back with them turned on.
  const old = {
    order: ['paper', 'personal', 'work'],
    colors: {...DEFAULT_CALENDAR_SETTINGS.colors, personal: 'violet'},
  };
  const config = {
    ...old,
    personalTags: DEFAULT_CALENDAR_SETTINGS.personalTags,
    deadlines: DEFAULT_CALENDAR_SETTINGS.deadlines,
    monthSort: 'calendar',
  };
  const saved = await call('PUT', '/api/calendar/settings', {config: old, expectedRevision: null});
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.config, config);
  assert.equal(
    (await call('PUT', '/api/calendar/settings', {config, expectedRevision: null})).status,
    409,
  );
  assert.equal(
    (await call('PUT', '/api/calendar/settings', {config, expectedRevision: saved.body.revision}))
      .status,
    200,
  );
  assert.deepEqual((await call('GET', '/api/calendar/events')).body.settings.config, config);
});

test('only the owner reaches the calendar API', async () => {
  const anonymous = await setup(null);
  assert.equal((await anonymous('POST', '/api/calendar/entries', {})).status, 401);
  assert.equal((await anonymous('GET', '/api/calendar/settings')).status, 401);
  const member = await setup({mode: 'supabase', role: 'editor', isOwner: false});
  assert.equal((await member('GET', '/api/calendar/events')).status, 403);
  assert.equal(
    (await member('DELETE', '/api/calendar/entries/3f0c1f8e-2b8a-4c43-9d55-0f0f0f0f0f0f')).status,
    403,
  );
  const reader = await setup({mode: 'supabase', role: 'selectstar_reader', isOwner: false});
  assert.equal((await reader('PUT', '/api/calendar/settings', {})).status, 403);
});

test('Personal events keep one of three categories; Paper has none', async () => {
  const base = {title: 'x', allDay: true, start: '2026-12-01', end: '2026-12-02'};
  assert.equal(validateEntry({...base, cal: 'personal'}).tag, 't1');
  assert.equal(validateEntry({...base, cal: 'personal', tag: 't3'}).tag, 't3');
  assert.equal(validateEntry({...base, cal: 'paper', tag: 't3'}).tag, '');
  assert.throws(() => validateEntry({...base, cal: 'personal', tag: 'pink'}), /분류/);
  // A row stored before categories existed reads as the first one.
  assert.equal(
    rowToEvent({id: 'a', ...validateEntry({...base, cal: 'personal'}), tag: '', revision: 'r'}).tag,
    't1',
  );
  assert.equal(
    'tag' in rowToEvent({id: 'b', ...validateEntry({...base, cal: 'paper'}), revision: 'r'}),
    false,
  );

  const call = await setup();
  const created = await call('POST', '/api/calendar/entries', {
    cal: 'personal',
    tag: 't3',
    title: '친구 저녁',
    start: '2026-11-29T19:00:00+09:00',
    end: '2026-11-29T21:00:00+09:00',
  });
  assert.equal(created.body.event.tag, 't3');
  const listed = await call('GET', '/api/calendar/events');
  assert.equal(listed.body.events.find(e => e.title === '친구 저녁').tag, 't3');
  assert.equal(listed.body.store.tags, true);
});

test('category names and colours are checked, and old settings get the defaults', () => {
  const tags = DEFAULT_CALENDAR_SETTINGS.personalTags;
  assert.deepEqual(
    tags.map(t => [t.id, t.name, t.color]),
    [
      ['t1', '기본', undefined],
      ['t2', '기념일', 'pink'],
      ['t3', '약속', 'navy'],
    ],
  );
  const named = validateCalendarSettings({
    ...DEFAULT_CALENDAR_SETTINGS,
    personalTags: [
      {id: 't1', name: ' 일상 '},
      {id: 't2', name: '가족', color: 'red'},
      {id: 't3', name: '친구', color: 'teal'},
    ],
  });
  assert.deepEqual(named.personalTags, [
    {id: 't1', name: '일상'},
    {id: 't2', name: '가족', color: 'red'},
    {id: 't3', name: '친구', color: 'teal'},
  ]);
  assert.throws(
    () => validateCalendarSettings({...DEFAULT_CALENDAR_SETTINGS, personalTags: tags.slice(0, 2)}),
    /분류/,
  );
  assert.throws(
    () =>
      validateCalendarSettings({
        ...DEFAULT_CALENDAR_SETTINGS,
        personalTags: [tags[0], {...tags[1], color: '#ff00aa'}, tags[2]],
      }),
    /분류/,
  );
  assert.throws(
    () =>
      validateCalendarSettings({
        ...DEFAULT_CALENDAR_SETTINGS,
        personalTags: [tags[0], {...tags[1], name: '  '}, tags[2]],
      }),
    /이름/,
  );
  const {personalTags, ...old} = DEFAULT_CALENDAR_SETTINGS;
  assert.deepEqual(validateCalendarSettings(old).personalTags, tags);
});

test('before the tag column exists in Supabase, events are read and saved without it', async () => {
  resetTagColumnCheck();
  const rows = [],
    seen = [];
  const reply = (status, value) =>
    new Response(JSON.stringify(value), {status, headers: {'content-type': 'application/json'}});
  const authFetch = async (p, options = {}) => {
    seen.push(`${options.method || 'GET'} ${p}`);
    const body = options.body ? JSON.parse(options.body) : null;
    if (p.startsWith('/rest/v1/calendar_settings')) return reply(200, []);
    if (/select=[^&]*\btag\b/.test(p))
      return reply(400, {code: '42703', message: 'column calendar_events.tag does not exist'});
    if (body && 'tag' in body)
      return reply(400, {
        code: 'PGRST204',
        message: "Could not find the 'tag' column of 'calendar_events' in the schema cache",
      });
    if (options.method === 'POST') {
      rows.push(body);
      return reply(201, [body]);
    }
    return reply(200, rows);
  };
  let now = Date.UTC(2026, 10, 28, 3);
  const routes = calendarRoutes({
    authorize: async () => ({mode: 'supabase', role: 'editor', isOwner: true, token: 't'}),
    send: (res, status, value) => {
      res.status = status;
      res.body = value;
    },
    body: async req => req.payload ?? '',
    environment: {},
    rootDir: await mkdtemp(path.join(tmpdir(), 'cal-tag-')),
    clock: () => now,
    authFetch,
    bearer: () => ({}),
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
  const created = await call('POST', '/api/calendar/entries', {
    cal: 'personal',
    tag: 't2',
    title: '저녁',
    start: '2026-11-29T19:00:00+09:00',
    end: '2026-11-29T21:00:00+09:00',
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.event.tag, 't1');
  const listed = await call('GET', '/api/calendar/events');
  assert.equal(listed.status, 200);
  assert.deepEqual([listed.body.store.ready, listed.body.store.tags], [true, false]);
  assert.equal(listed.body.events.find(e => e.title === '저녁').cal, 'personal');
  // Once the column was found missing, the next requests do not ask for it again for a while.
  const before = seen.length;
  await call('GET', '/api/calendar/events');
  assert.ok(seen.slice(before).every(line => !/\btag\b/.test(line)));
  // Later the column is looked for again.
  now += 6 * 60e3;
  const later = seen.length;
  await call('GET', '/api/calendar/events');
  assert.ok(seen.slice(later).some(line => /select=[^&]*\btag\b/.test(line)));
  resetTagColumnCheck();
});
