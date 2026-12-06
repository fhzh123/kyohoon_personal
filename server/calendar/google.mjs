import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import path from 'node:path';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {encryptKey, decryptKey} from '../paper/core.mjs';
import {inBackground} from '../background.mjs';

// Google Calendar, both ways, with plain HTTP calls and no model in between.
//
// Out: the Personal and Paper events written on this site are copied into one calendar the site
// creates in the owner's Google account ("kyohoon.app"). Apps that read that Google account, such as
// Timeblocks, see them there. The site is the source: a change made in Google to one of these copies
// is replaced the next time the site syncs.
// In: events from the Google calendars the owner picks are shown read-only in Personal.
//
// Loop guard: every copy carries a private `kh` property, the site's own calendar is never offered as
// a calendar to read, and anything carrying `kh` is skipped when reading. So nothing the site wrote
// comes back as a second event.
//
// Sign-in is Google OAuth for one account (Google Cloud "Personal" mode, so no app review and no
// 7-day token expiry). The refresh token is encrypted with PAPER_ENCRYPTION_KEY before it is stored.

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.app.created', // make the site's calendar and manage only its events
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly', // list calendars to pick from
  'https://www.googleapis.com/auth/calendar.events.readonly', // read events of the picked calendars
];
export const GOOGLE_CALENDAR_NAME = 'kyohoon.app';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/calendar/v3';
const ZONE = 'Asia/Seoul';
const STATE_COOKIE = 'kh_gstate';
const CALLBACK = '/api/calendar/google/callback';
const IMPORT_CACHE_MS = 5 * 60e3;
const IMPORT_STALE_MS = 12 * 3600e3; // an older answer is still shown while a new one is read
const RECONCILE_EVERY_MS = 10 * 60e3;
const MAX_IMPORTS = 10;
const DEFAULT_PUSH = {personal: true, paper: false}; // Paper stays on the site unless switched on in Settings

const fail = (message, status = 400, code) =>
  Object.assign(new Error(message), {status, calendarMessage: message, code});
const instantToDate = value => new Date(value).toLocaleDateString('sv-SE', {timeZone: ZONE});
const hash = value => createHash('sha256').update(value).digest('hex');

export const googleConfigured = environment =>
  Boolean(environment.GOOGLE_CLIENT_ID && environment.GOOGLE_CLIENT_SECRET);
const encryptionReady = environment =>
  Buffer.from(environment.PAPER_ENCRYPTION_KEY || '', 'base64').length === 32;

// ---------------------------------------------------------------- mapping
/** The Google copy of one stored row. `khSig` lets a later sync see whether the copy is current. */
export function toGoogleEvent(row) {
  const allDay = row.all_day === true;
  const when = value =>
    allDay
      ? {date: instantToDate(value)}
      : {dateTime: new Date(value).toISOString(), timeZone: ZONE};
  const body = {
    summary: row.title,
    ...(row.place ? {location: row.place} : {}),
    ...(row.note ? {description: row.note} : {}),
    start: when(row.starts_at),
    end: when(row.ends_at),
  };
  const sig = hash(JSON.stringify(body)).slice(0, 16);
  return {
    ...body,
    status: 'confirmed',
    extendedProperties: {private: {kh: '1', khId: row.id, khSig: sig}},
  };
}
const pushed = (row, push) => (push || DEFAULT_PUSH)[row.cal] === true;

/** What to change in Google so its copies match the rows. Pure, so it is easy to test. */
export function planSync(rows, items, push = DEFAULT_PUSH) {
  const want = new Map(rows.filter(r => pushed(r, push)).map(r => [r.id, r]));
  const seen = new Set(),
    plan = {insert: [], update: [], remove: []};
  for (const item of items) {
    const p = item.extendedProperties?.private;
    if (p?.kh !== '1' || item.status === 'cancelled') continue;
    const row = want.get(p.khId);
    if (!row || seen.has(p.khId)) {
      plan.remove.push(item.id);
      continue;
    }
    seen.add(p.khId);
    if (p.khSig !== toGoogleEvent(row).extendedProperties.private.khSig)
      plan.update.push([item.id, row]);
  }
  for (const [id, row] of want) if (!seen.has(id)) plan.insert.push(row);
  return plan;
}

