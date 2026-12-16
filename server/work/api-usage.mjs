import {accessDeniedPage} from '../../views/pages.mjs';
import {HTML, isRead, METHOD_NOT_ALLOWED} from '../http.mjs';
import {isSelectstarReader} from '../policy.mjs';

const PAGE = '/work/api-usage';
export const PROVIDERS = ['openai', 'claude', 'gemini'];
export const TEAM = 'AI연구1팀';
export const FIRST_DAY = '2026-10-01';
export const LAST_DAY = '2026-12-31';
const DAY_MS = 86_400_000;
const fields = {
  costUsd: 'cost_usd',
  requests: 'requests',
  inputTokens: 'input_tokens',
  outputTokens: 'output_tokens',
};
const metric = () => ({
  costUsd: null,
  costPartial: false,
  requests: null,
  inputTokens: null,
  outputTokens: null,
});
const dateAt = ms => new Date(ms).toISOString().slice(0, 10);
const midnight = date => Date.parse(date + 'T00:00:00Z');
const monday = date => {
  const ms = midnight(date);
  return dateAt(ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS);
};
const keyRef = (provider, id) => JSON.stringify([provider, id]);

export function emptyApiUsageBoard() {
  return {weeks: [], selectedWeek: null, keys: [], unattributed: [], syncs: []};
}

function addDaily(target, row) {
  for (const [field, column] of Object.entries(fields)) {
    const value = row[column];
    if (typeof value === 'number' && Number.isFinite(value))
      target[field] = (target[field] ?? 0) + value;
    else if (field === 'costUsd') target.costPartial = true;
  }
}

function weekMetrics(groups, id, week) {
  if (!groups.has(id)) groups.set(id, {});
  const weeks = groups.get(id);
  return (weeks[week] ??= metric());
}

export function apiUsageBoard({keys, daily, coverage, syncs}, now, requestedWeek) {
  const today = dateAt(now);
  const currentMonday = monday(today);
  const lastVisibleDay = today < LAST_DAY ? today : LAST_DAY;
  const catalog = new Map(
    keys
      .filter(key => key.team === TEAM && PROVIDERS.includes(key.provider))
      .map(key => [keyRef(key.provider, key.id), key]),
  );
  const totalsByWeek = new Map();
  const byKey = new Map();
  const unattributed = new Map();

  for (const row of daily) {
    if (row.day < FIRST_DAY || row.day > lastVisibleDay || !PROVIDERS.includes(row.provider))
      continue;
    const week = monday(row.day);
    if (!row.key_id) {
      addDaily(weekMetrics(unattributed, row.provider, week), row);
      continue;
    }
    const id = keyRef(row.provider, row.key_id);
    if (!catalog.has(id)) continue;

    addDaily(weekMetrics(byKey, id, week), row);
    if (!totalsByWeek.has(week)) {
      totalsByWeek.set(week, Object.fromEntries(PROVIDERS.map(provider => [provider, metric()])));
    }
    addDaily(totalsByWeek.get(week)[row.provider], row);
  }

  const weeks = [];
  const coveredDays = new Set(coverage.map(row => keyRef(row.provider, row.day)));
  if (
    coverage.some(row => row.day >= FIRST_DAY && row.day <= lastVisibleDay) ||
    byKey.size ||
    unattributed.size
  ) {
    for (let ms = midnight(monday(FIRST_DAY)); ms <= midnight(lastVisibleDay); ms += 7 * DAY_MS) {
      const start = dateAt(ms);
      const end = dateAt(ms + 6 * DAY_MS);
      const totals =
        totalsByWeek.get(start) ??
        Object.fromEntries(PROVIDERS.map(provider => [provider, metric()]));
      const total = metric();
      for (const provider of PROVIDERS) {
        const part = totals[provider];
        for (let offset = 0; offset < 7; offset++) {
          const day = dateAt(ms + offset * DAY_MS);
          if (
            day >= FIRST_DAY &&
            day <= LAST_DAY &&
            day < today &&
            !coveredDays.has(keyRef(provider, day))
          )
            part.costPartial = true;
        }
        for (const field of Object.keys(fields)) {
          if (part[field] !== null) total[field] = (total[field] ?? 0) + part[field];
        }
        total.costPartial ||= part.costPartial;
      }
      weeks.push({start, end, complete: start < currentMonday, totals, total});
    }
  }
  const selectedWeek =
    weeks.find(week => week.start === requestedWeek)?.start ??
    weeks.findLast(week => week.complete)?.start ??
    weeks.at(-1)?.start ??
    null;
  const activeKeys = [...catalog.values()]
    .filter(key => key.active === true)
    .map(key => ({
      // The import script hashes the provider and the console identifier together.
      id: key.id,
      provider: key.provider,
      last4: key.last4,
      label: key.label,
      weeks: byKey.get(keyRef(key.provider, key.id)) ?? {},
    }));
  activeKeys.sort(
    (a, b) =>
      (b.weeks[selectedWeek]?.costUsd ?? -Infinity) -
        (a.weeks[selectedWeek]?.costUsd ?? -Infinity) ||
      a.provider.localeCompare(b.provider) ||
      a.id.localeCompare(b.id),
  );

  return {
    weeks,
    selectedWeek,
    keys: activeKeys,
    unattributed: PROVIDERS.filter(provider => unattributed.has(provider)).map(provider => ({
      provider,
      weeks: unattributed.get(provider),
    })),
    syncs: PROVIDERS.map(provider => {
      const sync = syncs.find(row => row.provider === provider);
      return {
        provider,
        syncedAt: sync ? Date.parse(sync.synced_at) : null,
        through: sync?.through ?? null,
        status: sync?.status ?? 'unavailable',
        note: sync?.note ?? '',
      };
    }),
  };
}

async function renderPage(input) {
  const {apiUsagePage} = await import('../../views/api-usage.mjs');
  return apiUsagePage(input);
}

export function apiUsageRoutes({
  authorize,
  authFetch,
  bearer,
  send,
  redirect,
  clock = Date.now,
  render = renderPage,
}) {
  return async (req, res, url) => {
    if (url.pathname !== PAGE && url.pathname !== PAGE + '/') return false;
    if (!isRead(req)) {
      send(res, 405, METHOD_NOT_ALLOWED);
      return true;
    }
    const access = await authorize(req, res);
    if (!access) {
      redirect(res, '/login?next=' + encodeURIComponent(PAGE));
      return true;
    }

    let board = emptyApiUsageBoard();
    let unavailable = false;
    const now = clock();
    if (access.mode !== 'local') {
      try {
        const response = await authFetch(
          '/rest/v1/rpc/read_api_usage?p_start=' + FIRST_DAY + '&p_end=' + LAST_DAY,
          {headers: bearer(access.token)},
        );
        if (!response.ok) throw new Error('Could not load API usage');
        const data = await response.json();
        if (data === null) {
          const denied =
            req.method === 'HEAD'
              ? ''
              : accessDeniedPage({apiUsage: true, access, selectstarOnly: isSelectstarReader(access)});
          send(res, 403, denied, HTML);
          return true;
        }
        board = apiUsageBoard(data, now, url.searchParams.get('week'));
      } catch {
        unavailable = true;
      }
    }

    const page = req.method === 'HEAD' ? '' : await render({access, board, now, unavailable});
    send(res, 200, page, HTML);
    return true;
  };
}
