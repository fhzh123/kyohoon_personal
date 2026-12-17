import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {canManageHomeSettings} from '../policy.mjs';
import {CONFERENCES} from '../deadlines/catalog.mjs';
import {KIND_NAMES} from '../calendar/deadlines.mjs';
import {upcomingBills} from '../ledger/links.mjs';
import {serverTiming} from '../calendar/routes.mjs';

const BILLS_PENDING = Symbol('bills pending');

// Today: the owner's page for one day. Its own data (supabase/today.sql) is
//  - config: the weekday routines (Mon to Fri), quick links and the conferences starred in Paper,
//  - tasks: to-dos for the day (kind 'morning', one day each) and to-dos with a due date,
//  - checks: which routine was ticked on which day.
// The schedule and the conference deadlines come from the Calendar and the weekly deadline file.

const ZONE = 'Asia/Seoul';
const DAY = 864e5;
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
export const DEADLINE_WINDOW_DAYS = 14;
export const DEFAULT_TODAY_CONFIG = {
  routines: {mon: [], tue: [], wed: [], thu: [], fri: []},
  links: [],
  stars: [],
};
const ID = /^[a-z0-9-]{1,40}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TASK_COLUMNS = 'id,kind,title,day,done,done_at,created_at';

const fail = (message, status = 400, code) =>
  Object.assign(new Error(message), {status, todayMessage: message, code});

/** The calendar date in Korea for an instant, as YYYY-MM-DD. */
export const kstDay = instant => new Date(instant).toLocaleDateString('sv-SE', {timeZone: ZONE});

/**
 * Whether a calendar event falls on `day` (YYYY-MM-DD, Korea), whose instants are `start`..`end`.
 * An all-day event's `end` is the day after its last day (iCalendar's DTEND), so it is exclusive.
 * The calendar feed hands back all-day events a day either side of the window, so this check
 * is what keeps yesterday's and tomorrow's all-day events off today.
 */
export function isOnDay(e, day, start, end) {
  if (e.allDay) return e.start <= day && day < e.end;
  return Date.parse(e.start) < end && Date.parse(e.end) > start;
}
/** mon..fri for a weekday, null on the weekend. */
export function weekdayKey(day) {
  const n = new Date(day + 'T00:00:00Z').getUTCDay();
  return n >= 1 && n <= 5 ? WEEKDAYS[n - 1] : null;
}
const validDate = value => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const cleanText = (value, max, label) => {
  if (typeof value !== 'string') throw fail(`${label}을 확인해 주세요.`);
  const out = value.trim().replace(/\s+/g, ' ');
  if (!out) throw fail(`${label}을 입력해 주세요.`);
  if (out.length > max) throw fail(`${label}은 ${max}자까지 쓸 수 있습니다.`);
  return out;
};
export function cleanUrl(value) {
  if (typeof value !== 'string' || !value.trim()) throw fail('링크 주소를 입력해 주세요.');
  let url;
  try {
    url = new URL(
      /^[a-z][a-z0-9+.-]*:/i.test(value.trim()) ? value.trim() : 'https://' + value.trim(),
    );
  } catch {
    throw fail('링크 주소를 확인해 주세요.');
  }
  if (!['https:', 'http:', 'notion:'].includes(url.protocol))
    throw fail('https 주소만 넣을 수 있습니다.');
  if (url.href.length > 2000) throw fail('링크 주소가 너무 깁니다.');
  return url.href;
}

/** Checks the whole config from the browser. Unknown conference ids are dropped. */
export function validateTodayConfig(value) {
  if (!value || typeof value !== 'object') throw fail('Today 설정을 확인해 주세요.');
  const routines = {};
  for (const key of WEEKDAYS) {
    const list = value.routines?.[key] ?? [];
    if (!Array.isArray(list) || list.length > 30)
      throw fail('요일별 할 일은 하루 30개까지 둘 수 있습니다.');
    const seen = new Set();
    routines[key] = list.map(item => {
      if (!item || !ID.test(item.id) || seen.has(item.id))
        throw fail('요일별 할 일을 확인해 주세요.');
      seen.add(item.id);
      return {id: item.id, title: cleanText(item.title, 120, '할 일')};
    });
  }
  const links = value.links ?? [];
  if (!Array.isArray(links) || links.length > 24) throw fail('링크는 24개까지 둘 수 있습니다.');
  const linkIds = new Set();
  const cleanLinks = links.map(item => {
    if (!item || !ID.test(item.id) || linkIds.has(item.id)) throw fail('링크를 확인해 주세요.');
    linkIds.add(item.id);
    return {id: item.id, title: cleanText(item.title, 60, '링크 이름'), url: cleanUrl(item.url)};
  });
  const stars = value.stars ?? [];
  if (!Array.isArray(stars) || stars.length > 100 || stars.some(s => typeof s !== 'string'))
    throw fail('별표한 학회를 확인해 주세요.');
  const known = CONFERENCES.map(c => c.id);
  return {routines, links: cleanLinks, stars: [...new Set(stars)].filter(id => known.includes(id))};
}
const configOrDefault = value => {
  try {
    return validateTodayConfig(value);
  } catch {
    return structuredClone(DEFAULT_TODAY_CONFIG);
  }
};

