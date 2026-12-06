import {readFile, writeFile, rename, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes, timingSafeEqual, randomUUID, createHash} from 'node:crypto';
import {gzipSync, gunzipSync} from 'node:zlib';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {
  homePage,
  loginPage,
  workPage,
  demosPage,
  personalPage,
  markdownPage,
  accessDeniedPage,
  withWorkSiteBar,
} from '../views/pages.mjs';
import {
  previewAllowed,
  safeRelativePath,
  safeLoginDestination,
  validState,
  isSelectstarReader,
  canManageHomeSettings,
  canAccessMarkdown,
  memberLoginDestination,
  profileNickname,
} from './policy.mjs';
import {demoRoutes} from './work/demos.mjs';
import {teamResourceRoutes} from './work/team-resources.mjs';
import {expenseRoutes} from './work/expenses.mjs';
import {councilRoutes} from './work/council.mjs';
import {paperRoutes} from './paper/routes.mjs';
import {appearanceRoutes} from './appearance-routes.mjs';
import {travelRoutes} from './travel-routes.mjs';
import {loadHomeWeather, fetchSeoulForecast} from './home-weather.mjs';
import {nextPersonalPlan, planMessage, planShortMessage} from './home-plan.mjs';
import {markdownRoutes} from './markdown/routes.mjs';
import {travelPage} from '../views/travel.mjs';
import {galleryPage} from '../views/gallery.mjs';
import {calendarPage} from '../views/calendar.mjs';
import {calendarRoutes} from './calendar/routes.mjs';
import {todayRoutes} from './today/routes.mjs';
import {todayPage} from '../views/today.mjs';
import {IDLE_MS, SESSION_COOKIE_AGE, sealIdle, readIdle} from './idle-session.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.pdf': 'application/pdf',
};
const cookieNames = ['kh_access', 'kh_refresh', 'kh_local', 'kh_idle'];
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

