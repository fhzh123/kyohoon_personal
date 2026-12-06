import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtemp, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {calendarRoutes} from '../server/calendar/routes.mjs';
import {
  toGoogleEvent,
  planSync,
  importedEvents,
  GOOGLE_SCOPES,
} from '../server/calendar/google.mjs';
import {settingsPage} from '../views/settings.mjs';

const row = (id, fields = {}) => ({
  id,
  cal: 'personal',
  title: '수영',
  all_day: false,
  starts_at: '2026-11-29T22:00:00.000Z',
  ends_at: '2026-11-29T23:00:00.000Z',
  place: '',
  note: '',
  revision: 'r',
  ...fields,
});
const copy = (googleId, r) => ({id: googleId, status: 'confirmed', ...toGoogleEvent(r)});

test('a stored event becomes a Google event in Korea time, all-day ones as dates', () => {
  const timed = toGoogleEvent(row('a', {place: '구민 수영장', note: '수모 챙기기'}));
  assert.deepEqual(timed.start, {dateTime: '2026-11-29T22:00:00.000Z', timeZone: 'Asia/Seoul'});
  assert.equal(timed.location, '구민 수영장');
  assert.equal(timed.description, '수모 챙기기');
  assert.equal(timed.extendedProperties.private.kh, '1');
  assert.equal(timed.extendedProperties.private.khId, 'a');
  // Stored all-day events are Korea-time midnights; Google gets the plain dates, end exclusive.
  const allDay = toGoogleEvent(
    row('b', {
      all_day: true,
      starts_at: '2026-11-30T15:00:00.000Z',
      ends_at: '2026-12-01T15:00:00.000Z',
    }),
  );
  assert.deepEqual([allDay.start, allDay.end], [{date: '2026-12-01'}, {date: '2026-12-02'}]);
  assert.equal(allDay.location, undefined);
  // The signature changes with the content, not with the revision.
  assert.equal(
    toGoogleEvent(row('a', {revision: 'x'})).extendedProperties.private.khSig,
    toGoogleEvent(row('a')).extendedProperties.private.khSig,
  );
  assert.notEqual(
    toGoogleEvent(row('a', {title: '헬스'})).extendedProperties.private.khSig,
    toGoogleEvent(row('a')).extendedProperties.private.khSig,
  );
});

test('a sync adds what Google lacks, fixes what changed and removes what is gone', () => {
  const a = row('a'),
    b = row('b', {title: '헬스'}),
    c = row('c', {cal: 'paper', title: '리뷰'});
  const items = [
    copy('g1', a), // current
    copy('g2', row('b')), // old title
    copy('g3', row('gone')), // deleted on the site
    copy('g4', a), // a second copy of a
    {id: 'mine', status: 'confirmed', summary: '구글에서 직접 넣은 일정'}, // not the site's: left alone
    {...copy('g5', c), status: 'cancelled'},
  ];
  const plan = planSync([a, b, c], items, {personal: true, paper: true});
  assert.deepEqual(
    plan.insert.map(r => r.id),
    ['c'],
  );
  assert.deepEqual(
    plan.update.map(([id, r]) => [id, r.id]),
    [['g2', 'b']],
  );
  assert.deepEqual(plan.remove, ['g3', 'g4']);
  // Paper switched off: its copies go, and none are made.
  const off = planSync([a, c], [copy('g1', a), copy('g6', c)], {personal: true, paper: false});
  assert.deepEqual([off.insert, off.update, off.remove], [[], [], ['g6']]);
});

