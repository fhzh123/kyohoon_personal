import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
import {createHandler} from '../server/app.mjs';
import {canViewStorageUsage} from '../server/policy.mjs';
import {
  BUCKET_FEATURE,
  BUNDLE_INCLUDES,
  BUNDLE_PUBLIC_EXTENSIONS,
  bundleUsage,
  folderBytes,
  groupTables,
  shapeSupabase,
  summarizeCharges,
  tableFeature,
} from '../server/storage-usage.mjs';
import {settingsPage} from '../views/settings.mjs';

const SECRET = 'vercel-secret-token-value';
const roles = {
  company: {role: 'selectstar_reader'},
  reader: {role: 'reader'},
  editor: {role: 'editor'},
  owner: {role: 'editor', is_owner: true},
};
const usage = {
  database_bytes: 40 * 1024 ** 2,
  tables: [
    {name: 'paper_library', bytes: 3000000, rows: 120},
    {name: 'paper_projects', bytes: 1000000, rows: 4},
    {name: 'markdown_documents', bytes: 500000, rows: 30},
    {name: 'travel_media', bytes: 70000, rows: 12},
    {name: 'today_tasks', bytes: 16384, rows: 9},
    {name: 'workspace_members', bytes: 49152, rows: 3},
    {name: 'calendar_events', bytes: 81920, rows: 40},
    {name: 'some_new_table', bytes: 8192, rows: 0},
  ],
  buckets: [
    {id: 'paper-figures', public: true, bytes: 52428800, objects: 300},
    {id: 'markdown-images', public: true, bytes: 1048576, objects: 12},
    {id: 'site-backgrounds', public: true, bytes: 0, objects: 0},
  ],
};

function fixture(
  environment = {},
  charges = () => new Response(`{"error":"forbidden","token":"${SECRET}"}`, {status: 403}),
) {
  const calls = [];
  const handler = createHandler({
    environment: {
      NODE_ENV: 'production',
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_ANON_KEY: 'fixture',
      ...environment,
    },
    fetcher: async (raw, options = {}) => {
      const url = new URL(raw);
      calls.push({url, options});
      const token = options.headers?.Authorization?.slice(7);
      if (url.hostname === 'api.vercel.com') {
        if (url.pathname === '/v7/deployments')
          return Response.json({
            deployments: [
              {
                uid: 'dpl_1',
                url: 'site-abc.vercel.app',
                created: Date.UTC(2026, 11, 5),
                state: 'READY',
                target: 'production',
                meta: {githubCommitMessage: '설정 용량 추가\n\n본문'},
              },
            ],
          });
        if (url.pathname === '/v1/billing/charges') return charges();
        throw Error('Unexpected Vercel call ' + url.pathname);
      }
      if (url.pathname === '/auth/v1/user') return Response.json({id: token});
      if (url.pathname === '/rest/v1/workspace_members') {
        const m = roles[token];
        return Response.json(m ? [{user_id: token, ...m}] : []);
      }
      if (url.pathname === '/rest/v1/rpc/site_storage_usage') {
        assert.equal(options.method, 'POST');
        assert.equal(token, 'owner');
        return Response.json(usage);
      }
      throw Error('Unexpected upstream request to ' + url.pathname);
    },
  });
  const request = async (url, token, method = 'GET') => {
    const headers = {host: 'test.invalid'};
    if (token) headers.cookie = 'kh_access=' + token;
    const res = {
      headers: {},
      setHeader(k, v) {
        this.headers[k] = v;
      },
      writeHead(status, h) {
        this.status = status;
        Object.assign(this.headers, h);
      },
      end(value) {
        this.text = String(value ?? '');
      },
    };
    await handler({url, method, headers, socket: {}}, res);
    return res;
  };
  return {request, calls};
}

