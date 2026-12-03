import test from 'node:test';
import assert from 'node:assert/strict';
import {loadHomeWeather, fetchSeoulForecast, toGrid} from '../server/home-weather.mjs';

// 2026-11-29 00:10 in Seoul.
const now = Date.parse('2026-11-28T15:10:00Z');
const env = {KMA_SERVICE_KEY: 'test-key'};

const pad = n => String(n).padStart(2, '0');
/** 단기예보 items for one issue: SKY, PTY and TMP for every hour, plus TMN and TMX per day. */
function forecastItems({days, sky = () => 1, pty = () => 0, tmp = () => 5, extremes = {}}) {
  const items = [];
  for (const date of days) {
    for (let h = 0; h < 24; h++) {
      const fcstTime = pad(h) + '00';
      items.push({category: 'SKY', fcstDate: date, fcstTime, fcstValue: String(sky(date, h))});
      items.push({category: 'PTY', fcstDate: date, fcstTime, fcstValue: String(pty(date, h))});
      items.push({category: 'TMP', fcstDate: date, fcstTime, fcstValue: String(tmp(date, h))});
    }
    const [low, high] = extremes[date] || [];
    if (low !== undefined) items.push({category: 'TMN', fcstDate: date, fcstTime: '0600', fcstValue: String(low)});
    if (high !== undefined) items.push({category: 'TMX', fcstDate: date, fcstTime: '1500', fcstValue: String(high)});
  }
  return items;
}
const ok = items => Response.json({response: {header: {resultCode: '00', resultMsg: 'NORMAL_SERVICE'}, body: {dataType: 'JSON', items: {item: items}}}});
const noData = () => Response.json({response: {header: {resultCode: '03', resultMsg: 'NO_DATA'}}});

/** A fake data.go.kr: `issues` maps 'YYYYMMDDHHMM' to forecast items, `observations` likewise. */
function kma({issues = {}, observations = {}, calls = []} = {}) {
  return async url => {
    const u = new URL(url);
    calls.push(u);
    const at = u.searchParams.get('base_date') + u.searchParams.get('base_time');
    if (u.pathname.endsWith('/getVilageFcst')) return issues[at] ? ok(issues[at]) : noData();
    if (u.pathname.endsWith('/getUltraSrtNcst')) return observations[at] ? ok(observations[at]) : noData();
    return new Response(null, {status: 404});
  };
}
const observed = (t1h, pty = 0) => [{category: 'T1H', obsrValue: t1h}, {category: 'PTY', obsrValue: pty}];

// Just after midnight the newest issue is yesterday's 23시 one; it is also the one with today's high and low.
function scenario({tomorrowSky = 1, tomorrowPty = 0, tomorrowHigh = 11} = {}) {
  return {
    issues: {
      '202611282300': forecastItems({
        days: ['20261129', '20261130'],
        sky: date => date === '20261129' ? 4 : tomorrowSky,
        pty: (date, h) => date === '20261130' && h >= 9 && h <= 12 ? tomorrowPty : 0,
        extremes: {'20261129': [1, 11], '20261130': [-1.6, tomorrowHigh]},
      }),
    },
    observations: {'202611290000': observed(3.7)},
  };
}

test('maps Seoul City Hall to the KMA grid, and other cities match the KMA grid table', () => {
  assert.deepEqual(toGrid(37.5665, 126.9780), {nx: 60, ny: 127});
  assert.deepEqual(toGrid(35.1796, 129.0756), {nx: 98, ny: 76});
  assert.deepEqual(toGrid(33.4996, 126.5312), {nx: 53, ny: 38});
});

