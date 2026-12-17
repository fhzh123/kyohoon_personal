import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {expandIcs} from './ics.mjs';
import {canManageHomeSettings, canManageSiteSettings} from '../policy.mjs';
import {
  deadlineEvents,
  deadlineCatalog,
  cleanDeadlineSettings,
  DEFAULT_DEADLINE_SETTINGS,
} from './deadlines.mjs';
import {anniversaryEvents} from './anniversaries.mjs';
import {ledgerCalendarEvents} from '../ledger/links.mjs';
import {createGoogleSync} from './google.mjs';
import {inBackground} from '../background.mjs';
import {feedCopies} from './feed-copies.mjs';

// Calendar feeds come from published Outlook calendars (.ics links). Each link is a secret:
// it stays in the server's environment and is never sent to the browser.
export const CALENDAR_FEEDS = [
  ['work', 'CALENDAR_ICS_WORK'],
  ['paper', 'CALENDAR_ICS_PAPER'],
  ['personal', 'CALENDAR_ICS_PERSONAL'],
];
// Personal and Paper events are written on this site; Selectstar only comes from Outlook.
export const OWN_CALENDARS = ['personal', 'paper'];
export const CALENDAR_IDS = ['personal', 'work', 'paper'];
// Must match the keys in public/calendar/calendar-palette.js.
export const PALETTE_KEYS = [
  'green',
  'cobalt',
  'navy',
  'amber',
  'red',
  'violet',
  'teal',
  'pink',
  'orange',
  'olive',
  'slate',
];
// Personal has three categories, each event picks one. `t1` is the calendar itself and uses the
// Personal colour; `t2` and `t3` have their own. Fixed anniversaries go in `t2`.
export const PERSONAL_TAGS = ['t1', 't2', 't3'];
export const DEFAULT_PERSONAL_TAGS = [
  {id: 't1', name: '기본'},
  {id: 't2', name: '기념일', color: 'pink'},
  {id: 't3', name: '약속', color: 'navy'},
];
// `deadlines`: AI conference deadlines added to Paper (server/calendar/deadlines.mjs).
// `monthSort`: how a day's timed events stack in the month view. 'calendar' groups them by the
// order above (time order inside each calendar); 'time' ignores the order and goes by start time.
export const MONTH_SORTS = ['calendar', 'time'];
export const DEFAULT_CALENDAR_SETTINGS = {
  order: ['personal', 'work', 'paper'],
  colors: {personal: 'green', work: 'cobalt', paper: 'amber', holiday: 'red', ledger: 'teal'},
  personalTags: DEFAULT_PERSONAL_TAGS,
  deadlines: DEFAULT_DEADLINE_SETTINGS,
  monthSort: 'calendar',
};

const CACHE_MS = 5 * 60e3;
// An older copy is still shown at once while a new one is fetched, up to this age.
const STALE_MS = 12 * 3600e3;
const MAX_BYTES = 8 * 1024 * 1024;
const DAY = 864e5;
const PENDING = Symbol('ledger pending');
const ZONE = 'Asia/Seoul'; // all-day dates are kept as Korea-time midnights
const EVENT_COLUMNS = 'id,cal,title,all_day,starts_at,ends_at,place,note,revision';
const TAG_RETRY_MS = 5 * 60e3; // how long to skip the tag column after the database said it has none
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const kstDate = ms => new Date(ms).toLocaleDateString('sv-SE', {timeZone: ZONE});
const fail = (message, status = 400, code) =>
  Object.assign(new Error(message), {status, calendarMessage: message, code});