test('only editors and owners may see storage usage, in policy and on the server', async () => {
  assert.equal(canViewStorageUsage({role: 'editor', mode: 'supabase', isOwner: true}), true);
  assert.equal(canViewStorageUsage({role: 'editor', mode: 'local'}), true);
  assert.equal(canViewStorageUsage({role: 'editor', mode: 'supabase', isOwner: false}), true);
  assert.equal(canViewStorageUsage({role: 'reader', mode: 'supabase', isOwner: true}), false);
  assert.equal(canViewStorageUsage({role: 'selectstar_reader', mode: 'supabase'}), false);
  assert.equal(canViewStorageUsage(null), false);

  const {request, calls} = fixture({VERCEL_TOKEN: SECRET});
  assert.equal((await request('/api/settings/storage')).status, 401);
  for (const token of ['reader', 'company']) {
    const res = await request('/api/settings/storage', token);
    assert.equal(res.status, 403, token);
    assert.doesNotMatch(res.text, /database_bytes|paper-figures/);
  }
  assert.equal(
    calls.filter(c => c.url.hostname === 'api.vercel.com' || c.url.pathname.includes('/rpc/'))
      .length,
    0,
    'readers never trigger Supabase or Vercel usage calls',
  );
  assert.equal((await request('/api/settings/storage', 'editor')).status, 200);
  assert.notEqual((await request('/api/settings/storage', 'owner', 'POST')).status, 200);
});

test('the owner gets grouped Supabase usage and Vercel data without the token leaking', async () => {
  const {request, calls} = fixture({VERCEL_TOKEN: SECRET});
  const res = await request('/api/settings/storage', 'owner');
  assert.equal(res.status, 200);
  assert.doesNotMatch(res.text, new RegExp(SECRET));
  const body = JSON.parse(res.text);
  assert.equal(body.supabase.ok, true);
  assert.equal(body.supabase.databaseBytes, 40 * 1024 ** 2);
  assert.equal(body.supabase.storageBytes, 52428800 + 1048576);
  assert.equal(body.supabase.buckets[0].id, 'paper-figures');
  assert.equal(body.bundle.ok, true);
  assert.ok(body.bundle.totalBytes > 0);
  assert.equal(body.vercel.configured, true);
  assert.equal(body.vercel.deployments.ok, true);
  assert.equal(body.vercel.deployments.items[0].message, '설정 용량 추가');
  // A failing Vercel part shows its own error, with only the status code.
  assert.equal(body.vercel.usage.ok, false);
  assert.match(body.vercel.usage.error, /403/);
  const vercelCalls = calls.filter(c => c.url.hostname === 'api.vercel.com');
  assert.equal(vercelCalls.length, 2);
  for (const c of vercelCalls) {
    assert.equal(c.url.searchParams.get('teamId'), 'team_WV46FGpmZWZvX7zsRZrHs1Ia');
    assert.doesNotMatch(String(c.url), new RegExp(SECRET));
  }
  assert.equal(
    vercelCalls[0].url.searchParams.get('projectId'),
    'prj_onXCukLwPn1KNbR7k80FngNT2Ibu',
  );

  // Supabase is cached; Vercel had a failing part, so it is asked again instead of cached.
  const count = pred => calls.filter(pred).length;
  const rpc = c => c.url.pathname.includes('/rpc/');
  const vercel = c => c.url.hostname === 'api.vercel.com';
  const [rpcBefore, vercelBefore] = [count(rpc), count(vercel)];
  assert.equal((await request('/api/settings/storage', 'owner')).status, 200);
  assert.equal(count(rpc), rpcBefore, 'Supabase is served from cache within 10 minutes');
  assert.equal(count(vercel), vercelBefore + 2, 'a partly failed Vercel result is not cached');
});

test('concurrent opens share one upstream load, and a complete Vercel result is cached', async () => {
  const {request, calls} = fixture({VERCEL_TOKEN: SECRET});
  const rpc = () => calls.filter(c => c.url.pathname.includes('/rpc/')).length;
  const results = await Promise.all([1, 2, 3].map(() => request('/api/settings/storage', 'owner')));
  assert.deepEqual(
    results.map(r => r.status),
    [200, 200, 200],
  );
  assert.equal(rpc(), 1, 'three simultaneous requests make one Supabase call');
  assert.equal(calls.filter(c => c.url.hostname === 'api.vercel.com').length, 2);
});

test('without VERCEL_TOKEN the Vercel card says so and Supabase still works', async () => {
  const {request, calls} = fixture();
  const body = JSON.parse((await request('/api/settings/storage', 'owner')).text);
  assert.deepEqual(body.vercel, {ok: true, configured: false});
  assert.equal(body.supabase.ok, true);
  assert.equal(calls.filter(c => c.url.hostname === 'api.vercel.com').length, 0);
});

