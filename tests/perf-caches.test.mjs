import test from 'node:test';
import assert from 'node:assert/strict';
import {createLedgerReader} from '../server/ledger/links.mjs';
import {Readable} from 'node:stream';
import {randomBytes} from 'node:crypto';
import {calendarRoutes} from '../server/calendar/routes.mjs';

// The ledger read that Calendar, Today and the home plan share keeps the last full read per owner
// and reuses it only while the revision (read again on every request) is unchanged.

const owner = id => ({
  mode: 'supabase',
  role: 'editor',
  isOwner: true,
  userId: id,
  token: 'tok-' + id,
});

function fakeLedger() {
  const state = {revision: 'r1', readable: new Set(['u1', 'u2']), calls: []};
  const authFetch = async (url, options) => {
    const token = options.headers.Authorization.replace('Bearer tok-', '');
    state.calls.push(
      url.split('?')[0] +
        (url.includes('select=revision') && !url.includes('book,') ? '#revision' : ''),
    );
    const rows = !state.readable.has(token)
      ? []
      : url.startsWith('/rest/v1/ledger_book')
        ? [{book: {owner: token}, revision: state.revision}]
        : [{data: {id: 'tx-' + state.revision, date: '2026-12-01', kind: 'expense', amount: 1}}];
    return new Response(JSON.stringify(rows));
  };
  const reader = createLedgerReader({authFetch, bearer: t => ({Authorization: `Bearer ${t}`})});
  return {state, reader};
}

test('a kept ledger read is reused only while the revision is the same', async () => {
  const {state, reader} = fakeLedger();
  const first = await reader.load(owner('u1'));
  assert.equal(first.transactions[0].id, 'tx-r1');
  state.calls = [];
  const again = await reader.load(owner('u1'));
  assert.deepEqual(state.calls, ['/rest/v1/ledger_book#revision'], 'only the revision is read');
  assert.equal(again, first);
  assert.ok(Object.isFrozen(again.transactions[0]), 'shared objects cannot be changed');

  state.revision = 'r2';
  state.calls = [];
  const changed = await reader.load(owner('u1'));
  assert.equal(changed.transactions[0].id, 'tx-r2');
  assert.ok(state.calls.length > 1, 'a new revision reads everything again');
});

test('a visitor who can no longer read the ledger never gets the kept copy', async () => {
  const {state, reader} = fakeLedger();
  assert.ok(await reader.load(owner('u1')));
  state.readable.delete('u1');
  assert.equal(await reader.load(owner('u1')), null);
  state.readable.add('u1');
  state.calls = [];
  assert.ok(await reader.load(owner('u1')));
  assert.ok(state.calls.length > 1, 'the copy was dropped, so it is read again');
});

test('kept reads are per user and only for the owner', async () => {
  const {state, reader} = fakeLedger();
  const a = await reader.load(owner('u1'));
  state.calls = [];
  const b = await reader.load(owner('u2'));
  assert.notEqual(a, b);
  assert.equal(b.book.owner, 'u2');
  assert.ok(state.calls.length > 1, 'another user does not reuse the first one');
  assert.equal(
    await reader.load({mode: 'supabase', role: 'reader', userId: 'u1', token: 'tok-u1'}),
    null,
  );
});

// ---- saved Outlook copies (server/calendar/feed-copies.mjs) ----

