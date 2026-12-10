import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {JSDOM} from 'jsdom';
import {
  automationRoutes,
  automationBoard,
  cleanJob,
  cleanRun,
} from '../server/work/automations.mjs';
import {cronTimes, parseCron, scheduleText} from '../server/work/cron.mjs';
import {safeLoginDestination} from '../server/policy.mjs';

// 2026-12-10 (목) 09:22 KST
const NOW = Date.parse('2026-12-10T00:22:00Z');
const TEAM = 'trig_01CsKBiAFjfF8RhVzG4Wu7zE';
const MM = 'trig_01KkAX9hvURQuqGK48JXrVAB';
const FLEX = 'trig_01McXBfFAZhtwxkDnbYMCFAD';
const job = (extra = {}) => ({
  id: TEAM,
  name: '팀 리소스 갱신',
  cron: 'CRON_TZ=Asia/Seoul 0 7 * * 4',
  enabled: true,
  next_run_at: '2026-12-16T22:00:00Z',
  last_fired_at: '2026-12-09T22:00:05Z',
  runs_on: 'Claude 클라우드',
  output: 'kyohoon.app 팀 리소스',
  description: 'Notion 팀 리소스를 사이트 스냅샷으로 옮깁니다.',
  steps: [
    {name: 'Notion 읽기', detail: '팀 리소스 표를 읽습니다.'},
    {name: '스냅샷 반영', detail: '사이트 데이터에 씁니다.'},
  ],
  synced_at: '2026-12-10T00:13:00Z',
  ...extra,
});
const JOBS = [
  job(),
  job({
    id: MM,
    name: 'AI1팀 주간 MM',
    cron: 'CRON_TZ=Asia/Seoul 47 5 * * 4',
    last_fired_at: null,
    steps: [],
  }),
  job({
    id: FLEX,
    name: '투입시간 보고',
    cron: 'CRON_TZ=Asia/Seoul 30 9 * * 1',
    last_fired_at: '2026-12-07T00:30:02Z',
  }),
  job({id: 'trig_off', name: '꺼진 작업', enabled: false}),
];
const run = (extra = {}) => ({
  job_id: TEAM,
  status: 'success',
  started_at: '2026-12-09T22:03:31Z',
  finished_at: '2026-12-09T22:06:28Z',
  title: '2026-12-04 주까지 반영',
  summary: '스냅샷을 새로 고쳤습니다.',
  facts: [{label: '행 수', value: '135 → 138'}],
  steps: [{name: '스냅샷 반영', status: 'done'}],
  links: [{label: '팀 리소스', url: 'https://www.kyohoon.app/work/team-resources'}],
  session_url: 'https://claude.ai/code/session_x',
  ...extra,
});

test('cron schedules are read in Korean time', () => {
  // 목요일 07:00 KST = 수요일 22:00 UTC. 09:22에는 방금 지난 회차가 오늘 아침입니다.
  const team = cronTimes('CRON_TZ=Asia/Seoul 0 7 * * 4', NOW);
  assert.equal(new Date(team.previous).toISOString(), '2026-12-09T22:00:00.000Z');
  assert.equal(new Date(team.next).toISOString(), '2026-12-16T22:00:00.000Z');
  const flex = cronTimes('CRON_TZ=Asia/Seoul 30 9 * * 1', NOW);
  assert.equal(new Date(flex.previous).toISOString(), '2026-12-07T00:30:00.000Z');
  assert.equal(new Date(flex.next).toISOString(), '2026-12-14T00:30:00.000Z');
  // 시간대가 없으면 UTC입니다. 정확히 예약 시각이면 그 회차가 직전 회차입니다.
  const exact = cronTimes('0 22 * * 3', Date.parse('2026-12-09T22:00:00Z'));
  assert.equal(exact.previous, Date.parse('2026-12-09T22:00:00Z'));
  // 모르는 시간대와 잘못된 식은 읽지 않습니다.
  assert.equal(cronTimes('CRON_TZ=America/New_York 0 7 * * 4', NOW), null);
  assert.equal(parseCron('61 7 * * *'), null);
  assert.equal(parseCron('nonsense'), null);
  assert.equal(scheduleText('CRON_TZ=Asia/Seoul 30 9 * * 1'), '매주 월요일 09:30');
  assert.equal(scheduleText('CRON_TZ=Asia/Seoul 13 10 * * *'), '매일 10:13');
  assert.equal(scheduleText('CRON_TZ=Asia/Seoul 0 9 * * 1-5'), '평일 09:00');
});

