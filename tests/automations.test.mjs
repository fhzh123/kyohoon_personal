import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {JSDOM} from 'jsdom';
import {
  automationRoutes,
  automationBoard,
  cleanRun,
  weeklyTimes,
  AUTOMATIONS,
} from '../server/work/automations.mjs';
import {safeLoginDestination} from '../server/policy.mjs';

// 2026-12-10 (목) 09:22 KST
const NOW = Date.parse('2026-12-10T00:22:00Z');
const run = (extra = {}) => ({
  job_id: 'team-resources',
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

test('weekly schedule times are counted in Korean time', () => {
  // 목요일 07:00 KST = 수요일 22:00 UTC. 09:22에는 방금 지난 회차가 오늘 아침입니다.
  const {previous, next} = weeklyTimes({day: 4, hour: 7, minute: 0}, NOW);
  assert.equal(new Date(previous).toISOString(), '2026-12-09T22:00:00.000Z');
  assert.equal(new Date(next).toISOString(), '2026-12-16T22:00:00.000Z');
  // 월요일 09:30 KST: 직전 회차는 12/7, 다음은 12/14.
  const flex = weeklyTimes({day: 1, hour: 9, minute: 30}, NOW);
  assert.equal(new Date(flex.previous).toISOString(), '2026-12-07T00:30:00.000Z');
  assert.equal(new Date(flex.next).toISOString(), '2026-12-14T00:30:00.000Z');
  // 정확히 예약 시각이면 그 회차가 직전 회차입니다.
  const exact = weeklyTimes({day: 4, hour: 7, minute: 0}, Date.parse('2026-12-09T22:00:00Z'));
  assert.equal(exact.previous, Date.parse('2026-12-09T22:00:00Z'));
});

test('run rows are cleaned: unknown jobs, statuses and non-https links are dropped', () => {
  assert.equal(cleanRun(run({job_id: 'other'})), null);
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

test('the board marks a passed schedule without a record as missing', () => {
  const board = automationBoard([run()], NOW);
  assert.deepEqual(
    board.map(job => job.id),
    AUTOMATIONS.map(job => job.id),
  );
  const byId = Object.fromEntries(board.map(job => [job.id, job]));
  assert.equal(byId['team-resources'].due, 'recorded');
  assert.equal(byId['team-resources'].latest.title, '2026-12-04 주까지 반영');
  // MM 작업은 05:47에 예약되어 3시간 넘게 지났는데 기록이 없습니다.
  assert.equal(byId['mm-weekly'].due, 'missing');
  // flex 작업도 12/7 회차 기록이 없습니다.
  assert.equal(byId['flex-report'].due, 'missing');
  // 예약 직후에는 아직 기다리는 중입니다.
  const early = automationBoard([], Date.parse('2026-12-09T22:30:00Z'));
  assert.equal(early.find(job => job.id === 'team-resources').due, 'waiting');
});

async function harness(access, {rows = [], ok = true, fixture} = {}) {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'automations-'));
  if (fixture) {
    await mkdir(path.join(rootDir, 'private/work'), {recursive: true});
    await writeFile(
      path.join(rootDir, 'private/work/automation-runs.json'),
      JSON.stringify(fixture),
    );
  }
  const requests = [];
  const out = {};
  const handler = automationRoutes({
    authorize: async () => access,
    authFetch: async (url, options) => {
      requests.push({url, options});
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
    const {call, requests} = await harness(access, {rows: [run()]});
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

test('the owner sees each job with steps, the latest run and a missing-run warning', async () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true, token: 'owner-token'};
  const {call, requests} = await harness(owner, {
    rows: [run(), run({summary: '<script>alert(1)</script>', started_at: '2026-12-02T22:03:00Z'})],
  });
  const page = await call('GET', '/work/automations');
  assert.equal(page.status, 200);
  assert.match(requests[0].url, /^\/rest\/v1\/automation_runs\?/);
  assert.equal(requests[0].options.headers.Authorization, 'Bearer owner-token');
  const d = new JSDOM(page.value).window.document;
  assert.equal(d.querySelector('h1').textContent, '자동화 관리');
  assert.deepEqual(
    [...d.querySelectorAll('.au-job')].map(s => s.id),
    ['flex-report', 'mm-weekly', 'team-resources'],
  );
  for (const section of d.querySelectorAll('.au-job'))
    assert.ok(section.querySelectorAll('.au-steps li').length >= 5, section.id);
  const team = d.getElementById('team-resources');
  assert.equal(team.querySelectorAll('.au-run').length, 2);
  assert.equal(team.querySelector('.au-run details').open, true);
  assert.equal(team.querySelector('.au-badge').textContent, '완료');
  assert.match(team.querySelector('.au-links').innerHTML, /claude\.ai\/code\/session_x/);
  assert.ok(![...d.scripts].some(script => script.textContent.includes('alert(1)')));
  assert.match(page.value, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(d.getElementById('mm-weekly').querySelector('.au-alert').textContent, /기록 없음/);
  // The shared Selectstar shell marks this page in the sidebar.
  assert.equal(
    d.querySelector('.ws-nav-link[aria-current="page"]').getAttribute('href'),
    '/work/automations',
  );
  // No middle dots in the page's own copy.
  assert.doesNotMatch(d.querySelector('main').textContent, /·/);
});

test('a failed read still shows the schedule with a notice; local mode reads the fixture', async () => {
  const owner = {role: 'editor', mode: 'supabase', isOwner: true, token: 't'};
  const failed = await (await harness(owner, {ok: false})).call('GET', '/work/automations');
  assert.equal(failed.status, 200);
  assert.match(failed.value, /기록을 불러오지 못했습니다/);
  const local = await harness({role: 'editor', mode: 'local'}, {fixture: [run()]});
  const page = await local.call('GET', '/work/automations');
  assert.equal(page.status, 200);
  assert.match(page.value, /2026-12-04 주까지 반영/);
  assert.equal(local.requests.length, 0);
  const empty = await (
    await harness({role: 'editor', mode: 'local'})
  ).call('GET', '/work/automations');
  assert.match(empty.value, /아직 남은 실행 기록이 없습니다/);
});
