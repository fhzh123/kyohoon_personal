// Claude 예약 작업의 cron 식(예: "CRON_TZ=Asia/Seoul 30 9 * * 1")을 읽어
// 직전 예약 시각, 다음 예약 시각, 사람이 읽을 일정 문구를 만듭니다.
// 시간대는 접두어가 없으면 UTC, Asia/Seoul이면 한국 시간입니다. 그 밖의 시간대는 읽지 않습니다(null).
const MINUTE = 60_000;
const DAY = 86_400_000;
const OFFSETS = {UTC: 0, 'Etc/UTC': 0, 'Asia/Seoul': 9 * 3_600_000};
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const pad = n => String(n).padStart(2, '0');

function field(text, min, max) {
  const values = new Set();
  for (const part of text.split(',')) {
    const [range, stepText] = part.split('/');
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) return null;
    let from = min,
      to = max;
    if (range !== '*') {
      const [a, b] = range.split('-').map(Number);
      if (!Number.isInteger(a) || (b !== undefined && !Number.isInteger(b))) return null;
      from = a;
      to = b === undefined ? (stepText === undefined ? a : max) : b;
    }
    if (from < min || to > max || from > to) return null;
    for (let v = from; v <= to; v += step) values.add(v);
  }
  return values;
}

/** @returns {{offset:number, minutes:Set<number>, hours:Set<number>, days:Set<number>, months:Set<number>, weekdays:Set<number>, anyDay:boolean, anyWeekday:boolean, raw:string[]} | null} */
export function parseCron(expression) {
  const text = String(expression || '').trim();
  const match = /^(?:CRON_TZ=(\S+)\s+)?(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)$/.exec(text);
  if (!match) return null;
  const [, zone = 'UTC', m, h, dom, mon, dow] = match;
  if (!Object.hasOwn(OFFSETS, zone)) return null;
  const minutes = field(m, 0, 59),
    hours = field(h, 0, 23),
    days = field(dom, 1, 31),
    months = field(mon, 1, 12),
    weekdays = field(dow.replace(/\b7\b/g, '0'), 0, 6);
  if (!minutes || !hours || !days || !months || !weekdays) return null;
  return {
    offset: OFFSETS[zone],
    minutes,
    hours,
    days,
    months,
    weekdays,
    anyDay: dom === '*',
    anyWeekday: dow === '*',
    raw: [m, h, dom, mon, dow],
  };
}

function dayMatches(cron, date) {
  if (!cron.months.has(date.getUTCMonth() + 1)) return false;
  const dom = cron.days.has(date.getUTCDate()),
    dow = cron.weekdays.has(date.getUTCDay());
  // 표준 cron: 날짜와 요일이 둘 다 지정되면 둘 중 하나만 맞아도 됩니다.
  if (cron.anyDay) return dow;
  if (cron.anyWeekday) return dom;
  return dom || dow;
}

/** 직전 예약 시각(now 이하)과 다음 예약 시각(now 초과). 40일 안에 없으면 null. */
export function cronTimes(expression, now) {
  const cron = parseCron(expression);
  if (!cron) return null;
  const local = now + cron.offset;
  const today = Math.floor(local / DAY) * DAY;
  const hours = [...cron.hours].sort((a, b) => a - b),
    minutes = [...cron.minutes].sort((a, b) => a - b);
  let previous = null,
    next = null;
  for (let d = -40; d <= 40; d++) {
    const day = today + d * DAY;
    if (!dayMatches(cron, new Date(day))) continue;
    for (const h of hours)
      for (const m of minutes) {
        const at = day + h * 3_600_000 + m * MINUTE - cron.offset;
        if (at <= now) previous = Math.max(previous ?? -Infinity, at);
        else if (next === null || at < next) next = at;
      }
  }
  return previous === null || next === null ? null : {previous, next};
}

/** "매주 월요일 09:30", "매일 07:00", "평일 09:00"처럼 읽기 쉬운 문구. 못 읽으면 cron 식 그대로. */
export function scheduleText(expression) {
  const cron = parseCron(expression);
  if (!cron) return String(expression || '');
  const [m, h, dom, mon, dow] = cron.raw;
  if (/^\d+$/.test(m) && h === '*' && dom === '*' && mon === '*' && dow === '*')
    return `매시 ${Number(m)}분`;
  if (!/^\d+$/.test(m) || !/^\d+$/.test(h) || dom !== '*' || mon !== '*')
    return String(expression).replace(/^CRON_TZ=\S+\s+/, '');
  const clock = `${pad(Number(h))}:${pad(Number(m))}`;
  const zone = cron.offset ? '' : ' (UTC)';
  if (dow === '*') return `매일 ${clock}${zone}`;
  const days = [...cron.weekdays].sort((a, b) => a - b);
  if (days.join() === '1,2,3,4,5') return `평일 ${clock}${zone}`;
  if (days.join() === '0,6') return `주말 ${clock}${zone}`;
  if (days.length === 1) return `매주 ${WEEKDAYS[days[0]]}요일 ${clock}${zone}`;
  return `매주 ${days.map(d => WEEKDAYS[d]).join(', ')}요일 ${clock}${zone}`;
}