test('tables are grouped by feature in a fixed order, unknown tables fall into 기타', () => {
  const groups = groupTables(usage.tables);
  assert.deepEqual(
    groups.map(g => g.id),
    [
      'paper',
      'resume',
      'markdown',
      'calendar',
      'travel',
      'today',
      'ledger',
      'selectstar',
      'background',
      'other',
    ],
  );
  const by = Object.fromEntries(groups.map(g => [g.id, g]));
  assert.equal(by.paper.bytes, 4000000);
  assert.deepEqual(
    by.paper.tables.map(t => t.name),
    ['paper_library', 'paper_projects'],
  );
  assert.equal(by.resume.tables.length, 0);
  assert.deepEqual(by.other.tables.map(t => t.name).sort(), [
    'some_new_table',
    'workspace_members',
  ]);
  assert.equal(
    groupTables(null).every(g => g.bytes === 0),
    true,
  );
  const shaped = shapeSupabase({...usage, database_bytes: 'nope', buckets: [{id: 'x', bytes: -5}]});
  assert.equal(shaped.databaseBytes, 0);
  assert.equal(shaped.buckets[0].bytes, 0);
  assert.equal(shaped.buckets[0].feature, '기타');
});

test('billing rows are summed by service and unit', () => {
  const rows = [
    {
      ServiceName: 'Fast Data Transfer',
      ConsumedQuantity: '1000',
      ConsumedUnit: 'GB',
      BilledCost: '0',
    },
    {
      ServiceName: 'Fast Data Transfer',
      ConsumedQuantity: '500',
      ConsumedUnit: 'GB',
      BilledCost: '1.5',
    },
    {
      ServiceName: 'Function Invocations',
      ConsumedQuantity: '20',
      ConsumedUnit: 'Invocations',
      BilledCost: '0',
    },
  ];
  const summary = summarizeCharges(rows.map(r => JSON.stringify(r)).join('\n') + '\nnot json\n');
  assert.deepEqual(summary[0], {name: 'Fast Data Transfer', unit: 'GB', quantity: 1500, cost: 1.5});
  assert.equal(summary.length, 2);
});

test('credits and discounts keep their sign in the charge summary', () => {
  const rows = [
    {ServiceName: 'Pro Plan', ConsumedQuantity: '1', ConsumedUnit: 'Months', BilledCost: '20'},
    {ServiceName: 'Pro Plan', ConsumedQuantity: '0', ConsumedUnit: 'Months', BilledCost: '-20'},
    {ServiceName: 'Credit', ConsumedQuantity: 'x', ConsumedUnit: '', BilledCost: '-5.5'},
  ];
  const summary = summarizeCharges(rows.map(r => JSON.stringify(r)).join('\n'));
  assert.equal(summary.find(i => i.name === 'Pro Plan').cost, 0);
  assert.equal(summary.find(i => i.name === 'Credit').cost, -5.5);
});

const source = f => readFile(new URL('../public/' + f, import.meta.url), 'utf8');
async function settingsWindow(html, hash, fetchImpl) {
  const w = new JSDOM(html, {
    url: 'https://test.invalid/settings' + hash,
    runScripts: 'outside-only',
  }).window;
  w.fetch = fetchImpl;
  w.eval(await source('kh-util.js'));
  w.eval(await source('settings.js'));
  if (html.includes('/storage-usage.js')) w.eval(await source('storage-usage.js'));
  await new Promise(r => setTimeout(r, 30));
  return w;
}
const llm = () => Response.json({error: 'skip'}, {status: 500});

test('the 용량 tab is visible to everyone, but only the owner gets the usage panel and script', () => {
  const owner = settingsPage({authenticated: true, manageHome: true, storageUsage: true});
  assert.match(owner, /data-settings-tab="storage"/);
  assert.match(owner, /\/storage-usage\.js/);
  assert.match(owner, /data-storage-usage/);

  const out = settingsPage();
  assert.match(out, /data-settings-tab="storage"/);
  assert.match(out, /id="storage"[\s\S]*?\/login\?next=%2Fsettings%23storage/);
  assert.match(out, /로그인 후 이용할 수 있습니다/);

  const other = settingsPage({authenticated: true, manageHome: false});
  assert.match(other, /data-settings-tab="storage"/);
  assert.match(other, /편집 권한이 필요합니다/);

  for (const page of [out, other]) {
    assert.doesNotMatch(page, /storage-usage\.js|data-storage-usage|data-storage-refresh/);
  }
});

test('logged-out and non-owner visitors never call the storage API from the 용량 tab', async () => {
  for (const opts of [{}, {authenticated: true, manageHome: true}]) {
    const urls = [];
    const w = await settingsWindow(settingsPage(opts), '#storage', async url => {
      urls.push(String(url));
      return llm();
    });
    const d = w.document;
    assert.equal(d.querySelector('#storage').hidden, false);
    assert.ok(d.querySelector('#storage .settings-access'));
    assert.ok(!urls.some(u => u.includes('/api/settings/storage')));
    w.close();
  }
});