test("events read from Google skip the site's own copies, cancelled and declined ones", () => {
  const events = importedEvents(
    [
      {
        id: 'x1',
        status: 'confirmed',
        summary: '점심',
        start: {dateTime: '2026-12-03T12:00:00+09:00'},
        end: {dateTime: '2026-12-03T13:00:00+09:00'},
        location: '을지로',
        description: '<b>예약</b><br>2명',
      },
      {
        id: 'x2',
        status: 'confirmed',
        summary: '휴가',
        start: {date: '2026-12-24'},
        end: {date: '2026-12-26'},
      },
      {
        id: 'x3',
        status: 'cancelled',
        summary: '취소',
        start: {date: '2026-12-24'},
        end: {date: '2026-12-25'},
      },
      {
        id: 'x4',
        status: 'confirmed',
        summary: '사이트 일정',
        start: {date: '2026-12-24'},
        end: {date: '2026-12-25'},
        extendedProperties: {private: {kh: '1'}},
      },
      {
        id: 'x5',
        status: 'confirmed',
        summary: '거절',
        start: {dateTime: '2026-12-03T15:00:00+09:00'},
        end: {dateTime: '2026-12-03T16:00:00+09:00'},
        attendees: [{self: true, responseStatus: 'declined'}],
      },
    ],
    'me@gmail.com',
  );
  assert.deepEqual(
    events.map(e => e.title),
    ['점심', '휴가'],
  );
  assert.deepEqual(
    [events[0].start, events[0].cal, events[0].origin, events[0].editable, events[0].note],
    ['2026-12-03T03:00:00.000Z', 'personal', 'google', false, '예약\n2명'],
  );
  assert.deepEqual(
    [events[1].allDay, events[1].start, events[1].end],
    [true, '2026-12-24', '2026-12-26'],
  );
});

// ---------------------------------------------------------------- the whole flow against a fake Google
function fakeGoogle() {
  const calendars = new Map([
    [
      'me@gmail.com',
      [
        {
          id: 'p1',
          status: 'confirmed',
          summary: 'Timeblocks에서 넣은 일정',
          start: {dateTime: '2026-11-30T10:00:00+09:00'},
          end: {dateTime: '2026-11-30T11:00:00+09:00'},
        },
      ],
    ],
  ]);
  const log = [];
  let seq = 0;
  const reply = (status, value) =>
    new Response(value == null ? null : JSON.stringify(value), {
      status,
      headers: {'Content-Type': 'application/json'},
    });
  const fetcher = async (href, options = {}) => {
    const url = new URL(href),
      method = options.method || 'GET';
    log.push(`${method} ${url.pathname}`);
    if (url.href.startsWith('https://oauth2.googleapis.com/token')) {
      const form = new URLSearchParams(options.body);
      if (form.get('grant_type') === 'authorization_code') {
        assert.equal(form.get('code'), 'the-code');
        assert.equal(
          form.get('redirect_uri'),
          'https://www.kyohoon.app/api/calendar/google/callback',
        );
        return reply(200, {
          access_token: 'at',
          expires_in: 3600,
          refresh_token: 'rt-secret',
          scope: GOOGLE_SCOPES.join(' '),
        });
      }
      return reply(200, {access_token: 'at', expires_in: 3600});
    }
    if (url.href.startsWith('https://oauth2.googleapis.com/revoke')) return reply(200, {});
    assert.equal(options.headers.Authorization, 'Bearer at');
    const p = decodeURIComponent(url.pathname.replace('/calendar/v3', ''));
    if (p === '/users/me/calendarList/primary')
      return reply(200, {id: 'me@gmail.com', primary: true});
    if (p === '/users/me/calendarList')
      return reply(200, {
        items: [...calendars.keys()].map(id => ({
          id,
          summary: id === 'me@gmail.com' ? '내 캘린더' : 'kyohoon.app',
          primary: id === 'me@gmail.com',
        })),
      });
    if (p === '/calendars' && method === 'POST') {
      calendars.set('app@group.calendar.google.com', []);
      return reply(200, {id: 'app@group.calendar.google.com'});
    }
    const m = /^\/calendars\/([^/]+)(?:\/events(?:\/([^/]+))?)?$/.exec(p);
    const list = m && calendars.get(m[1]);
    if (!list) return reply(404, {error: {code: 404}});
    if (!p.includes('/events')) return reply(200, {id: m[1]});
    if (method === 'GET') {
      const filters = url.searchParams.getAll('privateExtendedProperty').map(x => x.split('='));
      return reply(200, {
        items: list.filter(
          e =>
            e.status !== 'cancelled' &&
            filters.every(([k, v]) => e.extendedProperties?.private?.[k] === v),
        ),
      });
    }
    if (method === 'POST') {
      const e = {...JSON.parse(options.body), id: 'g' + ++seq};
      list.push(e);
      return reply(200, e);
    }
    const i = list.findIndex(e => e.id === m[2]);
    if (i < 0) return reply(404, {error: {code: 404}});
    if (method === 'PUT') {
      list[i] = {...JSON.parse(options.body), id: m[2]};
      return reply(200, list[i]);
    }
    if (method === 'DELETE') {
      list[i] = {...list[i], status: 'cancelled'};
      return reply(204);
    }
    return reply(400, {});
  };
  return {calendars, log, fetcher, app: () => calendars.get('app@group.calendar.google.com') || []};
}