export function validateTask(input, {partial = false} = {}) {
  if (!input || typeof input !== 'object') throw fail('할 일 내용을 확인해 주세요.');
  const out = {};
  if (!partial || input.kind !== undefined) {
    if (!['morning', 'dated'].includes(input.kind)) throw fail('할 일 종류를 확인해 주세요.');
    out.kind = input.kind;
  }
  if (!partial || input.title !== undefined) out.title = cleanText(input.title, 300, '할 일');
  if (!partial || input.day !== undefined) {
    if (!validDate(input.day)) throw fail('날짜를 확인해 주세요.');
    out.day = input.day;
  }
  if (input.done !== undefined) {
    if (typeof input.done !== 'boolean') throw fail('완료 여부를 확인해 주세요.');
    out.done = input.done;
  }
  return out;
}

/** Deadlines of the starred conferences from now until `days` days later, soonest first. */
export function starredDeadlines(data, stars, now, days = DEADLINE_WINDOW_DAYS) {
  if (!data?.conferences || !stars?.length) return [];
  const until = now + days * DAY,
    out = [];
  for (const conf of data.conferences) {
    if (!stars.includes(conf.id)) continue;
    const org = data.organizers?.[conf.organizer];
    for (const edition of conf.editions || []) {
      for (const d of edition.deadlines || []) {
        const at = Date.parse(d.at);
        if (!(at > now && at <= until)) continue;
        out.push({
          conference: conf.id,
          name: conf.name,
          year: edition.year,
          kind: d.kind,
          kindName: KIND_NAMES[d.kind] || d.kind,
          label: d.label,
          at: d.at,
          ...(/^https?:\/\//i.test(edition.link || '') ? {link: edition.link} : {}),
          ...(org
            ? {
                organizer: {
                  name: org.name,
                  full: org.full,
                  ...(org.logo ? {logo: org.logo} : {}),
                  ...(org.tile ? {tile: org.tile} : {}),
                },
              }
            : {}),
        });
      }
    }
  }
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

// ---------------------------------------------------------------- storage
function supabaseStore({authFetch, bearer, token}) {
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
        throw fail('Today 저장소가 아직 준비되지 않았습니다.', 503, 'store_missing');
    }
    if (response.status === 409) throw fail('이미 저장된 내용입니다.', 409, 'conflict');
    if (!response.ok) throw fail('Today 저장소에 연결하지 못했습니다.', 503);
    return response;
  };
  const json = {'Content-Type': 'application/json', Prefer: 'return=representation'};
  return {
    async settings() {
      return (
        (
          await (await call('/rest/v1/today_settings?id=eq.site&select=config,revision')).json()
        )[0] || null
      );
    },
    async saveSettings(expected, row) {
      try {
        const r = await call(
          '/rest/v1/today_settings' + (expected ? `?id=eq.site&revision=eq.${expected}` : ''),
          {method: expected ? 'PATCH' : 'POST', headers: json, body: JSON.stringify(row)},
        );
        return (await r.json())[0] || null;
      } catch (error) {
        if (error.code === 'conflict') return null;
        throw error;
      }
    },
    async carryOver(today) {
      // Moves every unfinished to-do of an earlier day onto today. It moves the row rather than
      // copying it, so running it again (another tab, a reload) changes nothing.
      await call(`/rest/v1/today_tasks?kind=eq.morning&done=is.false&day=lt.${today}`, {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', Prefer: 'return=minimal'},
        body: JSON.stringify({day: today, updated_at: new Date().toISOString()}),
      });
    },
    async tasks(today) {
      // Today's to-dos; every unfinished dated to-do and those finished today.
      const morning = `and(kind.eq.morning,day.eq.${today})`;
      const dated = `and(kind.eq.dated,done.is.false),and(kind.eq.dated,done_at.gte.${encodeURIComponent(new Date(Date.parse(today + 'T00:00:00+09:00')).toISOString())})`;
      return (
        await call(
          `/rest/v1/today_tasks?select=${TASK_COLUMNS}&or=(${morning},${dated})&order=day.asc,created_at.asc&limit=500`,
        )
      ).json();
    },
    async createTask(row) {
      return (
        await (
          await call('/rest/v1/today_tasks', {
            method: 'POST',
            headers: json,
            body: JSON.stringify(row),
          })
        ).json()
      )[0];
    },
    async updateTask(id, fields) {
      return (
        (
          await (
            await call(`/rest/v1/today_tasks?id=eq.${id}`, {
              method: 'PATCH',
              headers: json,
              body: JSON.stringify(fields),
            })
          ).json()
        )[0] || null
      );
    },
    async removeTask(id) {
      return (
        (
          await (
            await call(`/rest/v1/today_tasks?id=eq.${id}`, {method: 'DELETE', headers: json})
          ).json()
        )[0] || null
      );
    },
    async checks(day) {
      return (
        await (await call(`/rest/v1/today_checks?day=eq.${day}&select=routine_id`)).json()
      ).map(r => r.routine_id);
    },
    async setCheck(day, routineId, checked) {
      if (checked) {
        await call('/rest/v1/today_checks?on_conflict=day,routine_id', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Prefer: 'resolution=ignore-duplicates,return=minimal',
          },
          body: JSON.stringify({day, routine_id: routineId}),
        });
      } else {
        await call(
          `/rest/v1/today_checks?day=eq.${day}&routine_id=eq.${encodeURIComponent(routineId)}`,
          {method: 'DELETE'},
        );
      }
    },
  };
}