test('the usage panel formats sizes, groups by feature and keeps a failed source in its own card', async () => {
  const {request} = fixture();
  const payload = JSON.parse((await request('/api/settings/storage', 'owner')).text);
  payload.vercel = {ok: false, error: 'Vercel API에 연결하지 못했습니다.'};
  const urls = [];
  const w = await settingsWindow(
    settingsPage({authenticated: true, manageHome: true, storageUsage: true}),
    '#storage',
    async url => {
      urls.push(url);
      return url.startsWith('/api/settings/storage') ? Response.json(payload) : llm();
    },
  );
  try {
    const d = w.document;
    const {formatBytes, percent} = w.StorageUsage;
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(1023), '1023 B');
    assert.equal(formatBytes(1536), '1.5 KB');
    assert.equal(formatBytes(52428800), '50.0 MB');
    assert.equal(formatBytes(150 * 1024 ** 2), '150 MB');
    assert.equal(formatBytes(8 * 1024 ** 3), '8.0 GB');
    assert.equal(formatBytes(-1), '0 B');
    const {quantityText} = w.StorageUsage;
    assert.equal(quantityText(0.04, 'GB-Hrs'), '0.04 GB-Hrs');
    assert.equal(quantityText(12.3456, 'Hours'), '12.35 Hours');
    assert.equal(quantityText(1500, 'Invocations'), '1,500 Invocations');
    assert.equal(quantityText(1.5, 'GB'), '1.5 GB');
    assert.equal(quantityText(0.001, 'GB'), '1.0 MB');
    assert.equal(percent(40, 500), '8.0%');
    assert.equal(percent(1, 1e6), '<0.1%');
    assert.equal(d.querySelector('#storage').hidden, false);
    assert.ok(urls.includes('/api/settings/storage'));
    const cards = [...d.querySelectorAll('.storage-card')];
    assert.equal(cards.length, 3);
    assert.match(cards[0].textContent, /40\.0 MB/);
    assert.match(cards[0].textContent, /8\.0%/, 'DB share of the 500 MB Free plan');
    assert.deepEqual(
      [...cards[0].querySelectorAll('[data-storage-group]')].map(n => n.dataset.storageGroup),
      [
        'paper',
        'resume',
        'markdown',
        'calendar',
        'travel',
        'today',
        'ledger',
        'selectstar',
        'background',
        'other',
      ],
    );
    assert.match(d.querySelector('[data-storage-group="resume"]').textContent, /정적 파일/);
    assert.match(cards[1].textContent, /paper-figures/);
    assert.match(cards[1].textContent, /51\.0 MB/);
    assert.equal(cards[0].classList.contains('is-error'), false);
    assert.match(cards[2].querySelector('.storage-error').textContent, /Vercel API/);

    // Refresh asks the server to skip its cache.
    d.querySelector('[data-storage-refresh]').click();
    await new Promise(r => setTimeout(r, 30));
    assert.ok(urls.includes('/api/settings/storage?refresh=1'));
  } finally {
    w.close();
  }
});

test('a missing token shows the VERCEL_TOKEN note, and a Supabase failure only marks its cards', async () => {
  const {request} = fixture();
  const payload = JSON.parse((await request('/api/settings/storage', 'owner')).text);
  payload.supabase = {ok: false, error: 'supabase/storage-usage.sql을 적용해야 볼 수 있습니다.'};
  const w = await settingsWindow(
    settingsPage({authenticated: true, manageHome: true, storageUsage: true}),
    '#storage',
    async url => (url.startsWith('/api/settings/storage') ? Response.json(payload) : llm()),
  );
  try {
    const d = w.document;
    const cards = [...d.querySelectorAll('.storage-card')];
    assert.equal(cards[0].classList.contains('is-error'), true);
    assert.equal(cards[1].classList.contains('is-error'), true);
    assert.equal(cards[2].classList.contains('is-error'), false);
    assert.match(d.querySelector('[data-vercel-missing]').textContent, /VERCEL_TOKEN 미설정/);
  } finally {
    w.close();
  }
});

