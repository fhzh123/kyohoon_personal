// Server-side timing bench for the signed-in pages (docs/performance.md).
//
//   node scripts/perf/bench.mjs [--runs 7] [--json out.json] [--only Calendar]
//
// It runs the real request handler (server/app.mjs) on a local port with a fake upstream: every
// Supabase, Outlook, Google and weather call is answered from memory after a fixed delay, and the
// bench records how many calls each request made and how many of them had to wait for one another.
// No real key, account or data is used; every row below is made up.
//
// Delays (milliseconds) default to what docs/performance.md measured or assumed, and can be set:
//   SB_MS (Supabase REST/Auth), SB_TOKEN_MS (session refresh), OUTLOOK_MS, GOOGLE_TOKEN_MS,
//   GOOGLE_LIST_MS, WEATHER_MS
//
// Two kinds of run per address:
//   cold: a fresh handler (empty in-memory caches, as on a new Vercel instance; module load and the
//         platform's own start are not included),
//   warm: the same handler asked again (feeds and Google answers already cached).
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHandler} from '../../server/app.mjs';
import {encryptKey} from '../../server/paper/core.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const RUNS = Number(arg('--runs', 7));
const ms = (name, value) => Number(process.env[name] ?? value);
const DELAY = {
  supabase: ms('SB_MS', 35),
  supabaseToken: ms('SB_TOKEN_MS', 420),
  outlook: ms('OUTLOOK_MS', 700),
  googleToken: ms('GOOGLE_TOKEN_MS', 150),
  googleList: ms('GOOGLE_LIST_MS', 400),
  weather: ms('WEATHER_MS', 200),
};

// ---- made-up data (bench parameters; nothing here comes from the site's database) ----
const USER = '00000000-0000-4000-8000-000000000001';
const environment = {
  SUPABASE_URL: 'https://fake.supabase.invalid',
  SUPABASE_ANON_KEY: 'anon',
  CALENDAR_ICS_WORK: 'https://outlook.invalid/work.ics',
  CALENDAR_ICS_PAPER: 'https://outlook.invalid/paper.ics',
  CALENDAR_ICS_PERSONAL: 'https://outlook.invalid/personal.ics',
  GOOGLE_CLIENT_ID: 'client',
  GOOGLE_CLIENT_SECRET: 'secret',
  PAPER_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  NODE_ENV: 'production',
};
const filler = n => 'x'.repeat(n);
const workState = {
  goals: Array.from({length: 12}, (_, i) => ({id: `g${i}`, title: `goal ${i}`, note: filler(200)})),
  phases: Array.from({length: 6}, (_, i) => ({id: `p${i}`, title: `phase ${i}`})),
  tasks: Array.from({length: 90}, (_, i) => ({id: `t${i}`, title: `task ${i}`, note: filler(300)})),
  notes: Array.from({length: 20}, (_, i) => ({id: `n${i}`, body: filler(500)})),
  references: [],
};
const ledgerBook = {
  accounts: [
    {id: 'bank', name: 'bank', kind: 'cash', openingBalance: 0, openingDate: '2026-01-01'},
    {
      id: 'a1',
      name: 'card',
      kind: 'credit_card',
      openingBalance: 0,
      openingDate: '2026-01-01',
      statementDay: 30,
      dueDay: 9,
    },
  ],
  categories: [],
  bills: [
    {
      id: 'b1',
      name: 'bill',
      kind: 'bill',
      amount: 50000,
      cadence: 'monthly',
      interval: 1,
      day: 8,
      startDate: '2026-01-01',
      accountId: 'bank',
      autopay: false,
      payments: {},
    },
  ],
  pad: filler(15000),
};
const ledgerRows = Array.from({length: 700}, (_, i) => ({
  data: {
    id: `tx${i}`,
    date: `2026-${String((i % 12) + 1).padStart(2, '0')}-10`,
    amount: 1000 + i,
    // every 20th one pays the card off from the bank, so the bill-day code has work to do
    ...(i % 20 === 0
      ? {kind: 'transfer', accountId: 'bank', toAccountId: 'a1'}
      : {kind: 'expense', accountId: 'a1'}),
    tags: [],
    splits: [],
    memo: filler(400),
  },
}));
const calendarRows = Array.from({length: 13}, (_, i) => ({
  id: `e${i}`,
  title: `event ${i}`,
  starts_at: new Date(Date.now() + i * 864e5).toISOString(),
  ends_at: new Date(Date.now() + i * 864e5 + 36e5).toISOString(),
  all_day: false,
  cal: 'personal',
  tags: [],
  revision: 1,
}));
const googleRow = {
  id: 'site',
  calendar_id: 'site-cal',
  token: encryptKey('refresh-token', USER, 'google-calendar', environment),
  config: {imports: ['other-cal']},
};

