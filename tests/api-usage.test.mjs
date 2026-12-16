import assert from 'node:assert/strict';
import test from 'node:test';
import {apiUsageBoard, apiUsageRoutes, emptyApiUsageBoard} from '../server/work/api-usage.mjs';
import {buildIncoming, buildSql} from '../scripts/api-usage-sync.mjs';
import {createHandler} from '../server/app.mjs';

const TEAM = 'AI연구1팀';
const NOW = Date.parse('2026-12-16T07:00:00Z');
const memberKey = {
  provider: 'openai',
  id: 'key_fake1',
  last4: 'abcd',
  label: '예시',
  team: TEAM,
  active: true,
};
const inactiveKey = {...memberKey, id: 'key_fake2', active: false};
const foreignKey = {...memberKey, id: 'key_fake3', team: '다른 팀'};
const day = (key_id, cost_usd, extra) => ({
  provider: 'openai',
  day: '2026-12-08',
  key_id,
  cost_usd,
  requests: 0,
  input_tokens: null,
  output_tokens: null,
  ...extra,
});
const data = {
  keys: [memberKey, inactiveKey, foreignKey],
  daily: [
    day(memberKey.id, 0),
    day(memberKey.id, null, {day: '2026-12-09', input_tokens: 23}),
    day(inactiveKey.id, 2),
    day(foreignKey.id, 98),
    day(memberKey.id, 11, {day: '2026-12-16'}),
    day(memberKey.id, 4, {day: '2026-10-01'}),
    day(memberKey.id, 99, {day: '2026-09-30'}),
    day(null, 13, {provider: 'gemini'}),
  ],
  coverage: [{provider: 'openai', day: '2026-12-08'}],
  syncs: [
    {
      provider: 'openai',
      synced_at: '2026-12-15T00:00:00Z',
      through: '2026-12-13',
      status: 'partial',
      note: '',
    },
  ],
};

test('board clips the quarter, selects an ended UTC week and retains confirmed zeros and unknowns', () => {
  const board = apiUsageBoard(data, NOW, 'invalid');
  assert.equal(board.selected, '2026-12-07');
  assert.equal(board.periods[0].start, '2026-09-28');
  assert.equal(board.periods[0].end, '2026-10-04');
  assert.equal(board.periods[0].total.costUsd, 4);
  assert.equal(board.periods.at(-1).complete, false);
  const selected = board.periods.find(week => week.start === board.selected);
  assert.deepEqual(selected.total, {
    costUsd: 113,
    costPartial: true,
    requests: 0,
    inputTokens: 23,
    outputTokens: null,
  });
  assert.equal(selected.totals.gemini.costUsd, 13);
  assert.deepEqual(
    board.keys.map(key => key.id),
    [foreignKey.id, inactiveKey.id, memberKey.id],
    'a retired key with spending in the period is listed',
  );
  const key = board.keys.find(k => k.id === memberKey.id).periods[board.selected];
  assert.equal(key.costUsd, 0);
  assert.equal(key.costPartial, true);
  assert.equal(board.unattributed[0].periods[board.selected].costUsd, 13);
  assert.deepEqual(board.syncs[0], {
    provider: 'openai',
    syncedAt: Date.parse(data.syncs[0].synced_at),
    through: '2026-12-13',
    status: 'partial',
    note: '',
  });
});

test('requested week controls key order and January facts stay visible', () => {
  const second = {...memberKey, id: 'key_fake4'};
  const board = apiUsageBoard(
    {
      ...data,
      keys: [...data.keys, second],
      daily: [
        ...data.daily,
        day(second.id, 6),
        day(second.id, 1, {day: '2026-12-16'}),
        day(memberKey.id, 1, {day: '2026-12-31'}),
        day(memberKey.id, 99, {day: '2027-01-01'}),
      ],
    },
    Date.parse('2027-01-05T00:00:00Z'),
    '2026-12-14',
  );
  assert.equal(board.selected, '2026-12-14');
  assert.deepEqual(
    board.keys.map(key => key.id),
    [memberKey.id, second.id, foreignKey.id],
  );
  assert.equal(board.periods.at(-1).end, '2027-01-10');
  assert.equal(board.periods.at(-2).total.costUsd, 100, 'Dec 31 and Jan 1 share a week');
  assert.equal(apiUsageBoard({keys: [], daily: [], coverage: [], syncs: []}, NOW).selected, null);
});

