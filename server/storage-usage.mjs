// Settings → 용량: how much the site keeps in Supabase and Vercel. Owner only.
// Supabase numbers come from public.site_storage_usage() (supabase/storage-usage.sql), called
// with the owner's own token. Vercel numbers come from the REST API with VERCEL_TOKEN, which
// never leaves this module: not in responses, errors or logs.
import {readdir, stat} from 'node:fs/promises';
import path from 'node:path';
import {fail} from './paper/core.mjs';
import {canViewStorageUsage} from './policy.mjs';

// Plan quotas, from https://supabase.com/pricing (checked 2026-12). Pro "database" is the
// included disk, not a hard cap. Update these if the pricing page changes.
export const SUPABASE_LIMITS = {
  free: {database: 500 * 1024 ** 2, storage: 1024 ** 3},
  pro: {database: 8 * 1024 ** 3, storage: 100 * 1024 ** 3},
};
const VERCEL_DEFAULTS = {
  team: 'team_WV46FGpmZWZvX7zsRZrHs1Ia',
  teamSlug: 'fhzh123s-projects',
  project: 'prj_onXCukLwPn1KNbR7k80FngNT2Ibu',
};
// Hobby (free) plan included usage, from https://vercel.com/docs/plans/hobby (checked 2026-12).
// Vercel's API gives no usage numbers to a Hobby team, so the page shows these limits next to a
// link to the team's Usage page instead of a computed share. Update if the docs page changes.
export const VERCEL_HOBBY_LIMITS = [
  {name: 'Fast Data Transfer', limit: '100 GB'},
  {name: 'Fast Origin Transfer', limit: '10 GB'},
  {name: 'CDN 요청', limit: '1,000,000회'},
  {name: 'Function 호출', limit: '1,000,000회'},
  {name: 'Active CPU', limit: '4 CPU-시간'},
  {name: 'Provisioned Memory', limit: '360 GB-시간'},
  {name: '이미지 변환', limit: '5,000회'},
];
/** The plan limits and the dashboard Usage page; needs no token. */
export function vercelPlan(environment) {
  const slug = String(environment.VERCEL_TEAM_SLUG || VERCEL_DEFAULTS.teamSlug);
  return {
    plan: 'Hobby',
    limits: VERCEL_HOBBY_LIMITS,
    usageUrl: 'https://vercel.com/' + encodeURIComponent(slug) + '/~/usage',
  };
}
const CACHE_MS = 10 * 60 * 1000;
const MIN_REFRESH_MS = 30 * 1000;

// Which feature each table and bucket belongs to, from the supabase/*.sql file that creates it.
// Resume has no tables: it is built into public/resume/ and shipped with the deployment.
export const FEATURES = [
  {id: 'paper', label: '논문 아카이브 · Paper', files: 'paper.sql, paper-library.sql'},
  {id: 'resume', label: 'Resume', files: '정적 파일 (public/resume)'},
  {id: 'markdown', label: '마크다운', files: 'markdown.sql, markdown-images.sql'},
  {id: 'calendar', label: '캘린더', files: 'calendar.sql, calendar-google.sql'},
  {id: 'travel', label: '여행', files: 'travel.sql'},
  {id: 'today', label: 'Today', files: 'today.sql'},
  {id: 'ledger', label: '가계부', files: 'ledger.sql'},
  {
    id: 'selectstar',
    label: 'Selectstar',
    files: 'schema.sql(workspaces), card-ledger.sql, council.sql, team-resources.sql',
  },
  {id: 'background', label: '배경', files: 'appearance.sql'},
  {id: 'other', label: '기타', files: 'workspace_members 등'},
];
const TABLE_FEATURE = {
  paper_projects: 'paper',
  paper_settings: 'paper',
  paper_library: 'paper',
  markdown_documents: 'markdown',
  markdown_folders: 'markdown',
  calendar_events: 'calendar',
  calendar_settings: 'calendar',
  calendar_google: 'calendar',
  calendar_feed_cache: 'calendar',
  travel_entries: 'travel',
  travel_media: 'travel',
  travel_settings: 'travel',
  today_tasks: 'today',
  today_checks: 'today',
  today_settings: 'today',
  ledger_book: 'ledger',
  ledger_transactions: 'ledger',
  workspaces: 'selectstar', // the research journal
  team_resource_snapshots: 'selectstar',
  automation_runs: 'selectstar',
  automation_jobs: 'selectstar',
  site_appearance: 'background',
  // workspace_members (sign-in membership) stays in 기타.
};
const TABLE_PREFIX_FEATURE = [
  ['card_ledger_', 'selectstar'],
  ['council_', 'selectstar'],
  ['api_usage_', 'selectstar'],
];
export const BUCKET_FEATURE = {
  'markdown-images': 'markdown',
  'paper-figures': 'paper',
  'paper-files': 'paper',
  'site-backgrounds': 'background',
  'travel-photos': 'travel',
  'work-attachments': 'selectstar',
};
export const tableFeature = name =>
  TABLE_FEATURE[name] ||
  TABLE_PREFIX_FEATURE.find(([prefix]) => name.startsWith(prefix))?.[1] ||
  'other';