function localStore(file) {
  let writes = Promise.resolve();
  const empty = () => ({settings: null, tasks: [], checks: []});
  const read = async () => {
    try {
      return {...empty(), ...JSON.parse(await readFile(file, 'utf8'))};
    } catch (e) {
      if (e.code === 'ENOENT') return empty();
      throw e;
    }
  };
  const write = async state => {
    await mkdir(path.dirname(file), {recursive: true});
    await writeFile(file + '.tmp', JSON.stringify(state, null, 1), {mode: 0o600});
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
    async settings() {
      return (await read()).settings;
    },
    saveSettings: (expected, row) =>
      change(state => {
        if ((state.settings?.revision ?? null) !== expected) return null;
        state.settings = row;
        return row;
      }),
    carryOver: today =>
      change(state => {
        for (const t of state.tasks)
          if (t.kind === 'morning' && !t.done && t.day < today) t.day = today;
      }),
    async tasks(today) {
      const start = Date.parse(today + 'T00:00:00+09:00');
      return (await read()).tasks
        .filter(t =>
          t.kind === 'morning'
            ? t.day === today
            : !t.done || (t.done_at && Date.parse(t.done_at) >= start),
        )
        .sort((a, b) => a.day.localeCompare(b.day) || a.created_at.localeCompare(b.created_at));
    },
    createTask: row =>
      change(state => {
        state.tasks.push(row);
        return row;
      }),
    updateTask: (id, fields) =>
      change(state => {
        const t = state.tasks.find(x => x.id === id);
        if (!t) return null;
        Object.assign(t, fields);
        return t;
      }),
    removeTask: id =>
      change(state => {
        const i = state.tasks.findIndex(t => t.id === id);
        return i < 0 ? null : state.tasks.splice(i, 1)[0];
      }),
    async checks(day) {
      return (await read()).checks.filter(c => c.day === day).map(c => c.routine_id);
    },
    setCheck: (day, routineId, checked) =>
      change(state => {
        state.checks = state.checks.filter(c => !(c.day === day && c.routine_id === routineId));
        if (checked)
          state.checks.push({day, routine_id: routineId, checked_at: new Date().toISOString()});
      }),
  };
}

export const taskToJson = row => ({
  id: row.id,
  kind: row.kind,
  title: row.title,
  day: row.day,
  done: row.done === true,
  ...(row.done_at ? {doneAt: row.done_at} : {}),
});