export function feedUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim().replace(/^webcals?:\/\//i, 'https://'));
    return url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- validation
const validDate = value => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const dateToInstant = value => new Date(`${value}T00:00:00+09:00`);
const instantToDate = value => new Date(value).toLocaleDateString('sv-SE', {timeZone: ZONE});
const text = (value, max, label, required = false) => {
  if (value == null) value = '';
  if (typeof value !== 'string') throw fail(`${label}을 확인해 주세요.`);
  const out = value.trim();
  if (required && !out) throw fail(`${label}을 입력해 주세요.`);
  if (out.length > max) throw fail(`${label}은 ${max}자까지 쓸 수 있습니다.`);
  return out;
};

/** Checks one event from the browser and returns the stored row's fields. */
export function validateEntry(input) {
  if (!input || typeof input !== 'object') throw fail('일정 내용을 확인해 주세요.');
  if (!OWN_CALENDARS.includes(input.cal)) throw fail('Personal이나 Paper 캘린더를 골라 주세요.');
  const title = text(input.title, 200, '제목', true);
  const place = text(input.place, 200, '장소');
  const note = text(input.note, 4000, '메모');
  const allDay = input.allDay === true;
  let start, end;
  if (allDay) {
    if (!validDate(input.start) || !validDate(input.end)) throw fail('날짜를 확인해 주세요.');
    start = dateToInstant(input.start);
    end = dateToInstant(input.end);
  } else {
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
    if (!iso.test(input.start || '') || !iso.test(input.end || ''))
      throw fail('시간을 확인해 주세요.');
    start = new Date(input.start);
    end = new Date(input.end);
    if (Number.isNaN(+start) || Number.isNaN(+end)) throw fail('시간을 확인해 주세요.');
  }
  if (end <= start) throw fail('끝나는 시간이 시작보다 늦어야 합니다.');
  if (end - start > 400 * DAY) throw fail('일정은 400일까지 잡을 수 있습니다.');
  // Paper has no categories; a Personal event without one goes in the first.
  if (input.tag != null && input.tag !== '' && !PERSONAL_TAGS.includes(input.tag))
    throw fail('Personal 분류를 확인해 주세요.');
  const tag = input.cal === 'personal' ? input.tag || PERSONAL_TAGS[0] : '';
  return {
    cal: input.cal,
    title,
    all_day: allDay,
    starts_at: start.toISOString(),
    ends_at: end.toISOString(),
    place,
    note,
    tag,
  };
}

export function validateCalendarSettings(value) {
  const order = value?.order,
    colors = value?.colors;
  if (
    !Array.isArray(order) ||
    order.length !== CALENDAR_IDS.length ||
    CALENDAR_IDS.some(id => !order.includes(id))
  )
    throw fail('캘린더 순서를 확인해 주세요.');
  if (!colors || typeof colors !== 'object') throw fail('캘린더 색상을 확인해 주세요.');
  const out = {};
  for (const id of [...CALENDAR_IDS, 'holiday']) {
    if (!PALETTE_KEYS.includes(colors[id])) throw fail('캘린더 색상을 확인해 주세요.');
    out[id] = colors[id];
  }
  const ledgerColor = colors.ledger ?? DEFAULT_CALENDAR_SETTINGS.colors.ledger;
  if (!PALETTE_KEYS.includes(ledgerColor)) throw fail('캘린더 색상을 확인해 주세요.');
  out.ledger = ledgerColor;
  const deadlines = cleanDeadlineSettings(value.deadlines, () =>
    fail('학회 마감 연동 설정을 확인해 주세요.'),
  );
  // A row saved before this setting existed sorts by calendar, the default.
  const monthSort = value.monthSort ?? DEFAULT_CALENDAR_SETTINGS.monthSort;
  if (!MONTH_SORTS.includes(monthSort)) throw fail('월간 보기 정렬을 확인해 주세요.');
  return {
    order: [...order],
    colors: out,
    personalTags: cleanPersonalTags(value.personalTags),
    deadlines,
    monthSort,
  };
}
/** Names and colours of the three Personal categories. A row saved before they existed gets the defaults. */
export function cleanPersonalTags(value) {
  if (value == null) return structuredClone(DEFAULT_PERSONAL_TAGS);
  const bad = () => fail('Personal 분류를 확인해 주세요.');
  if (!Array.isArray(value) || value.length !== PERSONAL_TAGS.length) throw bad();
  return PERSONAL_TAGS.map((id, i) => {
    const tag = value[i];
    if (!tag || tag.id !== id || typeof tag.name !== 'string') throw bad();
    const name = tag.name.trim();
    if (!name) throw fail('Personal 분류 이름을 입력해 주세요.');
    if (name.length > 20) throw fail('Personal 분류 이름은 20자까지 쓸 수 있습니다.');
    if (i === 0) return {id, name};
    if (!PALETTE_KEYS.includes(tag.color)) throw bad();
    return {id, name, color: tag.color};
  });
}
const settingsOrDefault = config => {
  try {
    return validateCalendarSettings(config);
  } catch {
    return structuredClone(DEFAULT_CALENDAR_SETTINGS);
  }
};

/** A stored row as the browser sees it: the same shape as an Outlook event. */
export function rowToEvent(row) {
  const allDay = row.all_day === true;
  return {
    id: 'own:' + row.id,
    uid: row.id,
    cal: row.cal,
    title: row.title,
    allDay,
    start: allDay ? instantToDate(row.starts_at) : new Date(row.starts_at).toISOString(),
    end: allDay ? instantToDate(row.ends_at) : new Date(row.ends_at).toISOString(),
    ...(row.cal === 'personal'
      ? {tag: PERSONAL_TAGS.includes(row.tag) ? row.tag : PERSONAL_TAGS[0]}
      : {}),
    ...(row.place ? {place: row.place} : {}),
    ...(row.note ? {note: row.note} : {}),
    revision: row.revision,
    editable: true,
  };
}

// ---------------------------------------------------------------- storage
// Signed in through Supabase: two owner-only tables (supabase/calendar.sql).
// The local preview server: one JSON file under private/.
// The `tag` column (Personal categories) comes with supabase/calendar-personal-tags.sql. Until that
// has run, events are read and saved without it, and the check is tried again every few minutes.
let tagMissingAt = -Infinity;
export const resetTagColumnCheck = () => {
  tagMissingAt = -Infinity;
};
function supabaseStore({authFetch, bearer, token, clock = Date.now}) {
  const call = async (p, options = {}) => {
    const response = await authFetch(p, {
      ...options,
      headers: {...bearer(token), ...options.headers},
    });
    if (response.status === 404 || response.status === 400) {
      const detail = await response
        .clone()
        .json()
        .catch(() => ({}));
      if (detail.code === 'PGRST205' || detail.code === '42P01')
        throw fail('일정 저장소가 아직 준비되지 않았습니다.', 503, 'store_missing');
      if (
        (detail.code === '42703' || detail.code === 'PGRST204') &&
        /\btag\b/.test(String(detail.message))
      )
        throw fail('일정 저장소에 분류 칸이 아직 없습니다.', 503, 'tag_missing');
    }
    if (response.status === 409) throw fail('같은 일정이 이미 있습니다.', 409, 'conflict');
    if (!response.ok) throw fail('일정 저장소에 연결하지 못했습니다.', 503);
    return response;
  };
  const json = {'Content-Type': 'application/json', Prefer: 'return=representation'};
  const withTag = async run => {
    if (clock() - tagMissingAt < TAG_RETRY_MS) return run(false);
    try {
      return await run(true);
    } catch (error) {
      if (error.code !== 'tag_missing') throw error;
      tagMissingAt = clock();
      return run(false);
    }
  };
  const strip = (row, tags) => {
    if (tags) return row;
    const {tag, ...rest} = row;
    return rest;
  };
  return {
    get tags() {
      return clock() - tagMissingAt >= TAG_RETRY_MS;
    },
    list(from, to) {
      return withTag(async tags => {
        const q = `select=${EVENT_COLUMNS}${tags ? ',tag' : ''}&ends_at=gt.${encodeURIComponent(from)}&starts_at=lt.${encodeURIComponent(to)}&order=starts_at.asc&limit=5000`;
        return (await call('/rest/v1/calendar_events?' + q)).json();
      });
    },
    create(row) {
      return withTag(
        async tags =>
          (
            await (
              await call('/rest/v1/calendar_events', {
                method: 'POST',
                headers: json,
                body: JSON.stringify(strip(row, tags)),
              })
            ).json()
          )[0],
      );
    },
    update(id, expected, row) {
      return withTag(
        async tags =>
          (
            await (
              await call(`/rest/v1/calendar_events?id=eq.${id}&revision=eq.${expected}`, {
                method: 'PATCH',
                headers: json,
                body: JSON.stringify(strip(row, tags)),
              })
            ).json()
          )[0] || null,
      );
    },
    async remove(id) {
      return (
        (
          await (
            await call(`/rest/v1/calendar_events?id=eq.${id}`, {method: 'DELETE', headers: json})
          ).json()
        )[0] || null
      );
    },
    async exists(id) {
      return (
        (await (await call(`/rest/v1/calendar_events?id=eq.${id}&select=id`)).json()).length > 0
      );
    },
    async settings() {
      return (
        (
          await (await call('/rest/v1/calendar_settings?id=eq.site&select=config,revision')).json()
        )[0] || null
      );
    },
    async saveSettings(expected, row) {
      try {
        const r = await call(
          '/rest/v1/calendar_settings' + (expected ? `?id=eq.site&revision=eq.${expected}` : ''),
          {method: expected ? 'PATCH' : 'POST', headers: json, body: JSON.stringify(row)},
        );
        return (await r.json())[0] || null;
      } catch (error) {
        if (error.code === 'conflict') return null; // another window created the row first
        throw error;
      }
    },
  };
}

function localStore(file) {
  let writes = Promise.resolve();
  const read = async () => {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return {events: [], settings: null};
      throw e;
    }
  };
  const write = async state => {
    await mkdir(path.dirname(file), {recursive: true});
    await writeFile(file + '.tmp', JSON.stringify(state), {mode: 0o600});
    await rename(file + '.tmp', file);
  };
  const change = fn => {
    const r = writes.then(async () => {
      const state = await read();
      const out = fn(state);
      await write(state);
      return out;
    });
    writes = r.catch(() => {});
    return r;
  };
  return {
    tags: true,
    async list(from, to) {
      return (await read()).events
        .filter(e => e.ends_at > from && e.starts_at < to)
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    },
    create: row =>
      change(state => {
        state.events.push(row);
        return row;
      }),
    update: (id, expected, row) =>
      change(state => {
        const i = state.events.findIndex(e => e.id === id && e.revision === expected);
        if (i < 0) return null;
        state.events[i] = {...state.events[i], ...row};
        return state.events[i];
      }),
    remove: id =>
      change(state => {
        const i = state.events.findIndex(e => e.id === id);
        return i < 0 ? null : state.events.splice(i, 1)[0];
      }),
    async exists(id) {
      return (await read()).events.some(e => e.id === id);
    },
    async settings() {
      return (await read()).settings;
    },
    saveSettings: (expected, row) =>
      change(state => {
        if ((state.settings?.revision ?? null) !== expected) return null;
        state.settings = row;
        return row;
      }),
  };
}