const featureLabel = id => FEATURES.find(f => f.id === id).label;

const signed = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
const num = value => Math.max(0, signed(value));

/** Groups table sizes by feature, keeping every feature (empty ones too) in a fixed order. */
export function groupTables(tables) {
  const groups = FEATURES.map(f => ({...f, bytes: 0, tables: []}));
  for (const table of Array.isArray(tables) ? tables : []) {
    if (typeof table?.name !== 'string') continue;
    const group = groups.find(g => g.id === tableFeature(table.name));
    const item = {name: table.name, bytes: num(table.bytes), rows: num(table.rows)};
    group.tables.push(item);
    group.bytes += item.bytes;
  }
  for (const g of groups) g.tables.sort((a, b) => b.bytes - a.bytes);
  return groups;
}

/** Shapes the raw site_storage_usage() result for the page. */
export function shapeSupabase(raw) {
  if (!raw || typeof raw !== 'object') throw fail('Supabase 사용량 응답이 올바르지 않습니다.', 502);
  const buckets = (Array.isArray(raw.buckets) ? raw.buckets : [])
    .filter(b => typeof b?.id === 'string')
    .map(b => ({
      id: b.id,
      feature: featureLabel(BUCKET_FEATURE[b.id] || 'other'),
      bytes: num(b.bytes),
      objects: num(b.objects),
    }))
    .sort((a, b) => b.bytes - a.bytes);
  return {
    databaseBytes: num(raw.database_bytes),
    storageBytes: buckets.reduce((sum, b) => sum + b.bytes, 0),
    groups: groupTables(raw.tables),
    buckets,
    limits: SUPABASE_LIMITS,
  };
}

/** Total bytes under dir, optionally filtering by filename. Missing folders count as 0. */
export async function folderBytes(dir, includeFile = () => true) {
  let total = 0;
  let entries;
  try {
    entries = await readdir(dir, {withFileTypes: true});
  } catch (e) {
    if (e.code === 'ENOENT') return 0;
    throw e;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await folderBytes(full, includeFile);
    else if (entry.isFile() && includeFile(entry.name)) total += (await stat(full)).size;
  }
  return total;
}

// The folder and extension lists match api/index.mjs includeFiles in vercel.json.
export const BUNDLE_INCLUDES = [
  'server',
  'views',
  'work',
  'public',
  'node_modules/@sparticuz/chromium/bin',
];

// Raster files under public/ go through Vercel's filesystem route before the function.
export const BUNDLE_PUBLIC_EXTENSIONS = [
  'css',
  'js',
  'html',
  'json',
  'svg',
  'ico',
  'ttf',
  'woff',
  'woff2',
  'txt',
  'md',
  'webmanifest',
  'bin',
];
const includePublicFile = name => BUNDLE_PUBLIC_EXTENSIONS.includes(path.extname(name).slice(1));