async function setup(google) {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'cal-google-'));
  const routes = calendarRoutes({
    authorize: async () => ({mode: 'local', role: 'editor', userId: 'localhost'}),
    send: (res, status, value) => {
      res.status = status;
      res.body = value;
    },
    body: async req => req.payload ?? '',
    environment: {
      VERCEL: '1',
      GOOGLE_CLIENT_ID: 'cid',
      GOOGLE_CLIENT_SECRET: 'secret',
      PAPER_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    },
    fetcher: google.fetcher,
    rootDir,
    clock: () => Date.UTC(2026, 10, 28, 3),
  });
  const call = async (method, url, payload, headers = {}) => {
    const req = Object.assign(Readable.from([]), {
      method,
      url,
      headers: {host: 'www.kyohoon.app', ...headers},
      socket: {},
      payload:
        typeof payload === 'string'
          ? payload
          : payload === undefined
            ? undefined
            : JSON.stringify(payload),
    });
    const res = {
      headers: {},
      writeHead(status, headers) {
        this.status = status;
        Object.assign(this.headers, headers);
      },
      end(value) {
        this.text = value;
      },
    };
    assert.equal(await routes(req, res, new URL('https://www.kyohoon.app' + url)), true);
    return res;
  };
  return {call, rootDir};
}

