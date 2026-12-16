// Generates a single SQL connector statement from reviewed, normalized console data.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const PROVIDERS = new Set(['openai', 'claude', 'gemini']);
const STATUSES = new Set(['ready', 'partial', 'unavailable']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const METRICS = ['cost_usd', 'requests', 'input_tokens', 'output_tokens'];
const DAY_MS = 86_400_000;

function requireFields(value, fields, name) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(field => !fields.includes(field))
  ) {
    throw new Error(name + ' 필드를 확인해 주세요.');
  }
}

function epoch(day) {
  if (!DATE.test(day ?? '')) throw new Error('YYYY-MM-DD 날짜가 필요합니다.');
  const time = Date.parse(day + 'T00:00:00Z');
  if (!Number.isFinite(time) || day !== new Date(time).toISOString().slice(0, 10)) {
    throw new Error('유효한 UTC 날짜가 필요합니다.');
  }
  return time;
}

function safeText(value, max) {
  if (value == null) return null;
  if (
    typeof value !== 'string' ||
    value.length > max ||
    /[\x00-\x1f]|[^\s@]+@[^\s@]+|\b(?:sk-[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{20,})/.test(value)
  ) {
    throw new Error('식별자 또는 표시 문구를 확인해 주세요.');
  }
  return value.trim() || null;
}

function keyId(provider, {keyId, keyName}) {
  const id = safeText(keyId, 256);
  const name = safeText(keyName, 256);
  if (!id && !name) return null;
  return createHash('sha256')
    .update(JSON.stringify([provider, id ? 'id' : 'name', id ?? name]))
    .digest('hex');
}

function metric(value, field) {
  if (value == null) return null;
  const valid =
    field === 'cost_usd'
      ? Number.isFinite(value) && Math.abs(value) <= 1e15
      : Number.isSafeInteger(value) && value >= 0;
  if (!valid) throw new Error('사용량 또는 비용 숫자 형식을 확인해 주세요.');
  return value;
}

export function buildIncoming(input) {
  requireFields(
    input,
    ['provider', 'start', 'end', 'syncedAt', 'status', 'note', 'keys', 'daily'],
    '수집',
  );
  const {provider, start, end, syncedAt, status, keys, daily} = input;
  if (!PROVIDERS.has(provider) || !STATUSES.has(status))
    throw new Error('제공자와 상태를 확인해 주세요.');
  const periodStart = epoch(start);
  const periodEnd = epoch(end);
  const duration = (periodEnd - periodStart) / DAY_MS;
  if (duration < 0 || duration > 91) throw new Error('수집 기간은 1~92일이어야 합니다.');
  if (
    !UTC_TIME.test(syncedAt ?? '') ||
    !Number.isFinite(Date.parse(syncedAt)) ||
    epoch(syncedAt.slice(0, 10)) <= periodEnd ||
    new Date(syncedAt).toISOString().slice(0, 10) !== syncedAt.slice(0, 10)
  )
    throw new Error('완료된 UTC 날짜만 수집할 수 있습니다.');
  if (!Array.isArray(keys) || !Array.isArray(daily))
    throw new Error('키와 일별 행 목록이 필요합니다.');
  if (
    (status === 'unavailable' && (keys.length || daily.length)) ||
    (status === 'partial' && !daily.length)
  )
    throw new Error('수집 상태와 일별 행을 확인해 주세요.');

  const seenKeys = new Set();
  const cleanKeys = keys.map(key => {
    requireFields(key, ['keyId', 'keyName', 'last4', 'label', 'team', 'active'], '키');
    const id = keyId(provider, key);
    if (!id || seenKeys.has(id)) throw new Error('누락되거나 중복된 키 식별자입니다.');
    seenKeys.add(id);
    const last4 = key.last4 ?? null;
    if (last4 !== null && (typeof last4 !== 'string' || !/^[A-Za-z0-9_-]{4}$/.test(last4))) {
      throw new Error('확인된 끝 4자리 또는 null이 필요합니다.');
    }
    const active = key.active ?? null;
    if (active !== null && typeof active !== 'boolean')
      throw new Error('키 활성 상태를 확인해 주세요.');
    const label = safeText(key.label, 200);
    // Notion에 'AI연구 1팀'처럼 띄어 쓴 이름도 있어, 화면이 비교하는 표기로 맞춥니다.
    const team = safeText(key.team, 120)?.replace(/^AI연구\s*1팀$/, 'AI연구1팀') ?? null;
    if (status === 'ready' && [last4, team, active].includes(null)) {
      throw new Error('확인할 수 없는 키 정보가 있으면 partial로 기록해 주세요.');
    }
    return {id, last4, label, team, active};
  });

  const seenDays = new Set();
  const cleanDays = daily.map(row => {
    requireFields(row, ['day', 'keyId', 'keyName', 'unattributed', ...METRICS], '일별 행');
    const day = epoch(row.day);
    if (day < periodStart || day > periodEnd) throw new Error('요청 기간 밖의 일별 행입니다.');
    const id = keyId(provider, row);
    if (row.unattributed === true ? id !== null : !seenKeys.has(id)) {
      throw new Error('키 식별자 또는 미귀속 상태를 확인해 주세요.');
    }
    const rowId = JSON.stringify([row.day, id]);
    if (seenDays.has(rowId)) throw new Error('같은 날짜와 키의 행이 중복되었습니다.');
    seenDays.add(rowId);
    const values = Object.fromEntries(METRICS.map(field => [field, metric(row[field], field)]));
    if (status === 'ready' && Object.values(values).includes(null)) {
      throw new Error('확인할 수 없는 지표가 있으면 partial로 기록해 주세요.');
    }
    return {day: row.day, key_id: id, ...values};
  });

  return {
    provider,
    start,
    end,
    syncedAt,
    status,
    note: safeText(input.note, 240) ?? '',
    keys: cleanKeys,
    daily: cleanDays,
  };
}

export function buildSql(input, {dryRun = false} = {}) {
  const incoming = buildIncoming(input);
  const json = JSON.stringify(incoming);
  let tag = 'api_usage';
  while (json.includes('$' + tag + '$')) tag += '_';
  const quoted = '$' + tag + '$' + json + '$' + tag + '$';
  const checksum = createHash('md5').update(json, 'utf8').digest('hex');

  return `with raw as (select ${quoted}::text as payload),
checked as (select payload::jsonb as data from raw where md5(payload) = '${checksum}')
${
  dryRun
    ? `select data->>'provider' as provider, data->>'start' as start, data->>'end' as "end",
  data->>'status' as status, jsonb_array_length(data->'keys') as keys,
  jsonb_array_length(data->'daily') as daily from checked;`
    : `select public.replace_api_usage(data->>'provider', (data->>'start')::date, (data->>'end')::date,
  (data->>'syncedAt')::timestamptz, data->>'status', data->>'note', data->'keys', data->'daily')
from checked;`
}
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, flag, ...rest] = process.argv.slice(2);
  try {
    if (!file || file.startsWith('--') || rest.length || (flag && flag !== '--dry-run')) {
      throw new Error('사용법: node scripts/api-usage-sync.mjs <input.json> [--dry-run]');
    }
    const input = JSON.parse(await readFile(file, 'utf8'));
    process.stdout.write(buildSql(input, {dryRun: flag === '--dry-run'}));
  } catch (error) {
    // File paths and JSON parse errors can contain source data.
    console.error(
      error instanceof SyntaxError || error.code ? '입력 JSON을 읽을 수 없습니다.' : error.message,
    );
    process.exitCode = 1;
  }
}