/** Explicit function includes, minus CDN-only rasters, with a separate row for each work/ subfolder. */
export async function bundleUsage(rootDir) {
  const folders = [];
  for (const name of BUNDLE_INCLUDES) {
    const dir = path.join(rootDir, name);
    if (name !== 'work') {
      folders.push({
        name,
        bytes: await folderBytes(dir, name === 'public' ? includePublicFile : undefined),
      });
      continue;
    }
    let loose = 0;
    const entries = await readdir(dir, {withFileTypes: true}).catch(e => {
      if (e.code === 'ENOENT') return [];
      throw e;
    });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory())
        folders.push({name: 'work/' + entry.name, bytes: await folderBytes(full)});
      else if (entry.isFile()) loose += (await stat(full)).size;
    }
    if (loose) folders.push({name: 'work', bytes: loose});
  }
  return {
    folders,
    totalBytes: folders.reduce((sum, f) => sum + f.bytes, 0),
    resumeBytes: await folderBytes(path.join(rootDir, 'public/resume')),
  };
}

/** Sums this month's FOCUS billing rows (JSONL) by service and unit. */
export function summarizeCharges(jsonl) {
  const services = new Map();
  for (const line of String(jsonl || '').split('\n')) {
    if (!line.trim()) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const name = String(row.ServiceName || row.SkuId || '기타').slice(0, 80);
    const unit = String(row.ConsumedUnit || '').slice(0, 40);
    const key = name + '\u0000' + unit;
    const item = services.get(key) || {name, unit, quantity: 0, cost: 0};
    item.quantity += signed(row.ConsumedQuantity);
    item.cost += signed(row.BilledCost); // credits and discounts are negative
    services.set(key, item);
  }
  return [...services.values()].sort((a, b) => b.cost - a.cost || b.quantity - a.quantity);
}

/** Vercel: recent deployments and this month's usage. Each part fails on its own. */
export async function vercelUsage({environment, fetcher, clock}) {
  const token = environment.VERCEL_TOKEN;
  if (!token) return {configured: false};
  const team = environment.VERCEL_TEAM_ID || VERCEL_DEFAULTS.team;
  const project = environment.VERCEL_PROJECT_ID || VERCEL_DEFAULTS.project;
  // `emptyOn404`: a 404 means "nothing to list" rather than a failure.
  const call = async (pathname, params, emptyOn404 = false) => {
    const url = new URL('https://api.vercel.com' + pathname);
    for (const [k, v] of Object.entries({...params, teamId: team})) url.searchParams.set(k, v);
    const r = await fetcher(url, {
      headers: {Authorization: 'Bearer ' + token, 'Accept-Encoding': 'gzip'},
      signal: AbortSignal.timeout(10000),
    });
    if (r.status === 404 && emptyOn404) return null;
    // Only the status goes out; Vercel's body could echo request details.
    if (!r.ok) throw fail('Vercel API가 ' + r.status + ' 응답을 보냈습니다.', 502);
    return r;
  };
  const now = new Date(clock());
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [deployments, charges] = await Promise.allSettled([
    call('/v7/deployments', {projectId: project, limit: '8'}).then(r => r.json()),
    // A team with no billed costs this month (a Hobby team) gets 404 costs_not_found. The body's
    // shape is not documented, so any 404 here counts as "no charges": the team and token are the
    // ones the deployments call just used, and a bad token or team answers 401/403 instead.
    call(
      '/v1/billing/charges',
      {
        from: monthStart.toISOString(),
        to: new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
        ).toISOString(),
      },
      true,
    ).then(r => (r ? r.text() : '')),
  ]);
  const part = (result, shape) =>
    result.status === 'fulfilled'
      ? {ok: true, items: shape(result.value)}
      : {ok: false, error: result.reason?.paperMessage || 'Vercel API에 연결하지 못했습니다.'};
  return {
    configured: true,
    deployments: part(deployments, body =>
      (Array.isArray(body?.deployments) ? body.deployments : []).map(d => ({
        id: String(d.uid || ''),
        url: typeof d.url === 'string' ? d.url : null,
        created: num(d.created || d.createdAt),
        state: String(d.state || d.readyState || ''),
        target: d.target === 'production' ? 'production' : 'preview',
        message: String(d.meta?.githubCommitMessage || '')
          .split('\n')[0]
          .slice(0, 120),
      })),
    ),
    usage: {...part(charges, summarizeCharges), since: monthStart.toISOString()},
  };
}