test('reads the KMA forecast for Seoul and rounds the current temperature', async () => {
  const calls = [];
  const forecast = await loadHomeWeather(kma({...scenario(), calls}), now, env);
  assert.deepEqual(forecast, {
    date:'2026-11-29', city:'서울', condition:'흐림', temperature:4,
    message:'내일은 맑대요. 잠깐 나들이 어때요?',
    tomorrow:{condition:'맑음', low:-2, high:11},
  });
  for (const url of calls) {
    assert.equal(url.origin + url.pathname.replace(/\/[^/]+$/, ''), 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0');
    assert.equal(url.searchParams.get('nx'), '60');
    assert.equal(url.searchParams.get('ny'), '127');
    assert.equal(url.searchParams.get('dataType'), 'JSON');
    assert.equal(url.searchParams.get('serviceKey'), 'test-key');
  }
});

test('picks advice for rain, snow, warming and cooling', async () => {
  for (const [options, expected] of [
    [{tomorrowPty:1, tomorrowHigh:2}, /비.*우산/],
    [{tomorrowPty:4}, /비.*우산/],
    [{tomorrowPty:3}, /눈/],
    [{tomorrowHigh:18}, /7°C쯤 올라가요/],
    [{tomorrowHigh:4}, /7°C쯤 내려가요/],
    [{tomorrowSky:3}, /구름이 많이/],
    [{tomorrowSky:4}, /흐릴/],
  ]) {
    const result = await loadHomeWeather(kma(scenario(options)), now, env);
    assert.match(result.message, expected);
  }
});

test('rain during the night only does not make the day rainy', async () => {
  const data = scenario();
  data.issues['202611282300'] = forecastItems({days: ['20261129', '20261130'], pty: (date, h) => date === '20261130' && h === 2 ? 1 : 0});
  const result = await loadHomeWeather(kma(data), now, env);
  assert.equal(result.tomorrow.condition, '맑음');
});

test('falls back to an earlier issue and an earlier observation when the newest is not out yet', async () => {
  // 2026-11-29 14:20 in Seoul: the 14시 issue should be out, but KMA has nothing for it yet.
  const afternoon = Date.parse('2026-11-29T05:20:00Z');
  const days = ['20261129', '20261130'];
  const result = await fetchSeoulForecast(kma({
    issues: {
      '202611291100': forecastItems({days, sky: () => 3, extremes: {'20261130': [0, 9]}}),
      '202611290200': forecastItems({days, sky: () => 1, extremes: {'20261129': [-3, 12], '20261130': [1, 10]}}),
    },
    observations: {'202611291300': observed(8.2, 1)},
  }), env, afternoon);
  // Today's high comes from the 02시 issue; tomorrow's from the newer 11시 one.
  assert.deepEqual(result.daily.high, [12, 9]);
  assert.deepEqual(result.daily.low, [-3, 0]);
  assert.deepEqual(result.daily.condition, ['구름 많음', '구름 많음']);
  assert.deepEqual(result.current, {time: '2026-11-29T13:00', temperature: 8.2, condition: '비'});
});

test('uses the hottest and coldest hour when the issue has no TMX or TMN', async () => {
  const data = scenario();
  data.issues['202611282300'] = forecastItems({days: ['20261129', '20261130'], tmp: (date, h) => date === '20261130' ? h - 4 : 5});
  const result = await loadHomeWeather(kma(data), now, env);
  assert.deepEqual(result.tomorrow, {condition: '맑음', low: -4, high: 19});
});

test('accepts the service key in its URL-encoded form', async () => {
  const calls = [];
  await loadHomeWeather(kma({...scenario(), calls}), now, {KMA_SERVICE_KEY: 'abc%2Bdef%3D%3D'});
  assert.equal(calls[0].searchParams.get('serviceKey'), 'abc+def==');
});

test('rejects a missing key, a refused key and stale forecasts', async () => {
  await assert.rejects(() => loadHomeWeather(kma(scenario()), now, {}));
  // data.go.kr answers a bad key in XML, even when JSON was asked for.
  const refused = async () => new Response('<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>', {headers: {'Content-Type': 'text/xml'}});
  await assert.rejects(() => loadHomeWeather(refused, now, env));
  await assert.rejects(() => loadHomeWeather(async () => new Response(null, {status: 503}), now, env));
  const data = await fetchSeoulForecast(kma(scenario()), env, now);
  const {homeWeather} = await import('../server/home-weather.mjs');
  assert.throws(() => homeWeather(data, now + 86_400_000));
});

test('keeps tomorrow’s advice when the current observation is unavailable', async () => {
  const data = scenario({tomorrowPty: 1});
  data.observations = {};
  const result = await loadHomeWeather(kma(data), now, env);
  assert.equal(result.temperature, undefined);
  assert.match(result.message, /비.*우산/);
  assert.deepEqual(result.tomorrow, {condition:'비', low:-2, high:11});
});
