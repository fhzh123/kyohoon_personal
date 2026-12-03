// Seoul weather from the Korea Meteorological Administration (기상청_단기예보 조회서비스 on data.go.kr).
// Free, 공공누리 제1유형 (credit the source): the home page footer carries the credit.
// Needs KMA_SERVICE_KEY, the 일반 인증키 from data.go.kr. Rules: docs/mascot-speech-bubble.md.

const BASE = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/';
const HOUR = 36e5;
const DAY = 864e5;
const KST = 9 * HOUR;
const SEOUL = {lat: 37.5665, lon: 126.9780};
// 단기예보 is issued eight times a day and served about ten minutes later; wait a little longer.
const ISSUE_HOURS = [2, 5, 8, 11, 14, 17, 20, 23];
const ISSUE_DELAY = 15 * 6e4;
// 초단기실황 (the observation) for an hour is ready shortly after the hour.
const OBSERVATION_DELAY = 10 * 6e4;
// Hours that decide a day's sky and precipitation for the "tomorrow" line.
const DAYTIME = [6, 21];

/**
 * Latitude and longitude to the KMA 5 km forecast grid (Lambert conformal conic), as in the
 * KMA open API guide: Earth radius 6371.00877 km, standard parallels 30°N and 60°N,
 * origin 38°N 126°E at grid (43, 136).
 */
export function toGrid(lat, lon) {
  const RE = 6371.00877, GRID = 5, SLAT1 = 30, SLAT2 = 60, OLON = 126, OLAT = 38, XO = 43, YO = 136;
  const rad = Math.PI / 180;
  const re = RE / GRID, slat1 = SLAT1 * rad, slat2 = SLAT2 * rad, olon = OLON * rad, olat = OLAT * rad;
  let sn = Math.tan(Math.PI * 0.25 + slat2 * 0.5) / Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(sn);
  let sf = Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sf = Math.pow(sf, sn) * Math.cos(slat1) / sn;
  let ro = Math.tan(Math.PI * 0.25 + olat * 0.5);
  ro = re * sf / Math.pow(ro, sn);
  let ra = Math.tan(Math.PI * 0.25 + lat * rad * 0.5);
  ra = re * sf / Math.pow(ra, sn);
  let theta = lon * rad - olon;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;
  return {nx: Math.floor(ra * Math.sin(theta) + XO + 0.5), ny: Math.floor(ro - ra * Math.cos(theta) + YO + 0.5)};
}

const SEOUL_GRID = toGrid(SEOUL.lat, SEOUL.lon);

const SKY = {1: '맑음', 3: '구름 많음', 4: '흐림'};
// PTY: 0 없음, 1 비, 2 비/눈, 3 눈, 4 소나기 (단기예보); 5 빗방울, 6 빗방울눈날림, 7 눈날림 (초단기).
const PRECIPITATION = {1: '비', 2: '비', 3: '눈', 4: '비', 5: '비', 6: '비', 7: '눈'};
const precipitation = value => {
  const code = Number(value);
  return code > 0 ? PRECIPITATION[code] || '비' : null;
};
// Worst first, cloudiest first.
const ORDER = ['눈', '비', '흐림', '구름 많음', '맑음'];