test('job and run rows are cleaned: unknown ids, statuses and non-https links are dropped', () => {
  assert.equal(cleanJob(job({id: 'team-resources'})), null);
  assert.equal(cleanJob(job({name: ''})), null);
  assert.deepEqual(cleanJob(job({steps: [{name: ''}, {name: '단계'}]})).steps, [
    {name: '단계', detail: ''},
  ]);
  assert.equal(cleanRun(run({job_id: 'team-resources'})), null);
  assert.equal(cleanRun(run({status: 'great'})), null);
  assert.equal(cleanRun(run({started_at: 'soon'})), null);
  const clean = cleanRun(
    run({
      links: [
        {label: '나쁜 링크', url: 'javascript:alert(1)'},
        {label: '좋은 링크', url: 'https://example.com/a'},
      ],
      steps: [{name: '단계', status: 'odd'}],
      session_url: 'http://insecure',
    }),
  );
  assert.deepEqual(clean.links, [{label: '좋은 링크', url: 'https://example.com/a'}]);
  assert.equal(clean.steps[0].status, 'done');
  assert.equal(clean.sessionUrl, '');
});

test('the board tells a recorded run from a bare fire, a missing run and a pending check', () => {
  const board = automationBoard(JOBS, [run()], NOW);
  // 켜진 작업이 먼저, 다음 실행이 가까운 순서. 꺼진 작업은 맨 뒤.
  assert.deepEqual(
    board.map(j => j.id),
    [FLEX, MM, TEAM, 'trig_off'],
  );
  const byId = Object.fromEntries(board.map(j => [j.id, j]));
  assert.equal(byId[TEAM].due, 'recorded');
  assert.equal(byId[TEAM].latest.title, '2026-12-04 주까지 반영');
  // flex는 12/7에 실행됐지만 결과 기록이 없습니다.
  assert.equal(byId[FLEX].due, 'fired');
  // MM은 05:47 예약인데 10:13 동기화가 아무 흔적도 못 찾았습니다.
  assert.equal(byId[MM].due, 'missing');
  assert.equal(byId.trig_off.due, 'off');
  // 동기화가 아직 예약 시각 뒤에 돌지 않았으면 기다리는 중입니다.
  const early = automationBoard(
    [job({last_fired_at: null, synced_at: '2026-12-09T13:00:00Z'})],
    [],
    Date.parse('2026-12-09T22:30:00Z'),
  );
  assert.equal(early[0].due, 'waiting');
  // 지워진 예약의 기록은 목록에 나오지 않고, 잘못된 행은 버립니다.
  assert.equal(automationBoard([{id: 'x'}], [run()], NOW).length, 0);
});

async function harness(access, {jobs = JOBS, runs = [], ok = true, fixture} = {}) {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'automations-'));
  if (fixture) {
    await mkdir(path.join(rootDir, 'private/work'), {recursive: true});
    for (const [name, value] of Object.entries(fixture))
      await writeFile(path.join(rootDir, 'private/work', name), JSON.stringify(value));
  }
  const requests = [];
  const out = {};
  const handler = automationRoutes({
    authorize: async () => access,
    authFetch: async (url, options) => {
      requests.push({url, options});
      const rows = url.startsWith('/rest/v1/automation_jobs?') ? jobs : runs;
      return {ok, json: async () => rows};
    },
    bearer: token => ({Authorization: `Bearer ${token}`}),
    send: (res, status, value, type) => Object.assign(out, {status, value, type}),
    redirect: (res, location) => Object.assign(out, {status: 303, location}),
    rootDir,
    clock: () => NOW,
  });
  const call = async (method, pathname) => {
    for (const key of Object.keys(out)) delete out[key];
    const handled = await handler({method, headers: {}}, {}, new URL('http://local' + pathname));
    return {handled, ...out};
  };
  return {call, requests};
}