function routeHarness({access, data: result, failure = false}) {
  const calls = [];
  const route = apiUsageRoutes({
    authorize: async () => access,
    authFetch: async (url, options) => {
      calls.push(['upstream', url, options]);
      if (failure) throw new Error('fake temporary outage');
      return {ok: true, json: async () => result};
    },
    bearer: token => ({Authorization: 'Bearer ' + token}),
    render: input => {
      calls.push(['render', input]);
      return 'rendered';
    },
    send: (_res, status, body) => calls.push(['send', status, body]),
    redirect: (_res, url) => calls.push(['redirect', url]),
    clock: () => NOW,
  });
  const run = (method = 'GET', routePath = '/work/api-usage?at=2026-12-14') =>
    route({method}, {}, new URL(routePath, 'http://example.test'));
  return {calls, run};
}

const access = {mode: 'supabase', role: 'reader', token: 'fake-session-token'};

test('route requires a session and does not fetch data for unsupported methods', async () => {
  const {calls, run} = routeHarness({access: null});
  assert.equal(await run('GET', '/other'), false);
  assert.equal(await run('GET'), true);
  assert.deepEqual(calls, [['redirect', '/login?next=%2Fwork%2Fapi-usage']]);
  await run('POST');
  assert.equal(calls.at(-1)[1], 405);
});

test('allow-list denial applies even to an owner and sends no board', async () => {
  const {calls, run} = routeHarness({
    access: {...access, role: 'editor', isOwner: true},
    data: null,
  });
  await run();
  assert.equal(calls.length, 2);
  assert.equal(calls[1][1], 403);
  assert.match(calls[1][2], /접근 권한 없음/);
});

test('allowed session uses only its JWT, HEAD omits the HTML and an upstream failure renders unavailable', async () => {
  const {calls, run} = routeHarness({access, data});
  await run();
  assert.deepEqual(calls[0], [
    'upstream',
    '/rest/v1/rpc/read_api_usage?p_start=2026-10-01&p_end=2026-12-16',
    {headers: {Authorization: 'Bearer fake-session-token'}},
  ]);
  assert.equal(calls[1][1].board.selected, '2026-12-14');
  assert.equal(calls[1][1].unavailable, false);
  await run('HEAD');
  assert.deepEqual(calls.at(-1), ['send', 200, '']);
  const failed = routeHarness({access, failure: true});
  await failed.run();
  assert.equal(failed.calls[1][1].unavailable, true);
  assert.deepEqual(failed.calls[1][1].board, emptyApiUsageBoard());
});

test('local preview skips remote authorization and data reads', async () => {
  const local = routeHarness({access: {mode: 'local'}});
  await local.run();
  assert.deepEqual(
    local.calls.map(call => call[0]),
    ['render', 'send'],
  );
  assert.equal(local.calls[0][1].unavailable, false);
});

test('app handler registers the unauthenticated route', async () => {
  const headers = new Map();
  const response = {
    setHeader: (key, value) => headers.set(key, value),
    writeHead(status, values) {
      this.status = status;
      for (const [key, value] of Object.entries(values)) headers.set(key, value);
    },
    end() {},
  };
  await createHandler({environment: {}})(
    {
      method: 'GET',
      url: '/work/api-usage',
      headers: {},
    },
    response,
  );
  assert.equal(response.status, 303);
  assert.equal(headers.get('Location'), '/login?next=%2Fwork%2Fapi-usage');
});

const batch = {
  provider: 'openai',
  start: '2026-10-01',
  end: '2026-10-01',
  syncedAt: '2026-10-02T06:00:00Z',
  status: 'partial',
  note: '$api_usage$',
  keys: [
    {
      keyId: 'fake-console-id',
      keyName: 'fake-console-name',
      last4: 'abcd',
      team: TEAM,
      active: true,
    },
  ],
  daily: [{keyId: 'fake-console-id', day: '2026-10-01', requests: 0}],
};

test('every key and unassigned usage counts, whatever its team says', () => {
  const blank = {...memberKey, id: 'key_fake9', team: null, alias: '실험'};
  const board = apiUsageBoard(
    {...data, keys: [...data.keys, blank], daily: [...data.daily, day(blank.id, 7)]},
    NOW,
    '2026-12-01',
    'month',
  );
  const december = board.periods.at(-1);
  assert.equal(december.start, '2026-12-01');
  // 비활성 키, 다른 팀 값, 빈 팀 값의 금액까지 모두 더합니다.
  assert.equal(december.totals.openai.costUsd, 118);
  assert.equal(december.totals.gemini.costUsd, 13, 'usage with no key is still ours');
  assert.equal(board.keys.find(k => k.id === blank.id).alias, '실험');
  // 폐기된 키는 고른 기간에 쓴 금액이 있으면 보입니다.
  assert.equal(board.keys.find(k => k.id === inactiveKey.id)?.active, false);
  const october = apiUsageBoard(data, NOW, '2026-10-01', 'month');
  assert.ok(!october.keys.some(k => k.id === inactiveKey.id), 'unused inactive keys stay hidden');
});