// ---------------------------------------------------------------- routes
export function todayRoutes({
  authorize,
  send,
  body,
  authFetch,
  bearer,
  clock = () => Date.now(),
  rootDir = '.',
  calendar,
  readDeadlines,
  ledger = null,
}) {
  const local = localStore(path.join(rootDir, 'private/today/state.json'));
  let deadlineData;
  readDeadlines ??= async () =>
    (deadlineData ??= JSON.parse(
      await readFile(path.join(rootDir, 'server/deadlines/deadlines.json'), 'utf8'),
    ));
  const loadDeadlines = () => readDeadlines().catch(() => null);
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
  // Reads the config, applies `edit` and saves it, retrying once when another window saved first.
  async function editConfig(store, edit) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const row = await store.settings();
      const config = validateTodayConfig(edit(configOrDefault(row?.config)));
      const saved = await store.saveSettings(row?.revision ?? null, {
        id: 'site',
        config,
        revision: randomUUID(),
        updated_at: new Date(clock()).toISOString(),
      });
      if (saved) return saved;
    }
    throw fail('다른 창에서 Today 설정을 바꿨습니다. 새로고침 후 다시 해 주세요.', 409);
  }

  return async (req, res, url) => {
    const p = url.pathname;
    if (p !== '/api/today' && !p.startsWith('/api/today/')) return false;
    try {
      const authStart = performance.now();
      const access = await authorize(req, res).catch(() => null);
      if (!access) throw fail('로그인 후 볼 수 있습니다.', 401);
      if (!canManageHomeSettings(access)) throw fail('Today는 소유자만 볼 수 있습니다.', 403);
      const timings = {auth: performance.now() - authStart};
      const timed = (name, promise) => {
        const start = performance.now();
        return Promise.resolve(promise).finally(() => {
          timings[name] = performance.now() - start;
        });
      };
      const store =
        access.mode === 'local' ? local : supabaseStore({authFetch, bearer, token: access.token});
      const now = clock(),
        today = kstDay(now);

      if (p === '/api/today') {
        if (req.method !== 'GET') throw fail('허용되지 않은 요청입니다.', 405);
        const start = Date.parse(today + 'T00:00:00+09:00'),
          end = start + DAY;
        const fast = url.searchParams.get('fast') === '1';
        const [mine, schedule, deadlines, ledgerData] = await Promise.all([
          // Unfinished to-dos of earlier days come along to today before the lists are read.
          timed(
            'store',
            store
              .carryOver(today)
              .then(() => Promise.all([store.settings(), store.tasks(today), store.checks(today)])),
          ).then(
            ([settings, tasks, checks]) => ({ready: true, settings, tasks, checks}),
            error => ({
              ready: false,
              message: error.todayMessage || 'Today 저장소에 연결하지 못했습니다.',
              code: error.code,
            }),
          ),
          // Only the Outlook feeds Today shows. `?fast=1` (the page's first ask) does not wait for
          // Outlook or Google: it shows what the server already has and the page asks again.
          calendar
            ? timed(
                'schedule',
                calendar.eventsBetween(access, start, end, {
                  wait: !fast,
                  cals: ['work', 'personal'],
                }),
              ).catch(() => null)
            : null,
          loadDeadlines(),
          // Bills due today and tomorrow from the ledger; left out quietly when it cannot be read.
          // The fast first answer does not wait for it: it starts the read and says `billsPending`,
          // and the page's follow-up ask (which waits, up to 4 seconds) brings the bills.
          !ledger
            ? null
            : fast
              ? (ledger.load(access).catch(() => null), BILLS_PENDING)
              : Promise.race([
                  timed('ledger', ledger.load(access)),
                  new Promise(resolve => setTimeout(resolve, 4000, null).unref?.()),
                ]).catch(() => null),
        ]);
        res.setHeader?.('Server-Timing', serverTiming(timings));
        const config = configOrDefault(mine.settings?.config);
        const events = (schedule?.events || []).filter(
          e => (e.cal === 'work' || e.cal === 'personal') && isOnDay(e, today, start, end),
        );
        send(res, 200, {
          today,
          weekday: weekdayKey(today),
          now,
          store: mine.ready
            ? {ready: true}
            : {ready: false, message: mine.message, ...(mine.code ? {code: mine.code} : {})},
          config,
          revision: mine.settings?.revision ?? null,
          checks: mine.ready ? mine.checks : [],
          tasks: mine.ready ? mine.tasks.map(taskToJson) : [],
          schedule: schedule
            ? {
                connected: schedule.feed.connected,
                errors: schedule.feed.errors,
                fetchedAt: schedule.feed.fetchedAt,
                colors: schedule.config.colors,
                personalTags: schedule.config.personalTags,
                events,
                ...(schedule.refreshing ? {refreshing: true} : {}),
              }
            : {connected: false, errors: [], events: [], unavailable: true},
          deadlines: {
            windowDays: DEADLINE_WINDOW_DAYS,
            items: starredDeadlines(deadlines, config.stars, now),
          },
          bills: ledgerData === BILLS_PENDING ? null : upcomingBills(ledgerData, today),
          ...(ledgerData === BILLS_PENDING && ledger.available?.(access)
            ? {billsPending: true}
            : {}),
        });
        return true;
      }

      if (p === '/api/today/schedule') {
        if (req.method !== 'GET') throw fail('허용되지 않은 요청입니다.', 405);
        const day = url.searchParams.get('day') || today;
        if (!validDate(day)) throw fail('날짜를 확인해 주세요.', 400);
        const start = Date.parse(day + 'T00:00:00+09:00'),
          end = start + DAY;
        const schedule = calendar
          ? await calendar
              .eventsBetween(access, start, end, {
                wait: true,
                cals: ['work', 'personal'],
              })
              .catch(() => null)
          : null;
        const events = (schedule?.events || []).filter(
          e => (e.cal === 'work' || e.cal === 'personal') && isOnDay(e, day, start, end),
        );
        send(res, 200, {
          day,
          schedule: schedule
            ? {
                connected: schedule.feed.connected,
                errors: schedule.feed.errors,
                fetchedAt: schedule.feed.fetchedAt,
                colors: schedule.config.colors,
                personalTags: schedule.config.personalTags,
                events,
              }
            : {connected: false, errors: [], events: [], unavailable: true},
        });
        return true;
      }

      if (p === '/api/today/config') {
        if (req.method !== 'PUT') throw fail('허용되지 않은 요청입니다.', 405);
        const input = await readJson(req, 40000);
        const incoming = validateTodayConfig(input.config);
        // Stars are changed from Paper; this form never overwrites them.
        const saved = await editConfig(store, current => ({...incoming, stars: current.stars}));
        send(res, 200, {config: saved.config, revision: saved.revision});
        return true;
      }

      if (p === '/api/today/stars') {
        if (req.method === 'GET') {
          const row = await store.settings();
          send(res, 200, {stars: configOrDefault(row?.config).stars});
          return true;
        }
        if (req.method !== 'PUT') throw fail('허용되지 않은 요청입니다.', 405);
        const input = await readJson(req, 1000);
        if (!CONFERENCES.some(c => c.id === input.conference) || typeof input.starred !== 'boolean')
          throw fail('학회를 확인해 주세요.');
        const saved = await editConfig(store, current => ({
          ...current,
          stars: input.starred
            ? [...current.stars, input.conference]
            : current.stars.filter(s => s !== input.conference),
        }));
        send(res, 200, {stars: saved.config.stars});
        return true;
      }

      if (p === '/api/today/checks') {
        if (req.method !== 'POST') throw fail('허용되지 않은 요청입니다.', 405);
        const input = await readJson(req, 1000);
        if (input.day !== today)
          throw fail('오늘 날짜의 할 일만 체크할 수 있습니다. 새로고침해 주세요.', 409);
        if (!ID.test(input.routineId || '') || typeof input.checked !== 'boolean')
          throw fail('할 일을 확인해 주세요.');
        await store.setCheck(today, input.routineId, input.checked);
        send(res, 200, {checks: await store.checks(today)});
        return true;
      }

      const id = p.slice('/api/today/tasks'.length).replace(/^\//, '');
      if (!p.startsWith('/api/today/tasks')) throw fail('찾을 수 없습니다.', 404);
      if (!id) {
        if (req.method !== 'POST') throw fail('허용되지 않은 요청입니다.', 405);
        const fields = validateTask(await readJson(req, 4000));
        const stamp = new Date(now).toISOString();
        const row = await store.createTask({
          id: randomUUID(),
          ...fields,
          done: false,
          done_at: null,
          created_at: stamp,
          updated_at: stamp,
        });
        send(res, 201, {task: taskToJson(row)});
        return true;
      }
      if (!UUID.test(id)) throw fail('할 일을 찾을 수 없습니다.', 404);
      if (req.method === 'PATCH') {
        const fields = validateTask(await readJson(req, 4000), {partial: true});
        delete fields.kind;
        if (fields.done !== undefined)
          fields.done_at = fields.done ? new Date(now).toISOString() : null;
        const row = await store.updateTask(id, {
          ...fields,
          updated_at: new Date(now).toISOString(),
        });
        if (!row) throw fail('할 일을 찾을 수 없습니다.', 404);
        send(res, 200, {task: taskToJson(row)});
        return true;
      }
      if (req.method === 'DELETE') {
        const row = await store.removeTask(id);
        if (!row) throw fail('할 일을 찾을 수 없습니다.', 404);
        send(res, 200, {deleted: id});
        return true;
      }
      throw fail('허용되지 않은 요청입니다.', 405);
    } catch (error) {
      if (!error.todayMessage) console.error('today route failed', error);
      send(res, error.status || 503, {
        error: error.todayMessage || 'Today 요청을 처리하지 못했습니다.',
        ...(error.code ? {code: error.code} : {}),
      });
      return true;
    }
  };
}