const NOW = Date.UTC(2026, 11, 5, 1);
const ics = (title, uid = 'a') =>
  `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${uid}@x\r\nSUMMARY:${title}\r\nLOCATION:Room 7\r\nDESCRIPTION:join https://meet.invalid/secret\r\nDTSTART:20261205T020000Z\r\nDTEND:20261205T030000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

function savedCopiesWorld({key = randomBytes(32).toString('base64')} = {}) {
  const table = new Map(); // the fake calendar_feed_cache
  const outlook = {work: 'https://outlook.invalid/work.ics', title: '회의 v1', fetched: 0};
  const authFetch = async (url, options = {}) => {
    if (url.startsWith('/rest/v1/rpc/calendar_feed_cache_put')) {
      const p = JSON.parse(options.body);
      const old = table.get(p.p_id);
      if (!old || old.fetched_at < p.p_fetched_at)
        table.set(p.p_id, {
          id: p.p_id,
          source: p.p_source,
          body: p.p_body,
          fetched_at: p.p_fetched_at,
        });
      return new Response('', {status: 204});
    }
    if (url.startsWith('/rest/v1/calendar_feed_cache'))
      return new Response(JSON.stringify([...table.values()]));
    if (url.startsWith('/rest/v1/calendar_google')) return new Response('[]');
    return new Response('[]');
  };
  const instance = ({userId = 'u1'} = {}) => {
    const environment = {CALENDAR_ICS_WORK: outlook.work, PAPER_ENCRYPTION_KEY: key};
    const routes = calendarRoutes({
      authorize: async () => ({
        mode: 'supabase',
        role: 'editor',
        isOwner: true,
        userId,
        token: 't',
      }),
      send: (res, status, value) => Object.assign(res, {status, body: value}),
      body: async () => '',
      environment,
      fetcher: async () => {
        outlook.fetched++;
        return new Response(ics(outlook.title));
      },
      clock: () => NOW,
      authFetch,
      bearer: t => ({Authorization: `Bearer ${t}`}),
      rootDir: '/nonexistent',
    });
    return async url => {
      const res = {setHeader() {}};
      const req = Object.assign(Readable.from([]), {method: 'GET', url, headers: {}});
      await routes(req, res, new URL('https://x.invalid' + url));
      return Object.assign(res.body, {status: res.status});
    };
  };
  return {table, outlook, instance};
}
const workTitles = body => body.events.filter(e => e.cal === 'work').map(e => e.title);

test('a new instance answers its first ask with the saved Outlook copy, and still asks again', async () => {
  const w = savedCopiesWorld();
  await w.instance()('/api/calendar/events'); // an earlier instance fetched Outlook
  await settle();
  const saved = w.table.get('work');
  assert.ok(saved, 'the fetch was saved');
  const stored = JSON.stringify(saved);
  for (const secret of ['회의', 'Room 7', 'meet.invalid', 'outlook.invalid'])
    assert.ok(!stored.includes(secret), `the saved row does not show ${secret}`);
  assert.equal(saved.body.last4, undefined);

  w.outlook.title = '회의 v2';
  const fresh = w.instance();
  const first = await fresh('/api/calendar/events?fast=1');
  assert.deepEqual(workTitles(first), ['회의 v1'], 'the saved copy is shown at once');
  assert.equal(first.refreshing, true, 'the page still asks again');
  const event = first.events.find(e => e.cal === 'work');
  assert.equal(event.place, undefined);
  assert.equal(event.note, undefined);
  const second = await fresh('/api/calendar/events');
  assert.deepEqual(workTitles(second), ['회의 v2']);
  await settle();
});

test('a saved copy of another feed address, or under another key, is not used', async () => {
  const w = savedCopiesWorld();
  await w.instance()('/api/calendar/events');
  await settle();
  w.outlook.work = 'https://outlook.invalid/other.ics';
  const moved = await w.instance()('/api/calendar/events?fast=1');
  assert.deepEqual(workTitles(moved), []);

  const other = savedCopiesWorld();
  await other.instance()('/api/calendar/events');
  await settle();
  const rekeyed = savedCopiesWorld();
  rekeyed.table.set('work', other.table.get('work'));
  assert.deepEqual(workTitles(await rekeyed.instance()('/api/calendar/events?fast=1')), []);
  await settle();
});

test('without the encryption key nothing is saved', async () => {
  const w = savedCopiesWorld({key: ''});
  await w.instance()('/api/calendar/events');
  await settle();
  assert.equal(w.table.size, 0);
});

test('the Calendar can ask for just the days it shows', async () => {
  const w = savedCopiesWorld();
  const ask = w.instance();
  const inside = await ask('/api/calendar/events?from=2026-12-01&to=2026-12-10');
  assert.deepEqual(workTitles(inside), ['회의 v1']);
  assert.deepEqual(inside.range, {from: '2026-12-01', to: '2026-12-10'});
  const outside = await ask('/api/calendar/events?from=2026-12-06&to=2026-12-31');
  assert.deepEqual(workTitles(outside), []);
  const whole = await ask('/api/calendar/events');
  assert.deepEqual(whole.range, {from: '2025-10-31', to: '2028-01-09'});
  assert.equal(w.outlook.fetched, 1, 'one Outlook fetch serves every range');
  for (const bad of [
    '?from=2026-12-10&to=2026-12-01',
    '?from=2026-1-1&to=2026-02-01',
    '?from=2026-01-01',
    '?from=2025-01-01&to=2026-12-31',
  ])
    assert.equal((await ask('/api/calendar/events' + bad)).status, 400, bad);
  await settle();
});

test('a copy saved by one owner account opens for another owner account', async () => {
  const w = savedCopiesWorld();
  await w.instance()('/api/calendar/events');
  await settle();
  const other = w.instance({userId: 'u2'});
  assert.deepEqual(workTitles(await other('/api/calendar/events?fast=1')), ['회의 v1']);
  await settle();
});