// An Outlook feed: 250 single events and 15 weekly series over the shown window.
function icsFeed(name) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0'];
  const stamp = d =>
    d
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '');
  for (let i = 0; i < 250; i++) {
    const start = new Date(Date.now() + (i - 125) * 3 * 864e5);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${name}-${i}@x`,
      `SUMMARY:${name} ${i}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(new Date(+start + 36e5))}`,
      'END:VEVENT',
    );
  }
  for (let i = 0; i < 15; i++) {
    const start = new Date(Date.now() - 300 * 864e5 + i * 36e5);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${name}-r${i}@x`,
      `SUMMARY:${name} weekly ${i}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(new Date(+start + 36e5))}`,
      'RRULE:FREQ=WEEKLY',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
const feeds = {work: icsFeed('work'), paper: icsFeed('paper'), personal: icsFeed('personal')};
const googleItems = Array.from({length: 80}, (_, i) => ({
  id: `g${i}`,
  status: 'confirmed',
  summary: `google ${i}`,
  start: {dateTime: new Date(Date.now() + (i - 40) * 5 * 864e5).toISOString()},
  end: {dateTime: new Date(Date.now() + (i - 40) * 5 * 864e5 + 36e5).toISOString()},
}));

// ---- fake upstream with a call log ----
let log = [];
const savedFeeds = new Map();
const t0 = () => performance.now();
const sleep = d => new Promise(r => setTimeout(r, d));
const json = value =>
  new Response(JSON.stringify(value), {headers: {'content-type': 'application/json'}});

function answer(url, options) {
  const {host, pathname} = url;
  const method = options?.method || 'GET';
  if (host === 'fake.supabase.invalid') {
    if (pathname === '/auth/v1/user')
      return [DELAY.supabase, json({id: USER, email: 'owner@example.invalid', user_metadata: {}})];
    if (pathname === '/auth/v1/token')
      return [
        DELAY.supabaseToken,
        json({access_token: 'tok2', refresh_token: 'ref2', expires_in: 3600}),
      ];
    const table = pathname.replace('/rest/v1/', '');
    const rows = {
      workspace_members: [{user_id: USER, role: 'editor', is_owner: true, active: true}],
      workspaces: [
        {
          state: workState,
          revision: 7,
          updated_at: new Date().toISOString(),
          taxonomy_source: {pad: filler(9000)},
          legacy_seed: {pad: filler(8500)},
        },
      ],
      calendar_events: calendarRows,
      calendar_settings: [{config: {}, revision: 1}],
      calendar_google: [googleRow],
      ledger_book: [{book: ledgerBook, revision: 3}],
      ledger_transactions: ledgerRows,
      today_settings: [{config: {}, revision: 1}],
      today_tasks: [],
      today_checks: [],
      site_appearance: [{config: {}, revision: 1}],
      paper_projects: [],
    }[table];
    // The saved Outlook copies (supabase/calendar-feed-cache.sql) outlive a handler, like the table.
    if (pathname === '/rest/v1/rpc/calendar_feed_cache_put') {
      const p = JSON.parse(options.body);
      savedFeeds.set(p.p_id, {
        id: p.p_id,
        source: p.p_source,
        body: p.p_body,
        fetched_at: p.p_fetched_at,
      });
      return [DELAY.supabase, new Response(null, {status: 204})];
    }
    if (table === 'calendar_feed_cache') return [DELAY.supabase, json([...savedFeeds.values()])];
    if (method !== 'GET') return [DELAY.supabase, json([])];
    return [DELAY.supabase, json(rows ?? [])];
  }
  if (host === 'outlook.invalid')
    return [DELAY.outlook, new Response(feeds[pathname.slice(1, -4)])];
  if (host === 'oauth2.googleapis.com')
    return [DELAY.googleToken, json({access_token: 'g', expires_in: 3600})];
  if (host === 'www.googleapis.com') return [DELAY.googleList, json({items: googleItems})];
  if (/open-meteo|weather/.test(host))
    return [
      DELAY.weather,
      json({hourly: {time: [], temperature_2m: [], weather_code: []}, daily: {}}),
    ];
  return [DELAY.weather, json({})];
}