export function storageUsageRoutes({
  authorize,
  authFetch,
  bearer,
  send,
  rootDir,
  environment,
  fetcher,
  clock,
}) {
  const cache = new Map(); // source -> {at, value}
  const running = new Map(); // source -> in-flight promise, shared by concurrent requests
  // A load that throws is never cached; `keep` also lets a partial result skip the cache.
  const cached = (key, refresh, load, keep = () => true) => {
    const hit = cache.get(key);
    const age = hit ? clock() - hit.at : Infinity;
    if (hit && (age < MIN_REFRESH_MS || (!refresh && age < CACHE_MS)))
      return Promise.resolve(hit.value);
    if (running.has(key)) return running.get(key);
    const promise = (async () => {
      try {
        const value = await load();
        if (keep(value)) cache.set(key, {at: clock(), value});
        return value;
      } finally {
        running.delete(key);
      }
    })();
    running.set(key, promise);
    return promise;
  };
  // One source failing must not hide the others: each becomes {ok:false, error}.
  const settle = async load => {
    try {
      return {ok: true, ...(await load())};
    } catch (error) {
      return {ok: false, error: error.paperMessage || '사용량을 불러오지 못했습니다.'};
    }
  };
  const supabase = async access => {
    if (access.mode === 'local' || !environment.SUPABASE_URL)
      throw fail('로컬 미리보기에서는 Supabase 사용량을 불러오지 않습니다.', 503);
    const r = await authFetch('/rest/v1/rpc/site_storage_usage', {
      method: 'POST',
      headers: {...bearer(access.token), 'Content-Type': 'application/json'},
      body: '{}',
    });
    if (r.status === 404) throw fail('supabase/storage-usage.sql을 적용해야 볼 수 있습니다.', 503);
    if (!r.ok) throw fail('Supabase 사용량을 불러오지 못했습니다.', 503);
    return shapeSupabase(await r.json());
  };
  return async (req, res, url) => {
    if (url.pathname !== '/api/settings/storage') return false;
    try {
      if (req.method !== 'GET') throw fail('허용되지 않은 요청입니다.', 405);
      const access = await authorize(req, res);
      if (!access) throw fail('로그인 후 이용해 주세요.', 401);
      if (!canViewStorageUsage(access)) throw fail('사이트 주인만 볼 수 있습니다.', 403);
      const refresh = url.searchParams.get('refresh') === '1';
      const [db, vercel, bundle] = await Promise.all([
        settle(() => cached('supabase', refresh, () => supabase(access))),
        settle(() =>
          cached(
            'vercel',
            refresh,
            () => vercelUsage({environment, fetcher, clock}),
            v => !v.configured || (v.deployments.ok && v.usage.ok),
          ),
        ),
        settle(() => cached('bundle', refresh, () => bundleUsage(rootDir))),
      ]);
      send(res, 200, {
        supabase: db,
        vercel,
        vercelPlan: vercelPlan(environment),
        bundle,
        checkedAt: new Date(clock()).toISOString(),
      });
    } catch (error) {
      send(res, error.status || 503, {
        error: error.paperMessage || '사용량을 불러오지 못했습니다.',
      });
    }
    return true;
  };
}