test('a Hobby team with no billed costs gets an empty usage list, not a 404 error', async () => {
  const notFound = code => () =>
    Response.json({error: {code, message: 'Costs not found'}}, {status: 404});
  const hobby = fixture({VERCEL_TOKEN: SECRET}, notFound('costs_not_found'));
  const body = JSON.parse((await hobby.request('/api/settings/storage', 'owner')).text);
  assert.deepEqual(body.vercel.usage.items, []);
  assert.equal(body.vercel.usage.ok, true);
  assert.equal(body.vercelPlan.plan, 'Hobby');
  assert.equal(body.vercelPlan.usageUrl, 'https://vercel.com/fhzh123s-projects/~/usage');
  assert.ok(body.vercelPlan.limits.some(x => x.name === 'Fast Data Transfer'));

  // The 404 body's shape is undocumented: a plain-text or empty 404 also means no charges.
  for (const response of [
    () => new Response('Not Found', {status: 404}),
    () => new Response(null, {status: 404}),
  ]) {
    const plain = fixture({VERCEL_TOKEN: SECRET}, response);
    const shown = JSON.parse((await plain.request('/api/settings/storage', 'owner')).text);
    assert.equal(shown.vercel.usage.ok, true);
    assert.deepEqual(shown.vercel.usage.items, []);
  }

  const other = fixture({VERCEL_TOKEN: SECRET}, () => new Response(SECRET, {status: 500}));
  const failed = JSON.parse((await other.request('/api/settings/storage', 'owner')).text);
  assert.equal(failed.vercel.usage.ok, false);
  assert.match(failed.vercel.usage.error, /500/);
  assert.doesNotMatch(JSON.stringify(failed), new RegExp(SECRET));
});

test('the Vercel card lists the Hobby limits with a link to the Usage page, token or not', async () => {
  for (const environment of [{}, {VERCEL_TOKEN: SECRET}]) {
    const {request} = fixture(environment, () =>
      Response.json({error: {code: 'costs_not_found'}}, {status: 404}),
    );
    const payload = JSON.parse((await request('/api/settings/storage', 'owner')).text);
    const w = await settingsWindow(
      settingsPage({authenticated: true, manageHome: true, storageUsage: true}),
      '#storage',
      async url => (url.startsWith('/api/settings/storage') ? Response.json(payload) : llm()),
    );
    try {
      const d = w.document;
      const limits = d.querySelector('[data-vercel-limits]');
      assert.ok(limits);
      assert.match(limits.textContent, /100 GB/);
      const link = d.querySelector('.storage-usage-link a');
      assert.equal(link.getAttribute('href'), 'https://vercel.com/fhzh123s-projects/~/usage');
      assert.equal(link.getAttribute('target'), '_blank');
      if (environment.VERCEL_TOKEN)
        assert.match(d.querySelector('[data-vercel-no-charges]').textContent, /무료\(Hobby\)/);
    } finally {
      w.close();
    }
  }
});

test('the usage panel waits until its tab is opened', async () => {
  let calls = 0;
  const w = await settingsWindow(
    settingsPage({authenticated: true, manageHome: true, storageUsage: true}),
    '#appearance',
    async url => {
      if (url.startsWith('/api/settings/storage')) calls++;
      return llm();
    },
  );
  try {
    assert.equal(calls, 0);
  } finally {
    w.close();
  }
});

test('Selectstar and 배경 have their own groups; only membership and unknown tables are 기타', () => {
  const expected = {
    workspaces: 'selectstar',
    team_resource_snapshots: 'selectstar',
    automation_runs: 'selectstar',
    card_ledger_months: 'selectstar',
    card_ledger_settings: 'selectstar',
    council_responses: 'selectstar',
    council_reviews: 'selectstar',
    council_settings: 'selectstar',
    council_push_subscriptions: 'selectstar',
    site_appearance: 'background',
    workspace_members: 'other',
    paper_library: 'paper',
    calendar_google: 'calendar',
  };
  for (const [table, feature] of Object.entries(expected))
    assert.equal(tableFeature(table), feature, table);
  const groups = groupTables([
    {name: 'workspaces', bytes: 216000},
    {name: 'site_appearance', bytes: 16384},
    {name: 'workspace_members', bytes: 8192},
  ]);
  const by = Object.fromEntries(groups.map(g => [g.id, g]));
  assert.equal(by.selectstar.bytes, 216000);
  assert.equal(by.background.bytes, 16384);
  assert.deepEqual(
    by.other.tables.map(t => t.name),
    ['workspace_members'],
  );
});