test('only the site owner opens the page; others sign in or see the denied page', async () => {
  const anonymous = await harness(null);
  const away = await anonymous.call('GET', '/work/automations');
  assert.equal(away.status, 303);
  assert.equal(away.location, '/login?next=%2Fwork%2Fautomations');
  assert.equal(safeLoginDestination('/work/automations'), '/work/automations');

  for (const access of [
    {role: 'selectstar_reader', mode: 'supabase', token: 't'},
    {role: 'editor', mode: 'supabase', isOwner: false, token: 't'},
    {role: 'reader', mode: 'supabase', token: 't'},
  ]) {
    const {call, requests} = await harness(access, {runs: [run()]});
    const page = await call('GET', '/work/automations');
    assert.equal(page.status, 403, JSON.stringify(access));
    assert.match(page.value, /이 페이지를 열 수 없어요/);
    assert.doesNotMatch(page.value, /스냅샷을 새로 고쳤습니다/);
    assert.equal(requests.length, 0, 'no data is read for a refused account');
  }
  const {call} = await harness(null);
  assert.equal((await call('GET', '/work/elsewhere')).handled, false);
  assert.equal((await call('POST', '/work/automations')).status, 405);
});

test('the owner sees every synced job with its steps, latest run and state', async () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true, token: 'owner-token'};
  const {call, requests} = await harness(owner, {
    runs: [run(), run({summary: '<script>alert(1)</script>', started_at: '2026-12-02T22:03:00Z'})],
  });
  const page = await call('GET', '/work/automations');
  assert.equal(page.status, 200);
  assert.deepEqual(
    requests.map(r => r.url.split('?')[0]),
    ['/rest/v1/automation_jobs', '/rest/v1/automation_runs'],
  );
  assert.ok(requests.every(r => r.options.headers.Authorization === 'Bearer owner-token'));
  const d = new JSDOM(page.value).window.document;
  assert.equal(d.querySelector('h1').textContent, '자동화 관리');
  assert.deepEqual(
    [...d.querySelectorAll('.au-job')].map(s => s.id),
    [FLEX, MM, TEAM, 'trig_off'],
  );
  const team = d.getElementById(TEAM);
  assert.equal(team.querySelectorAll('.au-steps li').length, 2);
  assert.match(team.querySelector('.au-job-meta').textContent, /매주 목요일 07:00/);
  assert.equal(team.querySelectorAll('.au-run').length, 2);
  assert.equal(team.querySelector('.au-run details').open, true);
  assert.equal(team.querySelector('.au-badge').textContent, '완료');
  assert.match(team.querySelector('.au-links').innerHTML, /claude\.ai\/code\/session_x/);
  assert.equal(team.querySelector('.au-alert, .au-wait'), null);
  assert.ok(![...d.scripts].some(script => script.textContent.includes('alert(1)')));
  assert.match(page.value, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  const mm = d.getElementById(MM);
  assert.match(mm.querySelector('.au-alert').textContent, /실행 안 됨/);
  assert.match(mm.querySelector('.au-flow').textContent, /다음 동기화 때/);
  assert.match(d.getElementById(FLEX).querySelector('.au-wait').textContent, /실행됐습니다/);
  assert.ok(d.getElementById('trig_off').classList.contains('is-off'));
  assert.match(d.querySelector('.ws-heading-meta').textContent, /마지막 동기화/);
  // The shared Selectstar shell marks this page in the sidebar.
  assert.equal(
    d.querySelector('.ws-nav-link[aria-current="page"]').getAttribute('href'),
    '/work/automations',
  );
  // No middle dots in the page's own copy.
  assert.doesNotMatch(d.querySelector('main').textContent, /·/);
});

test('a failed read shows a notice; local mode reads the fixture files', async () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true, token: 't'};
  const failed = await (await harness(owner, {ok: false})).call('GET', '/work/automations');
  assert.equal(failed.status, 200);
  assert.match(failed.value, /목록을 불러오지 못했습니다/);
  assert.doesNotMatch(failed.value, /아직 동기화된 예약 작업이 없습니다/);
  const local = await harness(
    {role: 'editor', mode: 'local'},
    {fixture: {'automation-jobs.json': JOBS, 'automation-runs.json': [run()]}},
  );
  const page = await local.call('GET', '/work/automations');
  assert.equal(page.status, 200);
  assert.match(page.value, /2026-12-04 주까지 반영/);
  assert.equal(local.requests.length, 0);
  const empty = await (
    await harness({role: 'editor', mode: 'local'})
  ).call('GET', '/work/automations');
  assert.match(empty.value, /아직 동기화된 예약 작업이 없습니다/);
});