async function fetcher(input, options = {}) {
  const url = new URL(String(input));
  const [delay, response] = answer(url, options);
  const entry = {
    kind: url.host.includes('supabase') ? 'supabase' : url.host,
    path: url.pathname,
    start: t0(),
  };
  log.push(entry);
  await sleep(delay);
  entry.end = t0();
  return response;
}

/** Longest chain of upstream calls where each one started after the previous ended. */
function serialDepth(calls) {
  const sorted = [...calls].filter(c => c.end).sort((a, b) => a.start - b.start);
  const depth = [];
  sorted.forEach((c, i) => {
    depth[i] = 1;
    for (let j = 0; j < i; j++)
      if (sorted[j].end <= c.start + 0.5) depth[i] = Math.max(depth[i], depth[j] + 1);
  });
  return Math.max(0, ...depth);
}

async function serve(handler) {
  const server = http.createServer((req, res) => handler(req, res));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return server;
}

function request(port, path, cookie) {
  return new Promise((resolve, reject) => {
    const start = t0();
    const req = http.get(
      {
        host: '127.0.0.1',
        port,
        path,
        headers: {cookie, 'sec-fetch-dest': path.startsWith('/api/') ? 'empty' : 'document'},
      },
      res => {
        let ttfb = null,
          bytes = 0;
        res.once('data', () => (ttfb = t0() - start));
        res.on('data', chunk => (bytes += chunk.length));
        res.on('end', () =>
          resolve({status: res.statusCode, ttfb: ttfb ?? t0() - start, total: t0() - start, bytes}),
        );
      },
    );
    req.on('error', reject);
  });
}

// The span the Calendar page asks for first (Frontend_Engineer's proposal): 45 days back, 120 ahead.
function shownRange() {
  const day = offset =>
    new Date(Date.now() + offset * 864e5).toLocaleDateString('sv-SE', {timeZone: 'Asia/Seoul'});
  return `from=${day(-45)}&to=${day(120)}`;
}
const SIGNED_IN = 'kh_access=tok; kh_refresh=ref';
const EXPIRED = 'kh_refresh=ref'; // access cookie gone (it lives one hour): the session is refreshed
const ADDRESSES = [
  ['홈 /', '/', SIGNED_IN],
  ['홈 /api/home-plan', '/api/home-plan', SIGNED_IN],
  ['홈 /api/appearance', '/api/appearance', SIGNED_IN],
  ['로그인 화면 /login', '/login', ''],
  ['Today /today', '/today', SIGNED_IN],
  ['Today /api/today?fast=1', '/api/today?fast=1', SIGNED_IN],
  ['Today /api/today', '/api/today', SIGNED_IN],
  ['Calendar /calendar', '/calendar', SIGNED_IN],
  ['Calendar /api/calendar/events?fast=1', '/api/calendar/events?fast=1', SIGNED_IN],
  ['Calendar /api/calendar/events', '/api/calendar/events', SIGNED_IN],
  [
    'Calendar 기간 요청 ?fast=1 (-45~+120일)',
    `/api/calendar/events?fast=1&${shownRange()}`,
    SIGNED_IN,
  ],
  ['Calendar 기간 요청 (-45~+120일)', `/api/calendar/events?${shownRange()}`, SIGNED_IN],
  ['연구 일지 /work', '/work', SIGNED_IN],
  ['연구 일지 /work/app/index.html', '/work/app/index.html', SIGNED_IN],
  ['연구 일지 /api/work-bootstrap', '/api/work-bootstrap', SIGNED_IN],
  ['연구 일지 /api/research-state', '/api/research-state', SIGNED_IN],
  ['세션 갱신 후 / (access 만료)', '/', EXPIRED],
];

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