/** All confidential routes enter this handler and authorize before opening files. */
export function createHandler({
  localPreview = false,
  rootDir = root,
  environment = process.env,
  fetcher = fetch,
  clock = () => Date.now(),
} = {}) {
  const localToken = randomBytes(32).toString('hex');
  const attempts = new Map(),
    refreshFlights = new Map();
  // Serialize local writes; check the revision inside this queue, never before it.
  let writes = Promise.resolve();
  const configured = Boolean(environment.SUPABASE_URL && environment.SUPABASE_ANON_KEY);
  const supabaseBase = configured ? environment.SUPABASE_URL.replace(/\/$/, '') : '';
  const baseHeaders = {apikey: environment.SUPABASE_ANON_KEY || ''};
  const preview = req =>
    previewAllowed({
      enabled: localPreview && environment.LOCAL_WORK_PREVIEW !== '0',
      development: environment.NODE_ENV === 'development',
      vercel: Boolean(environment.VERCEL),
      host: req.headers.host,
      address: req.socket?.remoteAddress,
    });
  const send = (
    res,
    status,
    value,
    contentType = 'application/json; charset=utf-8',
    extras = {},
  ) => {
    if (status === 200 && contentType.startsWith('text/html') && res.siteSession && value) {
      const session = res.siteSession,
        key = createHash('sha256').update(session.userId).digest('hex').slice(0, 24);
      const script = `<script src="/session-activity.js?v=20261118-1" data-idle-ms="${IDLE_MS}" data-server-now="${clock()}" data-last-active="${session.lastActive}" data-session-key="${key}" defer></script>`;
      const compressed = extras['Content-Encoding'] === 'gzip';
      const html = compressed ? gunzipSync(value).toString('utf8') : String(value);
      const menu = session.selectstarOnly
        ? html.replace(/<a\b[^>]*\bdata-global-settings\b[^>]*>[\s\S]*?<\/a>/g, '')
        : html;
      const tracked = menu.replace(/<\/head>/i, script + '</head>');
      value = compressed ? gzipSync(Buffer.from(tracked)) : tracked;
    }
    res.writeHead(status, {
      ...securityHeaders,
      'Cache-Control': 'private, no-store, max-age=0',
      'Content-Type': contentType,
      ...extras,
    });
    if (value instanceof Readable) return pipeline(value, res);
    res.end(Buffer.isBuffer(value) || typeof value === 'string' ? value : JSON.stringify(value));
  };
  const redirect = (res, location, cookies) =>
    send(res, 303, '', 'text/plain', {
      Location: location,
      ...(cookies ? {'Set-Cookie': cookies} : {}),
    });
  const setCookie = (name, value, maxAge = 3600) =>
    `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${environment.NODE_ENV === 'production' || environment.VERCEL ? '; Secure' : ''}`;
  const cookiesOf = req =>
    Object.fromEntries(
      String(req.headers.cookie || '')
        .split(';')
        .map(x => x.trim().split(/=(.*)/s))
        .filter(x => x.length > 1)
        .map(([k, v]) => [k, decodeCookie(v)]),
    );
  const authFetch = async (url, options = {}) =>
    fetcher(supabaseBase + url, {
      ...options,
      signal: AbortSignal.timeout(12000),
      headers: {...baseHeaders, ...options.headers},
    });
  const bearer = token => ({Authorization: `Bearer ${token}`});
  const member = async token => {
    const response = await authFetch('/rest/v1/workspace_members?select=*&active=eq.true', {
      headers: bearer(token),
    });
    if (response.status === 429 || response.status >= 500)
      throw new Error('Authentication is temporarily unavailable');
    if (!response.ok) return null;
    const rows = await response.json();
    const membership = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    return ['reader', 'editor', 'selectstar_reader'].includes(membership?.role) ? membership : null;
  };
  function queueCookies(res, values) {
    res.authCookies ??= new Map();
    for (const value of values) res.authCookies.set(value.split('=')[0], value);
    res.setHeader('Set-Cookie', [...res.authCookies.values()]);
  }
  const clearSession = res => {
    res.siteSession = null;
    queueCookies(
      res,
      cookieNames.map(name => setCookie(name, '', 0)),
    );
  };
  function setActivity(res, lastActive) {
    const session = res.siteSession;
    session.lastActive = lastActive;
    session.expiresAt = lastActive + IDLE_MS;
    const values = [
      setCookie(
        'kh_idle',
        sealIdle(lastActive, session.refreshToken || session.token),
        SESSION_COOKIE_AGE,
      ),
    ];
    if (session.refreshToken)
      values.push(setCookie('kh_refresh', session.refreshToken, SESSION_COOKIE_AGE));
    queueCookies(res, values);
  }
  async function refreshSession(refreshToken) {
    if (!refreshFlights.has(refreshToken)) {
      const pending = (async () => {
        const result = await authFetch('/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({refresh_token: refreshToken}),
        });
        if (result.status === 429 || result.status >= 500)
          throw new Error('Authentication is temporarily unavailable');
        if (!result.ok) return null;
        const session = await result.json();
        return typeof session.access_token === 'string' &&
          session.access_token &&
          typeof session.refresh_token === 'string' &&
          session.refresh_token
          ? session
          : null;
      })();
      refreshFlights.set(refreshToken, pending);
      pending.finally(() => refreshFlights.delete(refreshToken)).catch(() => {});
    }
    return refreshFlights.get(refreshToken);
  }
  async function authorize(req, res) {
    const cookies = cookiesOf(req),
      now = clock();
    if (preview(req) && secureEqual(cookies.kh_local, localToken))
      return {mode: 'local', role: 'editor', userId: 'localhost', token: ''};
    if (!configured || (!cookies.kh_access && !cookies.kh_refresh)) return null;
    const idle = cookies.kh_idle
      ? readIdle(cookies.kh_idle, cookies.kh_refresh || cookies.kh_access, now)
      : null;
    if (cookies.kh_idle && (!idle || now >= idle.expiresAt)) {
      clearSession(res);
      return null;
    }
    let token = cookies.kh_access,
      refreshToken = cookies.kh_refresh,
      refreshed = null;
    let response, membership;
    if (token)
      [response, membership] = await Promise.all([
        authFetch('/auth/v1/user', {headers: bearer(token)}),
        member(token),
      ]);
    if ((!token || response.status === 401) && refreshToken) {
      refreshed = await refreshSession(refreshToken);
      if (!refreshed) return null;
      token = refreshed.access_token;
      refreshToken = refreshed.refresh_token;
      [response, membership] = await Promise.all([
        authFetch('/auth/v1/user', {headers: bearer(token)}),
        member(token),
      ]);
    }
    if (response?.status === 429 || response?.status >= 500)
      throw new Error('Authentication is temporarily unavailable');
    if (!response?.ok) return null;
    const user = await response.json();
    if (!membership || membership.user_id !== user.id) return null;
    // Recheck after upstream calls, so a slow refresh cannot revive an idle session.
    if (idle && clock() >= idle.expiresAt) {
      clearSession(res);
      return null;
    }
    res.siteSession = {
      token,
      refreshToken,
      userId: user.id,
      selectstarOnly: isSelectstarReader(membership),
      lastActive: idle?.lastActive ?? now,
      expiresAt: (idle?.lastActive ?? now) + IDLE_MS,
    };
    if (refreshed)
      queueCookies(res, [
        setCookie(
          'kh_access',
          token,
          Math.max(1, Math.min(3600, Number(refreshed.expires_in) || 3600)),
        ),
      ]);
    const navigation =
      req.method === 'GET' &&
      req.headers['sec-fetch-dest'] === 'document' &&
      !/prefetch|prerender/i.test(String(req.headers['sec-purpose'] || req.headers.purpose || ''));
    if (!idle || refreshed || navigation)
      setActivity(res, navigation ? clock() : res.siteSession.lastActive);
    return {
      mode: 'supabase',
      role: membership.role,
      isOwner: membership.is_owner === true,
      userId: user.id,
      token,
      email: typeof user.email === 'string' ? user.email : '',
      nickname: profileNickname(user.user_metadata),
    };
  }
  async function authorizeOutsideSelectstar(req, res) {
    const access = await authorize(req, res);
    if (isSelectstarReader(access))
      throw Object.assign(new Error('Selectstar access only'), {status: 403});
    return access;
  }
  async function localEnvelope() {
    return JSON.parse(
      await readFile(path.join(rootDir, 'private/work/workspace-state.json'), 'utf8'),
    );
  }
  async function remoteRecord(access) {
    const result = await authFetch(
      '/rest/v1/workspaces?id=eq.research&select=state,revision,updated_at,taxonomy_source,legacy_seed',
      {headers: bearer(access.token)},
    );
    if (!result.ok) throw new Error('data unavailable');
    const rows = await result.json();
    if (!rows.length) throw new Error('not imported');
    return rows[0];
  }
  async function stateEnvelope(access) {
    if (access.mode === 'local') return localEnvelope();
    const record = await remoteRecord(access);
    return {revision: String(record.revision), state: record.state, updatedAt: record.updated_at};
  }
  async function bootstrapEnvelope(access) {
    let workspace, taxonomySource, legacySeed;
    if (access.mode === 'local') {
      [workspace, taxonomySource, legacySeed] = await Promise.all([
        localEnvelope(),
        readFile(path.join(rootDir, 'private/work/taxonomy-source.json'), 'utf8').then(JSON.parse),
        readFile(path.join(rootDir, 'private/work/legacy-seed.json'), 'utf8').then(JSON.parse),
      ]);
    } else {
      const row = await remoteRecord(access);
      workspace = {revision: String(row.revision), state: row.state, updatedAt: row.updated_at};
      taxonomySource = row.taxonomy_source;
      legacySeed = row.legacy_seed;
    }
    return {
      workspace,
      taxonomySource,
      legacySeed,
      context: {
        mode: access.mode,
        storageKey: `kyohoon-work-${access.mode}-${access.userId}`,
        role: isSelectstarReader(access) ? 'reader' : access.role,
      },
    };
  }
  async function serveFile(req, res, base, relative, headersFor) {
    const safe = safeRelativePath(relative);
    if (safe === null) return send(res, 404, {error: '찾을 수 없습니다.'});
    const resolved = path.resolve(base, safe);
    if (resolved !== base && !resolved.startsWith(base + path.sep))
      return send(res, 404, {error: '찾을 수 없습니다.'});
    let data;
    try {
      data = await readFile(resolved);
    } catch {
      return send(res, 404, {error: '찾을 수 없습니다.'});
    }
    return send(
      res,
      200,
      req.method === 'HEAD' ? '' : data,
      mime[path.extname(resolved)] || 'application/octet-stream',
      headersFor?.(data) || {},
    );
  }
  // Research journal code and styles carry a hash of their content in ?v=, so this browser may keep
  // them (privately) until the content changes. Logging out clears the browser cache.
  const workAssetVersions = new Map();
  const workAssetVersion = async name => {
    // Deployed files never change, so hash each one once; the local server rereads them while you edit.
    if (!environment.VERCEL) workAssetVersions.delete(name);
    if (!workAssetVersions.has(name))
      workAssetVersions.set(
        name,
        readFile(path.join(rootDir, 'work/app', name)).then(contentVersion, () => null),
      );
    return workAssetVersions.get(name);
  };
  async function versionWorkAssets(html) {
    const names = [
      ...new Set(
        [...html.matchAll(/(?:href|src)="([a-z0-9][a-z0-9.-]*\.(?:css|js))\?v=[^"]*"/g)].map(
          m => m[1],
        ),
      ),
    ];
    const versions = new Map(
      await Promise.all(names.map(async name => [name, await workAssetVersion(name)])),
    );
    return html.replace(
      /((?:href|src)=")([a-z0-9][a-z0-9.-]*\.(?:css|js))\?v=[^"]*"/g,
      (all, lead, name) => (versions.get(name) ? `${lead}${name}?v=${versions.get(name)}"` : all),
    );
  }
  const handleDemos = demoRoutes({authorize, send, rootDir});
  const handleTeamResources = teamResourceRoutes({
    authorize,
    authFetch,
    bearer,
    redirect,
    rootDir,
    send,
  });
  const handleCouncil = councilRoutes({
    authorize,
    authFetch,
    bearer,
    send,
    body,
    redirect,
    rootDir,
    environment,
    fetcher,
  });
  const handleExpenses = expenseRoutes({
    authorize,
    authFetch,
    bearer,
    send,
    body,
    serveFile,
    rootDir,
  });
  const handlePaper = paperRoutes({
    authorize: authorizeOutsideSelectstar,
    authFetch,
    bearer,
    send,
    body,
    rootDir,
    environment,
    fetcher,
  });
  const handleAppearance = appearanceRoutes({
    authorize: authorizeOutsideSelectstar,
    authFetch,
    bearer,
    send,
    body,
    rootDir,
    environment,
  });
  const handleCalendar = calendarRoutes({
    authorize,
    send,
    environment,
    fetcher,
    clock,
    authFetch,
    bearer,
    body,
    rootDir,
  });
  const handleToday = todayRoutes({
    authorize,
    send,
    body,
    authFetch,
    bearer,
    clock,
    rootDir,
    calendar: handleCalendar,
  });
  // The home plan reads hourly codes the public weather answer leaves out; keep one copy for 10 minutes.
  let forecastCache = null;
  const seoulForecast = async () => {
    if (forecastCache && clock() - forecastCache.at < 600_000) return forecastCache.data;
    const data = await fetchSeoulForecast(fetcher);
    forecastCache = {at: clock(), data};
    return data;
  };
  const handleTravel = travelRoutes({
    authorize: authorizeOutsideSelectstar,
    authFetch,
    bearer,
    send,
    body,
    rootDir,
    environment,
  });
  const handleMarkdown = markdownRoutes({
    authorize,
    authFetch,
    bearer,
    send,
    body,
    rootDir,
    environment,
  });
  return async function handler(req, res) {
    try {
      const requestUrl = new URL(req.url, 'http://local.invalid');
      const pathname = requestUrl.pathname;
      const markdownApi = pathname === '/api/markdown' || pathname.startsWith('/api/markdown/');
      const calendarEntry =
        pathname.startsWith('/api/calendar/entries/') || pathname.startsWith('/api/today/tasks/');
      if (
        !['GET', 'HEAD', 'POST', 'PUT'].includes(req.method) &&
        !((markdownApi || calendarEntry) && ['PATCH', 'DELETE'].includes(req.method))
      )
        return send(res, 405, {error: '허용되지 않은 요청입니다.'});
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !sameOrigin(req, environment))
        return send(res, 403, {error: '다른 출처의 요청은 허용되지 않습니다.'});
      if (pathname === '/api/auth/idle-logout' && req.method === 'POST') {
        const cookies = cookiesOf(req),
          idle = readIdle(cookies.kh_idle, cookies.kh_refresh || cookies.kh_access, clock());
        if (idle && clock() < idle.expiresAt)
          return send(res, 409, {
            lastActive: idle.lastActive,
            expiresAt: idle.expiresAt,
            serverNow: clock(),
          });
        clearSession(res);
        return send(res, 204, '');
      }
      if (pathname === '/api/auth/activity' && req.method === 'POST') {
        const access = await authorize(req, res);
        if (!access) return send(res, 401, {error: '로그인이 만료되었습니다.'});
        if (access.mode === 'local')
          return send(res, 200, {
            lastActive: clock(),
            expiresAt: clock() + IDLE_MS,
            serverNow: clock(),
          });
        let incoming;
        try {
          incoming = JSON.parse((await body(req, 1024)) || '{}');
        } catch {
          return send(res, 400, {error: '활동 시간을 확인해 주세요.'});
        }
        const now = clock();
        if (
          !incoming ||
          !Number.isSafeInteger(incoming.lastActivity) ||
          incoming.lastActivity > now + 60000 ||
          incoming.lastActivity < now - IDLE_MS
        )
          return send(res, 400, {error: '활동 시간을 확인해 주세요.'});
        setActivity(
          res,
          Math.max(res.siteSession.lastActive, Math.min(now, incoming.lastActivity)),
        );
        return send(res, 200, {
          lastActive: res.siteSession.lastActive,
          expiresAt: res.siteSession.expiresAt,
          serverNow: clock(),
        });
      }
      if (pathname === '/api/home-weather') {
        if (!['GET', 'HEAD'].includes(req.method))
          return send(res, 405, {error: '허용되지 않은 요청입니다.'});
        const forecast = await loadHomeWeather(fetcher, clock()).catch(() => null);
        if (!forecast) return send(res, 503, {error: '날씨를 불러올 수 없습니다.'});
        return send(
          res,
          200,
          req.method === 'HEAD' ? '' : forecast,
          'application/json; charset=utf-8',
          {
            'Cache-Control': 'public, max-age=120',
            'Vercel-CDN-Cache-Control': 'public, s-maxage=600',
          },
        );
      }
      // The owner's next Personal appointment (today or tomorrow) for the home mascot. Never cached publicly.
      if (pathname === '/api/home-plan') {
        if (req.method !== 'GET') return send(res, 405, {error: '허용되지 않은 요청입니다.'});
        const access = await authorize(req, res).catch(() => null);
        if (!access) return send(res, 401, {error: '로그인 후 볼 수 있습니다.'});
        if (!canManageHomeSettings(access))
          return send(res, 403, {error: '소유자만 볼 수 있습니다.'});
        const now = clock(),
          date = new Date(now).toLocaleDateString('sv-SE', {timeZone: 'Asia/Seoul'});
        const start = Date.parse(date + 'T00:00:00+09:00');
        const schedule = await handleCalendar
          .eventsBetween(access, start, start + 2 * 86_400_000)
          .catch(() => null);
        if (!schedule) return send(res, 503, {error: '일정을 불러올 수 없습니다.'});
        const plan = nextPersonalPlan(schedule.events, now);
        if (!plan) return send(res, 200, {date});
        const weather = await seoulForecast().catch(() => null);
        return send(res, 200, {
          date,
          message: planMessage(plan, weather, now),
          short: planShortMessage(plan, weather, now),
        });
      }
      if (await handleTravel(req, res, requestUrl)) return;
      if (await handleMarkdown(req, res, requestUrl)) return;
      if (await handleDemos(req, res, requestUrl)) return;
      if (await handleExpenses(req, res, requestUrl)) return;
      if (await handleAppearance(req, res, requestUrl)) return;
      if (await handlePaper(req, res, requestUrl)) return;

      if (pathname === '/api/auth/login' && req.method === 'POST') {
        if (!configured) return send(res, 503, {error: '인증 설정 전입니다.'});
        const ip = req.socket?.remoteAddress || 'unknown';
        const now = Date.now();
        const recent = (attempts.get(ip) || []).filter(t => now - t < 600000);
        if (recent.length >= 8) return send(res, 429, {error: '잠시 후 다시 시도해 주세요.'});
        recent.push(now);
        attempts.set(ip, recent);
        if (attempts.size > 500) attempts.delete(attempts.keys().next().value);
        const raw = await body(req, 16384);
        const values = String(req.headers['content-type'] || '').includes('application/json')
          ? JSON.parse(raw)
          : Object.fromEntries(new URLSearchParams(raw));
        const next = safeLoginDestination(
          values.next ||
            (values.space === 'personal' ? '/personal' : values.space === 'work' ? '/work' : '/'),
        );
        const result = await authFetch('/auth/v1/token?grant_type=password', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({email: values.email, password: values.password}),
        });
        if (!result.ok)
          return send(
            res,
            401,
            loginPage({
              configured,
              preview: preview(req),
              next,
              message: '이메일 또는 비밀번호를 확인해 주세요.',
            }),
            'text/html; charset=utf-8',
          );
        const session = await result.json();
        const membership = await member(session.access_token);
        if (!membership || membership.user_id !== session.user?.id)
          return send(
            res,
            403,
            loginPage({
              configured,
              preview: preview(req),
              next,
              message: '이 계정에는 업무 공간 접근 권한이 없습니다.',
            }),
            'text/html; charset=utf-8',
          );
        return redirect(res, memberLoginDestination(next, membership), [
          setCookie('kh_access', session.access_token),
          setCookie('kh_refresh', session.refresh_token, SESSION_COOKIE_AGE),
          setCookie(
            'kh_idle',
            sealIdle(clock(), session.refresh_token || session.access_token),
            SESSION_COOKIE_AGE,
          ),
        ]);
      }
      if (pathname === '/api/auth/logout' && req.method === 'POST') {
        const access = cookiesOf(req).kh_access;
        if (access && configured)
          await authFetch('/auth/v1/logout', {method: 'POST', headers: bearer(access)}).catch(
            () => {},
          );
        res.setHeader('Clear-Site-Data', '"cache", "storage"');
        return redirect(
          res,
          '/',
          cookieNames.map(n => setCookie(n, '', 0)),
        );
      }
      if (pathname === '/login' || pathname === '/login/') {
        if (!['GET', 'HEAD'].includes(req.method))
          return send(res, 405, {error: '허용되지 않은 요청입니다.'});
        const next = safeLoginDestination(requestUrl.searchParams.get('next'));
        const access = await authorize(req, res);
        if (access) return redirect(res, memberLoginDestination(next, access));
        return send(
          res,
          200,
          req.method === 'HEAD'
            ? ''
            : loginPage({
                configured,
                preview: preview(req),
                next,
                message:
                  requestUrl.searchParams.get('reason') === 'idle'
                    ? '3시간 동안 활동이 없어 로그아웃되었습니다. 다시 로그인해 주세요.'
                    : '',
              }),
          'text/html; charset=utf-8',
        );
      }
      if (pathname === '/work/preview') {
        if (req.method !== 'GET') return send(res, 405, {error: '허용되지 않은 요청입니다.'});
        if (!preview(req)) return send(res, 404, {error: '찾을 수 없습니다.'});
        try {
          await localEnvelope();
        } catch {
          return send(res, 503, {error: '프로젝트에 업무 자료를 먼저 가져와 주세요.'});
        }
        return redirect(res, '/work', setCookie('kh_local', localToken, 3600));
      }
      // Calendar is the owner's schedule: anyone sees the link, only the owner gets in.
      // The local dev server alone opens it without signing in, with sample events.
      if (pathname === '/calendar' || pathname === '/calendar/') {
        if (!['GET', 'HEAD'].includes(req.method))
          return send(res, 405, {error: '허용되지 않은 요청입니다.'});
        const access = await authorize(req, res).catch(() => null);
        const draft = environment.NODE_ENV === 'development' && !environment.VERCEL;
        if (!draft && !access) return redirect(res, '/login?next=%2Fcalendar');
        if (access && !canManageHomeSettings(access))
          return send(
            res,
            403,
            req.method === 'HEAD'
              ? ''
              : accessDeniedPage({
                  calendar: true,
                  selectstarOnly: isSelectstarReader(access),
                  access,
                }),
            'text/html; charset=utf-8',
          );
        return send(
          res,
          200,
          req.method === 'HEAD' ? '' : calendarPage(access),
          'text/html; charset=utf-8',
        );
      }
      // Today is the owner's day: routines, to-dos, links, the schedule and starred deadlines.
      if (pathname === '/today' || pathname === '/today/') {
        if (!['GET', 'HEAD'].includes(req.method))
          return send(res, 405, {error: '허용되지 않은 요청입니다.'});
        const access = await authorize(req, res).catch(() => null);
        if (!access) return redirect(res, '/login?next=%2Ftoday');
        if (!canManageHomeSettings(access))
          return send(
            res,
            403,
            req.method === 'HEAD'
              ? ''
              : accessDeniedPage({today: true, selectstarOnly: isSelectstarReader(access), access}),
            'text/html; charset=utf-8',
          );
        return send(
          res,
          200,
          req.method === 'HEAD' ? '' : todayPage(access),
          'text/html; charset=utf-8',
        );
      }
      if (await handleToday(req, res, requestUrl)) return;
      if (pathname === '/personal' || pathname === '/personal/') {
        if (!['GET', 'HEAD'].includes(req.method))
          return send(res, 405, {error: '허용되지 않은 요청입니다.'});
        const access = await authorize(req, res).catch(() => null);
        return send(
          res,
          200,
          req.method === 'HEAD' ? '' : personalPage(access),
          'text/html; charset=utf-8',
        );
      }
      if (pathname === '/personal/gallery' || pathname === '/personal/gallery/') {
        if (!['GET', 'HEAD'].includes(req.method))
          return send(res, 405, {error: '지원하지 않는 요청입니다.'});
        const access = await authorize(req, res).catch(() => null);
        return send(
          res,
          200,
          req.method === 'HEAD' ? '' : galleryPage(access),
          'text/html; charset=utf-8',
        );
      }
      if (pathname === '/personal/markdown' || pathname === '/personal/markdown/') {
        if (!['GET', 'HEAD'].includes(req.method))
          return send(res, 405, {error: '허용되지 않은 요청입니다.'});
        const access = await authorize(req, res);
        if (access && !canAccessMarkdown(access))
          return send(
            res,
            403,
            req.method === 'HEAD'
              ? ''
              : accessDeniedPage({
                  markdown: true,
                  selectstarOnly: isSelectstarReader(access),
                  access,
                }),
            'text/html; charset=utf-8',
          );
        return send(
          res,
          access ? 200 : 401,
          req.method === 'HEAD' ? '' : markdownPage(access),
          'text/html; charset=utf-8',
        );
      }
      if (pathname === '/personal/travel' || pathname === '/personal/travel/') {
        if (!['GET', 'HEAD'].includes(req.method))
          return send(res, 405, {error: '허용되지 않은 요청입니다.'});
        const access = await authorize(req, res).catch(() => null);
        return send(
          res,
          200,
          req.method === 'HEAD' ? '' : travelPage(isSelectstarReader(access) ? null : access),
          'text/html; charset=utf-8',
        );
      }
      if (await handleCalendar(req, res, requestUrl)) return;
      if (await handleTeamResources(req, res, requestUrl)) return;
      if (pathname === '/work/demos' || pathname === '/work/demos/') {
        if (!['GET', 'HEAD'].includes(req.method))
          return send(res, 405, {error: '허용되지 않은 요청입니다.'});
        // 데모는 로그인 없이 공개합니다 (Resume 프로젝트에서 바로 연결). 로그인한 경우에만 업무 메뉴를 보여 줍니다.
        const access = await authorize(req, res).catch(() => null);
        return send(
          res,
          200,
          req.method === 'HEAD' ? '' : demosPage(access),
          'text/html; charset=utf-8',
        );
      }
      if (await handleCouncil(req, res, requestUrl)) return;
      if (pathname === '/work' || pathname === '/work/') {
        const access = await authorize(req, res);
        if (access) return send(res, 200, workPage(access), 'text/html; charset=utf-8');
        return redirect(res, '/login?next=' + encodeURIComponent(pathname + requestUrl.search));
      }
      if (
        pathname.startsWith('/work/app/') ||
        pathname === '/api/research-state' ||
        pathname === '/api/work-bootstrap'
      ) {
        const authStart = performance.now();
        const access = await authorize(req, res);
        if (!access) {
          if (['GET', 'HEAD'].includes(req.method) && pathname === '/work/app/index.html')
            return redirect(res, '/login?next=' + encodeURIComponent(pathname + requestUrl.search));
          return send(res, 401, {error: '허용된 사용자로 로그인해 주세요.'});
        }
        const authTiming = `auth;dur=${(performance.now() - authStart).toFixed(1)}`;
        res.setHeader('Server-Timing', authTiming);
        if (pathname === '/work/app/index.html' && ['GET', 'HEAD'].includes(req.method)) {
          const dataStart = performance.now();
          const [html, value] = await Promise.all([
            readFile(path.join(rootDir, 'work/app/index.html'), 'utf8').then(versionWorkAssets),
            bootstrapEnvelope(access),
          ]);
          // Escape script delimiters before embedding confidential JSON in an authorized response.
          const json = JSON.stringify(value)
            .replace(/</g, '\\u003c')
            .replace(/\u2028/g, '\\u2028')
            .replace(/\u2029/g, '\\u2029');
          const document = withWorkSiteBar(html, access, pathname).replace(
            '<!--WORK_INITIAL_DATA-->',
            () => `<script id="work-initial-data" type="application/json">${json}</script>`,
          );
          res.setHeader(
            'Server-Timing',
            `${authTiming}, data;dur=${(performance.now() - dataStart).toFixed(1)}`,
          );
          return send(res, 200, req.method === 'HEAD' ? '' : document, 'text/html; charset=utf-8');
        }
        if (pathname === '/api/work-bootstrap' && req.method === 'GET') {
          return send(res, 200, await bootstrapEnvelope(access));
        }
        if (pathname === '/api/research-state') {
          if (req.method === 'GET') return send(res, 200, await stateEnvelope(access));
          if (req.method !== 'PUT') return send(res, 405, {error: '허용되지 않은 요청입니다.'});
          if (access.role !== 'editor') return send(res, 403, {error: '읽기 전용 계정입니다.'});
          const incoming = JSON.parse(await body(req, 5 * 1024 * 1024));
          if (!validState(incoming.state))
            return send(res, 400, {error: '업무 자료 형식이 올바르지 않습니다.'});
          if (access.mode === 'local') {
            const operation = writes.then(async () => {
              const current = await localEnvelope();
              if (String(incoming.revision) !== String(current.revision))
                return send(res, 409, {error: '다른 변경이 먼저 저장되었습니다.', ...current});
              const next = {
                revision: randomUUID(),
                updatedAt: new Date().toISOString(),
                state: incoming.state,
              };
              const destination = path.join(rootDir, 'private/work/workspace-state.json');
              await mkdir(path.join(rootDir, 'private/work/backups'), {recursive: true});
              await writeFile(
                path.join(rootDir, 'private/work/backups', `${Date.now()}-${randomUUID()}.json`),
                JSON.stringify(current),
              );
              await writeFile(destination + '.tmp', JSON.stringify(next, null, 2));
              await rename(destination + '.tmp', destination);
              return send(res, 200, next);
            });
            writes = operation.catch(() => {});
            return await operation;
          }
          if (!/^\d+$/.test(String(incoming.revision)))
            return send(res, 409, {error: '자료를 새로 불러와 주세요.'});
          const nextRevision = Number(incoming.revision) + 1;
          const result = await authFetch(
            `/rest/v1/workspaces?id=eq.research&revision=eq.${incoming.revision}`,
            {
              method: 'PATCH',
              headers: {
                ...bearer(access.token),
                'Content-Type': 'application/json',
                Prefer: 'return=representation',
              },
              body: JSON.stringify({
                state: incoming.state,
                revision: nextRevision,
                updated_at: new Date().toISOString(),
              }),
            },
          );
          if (!result.ok)
            return send(res, 503, {error: '저장에 실패했습니다. 다시 시도해 주세요.'});
          const rows = await result.json();
          if (!rows.length)
            return send(res, 409, {
              error: '다른 변경이 먼저 저장되었습니다.',
              ...(await stateEnvelope(access)),
            });
          return send(res, 200, {
            revision: String(rows[0].revision),
            state: rows[0].state,
            updatedAt: rows[0].updated_at,
          });
        }
        const relative = pathname.slice('/work/app/'.length);
        if (relative.startsWith('assets/')) {
          if (access.mode === 'local')
            return serveFile(
              req,
              res,
              path.join(rootDir, 'private/work/assets'),
              relative.slice(7),
            );
          const safe = safeRelativePath(relative.slice(7));
          if (!safe) return send(res, 404, {error: '찾을 수 없습니다.'});
          const result = await authFetch(
            `/storage/v1/object/authenticated/work-attachments/research/${safe.split('/').map(encodeURIComponent).join('/')}`,
            {headers: bearer(access.token)},
          );
          if (!result.ok) return send(res, 404, {error: '첨부파일을 찾을 수 없습니다.'});
          return send(
            res,
            200,
            Buffer.from(await result.arrayBuffer()),
            mime[path.extname(safe)] || 'application/octet-stream',
          );
        }
        if (!['GET', 'HEAD'].includes(req.method))
          return send(res, 405, {error: '허용되지 않은 요청입니다.'});
        const requested = requestUrl.searchParams.get('v');
        return serveFile(req, res, path.join(rootDir, 'work/app'), relative, data =>
          requested && requested === contentVersion(data)
            ? {'Cache-Control': 'private, max-age=31536000, immutable'}
            : null,
        );
      }
      if (!['GET', 'HEAD'].includes(req.method))
        return send(res, 405, {error: '허용되지 않은 요청입니다.'});
      if (pathname === '/') {
        const access = await authorize(req, res);
        return send(
          res,
          200,
          homePage({
            authenticated: Boolean(access),
            selectstarOnly: isSelectstarReader(access),
            markdownAllowed: !access || canAccessMarkdown(access),
            manageHome: canManageHomeSettings(access),
            access,
          }),
          'text/html; charset=utf-8',
        );
      }
      if (pathname === '/resume' || pathname === '/resume/') {
        // Keep the public CV available to everyone; only expose the Home shortcut
        // after validating the same server-side session used by private spaces.
        const access = await authorize(req, res);
        const html = await readFile(path.join(rootDir, 'public/resume/index.html'), 'utf8');
        const session = `<script>window.RESUME_SESSION={authenticated:${Boolean(access)}};</script>`;
        return send(
          res,
          200,
          req.method === 'HEAD' ? '' : html.replace('<head>', '<head>' + session),
          'text/html; charset=utf-8',
        );
      }
      // Only public is exposed. Never expose project files, source, private data or docs.
      return serveFile(req, res, path.join(rootDir, 'public'), pathname);
    } catch (error) {
      // Never log passwords, tokens, upstream bodies, file contents or private filenames.
      const status = error?.status || 503;
      const pathname = String(req.url || '').split('?')[0];
      if (
        status === 403 &&
        ['/paper', '/paper/', '/settings', '/settings/'].includes(pathname) &&
        ['GET', 'HEAD'].includes(req.method)
      ) {
        return send(
          res,
          403,
          req.method === 'HEAD' ? '' : accessDeniedPage({selectstarOnly: true}),
          'text/html; charset=utf-8',
        );
      }
      return send(res, status, {
        error:
          status === 413
            ? '요청이 너무 큽니다.'
            : '요청을 처리하지 못했습니다. 설정과 연결 상태를 확인해 주세요.',
      });
    }
  };
}
function contentVersion(data) {
  return createHash('sha256').update(data).digest('hex').slice(0, 12);
}
function decodeCookie(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return '';
  }
}
function secureEqual(a, b) {
  const left = Buffer.from(a || '');
  const right = Buffer.from(b || '');
  return left.length === right.length && timingSafeEqual(left, right);
}
function sameOrigin(req, environment) {
  const origin = req.headers.origin;
  if (!origin) return req.headers['sec-fetch-site'] !== 'cross-site';
  const protocol = environment.VERCEL || req.socket?.encrypted ? 'https:' : 'http:';
  try {
    return new URL(origin).origin === `${protocol}//${req.headers.host}`;
  } catch {
    return false;
  }
}
async function body(req, max) {
  // Vercel Node functions may already have parsed the incoming request body.
  if (req.body !== undefined) {
    const value = Buffer.isBuffer(req.body)
      ? req.body.toString('utf8')
      : typeof req.body === 'string'
        ? req.body
        : String(req.headers['content-type'] || '').includes('application/x-www-form-urlencoded')
          ? new URLSearchParams(req.body).toString()
          : JSON.stringify(req.body);
    if (Buffer.byteLength(value) > max) {
      const e = new Error('too large');
      e.status = 413;
      throw e;
    }
    return value;
  }
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += Buffer.byteLength(chunk);
    if (length > max) {
      const e = new Error('too large');
      e.status = 413;
      throw e;
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}
