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
  project: 'prj_onXCukLwPn1KNbR7k80FngNT2Ibu',
};
const CACHE_MS = 10 * 60 * 1000;
const MIN_REFRESH_MS = 30 * 1000;

// Which feature each table belongs to, from the supabase/*.sql file that creates it.
// Resume has no tables: it is built into public/resume/ and shipped with the deployment.
export const FEATURES = [
  {id: 'paper', label: '논문 아카이브 · Paper', files: 'paper.sql, paper-library.sql'},
  {id: 'resume', label: 'Resume', files: '정적 파일 (public/resume)'},
  {id: 'markdown', label: '마크다운', files: 'markdown.sql, markdown-images.sql'},
  {id: 'calendar', label: '캘린더', files: 'calendar.sql, calendar-google.sql'},
  {id: 'travel', label: '여행', files: 'travel.sql'},
  {id: 'today', label: 'Today', files: 'today.sql'},
  {id: 'other', label: '기타', files: 'schema.sql, appearance.sql, council.sql 등'},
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
  travel_entries: 'travel',
  travel_media: 'travel',
  travel_settings: 'travel',
  today_tasks: 'today',
  today_checks: 'today',
  today_settings: 'today',
};
const BUCKET_FEATURE = {
  'paper-files': 'paper',
  'paper-figures': 'paper',
  'markdown-images': 'markdown',
  'travel-photos': 'travel',
};
const featureLabel = id => FEATURES.find(f => f.id === id).label;

const num = value => (Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0);

/** Groups table sizes by feature, keeping every feature (empty ones too) in a fixed order. */
export function groupTables(tables) {
  const groups = FEATURES.map(f => ({...f, bytes: 0, tables: []}));
  for (const table of Array.isArray(tables) ? tables : []) {
    if (typeof table?.name !== 'string') continue;
    const group = groups.find(g => g.id === (TABLE_FEATURE[table.name] || 'other'));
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

/** Total bytes of every file under dir; missing folders count as 0. */
export async function folderBytes(dir) {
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
    if (entry.isDirectory()) total += await folderBytes(full);
    else if (entry.isFile()) total += (await stat(full)).size;
  }
  return total;
}

/** What this running deployment carries (vercel.json includeFiles, without node_modules). */
export async function bundleUsage(rootDir) {
  const folders = ['public', 'work', 'server', 'views'];
  const sizes = await Promise.all(folders.map(f => folderBytes(path.join(rootDir, f))));
  return {
    folders: folders.map((name, i) => ({name, bytes: sizes[i]})),
    totalBytes: sizes.reduce((a, b) => a + b, 0),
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
    item.quantity += num(row.ConsumedQuantity);
    item.cost += num(row.BilledCost);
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
  const call = async (pathname, params) => {
    const url = new URL('https://api.vercel.com' + pathname);
    for (const [k, v] of Object.entries({...params, teamId: team})) url.searchParams.set(k, v);
    const r = await fetcher(url, {
      headers: {Authorization: 'Bearer ' + token, 'Accept-Encoding': 'gzip'},
      signal: AbortSignal.timeout(10000),
    });
    // Only the status goes out; Vercel's body could echo request details.
    if (!r.ok) throw fail('Vercel API가 ' + r.status + ' 응답을 보냈습니다.', 502);
    return r;
  };
  const now = new Date(clock());
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [deployments, charges] = await Promise.allSettled([
    call('/v7/deployments', {projectId: project, limit: '8'}).then(r => r.json()),
    call('/v1/billing/charges', {
      from: monthStart.toISOString(),
      to: new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
      ).toISOString(),
    }).then(r => r.text()),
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
  const cached = async (key, refresh, load) => {
    const hit = cache.get(key);
    const age = hit ? clock() - hit.at : Infinity;
    if (hit && (age < MIN_REFRESH_MS || (!refresh && age < CACHE_MS))) return hit.value;
    const value = await load();
    cache.set(key, {at: clock(), value});
    return value;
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
        settle(() => cached('vercel', refresh, () => vercelUsage({environment, fetcher, clock}))),
        settle(() => cached('bundle', refresh, () => bundleUsage(rootDir))),
      ]);
      send(res, 200, {supabase: db, vercel, bundle, checkedAt: new Date(clock()).toISOString()});
    } catch (error) {
      send(res, error.status || 503, {
        error: error.paperMessage || '사용량을 불러오지 못했습니다.',
      });
    }
    return true;
  };
}