test('saving a key patches only alias and team with the caller JWT and reports a blocked write', async () => {
  const run = async (rows, form) => {
    const calls = [];
    const route = apiUsageRoutes({
      authorize: async () => access,
      authFetch: async (url, options) => {
        calls.push([url, options]);
        return {ok: true, json: async () => rows};
      },
      bearer: token => ({Authorization: 'Bearer ' + token}),
      body: async () => new URLSearchParams(form).toString(),
      send: () => {},
      redirect: (_res, to) => calls.push(['redirect', to]),
    });
    await route({method: 'POST'}, {}, new URL('http://example.test/work/api-usage/key'));
    return calls;
  };
  const form = {
    provider: 'openai',
    id: 'a'.repeat(64),
    alias: ' 실험용 ',
    view: 'month',
  };
  const ok = await run([{id: form.id}], form);
  assert.equal(ok[0][0], `/rest/v1/api_usage_keys?provider=eq.openai&id=eq.${form.id}&select=id`);
  assert.deepEqual(JSON.parse(ok[0][1].body), {alias: '실험용'});
  assert.equal(ok[0][1].headers.Authorization, 'Bearer fake-session-token');
  assert.deepEqual(ok[1], ['redirect', '/work/api-usage?view=month']);
  const blocked = await run([], form);
  assert.equal(blocked[1][1], '/work/api-usage?view=month&error=save');
  const bad = await run([{}], {...form, id: 'x&select=*'});
  assert.deepEqual(bad, [['redirect', '/work/api-usage?view=month&error=save']]);
});

test('SQL generation hashes keys, preserves zeros and nulls, and keeps preview read-only', () => {
  const incoming = buildIncoming(batch);
  const [row] = incoming.daily;
  assert.equal(row.key_id, incoming.keys[0].id);
  assert.equal(row.requests, 0);
  assert.equal(row.cost_usd, null);
  assert.match(buildSql(batch), /select public\.replace_api_usage/);
  assert.match(buildSql(batch), /\$api_usage_\$/);
  assert.doesNotMatch(buildSql(batch), /fake-console-id|fake-console-name/);
  assert.doesNotMatch(buildSql(batch, {dryRun: true}), /replace_api_usage/);
  const fallback = {keyName: 'fake-name'};
  assert.equal(
    buildIncoming({...batch, keys: [fallback], daily: [{...fallback, day: '2026-10-01'}]}).keys[0]
      .id.length,
    64,
  );
});

test('SQL generation rejects duplicate, out-of-range, unverified and inconsistent rows', () => {
  assert.throws(() => buildIncoming({...batch, daily: [...batch.daily, ...batch.daily]}), /중복/);
  assert.throws(
    () => buildIncoming({...batch, daily: [{...batch.daily[0], day: '2026-10-02'}]}),
    /기간/,
  );
  assert.throws(() => buildIncoming({...batch, daily: [{day: '2026-10-01'}]}), /식별자/);
  assert.throws(() => buildIncoming({...batch, start: '2026-09-31'}), /날짜/);
  assert.throws(() => buildIncoming({...batch, status: 'ready'}), /partial/);
  assert.throws(() => buildIncoming({...batch, status: 'unavailable'}), /상태/);
  assert.throws(
    () => buildIncoming({...batch, keys: [{...batch.keys[0], secret: 'fake'}]}),
    /필드/,
  );
});

test('a fully collected period with no rows costs zero, an uncollected one stays unknown', () => {
  const week = ['05', '06', '07', '08', '09', '10', '11'].map(d => ({
    provider: 'gemini',
    day: '2026-10-' + d,
  }));
  const board = apiUsageBoard(
    {keys: [], daily: [], coverage: week.slice(0, 7), syncs: []},
    NOW,
    '2026-10-05',
  );
  const selected = board.periods.find(p => p.start === '2026-10-05');
  assert.equal(selected.totals.gemini.costUsd, 0);
  assert.equal(selected.totals.claude.costUsd, null);
  const gap = apiUsageBoard(
    {keys: [], daily: [], coverage: week.slice(1), syncs: []},
    NOW,
    '2026-10-05',
  );
  assert.equal(gap.periods.find(p => p.start === '2026-10-05').totals.gemini.costUsd, null);
});