test('every table created in supabase/*.sql has a feature other than 기타, except membership', async () => {
  const {readdir} = await import('node:fs/promises');
  const dir = new URL('../supabase/', import.meta.url);
  const tables = new Set();
  for (const file of (await readdir(dir)).filter(f => f.endsWith('.sql')))
    for (const m of (await readFile(new URL(file, dir), 'utf8')).matchAll(
      /create table (?:if not exists )?public\.([a-z_]+)/gi,
    ))
      tables.add(m[1]);
  assert.ok(tables.size > 20);
  const leftovers = [...tables].filter(t => tableFeature(t) === 'other');
  assert.deepEqual(leftovers, ['workspace_members']);
});

test('all six production buckets map to a feature, and the SQL buckets are covered', async () => {
  const live = [
    'markdown-images',
    'paper-figures',
    'paper-files',
    'site-backgrounds',
    'travel-photos',
    'work-attachments',
  ];
  assert.deepEqual(Object.keys(BUCKET_FEATURE).sort(), live);
  const shaped = shapeSupabase({
    database_bytes: 1,
    tables: [],
    buckets: live.map(id => ({id, bytes: id === 'site-backgrounds' ? 16 * 1024 ** 2 : 1})),
  });
  assert.equal(shaped.buckets[0].id, 'site-backgrounds');
  assert.equal(shaped.buckets[0].feature, '배경');
  assert.equal(shaped.buckets.find(b => b.id === 'work-attachments').feature, 'Selectstar');
  assert.equal(shaped.buckets.filter(b => b.feature === '기타').length, 0);
  const {readdir} = await import('node:fs/promises');
  const dir = new URL('../supabase/', import.meta.url);
  const created = [];
  for (const file of (await readdir(dir)).filter(f => f.endsWith('.sql')))
    for (const m of (await readFile(new URL(file, dir), 'utf8')).matchAll(
      /insert into storage\.buckets\s*\([^)]*\)\s*values\s*\(\s*'([a-z-]+)'/gi,
    ))
      created.push(m[1]);
  assert.deepEqual([...new Set(created)].sort(), live);
});

test('the measured bundle follows function includes and excludes while images stay on the static route', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  const {includeFiles: include, excludeFiles} = config.functions['api/index.mjs'];
  // Vercel's Node builder copies explicit includes before applying trace exclusions.
  assert.equal(
    include,
    '{{' +
      BUNDLE_INCLUDES.filter(name => name !== 'public').join(',') +
      '}/**/*,' +
      'public/**/*.{' +
      BUNDLE_PUBLIC_EXTENSIONS.join(',') +
      '}}',
  );
  assert.match(excludeFiles, /public\/\*\*\/\*\.\{png,jpg,jpeg,webp,gif\}/);
  const filesystem = config.routes.findIndex(route => route.handle === 'filesystem');
  const functionFallback = config.routes.findIndex(
    route => route.src === '/(.*)' && route.dest === '/api/index',
  );
  assert.ok(filesystem >= 0 && filesystem < functionFallback);
  const root = fileURLToPath(new URL('../', import.meta.url));
  const bundle = await bundleUsage(root);
  const names = bundle.folders.map(f => f.name);
  for (const name of ['server', 'views', 'public', 'work/app', 'work/demos', 'work/expenses'])
    assert.ok(names.includes(name), name);
  assert.ok(names.includes('node_modules/@sparticuz/chromium/bin'));
  assert.equal(names.includes('work'), false, 'work/ has no loose files today');
  assert.equal(
    bundle.totalBytes,
    bundle.folders.reduce((sum, f) => sum + f.bytes, 0),
  );
  assert.ok(bundle.folders.find(f => f.name === 'work/demos').bytes > 0);
  assert.ok(
    bundle.folders.find(f => f.name === 'public').bytes <
      (await folderBytes(path.join(root, 'public'))),
  );
  const fixture = await mkdtemp(path.join(tmpdir(), 'api-bundle-'));
  try {
    await mkdir(path.join(fixture, 'public', 'nested'), {recursive: true});
    for (const file of [
      'index.html',
      'style.css',
      'image.png',
      'nested/photo.webp',
      'nested/font.ttf',
    ])
      await writeFile(path.join(fixture, 'public', file), 'x');
    const measured = await bundleUsage(fixture);
    assert.equal(measured.folders.find(f => f.name === 'public').bytes, 3);
  } finally {
    await rm(fixture, {recursive: true, force: true});
  }
});
