import {CONDITIONS} from './home-weather.mjs';

// The home mascot's line for the owner: the next Personal appointment today or tomorrow, with a
// weather warning when rain, snow or a thunderstorm is forecast around it. Rules: docs/mascot-speech-bubble.md.

const HOUR = 36e5;
const DAY = 864e5;
const KST = 9 * HOUR;
// Which hours count as "around" a timed appointment: from an hour before it starts (getting there)
// to when it ends, but never more than this many hours after the start.
const LEAD_HOURS = 1;
const MAX_HOURS = 6;
const TITLE_MAX = 20;
// Worst first: the line names only the worst one.
const SEVERE = ['뇌우', '눈', '비'];

const kstDay = instant => new Date(instant + KST).toISOString().slice(0, 10);
const kstHourKey = instant => new Date(instant + KST).toISOString().slice(0, 13);
const kstTime = instant => new Date(instant + KST).toISOString().slice(11, 16);

/**
 * The appointment the mascot talks about, from Calendar events (the same shape the Calendar API sends).
 * Only Personal events count. Today's timed events that have not started come first, then all-day
 * events that begin today, then tomorrow's timed events, then all-day events that begin tomorrow.
 * Returns null when there is nothing today or tomorrow.
 */
export function nextPersonalPlan(events, now) {
  const today = kstDay(now),
    tomorrow = kstDay(now + DAY);
  for (const [day, date] of [
    ['today', today],
    ['tomorrow', tomorrow],
  ]) {
    const timed = [],
      allDay = [];
    for (const e of events || []) {
      if (e?.cal !== 'personal' || typeof e.title !== 'string' || !e.title.trim()) continue;
      if (e.allDay) {
        if (e.start === date) allDay.push(e);
        continue;
      }
      const start = Date.parse(e.start),
        end = Date.parse(e.end);
      if (!Number.isFinite(start) || kstDay(start) !== date || start <= now) continue;
      timed.push({
        ...e,
        startMs: start,
        endMs: Number.isFinite(end) && end > start ? end : start + HOUR,
      });
    }
    timed.sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title));
    allDay.sort((a, b) => a.title.localeCompare(b.title));
    const first = timed[0] || allDay[0];
    if (!first) continue;
    return {
      day,
      date,
      title: first.title.trim().replace(/\s+/g, ' '),
      ...(first.startMs
        ? {time: kstTime(first.startMs), startMs: first.startMs, endMs: first.endMs}
        : {}),
      others: timed.length + allDay.length - 1,
    };
  }
  return null;
}

/** The worst weather (뇌우, 눈 or 비) forecast around the plan, or null. Uses hourly codes, else the day's code. */
export function planWeather(plan, data, now) {
  const daily = data?.daily;
  // An answer for another day (a stale cache) says nothing about this plan.
  if (!plan || daily?.time?.[0] !== kstDay(now)) return null;
  const worst = labels => SEVERE.find(label => labels.includes(label)) || null;
  if (plan.startMs) {
    const hourly = new Map(
      (data.hourly?.time || []).map((time, i) => [
        String(time).slice(0, 13),
        CONDITIONS.get(data.hourly.weather_code?.[i]),
      ]),
    );
    const labels = [];
    const until = Math.min(plan.endMs, plan.startMs + MAX_HOURS * HOUR);
    for (
      let hour = Math.floor((plan.startMs - LEAD_HOURS * HOUR) / HOUR) * HOUR;
      hour < until;
      hour += HOUR
    ) {
      const label = hourly.get(kstHourKey(hour));
      if (label) labels.push(label);
    }
    if (labels.length) return worst(labels);
  }
  const index = daily.time.indexOf(plan.date);
  return index < 0 ? null : worst([CONDITIONS.get(daily.weather_code?.[index])]);
}

/** How many degrees tomorrow's daytime high drops from today's, when it drops by 7 or more. */
function coldDrop(plan, data, now) {
  const daily = data?.daily;
  if (plan.day !== 'tomorrow' || daily?.time?.[0] !== kstDay(now) || daily.time[1] !== plan.date)
    return null;
  const [todayHigh, tomorrowHigh] = daily.temperature_2m_max || [];
  if (!Number.isFinite(todayHigh) || !Number.isFinite(tomorrowHigh)) return null;
  const change = Math.round(tomorrowHigh - todayHigh);
  return change <= -7 ? -change : null;
}

const ADVICE = {
  뇌우: '천둥 번개 예보가 있어요. 우산 챙기세요!',
  눈: '눈 예보가 있어요. 길 미끄러우니 조심하세요!',
  비: '비 예보가 있어요. 우산 챙기세요!',
};

const SHORT_ADVICE = {
  뇌우: '천둥 번개 예보! 우산 챙겨요.',
  눈: '눈 예보! 길 조심해요.',
  비: '비 예보! 우산 챙겨요.',
};
const SHORT_TITLE_MAX = 8;

/**
 * The same line for a phone, where the bubble sits over a small mascot: no title for timed plans,
 * and a short title (8 characters or less) for all-day ones.
 */
export function planShortMessage(plan, data, now) {
  if (!plan) return null;
  const day = plan.day === 'today' ? '오늘' : '내일';
  const named = !plan.time && plan.title.length <= SHORT_TITLE_MAX && !plan.others;
  const what = plan.time
    ? `${day} ${plan.time} 일정`
    : named
      ? `${day} '${plan.title}'`
      : `${day} 일정`;
  const weather = planWeather(plan, data, now);
  if (weather) return what + ', ' + SHORT_ADVICE[weather];
  if (coldDrop(plan, data, now)) return what + ', 많이 추워져요!';
  return plan.time
    ? `${day} ${plan.time}에 일정이 있어요.`
    : named
      ? `${day} '${plan.title}' 일정이 있어요.`
      : `${day} 일정이 있어요.`;
}

/** The bubble's line for a plan. `data` is the raw Open-Meteo answer, or null when the weather failed. */
export function planMessage(plan, data, now) {
  if (!plan) return null;
  const title =
    plan.title.length > TITLE_MAX ? plan.title.slice(0, TITLE_MAX - 1) + '…' : plan.title;
  const when =
    (plan.day === 'today' ? '오늘' : '내일') +
    (plan.time ? ' ' + plan.time + (plan.others ? '' : '에') : '');
  const what = plan.others ? `'${title}' 외 ${plan.others}건의 일정이 있` : `'${title}' 일정이 있`;
  const stem = when + ' ' + what;
  const weather = planWeather(plan, data, now);
  if (weather) return stem + '는데 ' + (plan.time ? '그 시간쯤 ' : '') + ADVICE[weather];
  const drop = coldDrop(plan, data, now);
  if (drop) return stem + '는데 낮 기온이 ' + drop + '°C쯤 내려가요. 따뜻하게 입으세요!';
  return stem + '어요.';
}