async function measure(label, path, cookie, mode) {
  const samples = [];
  for (let run = 0; run < RUNS; run++) {
    const handler = createHandler({rootDir: root, environment, fetcher});
    const server = await serve(handler);
    const {port} = server.address();
    if (mode === 'warm') {
      await request(port, path, cookie);
      // let background reads (fast answers start them) finish before the measured ask
      await sleep(Math.max(...Object.values(DELAY)) * 3);
    }
    log = [];
    const result = await request(port, path, cookie);
    const calls = log.slice();
    samples.push({
      ...result,
      calls: calls.length,
      supabase: calls.filter(c => c.kind === 'supabase').length,
      depth: serialDepth(calls),
    });
    await sleep(Math.max(...Object.values(DELAY)) * 3); // background work ends before the next run
    server.close();
  }
  const pick = key => median(samples.map(s => s[key]));
  return {
    label,
    path,
    mode,
    status: samples[0].status,
    ttfb: pick('ttfb'),
    total: pick('total'),
    bytes: pick('bytes'),
    calls: pick('calls'),
    supabase: pick('supabase'),
    depth: pick('depth'),
  };
}

// `--serve 4321`: keep one handler running on that port with the fake upstream, for profiling the
// pages in a browser. Open http://127.0.0.1:4321/bench-login first: it sets the fake session cookies.
const servePort = arg('--serve');
if (servePort) {
  const handler = createHandler({
    rootDir: root,
    environment: {...environment, NODE_ENV: 'development'},
    fetcher,
  });
  const server = http.createServer((req, res) => {
    if (req.url === '/bench-login') {
      res.writeHead(303, {
        Location: '/',
        'Set-Cookie': ['kh_access=tok; Path=/; HttpOnly', 'kh_refresh=ref; Path=/; HttpOnly'],
      });
      return res.end();
    }
    return handler(req, res);
  });
  server.listen(Number(servePort), '127.0.0.1', () =>
    console.log(
      `fake-upstream server on http://127.0.0.1:${servePort}/bench-login  delays ${JSON.stringify(DELAY)}`,
    ),
  );
  await new Promise(() => {});
}

// An earlier instance has already fetched the feeds once (the saved copies exist, as in production).
{
  const server = await serve(createHandler({rootDir: root, environment, fetcher}));
  await request(server.address().port, '/api/calendar/events', SIGNED_IN);
  await sleep(Math.max(...Object.values(DELAY)) * 3);
  server.close();
}

const rows = [];
// `--only Calendar`: just the rows whose label matches.
const only = arg('--only') ? new RegExp(arg('--only')) : null;
for (const [label, path, cookie] of ADDRESSES.filter(([label]) => !only || only.test(label)))
  for (const mode of ['cold', 'warm']) rows.push(await measure(label, path, cookie, mode));

const kb = b => (b / 1024).toFixed(1);
console.log(`delays ms: ${JSON.stringify(DELAY)}  runs: ${RUNS} (median)`);
console.log(
  '| 구간 | 인스턴스 | 상태 | 첫 바이트 ms | 총 ms | 크기 KB | 외부 호출 | Supabase | 직렬 단계 |',
);
console.log('|---|---|---|---:|---:|---:|---:|---:|---:|');
for (const r of rows)
  console.log(
    `| ${r.label} | ${r.mode} | ${r.status} | ${r.ttfb.toFixed(0)} | ${r.total.toFixed(0)} | ${kb(r.bytes)} | ${r.calls} | ${r.supabase} | ${r.depth} |`,
  );
const out = arg('--json');
if (out) writeFileSync(out, JSON.stringify({delays: DELAY, runs: RUNS, rows}, null, 2));
process.exit(0);