const stripHtml = value =>
  String(value || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();

/** Events read from a Google calendar, in the shape the Calendar page draws (read-only, in Personal). */
export function importedEvents(items, calendarId) {
  const key = hash(calendarId).slice(0, 8),
    out = [];
  for (const item of items) {
    if (item.status === 'cancelled' || item.extendedProperties?.private?.kh) continue;
    if (item.attendees?.some(a => a.self && a.responseStatus === 'declined')) continue;
    const allDay = Boolean(item.start?.date);
    const start = allDay ? item.start.date : item.start?.dateTime,
      end = allDay ? item.end?.date : item.end?.dateTime;
    if (!start || !end) continue;
    const s = allDay ? start : new Date(start).toISOString(),
      e = allDay ? end : new Date(end).toISOString();
    if (!allDay && (Number.isNaN(Date.parse(s)) || Number.isNaN(Date.parse(e)))) continue;
    const note = stripHtml(item.description).slice(0, 4000);
    out.push({
      id: `google:${key}:${item.id}`,
      uid: item.id,
      cal: 'personal',
      tag: 't1',
      origin: 'google',
      editable: false,
      title:
        String(item.summary || '')
          .trim()
          .slice(0, 200) || '(제목 없음)',
      allDay,
      start: s,
      end: e,
      ...(item.location ? {place: String(item.location).slice(0, 200)} : {}),
      ...(note ? {note} : {}),
    });
  }
  return out;
}

// ---------------------------------------------------------------- the stored connection
// One row: the encrypted refresh token, the Google account, the site's calendar id, what to send
// and which calendars to read, and how the last sync went (supabase/calendar-google.sql).
function supabaseConnection({authFetch, bearer, token}) {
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
        throw fail('구글 캘린더 연동 저장소가 아직 준비되지 않았습니다.', 503, 'store_missing');
    }
    if (!response.ok) throw fail('구글 캘린더 연동 정보를 읽지 못했습니다.', 503);
    return response;
  };
  const json = {'Content-Type': 'application/json', Prefer: 'return=representation'};
  return {
    async get() {
      return (await (await call('/rest/v1/calendar_google?id=eq.site&select=*')).json())[0] || null;
    },
    async put(row) {
      return (
        (
          await (
            await call('/rest/v1/calendar_google', {
              method: 'POST',
              headers: {...json, Prefer: 'return=representation,resolution=merge-duplicates'},
              body: JSON.stringify({id: 'site', ...row}),
            })
          ).json()
        )[0] || null
      );
    },
    async patch(fields) {
      return (
        (
          await (
            await call('/rest/v1/calendar_google?id=eq.site', {
              method: 'PATCH',
              headers: json,
              body: JSON.stringify(fields),
            })
          ).json()
        )[0] || null
      );
    },
    async remove() {
      await call('/rest/v1/calendar_google?id=eq.site', {method: 'DELETE'});
    },
  };
}
function localConnection(file) {
  const read = async () => {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  };
  const write = async row => {
    await mkdir(path.dirname(file), {recursive: true});
    await writeFile(file + '.tmp', JSON.stringify(row), {mode: 0o600});
    await rename(file + '.tmp', file);
    return row;
  };
  return {
    get: read,
    put: async row => write({id: 'site', ...row}),
    async patch(fields) {
      const row = await read();
      return row ? write({...row, ...fields}) : null;
    },
    remove: () => rm(file, {force: true}),
  };
}

