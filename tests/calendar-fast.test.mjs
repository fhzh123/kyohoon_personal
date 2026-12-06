import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {calendarRoutes} from '../server/calendar/routes.mjs';
import {todayRoutes} from '../server/today/routes.mjs';
import {expandIcs} from '../server/calendar/ics.mjs';

// The Calendar and Today answer first with what the server already has (`?fast=1`) and fetch
// Outlook behind it; the page then asks again without `fast` to get the new copy.

const NOW = Date.UTC(2026, 11, 5, 1); // 10:00 in Seoul
const feed = (title, start = '20261205T020000Z') =>
  `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${title}@x\r\nSUMMARY:${title}\r\nDTSTART:${start}\r\nDTEND:20261205T030000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
const owner = {mode: 'local', role: 'editor'};
const environment = {
  CALENDAR_ICS_WORK: 'https://outlook.example/work.ics',
  CALENDAR_ICS_PAPER: 'https://outlook.example/paper.ics',
  CALENDAR_ICS_PERSONAL: 'https://outlook.example/personal.ics',
};
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

async function setup() {
  let now = NOW,
    version = 1;
  const fetched = [];
  const fetcher = async url => {
    fetched.push(String(url).split('/').pop());
    return new Response(feed(`회의 v${version}`));
  };
  const rootDir = await mkdtemp(path.join(tmpdir(), 'cal-fast-'));
  const send = (res, status, value) => {
    res.status = status;
    res.body = value;
  };
  const calendar = calendarRoutes({
    authorize: async () => owner,
    send,
    body: async () => '',
    environment,
    fetcher,
    clock: () => now,
    rootDir,
  });
  const today = todayRoutes({
    authorize: async () => owner,
    send,
    body: async () => '',
    clock: () => now,
    rootDir,
    calendar,
  });
  const get = async (handler, url) => {
    const res = {};
    assert.equal(
      await handler(
        Object.assign(Readable.from([]), {method: 'GET', url, headers: {}}),
        res,
        new URL('https://x.invalid' + url),
      ),
      true,
    );
    assert.equal(res.status, 200);
    return res.body;
  };
  return {
    calendar: url => get(calendar, url),
    today: url => get(today, url),
    fetched,
    later: ms => {
      now += ms;
    },
    bump: () => {
      version++;
    },
  };
}
const outlookTitles = body =>
  (body.schedule?.events || body.events).filter(e => e.cal === 'work').map(e => e.title);

test('the first answer does not wait for Outlook, and the second one has it', async () => {
  const s = await setup();
  const first = await s.calendar('/api/calendar/events?fast=1');
  assert.equal(first.refreshing, true);
  assert.deepEqual(outlookTitles(first), []);
  const second = await s.calendar('/api/calendar/events');
  assert.equal(second.refreshing, undefined);
  assert.deepEqual(outlookTitles(second), ['회의 v1']);
  // Each feed was fetched once: the second ask joined the fetch the first one started.
  assert.deepEqual(s.fetched.sort(), ['paper.ics', 'personal.ics', 'work.ics']);
});

test('an older copy is shown at once while a new one is fetched', async () => {
  const s = await setup();
  await s.calendar('/api/calendar/events');
  s.fetched.length = 0;
  s.later(60e3);
  const fresh = await s.calendar('/api/calendar/events?fast=1');
  assert.deepEqual([fresh.refreshing, s.fetched.length], [undefined, 0]); // under five minutes: nothing is fetched
  s.bump();
  s.later(10 * 60e3);
  const stale = await s.calendar('/api/calendar/events?fast=1');
  assert.equal(stale.refreshing, true);
  assert.deepEqual(outlookTitles(stale), ['회의 v1']);
  await settle();
  assert.deepEqual(outlookTitles(await s.calendar('/api/calendar/events?fast=1')), ['회의 v2']);
});

test('Today reads only the Outlook feeds it shows', async () => {
  const s = await setup();
  const first = await s.today('/api/today?fast=1');
  assert.equal(first.schedule.refreshing, true);
  const second = await s.today('/api/today');
  assert.equal(second.schedule.refreshing, undefined);
  assert.deepEqual(outlookTitles(second), ['회의 v1']);
  assert.deepEqual(s.fetched.sort(), ['personal.ics', 'work.ics']);
});

test('a feed expands the same in any order of windows, across daylight saving changes', () => {
  const text =
    'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:ny@x\r\nSUMMARY:NY\r\nDTSTART;TZID=Eastern Standard Time:20260301T093000\r\nDTEND;TZID=Eastern Standard Time:20260301T103000\r\nRRULE:FREQ=WEEKLY;COUNT=4\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
  const all = {cal: 'work', from: Date.UTC(2026, 1, 1), to: Date.UTC(2026, 4, 1)};
  const starts = expandIcs(text, all).map(e => e.start);
  // 09:30 in New York is 14:30 UTC before 8 March and 13:30 UTC after it.
  assert.deepEqual(starts, [
    '2026-03-01T14:30:00.000Z',
    '2026-03-08T13:30:00.000Z',
    '2026-03-15T13:30:00.000Z',
    '2026-03-22T13:30:00.000Z',
  ]);
  assert.deepEqual(
    expandIcs(text, {...all, from: Date.UTC(2026, 2, 10)}).map(e => e.start),
    starts.slice(2),
  );
  assert.deepEqual(
    expandIcs(text, all).map(e => e.start),
    starts,
  );
});
