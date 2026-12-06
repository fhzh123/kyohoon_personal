import test from 'node:test';
import assert from 'node:assert/strict';
import {nextPersonalPlan, planMessage, planWeather} from '../server/home-plan.mjs';
import {createHandler} from '../server/app.mjs';

// 2026-12-02 10:00 in Seoul.
const now = Date.parse('2026-12-02T01:00:00Z');
const at = (day, time) => new Date(`${day}T${time}:00+09:00`).toISOString();
const timed = (title, day, start, end, cal = 'personal') => ({
  cal,
  title,
  allDay: false,
  start: at(day, start),
  end: at(day, end),
});
const allDay = (title, start, end, cal = 'personal') => ({cal, title, allDay: true, start, end});
// Open-Meteo style answer: hourly codes for both days, 0 (clear) unless set.
function weather({today = 0, tomorrow = 0, hours = {}, highs = [8, 9]} = {}) {
  const time = [],
    weather_code = [];
  for (const day of ['2026-12-02', '2026-12-03'])
    for (let h = 0; h < 24; h++) {
      const key = `${day}T${String(h).padStart(2, '0')}:00`;
      time.push(key);
      weather_code.push(hours[key] ?? 0);
    }
  return {
    daily: {
      time: ['2026-12-02', '2026-12-03'],
      weather_code: [today, tomorrow],
      temperature_2m_max: highs,
    },
    hourly: {time, weather_code},
  };
}

test('picks today’s next Personal appointment before tomorrow’s, and ignores other calendars', () => {
  const events = [
    timed('팀 회의', '2026-12-02', '13:00', '14:00', 'work'),
    timed('리뷰 마감', '2026-12-02', '14:00', '15:00', 'paper'),
    timed('아침 운동', '2026-12-02', '07:00', '08:00'),
    timed('친구 저녁', '2026-12-02', '19:00', '21:00'),
    timed('병원', '2026-12-03', '09:00', '10:00'),
  ];
  const plan = nextPersonalPlan(events, now);
  assert.equal(plan.day, 'today');
  assert.equal(plan.title, '친구 저녁');
  assert.equal(plan.time, '19:00');
  assert.equal(plan.others, 0);
  assert.equal(planMessage(plan, weather(), now), "오늘 19:00에 '친구 저녁' 일정이 있어요.");
});

test('falls back to tomorrow, counts the other plans that day, and returns null when there are none', () => {
  const events = [
    timed('병원', '2026-12-03', '09:00', '10:00'),
    allDay('아내 생일', '2026-12-03', '2026-12-04'),
    timed('브런치', '2026-12-03', '11:00', '12:00'),
  ];
  const plan = nextPersonalPlan(events, now);
  assert.equal(plan.day, 'tomorrow');
  assert.equal(plan.title, '병원');
  assert.equal(plan.others, 2);
  assert.equal(planMessage(plan, weather(), now), "내일 09:00 '병원' 외 2건의 일정이 있어요.");
  assert.equal(
    nextPersonalPlan(
      [
        timed('지난 약속', '2026-12-02', '08:00', '09:00'),
        timed('모레', '2026-12-04', '19:00', '20:00'),
      ],
      now,
    ),
    null,
  );
});

test('an all-day event counts only on its first day', () => {
  const trip = allDay('제주 여행', '2026-12-01', '2026-12-05');
  assert.equal(nextPersonalPlan([trip], now), null);
  const plan = nextPersonalPlan([allDay('아내 생일', '2026-12-03', '2026-12-04')], now);
  assert.equal(
    planMessage(plan, weather({tomorrow: 71}), now),
    "내일 '아내 생일' 일정이 있는데 눈 예보가 있어요. 길 미끄러우니 조심하세요!",
  );
});