const kst = instant => new Date(instant + KST).toISOString();
const compact = instant => {
  const iso = kst(instant);
  return {date: iso.slice(0, 10).replaceAll('-', ''), hour: Number(iso.slice(11, 13)), minute: Number(iso.slice(14, 16))};
};
const dashed = yyyymmdd => `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
const instantOf = (date, hour) => Date.parse(`${dashed(date)}T${String(hour).padStart(2, '0')}:00:00+09:00`);

/** The 단기예보 issues that should be out at `now`, newest first. */
function issues(now) {
  const list = [];
  for (let back = 0; back < 2; back++) {
    const date = compact(now - back * DAY).date;
    for (const hour of [...ISSUE_HOURS].reverse()) {
      const at = instantOf(date, hour);
      if (at + ISSUE_DELAY <= now) list.push({date, hour, at});
    }
  }
  return list;
}

/** Service keys are shown both URL-encoded and plain on data.go.kr; accept either. */
function plainKey(key) {
  const trimmed = String(key || '').trim();
  try { return trimmed.includes('%') ? decodeURIComponent(trimmed) : trimmed; } catch { return trimmed; }
}

/** One call. Returns the items, or null when KMA has nothing for that time yet. */
async function call(fetcher, key, operation, date, hour) {
  const url = BASE + operation + '?' + new URLSearchParams({
    serviceKey: key, pageNo: '1', numOfRows: '1000', dataType: 'JSON',
    base_date: date, base_time: String(hour).padStart(2, '0') + '00',
    nx: String(SEOUL_GRID.nx), ny: String(SEOUL_GRID.ny),
  });
  const response = await fetcher(url, {signal: AbortSignal.timeout(5000)});
  if (!response.ok) throw new Error('Weather unavailable');
  // A bad key comes back as XML even when JSON was asked for.
  let data;
  try { data = JSON.parse(await response.text()); } catch { throw new Error('Weather unavailable'); }
  const code = data?.response?.header?.resultCode;
  if (code === '03') return null;
  if (code !== '00') throw new Error('Weather unavailable');
  const items = data.response.body?.items?.item;
  return Array.isArray(items) && items.length ? items : null;
}

/** The newest issue that has data, trying at most three. */
async function latestIssue(fetcher, key, now) {
  for (const issue of issues(now).slice(0, 3)) {
    const items = await call(fetcher, key, 'getVilageFcst', issue.date, issue.hour);
    if (items) return {...issue, items};
  }
  throw new Error('Weather unavailable');
}

/** Today's 02시 issue (yesterday's 23시 one just after midnight): the first one with today's high and low. */
async function morningIssue(fetcher, key, now, latest) {
  const today = compact(now).date;
  const issue = issues(now).find(i => i.date === today && i.hour === 2) || issues(now).find(i => i.date < today && i.hour === 23);
  if (issue && issue.at === latest.at) return latest;
  const items = issue && await call(fetcher, key, 'getVilageFcst', issue.date, issue.hour);
  return items ? {...issue, items} : null;
}

async function observation(fetcher, key, now) {
  const start = Math.floor((now - OBSERVATION_DELAY) / HOUR) * HOUR;
  for (const at of [start, start - HOUR]) {
    const {date, hour} = compact(at);
    const items = await call(fetcher, key, 'getUltraSrtNcst', date, hour);
    if (items) return {at, items};
  }
  return null;
}

/** forecast items to {'YYYYMMDD': {HH: {SKY, PTY, TMP}, TMX, TMN}} */
function byDate(items) {
  const days = {};
  for (const {category, fcstDate, fcstTime, fcstValue} of items || []) {
    const day = days[fcstDate] ||= {hours: {}};
    if (category === 'TMX' || category === 'TMN') { day[category] = Number(fcstValue); continue; }
    if (!['SKY', 'PTY', 'TMP'].includes(category)) continue;
    (day.hours[Number(String(fcstTime).slice(0, 2))] ||= {})[category] = fcstValue;
  }
  return days;
}

const hourCondition = values => precipitation(values?.PTY) || SKY[Number(values?.SKY)] || null;

/** A day's condition: any rain or snow in the daytime first, else the sky seen most often. */
function dayCondition(hours) {
  const daytime = Object.entries(hours).filter(([h]) => Number(h) >= DAYTIME[0] && Number(h) <= DAYTIME[1]);
  const pool = (daytime.length ? daytime : Object.entries(hours)).map(([, values]) => values);
  const wet = pool.map(values => precipitation(values.PTY)).filter(Boolean);
  if (wet.length) return ORDER.find(label => wet.includes(label));
  const counts = new Map();
  for (const label of pool.map(values => SKY[Number(values.SKY)]).filter(Boolean)) counts.set(label, (counts.get(label) || 0) + 1);
  let best = null;
  for (const label of ORDER) if (counts.has(label) && (!best || counts.get(label) > counts.get(best))) best = label;
  return best;
}

/** TMX or TMN from the first issue that has it, else the highest or lowest hourly TMP. */
function extreme(category, hours, ...days) {
  for (const day of days) if (Number.isFinite(day?.[category])) return day[category];
  const temperatures = Object.values(hours).map(values => Number(values.TMP)).filter(Number.isFinite);
  if (!temperatures.length) return undefined;
  return category === 'TMX' ? Math.max(...temperatures) : Math.min(...temperatures);
}

/**
 * Seoul's weather for today and tomorrow, as
 * {current: {time, temperature, condition}, daily: {time, condition, high, low}, hourly: {time, condition}}.
 * Times are Seoul time: 'YYYY-MM-DD' and 'YYYY-MM-DDTHH:00'.
 */
export async function fetchSeoulForecast(fetcher, environment = {}, now = Date.now()) {
  const key = plainKey(environment.KMA_SERVICE_KEY);
  if (!key) throw new Error('Weather is not configured');
  const latest = await latestIssue(fetcher, key, now);
  const [morning, observed] = await Promise.all([
    morningIssue(fetcher, key, now, latest).catch(() => null),
    observation(fetcher, key, now).catch(() => null),
  ]);
  const early = byDate(morning?.items);
  const fresh = byDate(latest.items);
  const today = compact(now).date, tomorrow = compact(now + DAY).date;
  // The newer issue wins hour by hour; the morning issue fills the hours it no longer covers.
  const merged = {};
  for (const date of [today, tomorrow]) merged[date] = {...early[date]?.hours, ...fresh[date]?.hours};

  const hourly = {time: [], condition: []};
  for (const date of [today, tomorrow]) {
    for (const hour of Object.keys(merged[date]).map(Number).sort((a, b) => a - b)) {
      hourly.time.push(`${dashed(date)}T${String(hour).padStart(2, '0')}:00`);
      hourly.condition.push(hourCondition(merged[date][hour]));
    }
  }
  // Today's high and low come from the morning issue first, since later ones may have dropped them.
  const daily = {
    time: [dashed(today), dashed(tomorrow)],
    condition: [dayCondition(merged[today]), dayCondition(merged[tomorrow])],
    high: [extreme('TMX', merged[today], early[today], fresh[today]), extreme('TMX', merged[tomorrow], fresh[tomorrow], early[tomorrow])],
    low: [extreme('TMN', merged[today], early[today], fresh[today]), extreme('TMN', merged[tomorrow], fresh[tomorrow], early[tomorrow])],
  };

  let current;
  if (observed) {
    const values = Object.fromEntries(observed.items.map(item => [item.category, item.obsrValue]));
    const {date, hour} = compact(observed.at);
    // The observation has no sky; take it from the forecast for this hour (or the next one).
    const here = compact(now);
    const sky = merged[here.date]?.[here.hour]?.SKY ?? merged[here.date]?.[here.hour + 1]?.SKY;
    current = {
      time: `${dashed(date)}T${String(hour).padStart(2, '0')}:00`,
      temperature: Number(values.T1H),
      condition: precipitation(values.PTY) || SKY[Number(sky)] || null,
    };
  }
  return {current, daily, hourly};
}

function tomorrowMessage(condition, todayHigh, tomorrowHigh) {
  if (condition === '비') return '내일은 비가 온대요. 우산 챙겨요!';
  if (condition === '눈') return '내일은 눈이 온대요. 따뜻하게 입어요!';
  const change = Number.isFinite(todayHigh) && Number.isFinite(tomorrowHigh)
    ? Math.round(tomorrowHigh - todayHigh)
    : 0;
  if (change <= -7) return '내일은 낮 기온이 ' + Math.abs(change) + '°C쯤 내려가요. 따뜻하게 입어요!';
  if (change >= 7) return '내일은 낮 기온이 ' + change + '°C쯤 올라가요!';
  if (condition === '맑음') {
    return Number.isFinite(tomorrowHigh) && tomorrowHigh < 10 ? '내일은 맑대요. 산책 갈 땐 따뜻하게!' : '내일은 맑대요. 잠깐 나들이 어때요?';
  }
  return condition === '흐림' ? '내일은 하늘이 흐릴 거래요.' : '내일은 구름이 많이 낀대요.';
}

export async function loadHomeWeather(fetcher, now, environment) {
  return homeWeather(await fetchSeoulForecast(fetcher, environment, now), now);
}

/** What the public home page shows. The hourly conditions stay on the server. */
export function homeWeather(data, now) {
  const {current, daily} = data || {};
  const formatter = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'});
  const date = formatter.format(now);
  const tomorrowDate = formatter.format(now + DAY);
  const temperature = current?.temperature;
  const condition = current?.condition;
  const tomorrow = daily?.condition?.[1];
  const [todayHigh, tomorrowHigh] = daily?.high ?? [];
  const tomorrowLow = daily?.low?.[1];
  const observationTime = Date.parse(current?.time + ':00+09:00');
  // The observation for an hour can lag by up to two hours when the newest one is not out yet.
  const hasCurrent = condition && Number.isFinite(temperature) && Math.abs(observationTime - now) < 2 * HOUR + 6e4;
  const hasTomorrow = tomorrow && daily?.time?.[0] === date && daily.time[1] === tomorrowDate;
  if (!hasCurrent && !hasTomorrow) throw new Error('Incomplete weather forecast');
  return {
    date,
    city: '서울',
    ...(hasCurrent ? {condition, temperature: Math.round(temperature)} : {}),
    ...(hasTomorrow ? {
      message: tomorrowMessage(tomorrow, todayHigh, tomorrowHigh),
      tomorrow: {
        condition: tomorrow,
        ...(Number.isFinite(tomorrowLow) ? {low: Math.round(tomorrowLow)} : {}),
        ...(Number.isFinite(tomorrowHigh) ? {high: Math.round(tomorrowHigh)} : {}),
      },
    } : {}),
  };
}
