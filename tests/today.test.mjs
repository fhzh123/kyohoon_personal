import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
  todayRoutes,
  validateTodayConfig,
  starredDeadlines,
  weekdayKey,
  kstDay,
  cleanUrl,
  isOnDay,
} from '../server/today/routes.mjs';
import {expandIcs} from '../server/calendar/ics.mjs';
import {todayPage} from '../views/today.mjs';
import {safeLoginDestination} from '../server/policy.mjs';

// 2026-11-30 21:00 KST, a Monday.
const NOW = Date.parse('2026-11-30T12:00:00Z');

function harness({
  access = {mode: 'local', role: 'editor', userId: 'localhost'},
  deadlines = null,
  events = [],
} = {}) {
  let rootDir;
  const ready = mkdtemp(path.join(tmpdir(), 'today-')).then(d => {
    rootDir = d;
  });
  const call = async (pathname, method = 'GET', payload) => {
    await ready;
    const handle = todayRoutes({
      authorize: async () => access,
      rootDir,
      clock: () => NOW,
      body: async () => (payload === undefined ? '' : JSON.stringify(payload)),
      send: (res, status, value) => {
        res.status = status;
        res.value = value;
      },
      readDeadlines: async () => deadlines,
      calendar: {
        eventsBetween: async () => ({
          feed: {connected: true, errors: [], fetchedAt: NOW},
          config: {colors: {}, personalTags: []},
          events,
        }),
      },
    });
    const res = {};
    const handled = await handle(
      {method, headers: {}},
      res,
      new URL(pathname, 'http://local.invalid'),
    );
    return {handled, ...res};
  };
  return {
    call,
    cleanup: async () => {
      await ready;
      await rm(rootDir, {recursive: true, force: true});
    },
  };
}

test('days and weekdays are Korean calendar days', () => {
  assert.equal(kstDay(NOW), '2026-11-30');
  assert.equal(kstDay(Date.parse('2026-11-30T15:00:00Z')), '2026-12-01');
  assert.equal(weekdayKey('2026-11-30'), 'mon');
  assert.equal(weekdayKey('2026-12-04'), 'fri');
  assert.equal(weekdayKey('2026-12-05'), null);
});

test('config keeps known conferences and safe links only', () => {
  const config = validateTodayConfig({
    routines: {mon: [{id: 'a', title: '  회의록 확인 '}]},
    links: [{id: 'l', title: '팀장 회의록', url: 'www.notion.so/x'}],
    stars: ['acl', 'acl', 'nope'],
  });
  assert.deepEqual(config.routines.mon, [{id: 'a', title: '회의록 확인'}]);
  assert.deepEqual(config.routines.fri, []);
  assert.equal(config.links[0].url, 'https://www.notion.so/x');
  assert.deepEqual(config.stars, ['acl']);
  assert.throws(() => cleanUrl('javascript:alert(1)'));
  assert.throws(() => validateTodayConfig({routines: {mon: [{id: 'a', title: ''}]}}));
});

test('starred deadlines are the next two weeks of starred conferences, soonest first', () => {
  const data = {
    organizers: {},
    conferences: [
      {
        id: 'acl',
        name: 'ACL',
        organizer: 'acl',
        editions: [
          {
            year: 2027,
            deadlines: [
              {kind: 'submission', label: 'late', at: '2026-12-20T00:00:00Z'},
              {kind: 'abstract', label: 'soon', at: '2026-12-03T00:00:00Z'},
              {kind: 'other', label: 'past', at: '2026-11-29T00:00:00Z'},
            ],
          },
        ],
      },
      {
        id: 'icml',
        name: 'ICML',
        organizer: 'imls',
        editions: [
          {year: 2027, deadlines: [{kind: 'submission', label: 'x', at: '2026-12-01T00:00:00Z'}]},
        ],
      },
    ],
  };
  const items = starredDeadlines(data, ['acl'], NOW);
  assert.deepEqual(
    items.map(d => d.label),
    ['soon'],
  );
  assert.deepEqual(
    starredDeadlines(data, ['acl', 'icml'], NOW).map(d => d.conference),
    ['icml', 'acl'],
  );
});