test('the owner connects Google, events go to the kyohoon.app calendar and Google events come back read-only', async () => {
  const google = fakeGoogle();
  const {call, rootDir} = await setup(google);
  const before = await call('POST', '/api/calendar/entries', {
    cal: 'personal',
    title: '수영',
    start: '2026-11-29T07:00:00+09:00',
    end: '2026-11-29T08:00:00+09:00',
  });
  assert.equal(before.body.google, 'off');
  assert.deepEqual((await call('GET', '/api/calendar/google')).body, {
    configured: true,
    encryptionReady: true,
    calendarName: 'kyohoon.app',
    connected: false,
  });

  // Sign-in: the site sends the owner to Google with a one-time state.
  const start = await call('GET', '/api/calendar/google/connect');
  assert.equal(start.status, 303);
  const to = new URL(start.headers.Location);
  assert.equal(to.origin + to.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(to.searchParams.get('access_type'), 'offline');
  assert.deepEqual(to.searchParams.get('scope').split(' '), GOOGLE_SCOPES);
  const st = to.searchParams.get('state');
  assert.match(
    start.headers['Set-Cookie'],
    new RegExp(`kh_gstate=${st}; Path=/api/calendar/google; HttpOnly; SameSite=Lax`),
  );

  // Google comes back without the site's cookies; the page posts the code back from the site itself.
  const bounce = await call('GET', `/api/calendar/google/callback?code=the-code&state=${st}`);
  assert.equal(bounce.status, 200);
  assert.match(bounce.text, /action="\/api\/calendar\/google\/finish"/);
  // no-referrer would make the browser post with `Origin: null`, which the site's same-origin check refuses.
  assert.equal(bounce.headers['Referrer-Policy'], 'same-origin');

  // A wrong state is refused.
  const wrong = await call('POST', '/api/calendar/google/finish', `code=the-code&state=nope`, {
    cookie: `kh_gstate=${st}`,
  });
  assert.equal(wrong.headers.Location, '/settings?google=expired#calendar');

  const done = await call('POST', '/api/calendar/google/finish', `code=the-code&state=${st}`, {
    cookie: `kh_gstate=${st}`,
  });
  assert.equal(done.headers.Location, '/settings?google=connected#calendar');
  // The refresh token is stored encrypted.
  const saved = await readFile(path.join(rootDir, 'private/calendar/google.json'), 'utf8');
  assert.doesNotMatch(saved, /rt-secret/);
  assert.equal(JSON.parse(saved).token.last4, undefined);
  // The event made before connecting was copied on connect.
  assert.deepEqual(
    google.app().map(e => [e.summary, e.extendedProperties.private.khId]),
    [['수영', before.body.event.uid]],
  );

  const state = (await call('GET', '/api/calendar/google')).body;
  assert.equal(state.connected, true);
  assert.equal(state.account, 'me@gmail.com');
  assert.deepEqual(state.imports, ['me@gmail.com']);
  // Personal goes to Google from the start; Paper only when switched on.
  assert.deepEqual(state.push, {personal: true, paper: false});
  // The site's own calendar is never offered for reading back.
  assert.deepEqual(
    state.calendars.map(c => c.id),
    ['me@gmail.com'],
  );

  // New, changed and deleted events follow right away.
  const paper = await call('POST', '/api/calendar/entries', {
    cal: 'paper',
    title: '리뷰 마감',
    allDay: true,
    start: '2026-12-01',
    end: '2026-12-02',
  });
  assert.equal(paper.body.google, 'ok');
  assert.equal(
    google.app().find(e => e.summary === '리뷰 마감'),
    undefined,
  );
  const day = await call('POST', '/api/calendar/entries', {
    cal: 'personal',
    title: '휴가',
    allDay: true,
    start: '2026-12-01',
    end: '2026-12-02',
  });
  assert.deepEqual(google.app().find(e => e.summary === '휴가').start, {date: '2026-12-01'});
  await call('DELETE', '/api/calendar/entries/' + day.body.event.uid);
  const edited = await call('PATCH', '/api/calendar/entries/' + before.body.event.uid, {
    cal: 'personal',
    title: '수영 강습',
    start: '2026-11-29T07:00:00+09:00',
    end: '2026-11-29T08:30:00+09:00',
    expectedRevision: before.body.event.revision,
  });
  assert.equal(edited.body.google, 'ok');
  assert.deepEqual(
    google
      .app()
      .filter(e => e.status !== 'cancelled')
      .map(e => e.summary),
    ['수영 강습'],
  );
  await call('DELETE', '/api/calendar/entries/' + paper.body.event.uid);
  assert.deepEqual(
    google
      .app()
      .filter(e => e.status !== 'cancelled')
      .map(e => e.summary),
    ['수영 강습'],
  );

  // The calendar shows the Google event once, read-only, and never the site's own copies again.
  const listed = (await call('GET', '/api/calendar/events')).body;
  assert.deepEqual(listed.google, {connected: true});
  const fromGoogle = listed.events.filter(e => e.origin === 'google');
  assert.deepEqual(
    fromGoogle.map(e => [e.title, e.cal, e.editable]),
    [['Timeblocks에서 넣은 일정', 'personal', false]],
  );
  assert.equal(listed.events.filter(e => e.title === '수영 강습').length, 1);

  // Settings: stop sending Personal. Its copy goes; reading the site's own calendar is refused.
  const refused = await call('PUT', '/api/calendar/google', {
    push: {personal: true, paper: true},
    imports: ['app@group.calendar.google.com'],
  });
  assert.equal(refused.status, 400);
  const off = await call('PUT', '/api/calendar/google', {
    push: {personal: false, paper: true},
    imports: [],
  });
  assert.equal(off.status, 200);
  assert.deepEqual(off.body.push, {personal: false, paper: true});
  assert.deepEqual(
    google.app().filter(e => e.status !== 'cancelled'),
    [],
  );
  assert.equal(
    (await call('GET', '/api/calendar/events')).body.events.filter(e => e.origin === 'google')
      .length,
    0,
  );

  const gone = await call('POST', '/api/calendar/google/disconnect');
  assert.equal(gone.body.connected, false);
  assert.ok(google.log.includes('POST /revoke'));
});

test('the settings page has the Google section only for the owner', () => {
  assert.match(settingsPage({authenticated: true, manageHome: true}), /data-google-settings/);
  assert.match(settingsPage({authenticated: true, manageHome: true}), /google-settings\.js/);
  assert.doesNotMatch(
    settingsPage({authenticated: true, manageHome: false}),
    /data-google-settings/,
  );
});