// ---------------------------------------------------------------- Google calls
export function createGoogleSync({
  environment = {},
  fetcher = fetch,
  clock = () => Date.now(),
  authFetch,
  bearer,
  rootDir = '.',
}) {
  const configured = googleConfigured(environment);
  const local = localConnection(path.join(rootDir, 'private/calendar/google.json'));
  const connections = access =>
    access.mode === 'local' ? local : supabaseConnection({authFetch, bearer, token: access.token});
  const owner = access => access.userId || 'owner';
  const tokens = new Map(),
    importCache = new Map(),
    importing = new Map();
  let lastReconcile = -Infinity,
    running = null;

  async function timed(url, options = {}, ms = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      return await fetcher(url, {...options, signal: controller.signal});
    } finally {
      clearTimeout(timer);
    }
  }
  async function tokenCall(params) {
    const response = await timed(TOKEN_URL, {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({
        client_id: environment.GOOGLE_CLIENT_ID,
        client_secret: environment.GOOGLE_CLIENT_SECRET,
        ...params,
      }).toString(),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (data.error === 'invalid_grant')
        throw fail('구글 연결이 끊겼습니다. 설정에서 다시 연결해 주세요.', 401, 'google_revoked');
      throw fail('구글 로그인 서버에 연결하지 못했습니다.', 502);
    }
    return data;
  }
  const tokenCalls = new Map(); // one refresh at a time per account
  async function accessToken(refresh) {
    const key = hash(refresh),
      hit = tokens.get(key);
    if (hit && hit.until > clock()) return hit.token;
    if (!tokenCalls.has(key)) {
      const pending = tokenCall({grant_type: 'refresh_token', refresh_token: refresh}).then(
        data => {
          tokens.set(key, {
            token: data.access_token,
            until: clock() + Math.max(60, (Number(data.expires_in) || 3600) - 120) * 1000,
          });
          return data.access_token;
        },
      );
      tokenCalls.set(key, pending);
      pending.finally(() => tokenCalls.delete(key)).catch(() => {});
    }
    return tokenCalls.get(key);
  }
  async function api(token, method, p, {query, body} = {}) {
    const url = new URL(API + p);
    for (const [k, v] of Object.entries(query || {}))
      if (v != null) url.searchParams.set(k, String(v));
    const response = await timed(url.href, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(body ? {'Content-Type': 'application/json'} : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 204) return null;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = fail(
        response.status === 401
          ? '구글 연결이 끊겼습니다. 설정에서 다시 연결해 주세요.'
          : response.status === 429 ||
              (response.status === 403 && /rate|quota/i.test(JSON.stringify(data)))
            ? '구글 캘린더 요청 한도에 걸렸습니다. 잠시 뒤 다시 맞춥니다.'
            : '구글 캘린더에 연결하지 못했습니다.',
        response.status === 404 ? 404 : 502,
        response.status === 404
          ? 'not_found'
          : response.status === 401
            ? 'google_revoked'
            : 'google',
      );
      throw error;
    }
    return data;
  }
  async function listAll(token, calendarId, query) {
    const items = [];
    let pageToken;
    for (let page = 0; page < 8; page++) {
      const data = await api(token, 'GET', `/calendars/${encodeURIComponent(calendarId)}/events`, {
        query: {maxResults: 2500, ...query, pageToken},
      });
      items.push(...(data.items || []));
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    return items;
  }
  const windowQuery = (from, to) => ({
    timeMin: new Date(from).toISOString(),
    timeMax: new Date(to).toISOString(),
  });

  /** The stored connection with its refresh token opened, or null when Google is not connected. */
  async function connection(access) {
    if (!configured) return null;
    let row;
    try {
      row = await connections(access).get();
    } catch (error) {
      if (error.code === 'store_missing') return null;
      throw error;
    }
    if (!row?.token || !row.calendar_id) return null;
    let refresh;
    try {
      refresh = decryptKey(row.token, owner(access), 'google-calendar', environment);
    } catch {
      return {row, broken: '저장된 구글 연결을 열지 못했습니다. 다시 연결해 주세요.'};
    }
    return {
      row,
      refresh,
      push: {...DEFAULT_PUSH, ...row.config?.push},
      imports: Array.isArray(row.config?.imports) ? row.config.imports : [],
    };
  }

  async function apply(token, calendarId, plan) {
    const jobs = [
      ...plan.insert.map(
        row => () =>
          api(token, 'POST', `/calendars/${encodeURIComponent(calendarId)}/events`, {
            body: toGoogleEvent(row),
          }),
      ),
      ...plan.update.map(
        ([id, row]) =>
          () =>
            api(
              token,
              'PUT',
              `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`,
              {body: toGoogleEvent(row)},
            ),
      ),
      ...plan.remove.map(
        id => () =>
          api(
            token,
            'DELETE',
            `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`,
          ).catch(e => {
            if (e.code !== 'not_found') throw e;
          }),
      ),
    ];
    let failed = 0,
      firstError = null;
    // A few at a time keeps well under Google's per-user rate limit.
    for (let i = 0; i < jobs.length; i += 4) {
      const results = await Promise.allSettled(jobs.slice(i, i + 4).map(job => job()));
      for (const r of results)
        if (r.status === 'rejected') {
          failed++;
          firstError ??= r.reason;
        }
      if (firstError?.code === 'google_revoked') break;
    }
    return {changed: jobs.length - failed, failed, error: firstError};
  }
  async function record(access, status) {
    await connections(access)
      .patch({status, updated_at: new Date(clock()).toISOString()})
      .catch(() => {});
  }

  /** Makes the site's Google calendar match the rows (all rows overlapping from..to). */
  async function reconcile(access, rows, from, to, conn) {
    conn ??= await connection(access);
    if (!conn || conn.broken) return {connected: Boolean(conn), ok: false, message: conn?.broken};
    const at = new Date(clock()).toISOString();
    try {
      const token = await accessToken(conn.refresh);
      const items = await listAll(token, conn.row.calendar_id, {
        ...windowQuery(from, to),
        privateExtendedProperty: 'kh=1',
        showDeleted: false,
      });
      const plan = planSync(rows, items, conn.push);
      const result = await apply(token, conn.row.calendar_id, plan);
      lastReconcile = clock();
      const status = result.failed
        ? {
            at,
            ok: false,
            message: result.error?.calendarMessage || '일부 일정을 구글에 보내지 못했습니다.',
          }
        : {at, ok: true, changed: result.changed};
      await record(access, status);
      return {connected: true, ...status};
    } catch (error) {
      if (error.code === 'not_found')
        error = fail(
          `구글에서 ${GOOGLE_CALENDAR_NAME} 캘린더를 찾지 못했습니다. 다시 연결하면 새로 만듭니다.`,
          404,
        );
      const status = {
        at,
        ok: false,
        message: error.calendarMessage || '구글 캘린더와 맞추지 못했습니다.',
      };
      if (!error.calendarMessage) console.error('google calendar sync failed', error);
      await record(access, status);
      return {connected: true, ...status};
    }
  }
  /** Runs a sync when the last one on this server is older than ten minutes; never more than one at a time. */
  function reconcileSoon(access, rows, from, to) {
    if (!configured || running || clock() - lastReconcile < RECONCILE_EVERY_MS) return running;
    lastReconcile = clock(); // a failed run waits its turn too, so a broken connection is not retried on every load
    running = reconcile(access, rows, from, to)
      .catch(() => null)
      .finally(() => {
        running = null;
      });
    return running;
  }

  /** After one event was saved or deleted on the site: update its Google copy right away. */
  async function afterWrite(access, row, removedId) {
    const conn = await connection(access).catch(() => null);
    if (!conn || conn.broken) return conn ? 'failed' : 'off';
    try {
      const token = await accessToken(conn.refresh);
      const id = row?.id || removedId;
      const items = await listAll(token, conn.row.calendar_id, {
        privateExtendedProperty: `khId=${id}`,
        showDeleted: false,
      });
      const result = await apply(
        token,
        conn.row.calendar_id,
        planSync(row ? [row] : [], items, conn.push),
      );
      return result.failed ? 'failed' : 'ok';
    } catch (error) {
      if (!error.calendarMessage) console.error('google calendar write failed', error);
      return 'failed';
    }
  }

  /**
   * Events of the picked Google calendars overlapping from..to, cached for five minutes. Without
   * `wait`, an older answer (or none) is used right away and a new one is read in the background;
   * the result then says `refreshing`.
   */
  async function imported(access, from, to, {wait = true} = {}) {
    const conn = await connection(access).catch(error => ({
      broken: error.calendarMessage || '구글 연동 정보를 읽지 못했습니다.',
    }));
    if (!conn) return {connected: false, events: []};
    if (conn.broken) return {connected: true, events: [], error: conn.broken};
    const ids = conn.imports.filter(id => id !== conn.row.calendar_id);
    if (!ids.length) return {connected: true, events: []};
    // Whole days, so one cached answer serves every load that day.
    const day = 864e5,
      f = Math.floor(from / day) * day,
      t = Math.ceil(to / day) * day;
    const read = (key, id) => {
      if (!importing.has(key)) {
        const promise = (async () => {
          const token = await accessToken(conn.refresh);
          const items = await listAll(token, id, {
            ...windowQuery(f, t),
            singleEvents: true,
            showDeleted: false,
          });
          const entry = {at: clock(), events: importedEvents(items, id)};
          importCache.set(key, entry);
          if (importCache.size > 50) importCache.delete(importCache.keys().next().value);
          return entry;
        })();
        importing.set(key, promise);
        promise.finally(() => importing.delete(key)).catch(() => {});
      }
      return importing.get(key);
    };
    const results = await Promise.all(
      ids.map(async id => {
        const key = `${hash(conn.refresh).slice(0, 12)}|${id}|${f}|${t}`,
          hit = importCache.get(key);
        if (hit && clock() - hit.at < IMPORT_CACHE_MS) return {events: hit.events, at: hit.at};
        if (!wait) {
          inBackground(read(key, id));
          return hit && clock() - hit.at < IMPORT_STALE_MS
            ? {events: hit.events, at: hit.at, refreshing: true}
            : {events: [], at: null, refreshing: true};
        }
        try {
          return await read(key, id);
        } catch (error) {
          return {
            events: hit?.events || [],
            at: hit?.at ?? null,
            error: error.calendarMessage || '구글 캘린더를 읽지 못했습니다.',
          };
        }
      }),
    );
    const error = results.find(r => r.error)?.error;
    const events = results
      .flatMap(r => r.events)
      .filter(
        e =>
          Date.parse(e.allDay ? e.end + 'T00:00:00+09:00' : e.end) > from &&
          Date.parse(e.allDay ? e.start + 'T00:00:00+09:00' : e.start) < to,
      );
    return {
      connected: true,
      events,
      ...(error ? {error} : {}),
      ...(results.some(r => r.refreshing) ? {refreshing: true} : {}),
    };
  }

  // ---------------------------------------------------------------- settings routes
  const redirectUri = req =>
    environment.GOOGLE_REDIRECT_URI ||
    `${environment.VERCEL || req.socket?.encrypted ? 'https' : 'http'}://${req.headers.host}${CALLBACK}`;
  const secure = environment.VERCEL || environment.NODE_ENV === 'production' ? '; Secure' : '';
  const stateCookie = (value, age) =>
    `${STATE_COOKIE}=${value}; Path=/api/calendar/google; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
  const cookie = (req, name) =>
    String(req.headers.cookie || '')
      .split(';')
      .map(x => x.trim().split(/=(.*)/s))
      .find(([k]) => k === name)?.[1] || '';
  // `same-origin`, not `no-referrer`: with no-referrer the browser sends `Origin: null` on the form post and the
  // site's same-origin check refuses it. The code is taken out of the address before the post, so nothing leaks.
  const page = (res, status, html, extra = {}) => {
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      ...extra,
    });
    res.end(html);
  };
  const back = (res, result, extra = {}) => {
    res.writeHead(303, {
      Location: `/settings?google=${result}#calendar`,
      'Cache-Control': 'no-store',
      ...extra,
    });
    res.end('');
  };
  const htmlEscape = value =>
    String(value).replace(
      /[&<>"']/g,
      c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
    );

  async function calendarsOf(conn) {
    const token = await accessToken(conn.refresh);
    const data = await api(token, 'GET', '/users/me/calendarList', {
      query: {maxResults: 250, minAccessRole: 'reader'},
    });
    return (data.items || [])
      .filter(c => c.id !== conn.row.calendar_id)
      .map(c => ({
        id: c.id,
        name: c.summaryOverride || c.summary || c.id,
        primary: c.primary === true,
        color: /^#[0-9a-f]{6}$/i.test(c.backgroundColor || '') ? c.backgroundColor : null,
      }));
  }
  async function state(access) {
    const base = {
      configured,
      encryptionReady: encryptionReady(environment),
      calendarName: GOOGLE_CALENDAR_NAME,
    };
    if (!configured) return {...base, connected: false};
    let conn;
    try {
      conn = await connection(access);
    } catch (error) {
      return {...base, connected: false, message: error.calendarMessage};
    }
    if (!conn) {
      const ready = await connections(access)
        .get()
        .then(
          () => true,
          error => error.code !== 'store_missing',
        );
      return {
        ...base,
        connected: false,
        ...(ready
          ? {}
          : {message: 'Supabase에서 supabase/calendar-google.sql을 먼저 실행해 주세요.'}),
      };
    }
    const out = {
      ...base,
      connected: true,
      account: conn.row.account || '',
      push: conn.push || DEFAULT_PUSH,
      imports: conn.imports || [],
      status: conn.row.status || null,
    };
    if (conn.broken) return {...out, message: conn.broken};
    try {
      out.calendars = await calendarsOf(conn);
    } catch (error) {
      out.message = error.calendarMessage || '구글 캘린더 목록을 읽지 못했습니다.';
    }
    return out;
  }
  function cleanConfig(input, current) {
    const push = input?.push;
    if (!push || typeof push.personal !== 'boolean' || typeof push.paper !== 'boolean')
      throw fail('구글로 보낼 캘린더를 확인해 주세요.');
    const imports = input.imports;
    if (
      !Array.isArray(imports) ||
      imports.length > MAX_IMPORTS ||
      imports.some(id => typeof id !== 'string' || !id || id.length > 300)
    )
      throw fail('읽어 올 구글 캘린더를 확인해 주세요.');
    if (imports.includes(current.calendar_id))
      throw fail(
        `${GOOGLE_CALENDAR_NAME} 캘린더는 이 사이트가 쓰는 곳이라 다시 읽어 오지 않습니다.`,
      );
    return {push: {personal: push.personal, paper: push.paper}, imports: [...new Set(imports)]};
  }

  /**
   * /api/calendar/google (GET state, PUT settings), /sync (POST), /disconnect (POST),
   * /connect (GET, starts sign-in), /callback (GET, Google sends the owner back), /finish (POST).
   * `access` is null only for /callback, which carries no session: the site's cookies are
   * SameSite=Strict and the request comes from Google, so the page bounces once through this site.
   */
  async function handle(req, res, url, access, {send, readBody, rowsFor}) {
    const p = url.pathname.slice('/api/calendar/google'.length) || '/';
    if (p === '/callback') {
      if (req.method !== 'GET') throw fail('허용되지 않은 요청입니다.', 405);
      const code = url.searchParams.get('code') || '',
        st = url.searchParams.get('state') || '';
      if (!code || !st) return back(res, 'denied', {'Set-Cookie': stateCookie('', 0)});
      return page(
        res,
        200,
        `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>구글 캘린더 연결</title>
<form method="post" action="/api/calendar/google/finish"><input type="hidden" name="code" value="${htmlEscape(code)}"><input type="hidden" name="state" value="${htmlEscape(st)}"><p>구글 캘린더를 연결하는 중입니다.</p><noscript><button>계속</button></noscript></form>
<script>history.replaceState(null,'','${CALLBACK}');document.forms[0].submit();</script>`,
      );
    }
    if (!access) throw fail('로그인 후 구글 캘린더를 연결할 수 있습니다.', 401);
    if (p === '/connect') {
      if (req.method !== 'GET') throw fail('허용되지 않은 요청입니다.', 405);
      if (!configured) return back(res, 'unconfigured');
      const value = randomBytes(24).toString('base64url');
      const params = new URLSearchParams({
        client_id: environment.GOOGLE_CLIENT_ID,
        redirect_uri: redirectUri(req),
        response_type: 'code',
        scope: GOOGLE_SCOPES.join(' '),
        access_type: 'offline',
        prompt: 'consent',
        state: value,
      });
      res.writeHead(303, {
        Location: `${AUTH_URL}?${params}`,
        'Set-Cookie': stateCookie(value, 600),
        'Cache-Control': 'no-store',
      });
      res.end('');
      return;
    }
    if (p === '/finish') {
      if (req.method !== 'POST') throw fail('허용되지 않은 요청입니다.', 405);
      const form = new URLSearchParams(await readBody(req, 4096));
      const expected = cookie(req, STATE_COOKIE),
        clear = {'Set-Cookie': stateCookie('', 0)};
      if (!expected || form.get('state') !== expected) return back(res, 'expired', clear);
      if (!configured) return back(res, 'unconfigured', clear);
      if (!encryptionReady(environment)) return back(res, 'nokey', clear);
      try {
        const data = await tokenCall({
          grant_type: 'authorization_code',
          code: form.get('code') || '',
          redirect_uri: redirectUri(req),
        });
        if (!data.refresh_token) return back(res, 'failed', clear);
        const token = data.access_token;
        const granted = String(data.scope || '').split(' ');
        if (GOOGLE_SCOPES.some(s => !granted.includes(s))) return back(res, 'scopes', clear);
        const store = connections(access),
          old = await store.get();
        const primary = await api(token, 'GET', '/users/me/calendarList/primary').catch(() => null);
        // Keep the calendar made last time when it still exists; otherwise make it.
        let calendarId = old?.calendar_id || '';
        if (calendarId)
          await api(token, 'GET', `/calendars/${encodeURIComponent(calendarId)}`).catch(() => {
            calendarId = '';
          });
        if (!calendarId)
          calendarId = (
            await api(token, 'POST', '/calendars', {
              body: {
                summary: GOOGLE_CALENDAR_NAME,
                description:
                  'kyohoon.app Calendar의 Personal과 Paper 일정. 사이트에서 고치면 여기도 바뀝니다.',
                timeZone: ZONE,
              },
            })
          ).id;
        const config =
          old?.config && typeof old.config === 'object'
            ? old.config
            : {push: DEFAULT_PUSH, imports: primary?.id ? [primary.id] : []};
        const {last4, ...sealed} = encryptKey(
          data.refresh_token,
          owner(access),
          'google-calendar',
          environment,
        );
        await store.put({
          token: sealed,
          account: primary?.id || '',
          calendar_id: calendarId,
          config,
          status: null,
          revision: randomUUID(),
          updated_at: new Date(clock()).toISOString(),
        });
        tokens.set(hash(data.refresh_token), {
          token,
          until: clock() + Math.max(60, (Number(data.expires_in) || 3600) - 120) * 1000,
        });
        importCache.clear();
        // First copy: bounded, so the owner is not kept waiting; the rest follows on the next load.
        const {rows, from, to} = await rowsFor(access);
        await Promise.race([
          reconcile(access, rows, from, to),
          new Promise(r => setTimeout(r, 20000).unref?.()),
        ]);
        return back(res, 'connected', clear);
      } catch (error) {
        if (!error.calendarMessage) console.error('google calendar connect failed', error);
        return back(res, 'failed', clear);
      }
    }
    if (p === '/' || p === '') {
      if (req.method === 'GET') return send(res, 200, await state(access));
      if (req.method !== 'PUT') throw fail('허용되지 않은 요청입니다.', 405);
      const conn = await connection(access);
      if (!conn || conn.broken) throw fail('구글 캘린더가 연결되어 있지 않습니다.', 409);
      let input;
      try {
        input = JSON.parse((await readBody(req, 8000)) || '{}');
      } catch {
        throw fail('요청 내용을 읽지 못했습니다.');
      }
      const config = cleanConfig(input, conn.row);
      await connections(access).patch({
        config,
        revision: randomUUID(),
        updated_at: new Date(clock()).toISOString(),
      });
      importCache.clear();
      const {rows, from, to} = await rowsFor(access);
      await Promise.race([
        reconcile(access, rows, from, to),
        new Promise(r => setTimeout(r, 15000).unref?.()),
      ]);
      return send(res, 200, await state(access));
    }
    if (p === '/sync') {
      if (req.method !== 'POST') throw fail('허용되지 않은 요청입니다.', 405);
      const {rows, from, to} = await rowsFor(access);
      importCache.clear();
      const result = await reconcile(access, rows, from, to);
      if (!result.connected) throw fail('구글 캘린더가 연결되어 있지 않습니다.', 409);
      return send(res, 200, await state(access));
    }
    if (p === '/disconnect') {
      if (req.method !== 'POST') throw fail('허용되지 않은 요청입니다.', 405);
      const conn = await connection(access).catch(() => null);
      if (conn?.refresh)
        await timed(REVOKE_URL, {
          method: 'POST',
          headers: {'Content-Type': 'application/x-www-form-urlencoded'},
          body: new URLSearchParams({token: conn.refresh}).toString(),
        }).catch(() => {});
      await connections(access).remove();
      tokens.clear();
      importCache.clear();
      return send(res, 200, await state(access));
    }
    throw fail('찾을 수 없습니다.', 404);
  }

  return {
    configured,
    connection,
    reconcile,
    reconcileSoon,
    afterWrite,
    imported,
    handle,
    planSync,
    importedEvents,
  };
}