test('the owner ticks routines, writes to-dos, carries yesterday over and stars conferences', async t => {
  const events = [
    {
      id: 'w',
      cal: 'work',
      title: '주간 회의',
      allDay: false,
      start: '2026-11-30T01:00:00Z',
      end: '2026-11-30T02:00:00Z',
    },
    {
      id: 'p',
      cal: 'paper',
      title: 'hidden',
      allDay: false,
      start: '2026-11-30T01:00:00Z',
      end: '2026-11-30T02:00:00Z',
    },
  ];
  const {call, cleanup} = harness({events});
  t.after(cleanup);

  let r = await call('/api/today');
  assert.equal(r.status, 200);
  assert.equal(r.value.today, '2026-11-30');
  assert.equal(r.value.weekday, 'mon');
  assert.deepEqual(
    r.value.schedule.events.map(e => e.id),
    ['w'],
  );

  r = await call('/api/today/config', 'PUT', {
    config: {routines: {mon: [{id: 'r1', title: '안건 정리'}]}, links: [], stars: ['acl']},
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.value.config.stars, [], 'the editor form never sets stars');

  r = await call('/api/today/checks', 'POST', {day: '2026-11-30', routineId: 'r1', checked: true});
  assert.deepEqual(r.value.checks, ['r1']);
  r = await call('/api/today/checks', 'POST', {day: '2026-11-29', routineId: 'r1', checked: true});
  assert.equal(r.status, 409);

  const old = (
    await call('/api/today/tasks', 'POST', {kind: 'morning', title: '어제 일', day: '2026-11-29'})
  ).value.task;
  const due = (
    await call('/api/today/tasks', 'POST', {kind: 'dated', title: '서류 제출', day: '2026-12-03'})
  ).value.task;
  assert.equal(
    (await call('/api/today/tasks', 'POST', {kind: 'morning', title: ' ', day: '2026-11-30'}))
      .status,
    400,
  );
  const doneOld = (
    await call('/api/today/tasks', 'POST', {kind: 'morning', title: '끝낸 일', day: '2026-11-29'})
  ).value.task;
  assert.equal((await call('/api/today/tasks/' + doneOld.id, 'PATCH', {done: true})).status, 200);
  // Opening Today moves yesterday's unfinished to-do onto today by itself, and only once.
  for (let i = 0; i < 2; i++) {
    r = await call('/api/today');
    const mine = r.value.tasks.filter(x => x.kind === 'morning');
    assert.deepEqual(
      mine.map(x => [x.title, x.day]),
      [['어제 일', '2026-11-30']],
      'the unfinished one comes along once; the finished one stays on its day',
    );
  }
  assert.equal((await call('/api/today/tasks/carry', 'POST', {ids: [old.id]})).status, 404);
  r = await call('/api/today/tasks/' + due.id, 'PATCH', {done: true});
  assert.equal(r.value.task.done, true);

  r = await call('/api/today/stars', 'PUT', {conference: 'coling', starred: true});
  assert.deepEqual(r.value.stars, ['coling']);
  r = await call('/api/today');
  assert.deepEqual(r.value.checks, ['r1']);
  assert.deepEqual(r.value.config.stars, ['coling']);
  assert.deepEqual(r.value.tasks.map(x => x.title).sort(), ['서류 제출', '어제 일']);
  assert.equal((await call('/api/today/tasks/' + old.id, 'DELETE')).status, 200);
});

test('only the owner opens Today', async t => {
  for (const access of [
    null,
    {mode: 'supabase', role: 'editor', isOwner: false},
    {mode: 'supabase', role: 'selectstar_reader', isOwner: true},
  ]) {
    const {call, cleanup} = harness({access});
    t.after(cleanup);
    const r = await call('/api/today');
    assert.equal(r.status, access ? 403 : 401);
  }
  assert.equal(safeLoginDestination('/today'), '/today');
  assert.match(todayPage({mode: 'local'}), /data-td-app/);
});

test('an all-day event shows only on its own days: the end date is the day after the last one', async t => {
  // What Outlook publishes for a day off on Mon 30 Nov, and the events around it. Today is 30 Nov.
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:off',
    'SUMMARY:연차',
    'DTSTART;VALUE=DATE:20261130',
    'DTEND;VALUE=DATE:20261201',
    'X-MICROSOFT-CDO-ALLDAYEVENT:TRUE',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:before',
    'SUMMARY:어제 종일',
    'DTSTART;VALUE=DATE:20261129',
    'DTEND;VALUE=DATE:20261130',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:after',
    'SUMMARY:내일 종일',
    'DTSTART;VALUE=DATE:20261201',
    'DTEND;VALUE=DATE:20261202',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:trip',
    'SUMMARY:출장',
    'DTSTART;VALUE=DATE:20261128',
    'DTEND;VALUE=DATE:20261202',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const start = Date.parse('2026-11-30T00:00:00+09:00'),
    end = start + 864e5;
  const feed = expandIcs(ics, {cal: 'work', from: start, to: end});
  // The feed itself is padded by a day each side, so yesterday's and tomorrow's come along...
  assert.deepEqual(feed.map(e => e.id).sort(), [
    'work:after:2026-12-01',
    'work:before:2026-11-29',
    'work:off:2026-11-30',
    'work:trip:2026-11-28',
  ]);
  const own = [
    {
      id: 'own:a',
      cal: 'personal',
      title: '어제 개인',
      allDay: true,
      start: '2026-11-29',
      end: '2026-11-30',
    },
    {
      id: 'own:b',
      cal: 'personal',
      title: '오늘 개인',
      allDay: true,
      start: '2026-11-30',
      end: '2026-12-01',
    },
    {
      id: 'own:c',
      cal: 'personal',
      title: '어젯밤 끝난 일정',
      allDay: false,
      start: '2026-11-29T14:00:00Z',
      end: '2026-11-29T15:00:00Z',
    },
  ];
  const {call, cleanup} = harness({events: [...feed, ...own]});
  t.after(cleanup);
  const r = await call('/api/today');
  // ...and Today keeps only the ones on 30 Nov: the day off, the trip that runs through it, today's own event.
  assert.deepEqual(r.value.schedule.events.map(e => e.id).sort(), [
    'own:b',
    'work:off:2026-11-30',
    'work:trip:2026-11-28',
  ]);
});

test('isOnDay treats the all-day end as exclusive and timed events by overlap', () => {
  const start = Date.parse('2026-12-01T00:00:00+09:00'),
    end = start + 864e5,
    day = '2026-12-01';
  const allDay = (s, e) => ({allDay: true, start: s, end: e});
  assert.equal(
    isOnDay(allDay('2026-11-30', '2026-12-01'), day, start, end),
    false,
    'ended yesterday',
  );
  assert.equal(isOnDay(allDay('2026-12-01', '2026-12-02'), day, start, end), true);
  assert.equal(
    isOnDay(allDay('2026-11-30', '2026-12-03'), day, start, end),
    true,
    'multi-day through today',
  );
  assert.equal(
    isOnDay(allDay('2026-12-02', '2026-12-03'), day, start, end),
    false,
    'starts tomorrow',
  );
  const timed = (s, e) => ({allDay: false, start: s, end: e});
  assert.equal(
    isOnDay(timed('2026-11-30T14:00:00Z', '2026-11-30T15:00:00Z'), day, start, end),
    false,
    'ends at midnight Korea time',
  );
  assert.equal(
    isOnDay(timed('2026-11-30T14:00:00Z', '2026-11-30T16:00:00Z'), day, start, end),
    true,
    'runs past midnight',
  );
});

test('a quick link shows the mark of its site instead of the address', async () => {
  const {readFile, access} = await import('node:fs/promises');
  const source = await readFile(new URL('../public/today/today.js', import.meta.url), 'utf8');
  const body = source.match(/function linkSite\(url\) \{[\s\S]*?\n  \}\n/)[0];
  const linkSite = new Function(body + 'return linkSite;')();
  const kind = url => linkSite(url).kind;
  assert.equal(kind('https://app.notion.com/p/abc'), 'notion');
  assert.equal(kind('https://www.notion.so/x'), 'notion');
  assert.equal(kind('https://team.notion.site/x'), 'notion');
  assert.equal(kind('notion://www.notion.so/x'), 'notion');
  assert.equal(kind('https://infra.selectstar.ai/board'), 'selectstar');
  assert.equal(
    kind('https://selectstar.notion.site/x'),
    'notion',
    'a Notion page wins over the company name',
  );
  assert.equal(kind('https://notnotion.com/x'), 'web');
  assert.equal(kind('https://github.com/fhzh123'), 'github');
  assert.equal(kind('https://gist.github.com/x'), 'github');
  assert.equal(kind('https://fhzh123.github.io/x'), 'github');
  assert.equal(kind('https://notgithub.com/x'), 'web');
  assert.deepEqual(linkSite('https://www.gitlab.com/x'), {kind: 'web', name: 'gitlab.com'});
  await access(new URL('../public/icons/notion.svg', import.meta.url));
  await access(new URL('../public/icons/selectstar-mark.png', import.meta.url));
  await access(new URL('../public/icons/github.svg', import.meta.url));
});