test('warns about rain only around the appointment, from an hour before it to its end', () => {
  const plan = nextPersonalPlan([timed('친구 저녁', '2026-12-02', '19:00', '21:00')], now);
  assert.equal(planWeather(plan, weather({today: 61, hours: {'2026-12-02T18:00': 61}}), now), '비');
  assert.equal(planWeather(plan, weather({today: 61, hours: {'2026-12-02T20:00': 63}}), now), '비');
  // Rain in the morning only: the daily code says rain, the hours around 19:00 do not.
  assert.equal(planWeather(plan, weather({today: 61, hours: {'2026-12-02T09:00': 61}}), now), null);
  assert.equal(planWeather(plan, weather({hours: {'2026-12-02T21:00': 61}}), now), null);
  assert.equal(
    planMessage(plan, weather({hours: {'2026-12-02T19:00': 95, '2026-12-02T20:00': 71}}), now),
    "오늘 19:00에 '친구 저녁' 일정이 있는데 그 시간쯤 천둥 번개 예보가 있어요. 우산 챙기세요!",
  );
  // Without hourly codes the day's code is used.
  const daily = weather({today: 61});
  delete daily.hourly;
  assert.equal(planWeather(plan, daily, now), '비');
});

test('mentions a big drop in tomorrow’s high, and says nothing about plain clear or cloudy weather', () => {
  const plan = nextPersonalPlan([timed('등산', '2026-12-03', '08:00', '12:00')], now);
  assert.equal(
    planMessage(plan, weather({tomorrow: 3, highs: [12, 4]}), now),
    "내일 08:00에 '등산' 일정이 있는데 낮 기온이 8°C쯤 내려가요. 따뜻하게 입으세요!",
  );
  assert.equal(
    planMessage(plan, weather({tomorrow: 3}), now),
    "내일 08:00에 '등산' 일정이 있어요.",
  );
  assert.equal(planMessage(plan, null, now), "내일 08:00에 '등산' 일정이 있어요.");
  // A forecast from another day is not used.
  const stale = weather({tomorrow: 61, hours: {'2026-12-03T08:00': 61}});
  stale.daily.time = ['2026-12-01', '2026-12-02'];
  assert.equal(planMessage(plan, stale, now), "내일 08:00에 '등산' 일정이 있어요.");
});

test('shortens long titles', () => {
  const plan = nextPersonalPlan(
    [timed('아주아주 긴 제목의 대학 동기 송년회 모임', '2026-12-02', '19:00', '22:00')],
    now,
  );
  assert.equal(
    planMessage(plan, null, now),
    "오늘 19:00에 '아주아주 긴 제목의 대학 동기 송년…' 일정이 있어요.",
  );
});

test('the plan API is only for the owner and never publicly cached', async () => {
  const handler = createHandler({
    environment: {},
    clock: () => now,
    fetcher: async () => {
      throw new Error('offline');
    },
  });
  const res = {
    headers: {},
    status: 0,
    body: '',
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    setHeader() {},
    end(body) {
      this.body = String(body ?? '');
    },
  };
  await handler(
    {method: 'GET', url: '/api/home-plan', headers: {host: 'www.kyohoon.app'}, socket: {}},
    res,
  );
  assert.equal(res.status, 401);
  assert.doesNotMatch(res.headers['Cache-Control'], /public/);
});

test('the phone line is short and leaves out long titles', async () => {
  const {planShortMessage} = await import('../server/home-plan.mjs');
  const evening = nextPersonalPlan(
    [timed('대학 친구들과 저녁', '2026-12-02', '19:00', '21:00')],
    now,
  );
  assert.equal(
    planShortMessage(evening, weather({hours: {'2026-12-02T19:00': 61}}), now),
    '오늘 19:00 일정, 비 예보! 우산 챙겨요.',
  );
  assert.equal(planShortMessage(evening, weather(), now), '오늘 19:00에 일정이 있어요.');
  const birthday = nextPersonalPlan([allDay('아내 생일', '2026-12-03', '2026-12-04')], now);
  assert.equal(
    planShortMessage(birthday, weather({tomorrow: 71}), now),
    "내일 '아내 생일', 눈 예보! 길 조심해요.",
  );
  assert.equal(planShortMessage(birthday, weather(), now), "내일 '아내 생일' 일정이 있어요.");
  const trip = nextPersonalPlan([allDay('겨울 가족 여행 첫날', '2026-12-03', '2026-12-06')], now);
  assert.equal(planShortMessage(trip, weather(), now), '내일 일정이 있어요.');
});