// ---------------------------------------------------------------- routes
/** Does an event (all-day dates are Korea-time days) overlap from..to (milliseconds)? */
export const overlapsRange = (e, from, to) =>
  e.allDay
    ? Date.parse(e.end + 'T00:00:00+09:00') > from && Date.parse(e.start + 'T00:00:00+09:00') < to
    : Date.parse(e.end) > from && Date.parse(e.start) < to;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * The span `?from=YYYY-MM-DD&to=YYYY-MM-DD` asks for (Korea-time days, `to` included), cut to the
 * Calendar's window; the whole window without them. Throws 400 for a bad or too long span.
 */
export function requestedRange(params, window) {
  const fromDay = params.get('from'),
    toDay = params.get('to');
  if (fromDay == null && toDay == null) return window;
  const from = DATE.test(fromDay || '') ? Date.parse(fromDay + 'T00:00:00+09:00') : NaN,
    to = DATE.test(toDay || '') ? Date.parse(toDay + 'T00:00:00+09:00') + DAY : NaN;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 401 * DAY)
    throw fail('보려는 기간을 확인해 주세요.', 400);
  return {from: Math.max(from, window.from), to: Math.max(Math.min(to, window.to), window.from)};
}

/** `auth;dur=12.3, outlook;dur=4.0`: how long each part of an answer took, and nothing else. */
export const serverTiming = timings =>
  Object.entries(timings)
    .filter(([, ms]) => Number.isFinite(ms))
    .map(([name, ms]) => `${name};dur=${ms.toFixed(1)}`)
    .join(', ');

