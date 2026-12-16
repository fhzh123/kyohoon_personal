import {accessDeniedPage} from '../../views/pages.mjs';
import {HTML, isRead, METHOD_NOT_ALLOWED} from '../http.mjs';
import {isSelectstarReader} from '../policy.mjs';

const PAGE = '/work/api-usage';
const KEY_PAGE = PAGE + '/key';
export const PROVIDERS = ['openai', 'claude', 'gemini'];
export const TEAM = 'AI연구1팀';
export const FIRST_DAY = '2026-10-01';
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

export function emptyApiUsageBoard(unit = 'week') {
  return {unit, periods: [], selected: null, keys: [], unknown: [], unattributed: [], syncs: []};
}

function addDaily(target, row) {
  for (const [field, column] of Object.entries(fields)) {
    const value = row[column];
    if (typeof value === 'number' && Number.isFinite(value))
      target[field] = (target[field] ?? 0) + value;
    else if (field === 'costUsd') target.costPartial = true;
  }
}

function periodMetrics(groups, id, period) {
  if (!groups.has(id)) groups.set(id, {});
  const periods = groups.get(id);
  return (periods[period] ??= metric());
}

// 주는 월요일, 달은 1일로 부릅니다.
const periodStart = (unit, date) => (unit === 'month' ? date.slice(0, 7) + '-01' : monday(date));
function periodEnd(unit, start) {
  if (unit !== 'month') return dateAt(midnight(start) + 6 * DAY_MS);
  const d = new Date(midnight(start));
  return dateAt(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
}

export function apiUsageBoard({keys, daily, coverage, syncs}, now, requested, unit = 'week') {
  const today = dateAt(now);
  const current = periodStart(unit, today);
  // 수집을 시작한 날부터 보여 줍니다. 앞의 빈 기간은 만들지 않습니다.
  const collectedDays = [...coverage, ...daily].map(row => row.day).filter(d => d >= FIRST_DAY);
  const firstDay = collectedDays.sort()[0];
  const known = keys.filter(key => PROVIDERS.includes(key.provider));
  const mine = new Set(known.filter(k => k.team === TEAM).map(k => keyRef(k.provider, k.id)));
  const visible = new Set(known.map(k => keyRef(k.provider, k.id)));
  const totalsByPeriod = new Map();
  const byKey = new Map();
  const unattributed = new Map();
  const blankTotals = () => Object.fromEntries(PROVIDERS.map(provider => [provider, metric()]));

  for (const row of daily) {
    if (row.day < FIRST_DAY || row.day > today || !PROVIDERS.includes(row.provider)) continue;
    const period = periodStart(unit, row.day);
    if (!row.key_id) {
      addDaily(periodMetrics(unattributed, row.provider, period), row);
      continue;
    }
    const id = keyRef(row.provider, row.key_id);
    if (!visible.has(id)) continue;
    addDaily(periodMetrics(byKey, id, period), row);
    // 합계에는 우리 팀 키만 넣습니다.
    if (!mine.has(id)) continue;
    if (!totalsByPeriod.has(period)) totalsByPeriod.set(period, blankTotals());
    addDaily(totalsByPeriod.get(period)[row.provider], row);
  }

  const periods = [];
  const coveredDays = new Set(coverage.map(row => keyRef(row.provider, row.day)));
  if (firstDay && firstDay <= today) {
    let start = periodStart(unit, firstDay);
    for (; start <= today; start = dateAt(midnight(periodEnd(unit, start)) + DAY_MS)) {
      const end = periodEnd(unit, start);
      const totals = totalsByPeriod.get(start) ?? blankTotals();
      const total = metric();
      // 지나간 날 가운데 하루라도 모든 제공자에 수집 기록이 없으면 금액은 "이상"입니다.
      let days = 0;
      let collected = 0;
      for (let ms = midnight(start); ms <= midnight(end); ms += DAY_MS) {
        const day = dateAt(ms);
        if (day < FIRST_DAY || day >= today) continue;
        days++;
        const missing = PROVIDERS.filter(p => !coveredDays.has(keyRef(p, day)));
        if (missing.length < PROVIDERS.length) collected++;
        for (const provider of missing) totals[provider].costPartial = true;
      }
      for (const provider of PROVIDERS) {
        const part = totals[provider];
        for (const field of Object.keys(fields)) {
          if (part[field] !== null) total[field] = (total[field] ?? 0) + part[field];
        }
        total.costPartial ||= part.costPartial;
      }
      periods.push({start, end, complete: start < current, days, collected, totals, total});
    }
  }
  // 고른 기간이 없으면 끝난 기간 가운데 수집한 가장 최근 것을 엽니다.
  // 달은 수집을 시작한 지 얼마 안 되면 지난달에 며칠뿐이라, 진행 중인 달도 엽니다.
  const selected =
    periods.find(p => p.start === requested)?.start ??
    (unit === 'week' ? periods.findLast(p => p.complete && p.collected)?.start : undefined) ??
    periods.findLast(p => p.collected)?.start ??
    periods.at(-1)?.start ??
    null;
  const toRow = key => ({
    // The import script hashes the provider and the console identifier together.
    id: key.id,
    provider: key.provider,
    last4: key.last4,
    label: key.label,
    alias: key.alias ?? null,
    ours: key.team === TEAM,
    periods: byKey.get(keyRef(key.provider, key.id)) ?? {},
  });
  const byCost = (a, b) =>
    (b.periods[selected]?.costUsd ?? -Infinity) - (a.periods[selected]?.costUsd ?? -Infinity) ||
    a.provider.localeCompare(b.provider) ||
    a.id.localeCompare(b.id);

  return {
    unit,
    periods,
    selected,
    keys: known
      .filter(k => k.team === TEAM && k.active === true)
      .map(toRow)
      .sort(byCost),
    // 팀을 확인하지 못한 키는 돈이 나간 것만 따로 보여 줍니다.
    unknown: known
      .filter(k => !k.team)
      .map(toRow)
      .filter(k => k.periods[selected]?.costUsd > 0)
      .sort(byCost),
    unattributed: PROVIDERS.filter(provider => unattributed.has(provider)).map(provider => ({
      provider,
      periods: unattributed.get(provider),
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
  body,
  clock = Date.now,
  render = renderPage,
}) {
  // 별명과 "우리 팀 키" 표시를 저장합니다. 바꿀 수 있는 열과 사람은 RLS가 정합니다.
  async function saveKey(req, res) {
    const access = await authorize(req, res);
    if (!access) return redirect(res, '/login?next=' + encodeURIComponent(PAGE));
    const form = new URLSearchParams(await body(req, 2048));
    const provider = form.get('provider');
    const id = form.get('id') || '';
    const alias = (form.get('alias') || '').trim();
    const view = form.get('view') === 'month' ? 'month' : 'week';
    const at = /^\d{4}-\d{2}-\d{2}$/.test(form.get('at') || '') ? form.get('at') : '';
    let saved = false;
    const valid =
      PROVIDERS.includes(provider) && /^[a-f0-9]{64}$/.test(id) && [...alias].length <= 40;
    if (valid && access.mode !== 'local') {
      try {
        const response = await authFetch(
          `/rest/v1/api_usage_keys?provider=eq.${provider}&id=eq.${id}&select=id`,
          {
            method: 'PATCH',
            headers: {
              ...bearer(access.token),
              'Content-Type': 'application/json',
              Prefer: 'return=representation',
            },
            body: JSON.stringify({alias: alias || null, team: form.get('ours') ? TEAM : null}),
          },
        );
        // RLS가 막으면 오류 없이 0건이 돌아옵니다.
        saved = response.ok && (await response.json()).length === 1;
      } catch {
        saved = false;
      }
    }
    const query = new URLSearchParams({view, ...(at && {at}), ...(!saved && {error: 'save'})});
    redirect(res, `${PAGE}?${query}`);
  }

  return async (req, res, url) => {
    if (url.pathname === KEY_PAGE) {
      if (req.method !== 'POST') send(res, 405, METHOD_NOT_ALLOWED);
      else await saveKey(req, res);
      return true;
    }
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

    const unit = url.searchParams.get('view') === 'month' ? 'month' : 'week';
    let board = emptyApiUsageBoard(unit);
    let unavailable = false;
    const now = clock();
    if (access.mode !== 'local') {
      try {
        const response = await authFetch(
          `/rest/v1/rpc/read_api_usage?p_start=${FIRST_DAY}&p_end=${dateAt(now)}`,
          {headers: bearer(access.token)},
        );
        if (!response.ok) throw new Error('Could not load API usage');
        const data = await response.json();
        if (data === null) {
          const denied =
            req.method === 'HEAD'
              ? ''
              : accessDeniedPage({
                  apiUsage: true,
                  access,
                  selectstarOnly: isSelectstarReader(access),
                });
          send(res, 403, denied, HTML);
          return true;
        }
        board = apiUsageBoard(data, now, url.searchParams.get('at'), unit);
      } catch {
        unavailable = true;
      }
    }

    const page =
      req.method === 'HEAD'
        ? ''
        : await render({
            access,
            board,
            now,
            unavailable,
            saveFailed: url.searchParams.get('error') === 'save',
          });
    send(res, 200, page, HTML);
    return true;
  };
}