export function calendarRoutes({
  authorize,
  send,
  environment = {},
  fetcher = fetch,
  clock = () => Date.now(),
  authFetch,
  bearer,
  body,
  rootDir = '.',
  readDeadlines,
  ledger = null,
}) {
  const cache = new Map();
  // The weekly workflow rewrites this file and a deploy ships it, so one read per instance is enough.
  // Without the file (a test's empty folder) the calendar simply has no deadlines.
  let deadlineData;
  readDeadlines ??= async () =>
    (deadlineData ??= JSON.parse(
      await readFile(path.join(rootDir, 'server/deadlines/deadlines.json'), 'utf8'),
    ));
  const loadDeadlines = () =>
    readDeadlines().catch(error => {
      if (error.code !== 'ENOENT') console.error('calendar deadlines unreadable', error);
      return null;
    });
  const local = localStore(path.join(rootDir, 'private/calendar/state.json'));
  // Saved copies of the feeds for a new instance's first answer (server/calendar/feed-copies.mjs).
  const copies = feedCopies({authFetch, bearer, environment});
  const savedAt = new Map(); // cal -> fetch time of the copy this instance last saved
  // The Calendar's window (whole days), also the span a saved copy covers.
  const calendarWindow = () => {
    const today = Date.parse(
      new Date(clock()).toLocaleDateString('sv-SE', {timeZone: ZONE}) + 'T00:00:00+09:00',
    );
    return {from: today - 400 * DAY, to: today + 401 * DAY};
  };
  function saveCopy(access, cal, url, fetched) {
    if (!copies.enabled || !access || access.mode === 'local') return;
    inBackground(
      fetched.then(async entry => {
        if (!copies.writable() || (savedAt.get(cal) ?? -Infinity) >= entry.at) return;
        savedAt.set(cal, entry.at);
        // Let the answer that waited for this fetch go out first; the copy is prepared after it.
        await new Promise(resolve => setImmediate(resolve));
        const {from, to} = calendarWindow();
        return copies.write(access, cal, url, entry.at, expandIcs(entry.text, {cal, from, to}));
      }),
    );
  }

  const google = createGoogleSync({environment, fetcher, clock, authFetch, bearer, rootDir});
  // Google calls never hold a page or a save for long: past this, the work is left for the next sync.
  const within = (promise, ms, fallback) =>
    Promise.race([
      promise.catch(() => fallback),
      new Promise(resolve => setTimeout(resolve, ms, fallback).unref?.()),
    ]);
  // One fetch per feed at a time: a page that asks while a fetch is running waits for that one.
  const fetching = new Map();
  function fetchFeed(cal, url) {
    const running = fetching.get(cal);
    if (running?.href === url.href) return running.promise;
    const promise = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const response = await fetcher(url.href, {
          signal: controller.signal,
          headers: {accept: 'text/calendar'},
          redirect: 'follow',
        });
        if (!response.ok)
          throw Object.assign(new Error(`HTTP ${response.status}`), {status: response.status});
        const text = await response.text();
        if (text.length > MAX_BYTES) throw new Error('too large');
        if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('not a calendar');
        const entry = {href: url.href, at: clock(), text};
        cache.set(cal, entry);
        return entry;
      } finally {
        clearTimeout(timer);
      }
    })();
    fetching.set(cal, {href: url.href, promise});
    promise
      .finally(() => {
        if (fetching.get(cal)?.promise === promise) fetching.delete(cal);
      })
      .catch(() => {});
    return promise;
  }
  /**
   * The feed's text. A copy younger than five minutes is used as it is. Otherwise `wait` fetches a
   * new one (as before). Without `wait`, an older copy (up to twelve hours) or nothing is used right
   * away, a new copy is fetched in the background, and the answer says `refreshing` so the page
   * asks again with `wait`.
   */
  async function load(cal, url, wait, access) {
    const hit = cache.get(cal)?.href === url.href ? cache.get(cal) : null;
    if (hit && clock() - hit.at < CACHE_MS) return hit;
    const fetched = fetchFeed(cal, url);
    saveCopy(access, cal, url, fetched);
    if (wait) return fetched;
    inBackground(fetched);
    return hit && clock() - hit.at < STALE_MS
      ? {...hit, refreshing: true}
      : {at: null, text: '', refreshing: true};
  }
  async function outlook(from, to, {wait = true, cals, access} = {}) {
    const feeds = CALENDAR_FEEDS.filter(([cal]) => !cals || cals.includes(cal))
      .map(([cal, key]) => [cal, feedUrl(environment[key])])
      .filter(([, u]) => u);
    if (!feeds.length)
      return {
        connected: CALENDAR_FEEDS.some(([, key]) => feedUrl(environment[key])),
        calendars: [],
        fetchedAt: null,
        events: [],
        errors: [],
      };
    const now = clock();
    // A first answer on an instance that has no usable copy of a feed starts from the saved one.
    const missing = feeds.filter(([cal, u]) => {
      const hit = cache.get(cal);
      return !(hit?.href === u.href && now - hit.at < STALE_MS);
    });
    const saved =
      !wait && access && missing.length ? await copies.read(access, missing, now) : new Map();
    const overlaps = e => overlapsRange(e, from, to);
    const results = await Promise.all(
      feeds.map(async ([cal, u]) => {
        try {
          const {text, at, refreshing} = await load(cal, u, wait, access);
          const copy = saved.get(cal);
          if (!text && copy && now - copy.at < STALE_MS)
            return {cal, at: copy.at, refreshing: true, events: copy.events.filter(overlaps)};
          return {cal, at, refreshing, events: text ? expandIcs(text, {cal, from, to}) : []};
        } catch (error) {
          const stale = cache.get(cal);
          const reason = error.status
            ? `Outlook이 ${error.status} 응답을 보냈습니다.`
            : error.name === 'AbortError'
              ? 'Outlook 응답이 늦어 중단했습니다.'
              : '게시 링크를 읽지 못했습니다.';
          return {
            cal,
            at: stale?.at ?? null,
            events: stale ? expandIcs(stale.text, {cal, from, to}) : [],
            error: reason,
          };
        }
      }),
    );
    return {
      connected: true,
      calendars: results.map(r => r.cal),
      fetchedAt: Math.min(...results.map(r => r.at ?? now)),
      events: results.flatMap(r => r.events),
      errors: results.filter(r => r.error).map(r => ({cal: r.cal, message: r.error})),
      ...(results.some(r => r.refreshing) ? {refreshing: true} : {}),
    };
  }
  const readJson = async (req, max) => {
    try {
      return JSON.parse((await body(req, max)) || '{}');
    } catch (error) {
      throw fail(
        error.status === 413 ? '내용이 너무 깁니다.' : '요청 내용을 읽지 못했습니다.',
        error.status === 413 ? 413 : 400,
      );
    }
  };

  // Every event overlapping from..to (milliseconds), for the Calendar and for Today.
  // `wait: false` answers with what is already on hand and fetches Outlook and Google behind it;
  // `cals` limits which Outlook feeds are read (Today needs no Paper feed).
  // `withLedger` adds the ledger's bill and card payment days (only the Calendar page asks for them,
  // so Today's schedule and the home plan never see them).
  // `wide`: read Google over this wider span (the Calendar's whole window) and keep only from..to,
  // so every range the page asks for shares one cached Google answer.
  async function eventsBetween(
    access,
    from,
    to,
    {wait = true, cals, withLedger = false, wide} = {},
  ) {
    const store =
      access.mode === 'local'
        ? local
        : supabaseStore({authFetch, bearer, token: access.token, clock});
    const fromIso = new Date(from).toISOString(),
      toIso = new Date(to).toISOString();
    // How long each part took, for the Server-Timing header (names and milliseconds only).
    const timings = {};
    const timed = (name, promise) => {
      const start = performance.now();
      return Promise.resolve(promise).finally(() => {
        timings[name] = performance.now() - start;
      });
    };
    const [feed, own, settings, deadlines, fromGoogle, ledgerData] = await Promise.all([
      timed('outlook', outlook(from, to, {wait, cals, access})),
      timed('store', store.list(fromIso, toIso)).then(
        rows => ({ready: true, rows, events: rows.map(rowToEvent)}),
        error => ({
          ready: false,
          rows: [],
          events: [],
          message: error.calendarMessage || '일정 저장소에 연결하지 못했습니다.',
        }),
      ),
      store.settings().catch(() => null),
      loadDeadlines(),
      within(
        timed(
          'google',
          wide
            ? google
                .imported(access, wide.from, wide.to, {wait})
                .then(r => ({...r, events: r.events.filter(e => overlapsRange(e, from, to))}))
            : google.imported(access, from, to, {wait}),
        ),
        9000,
        {
          connected: true,
          events: [],
          error: '구글 캘린더 응답이 늦어 이번에는 빼고 보여 줍니다.',
        },
      ),
      // The ledger joins only when the page waits (its follow-up ask): the fast first answer
      // starts the read and says `refreshing`, so the page asks again (wait cap unchanged).
      withLedger && ledger
        ? wait
          ? within(timed('ledger', ledger.load(access)), 5000, null)
          : (ledger.load(access).catch(() => null), PENDING)
        : null,
    ]);
    const ledgerPending = ledgerData === PENDING;
    const config = settingsOrDefault(settings?.config);
    return {
      timings,
      store,
      feed,
      own,
      settings,
      config,
      deadlines,
      google: fromGoogle,
      refreshing: Boolean(
        feed.refreshing || fromGoogle.refreshing || (ledgerPending && ledger.available?.(access)),
      ),
      events: [
        ...feed.events,
        ...own.events,
        ...fromGoogle.events,
        ...anniversaryEvents({from, to}),
        ...deadlineEvents(deadlines, {from, to, settings: config.deadlines}),
        ...ledgerCalendarEvents(ledgerPending ? null : ledgerData, {
          from,
          to,
          today: new Date(clock()).toLocaleDateString('sv-SE', {timeZone: ZONE}),
        }),
      ],
    };
  }

  const handler = async (req, res, url) => {
    const p = url.pathname;
    const googleRoute = p === '/api/calendar/google' || p.startsWith('/api/calendar/google/');
    if (
      p !== '/api/calendar/events' &&
      p !== '/api/calendar/settings' &&
      !p.startsWith('/api/calendar/entries') &&
      !googleRoute
    )
      return false;
    try {
      // Google sends the owner back here without the site's cookies; this step only bounces the page.
      if (p === '/api/calendar/google/callback') {
        await google.handle(req, res, url, null, {});
        return true;
      }
      const authStart = performance.now();
      const access = await authorize(req, res).catch(() => null);
      if (!access) throw fail('로그인 후 일정을 볼 수 있습니다.', 401);
      const authMs = performance.now() - authStart;
      const settingsRoute = p === '/api/calendar/settings' || googleRoute;
      if (settingsRoute ? !canManageSiteSettings(access) : !canManageHomeSettings(access))
        throw fail('이 일정은 소유자만 볼 수 있습니다.', 403);
      const store =
        access.mode === 'local'
          ? local
          : supabaseStore({authFetch, bearer, token: access.token, clock});

      if (googleRoute) {
        const rowsFor = async () => {
          const now = clock(),
            from = now - 400 * DAY,
            to = now + 400 * DAY;
          return {
            rows: await store.list(new Date(from).toISOString(), new Date(to).toISOString()),
            from,
            to,
          };
        };
        await google.handle(req, res, url, access, {send, readBody: body, rowsFor});
        return true;
      }

      if (p === '/api/calendar/events') {
        if (req.method !== 'GET') throw fail('허용되지 않은 요청입니다.', 405);
        // Whole days, so the cached Google answer and the expanded feeds serve every load that day.
        const window = calendarWindow();
        const {from, to} = requestedRange(url.searchParams, window);
        // `?fast=1`: the page's first ask. It gets what is on hand now and asks again when `refreshing`.
        const wait = url.searchParams.get('fast') !== '1';
        const {
          feed,
          own,
          settings,
          config,
          deadlines,
          events,
          store: used,
          google: fromGoogle,
          refreshing,
          timings,
        } = await eventsBetween(access, from, to, {wait, withLedger: true, wide: window});
        res.setHeader?.('Server-Timing', serverTiming({auth: authMs, ...timings}));
        // Copy anything Google is missing, at most every ten minutes. Saving an event already updates
        // Google right away, so this check runs behind the answer instead of holding the page.
        if (own.ready && fromGoogle.connected) {
          const sync = google.reconcileSoon(access, own.rows, from, to);
          if (sync) inBackground(sync);
        }
        const {refreshing: _feedRefreshing, ...feedOut} = feed;
        send(res, 200, {
          ...feedOut,
          ...(refreshing ? {refreshing: true} : {}),
          events,
          google: {
            connected: fromGoogle.connected,
            ...(fromGoogle.error ? {error: fromGoogle.error} : {}),
          },
          deadlines: deadlines
            ? {generatedAt: deadlines.generatedAt, schedule: deadlines.schedule}
            : null,
          range: {from: kstDate(from), to: kstDate(Math.max(from, to - DAY))},
          store: own.ready ? {ready: true, tags: used.tags} : {ready: false, message: own.message},
          settings: {config, revision: settings?.revision ?? null},
        });
        return true;
      }

      if (p === '/api/calendar/settings') {
        if (req.method === 'GET') {
          const row = await store.settings();
          send(res, 200, {
            config: settingsOrDefault(row?.config),
            revision: row?.revision ?? null,
            defaults: DEFAULT_CALENDAR_SETTINGS,
            deadlineCatalog: deadlineCatalog(await loadDeadlines()),
          });
          return true;
        }
        if (req.method !== 'PUT') throw fail('허용되지 않은 요청입니다.', 405);
        const input = await readJson(req, 6000);
        const config = validateCalendarSettings(input.config);
        const expected = input.expectedRevision ?? null;
        if (expected !== null && !UUID.test(expected)) throw fail('설정 버전을 확인해 주세요.');
        const row = {
          id: 'site',
          config,
          revision: randomUUID(),
          updated_at: new Date(clock()).toISOString(),
        };
        const saved = await store.saveSettings(expected, row);
        if (!saved)
          throw fail('다른 창에서 캘린더 설정을 바꿨습니다. 새로고침 후 다시 저장해 주세요.', 409);
        send(res, 200, {config: saved.config, revision: saved.revision});
        return true;
      }

      // /api/calendar/entries (POST) and /api/calendar/entries/<uuid> (PATCH, DELETE)
      const id = p.slice('/api/calendar/entries'.length).replace(/^\//, '');
      if (!id) {
        if (req.method !== 'POST') throw fail('허용되지 않은 요청입니다.', 405);
        const fields = validateEntry(await readJson(req, 12000));
        const stamp = new Date(clock()).toISOString();
        const row = await store.create({
          id: randomUUID(),
          ...fields,
          revision: randomUUID(),
          created_at: stamp,
          updated_at: stamp,
        });
        send(res, 201, {
          event: rowToEvent(row),
          google: await within(google.afterWrite(access, row), 6000, 'later'),
        });
        return true;
      }
      if (!UUID.test(id)) throw fail('일정을 찾을 수 없습니다.', 404);
      if (req.method === 'PATCH') {
        const input = await readJson(req, 12000);
        if (!UUID.test(input.expectedRevision || '')) throw fail('일정 버전을 확인해 주세요.');
        const fields = validateEntry(input);
        const row = await store.update(id, input.expectedRevision, {
          ...fields,
          revision: randomUUID(),
          updated_at: new Date(clock()).toISOString(),
        });
        if (!row)
          throw (await store.exists(id))
            ? fail('다른 창에서 이 일정을 바꿨습니다. 새로고침 후 다시 수정해 주세요.', 409)
            : fail('일정을 찾을 수 없습니다.', 404);
        send(res, 200, {
          event: rowToEvent(row),
          google: await within(google.afterWrite(access, row), 6000, 'later'),
        });
        return true;
      }
      if (req.method === 'DELETE') {
        const row = await store.remove(id);
        if (!row) throw fail('일정을 찾을 수 없습니다.', 404);
        send(res, 200, {
          deleted: rowToEvent(row),
          google: await within(google.afterWrite(access, null, id), 6000, 'later'),
        });
        return true;
      }
      throw fail('허용되지 않은 요청입니다.', 405);
    } catch (error) {
      if (!error.calendarMessage) console.error('calendar route failed', error);
      send(res, error.status || 503, {
        error: error.calendarMessage || '일정을 처리하지 못했습니다.',
        ...(error.code ? {code: error.code} : {}),
      });
      return true;
    }
  };
  handler.eventsBetween = eventsBetween;
  return handler;
}
