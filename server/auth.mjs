// Sign-in, sessions and the 3-hour idle logout.
// Supabase checks the password; this site keeps the tokens in HttpOnly cookies and asks
// Supabase on each request who the user is and which role they have in workspace_members.
import {randomBytes} from 'node:crypto';
import {
  previewAllowed,
  safeLoginDestination,
  isSelectstarReader,
  memberLoginDestination,
  profileNickname,
} from './policy.mjs';
import {IDLE_MS, SESSION_COOKIE_AGE, sealIdle, readIdle} from './idle-session.mjs';
import {HTML, METHOD_NOT_ALLOWED, isRead, parseCookies, readBody, secureEqual} from './http.mjs';
import {loginPage} from '../views/pages.mjs';

const COOKIES = ['kh_access', 'kh_refresh', 'kh_local', 'kh_idle'];
const ROLES = ['reader', 'editor', 'selectstar_reader'];
const LOGIN_LIMIT = 8; // tries per address in 10 minutes
const unavailable = () => new Error('Authentication is temporarily unavailable');
const isOutage = response => response?.status === 429 || response?.status >= 500;

export function createAuth({environment, fetcher, clock, localPreview, send, redirect}) {
  const localToken = randomBytes(32).toString('hex');
  const loginAttempts = new Map(); // address -> recent attempt times
  const refreshFlights = new Map(); // refresh token -> pending refresh, so parallel requests share one
  const configured = Boolean(environment.SUPABASE_URL && environment.SUPABASE_ANON_KEY);
  const supabaseBase = configured ? environment.SUPABASE_URL.replace(/\/$/, '') : '';
  const secure = environment.NODE_ENV === 'production' || environment.VERCEL ? '; Secure' : '';

  /** Supabase request with the project key and a 12 second limit. */
  const authFetch = (url, options = {}) =>
    fetcher(supabaseBase + url, {
      ...options,
      signal: AbortSignal.timeout(12000),
      headers: {apikey: environment.SUPABASE_ANON_KEY || '', ...options.headers},
    });
  const bearer = token => ({Authorization: `Bearer ${token}`});

  const preview = req =>
    previewAllowed({
      enabled: localPreview && environment.LOCAL_WORK_PREVIEW !== '0',
      development: environment.NODE_ENV === 'development',
      vercel: Boolean(environment.VERCEL),
      host: req.headers.host,
      address: req.socket?.remoteAddress,
    });

  const setCookie = (name, value, maxAge = 3600) =>
    `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
  const clearedCookies = () => COOKIES.map(name => setCookie(name, '', 0));

  // Several helpers may set cookies during one request; keep the last value of each.
  function queueCookies(res, values) {
    res.authCookies ??= new Map();
    for (const value of values) res.authCookies.set(value.split('=')[0], value);
    res.setHeader('Set-Cookie', [...res.authCookies.values()]);
  }
  function clearSession(res) {
    res.siteSession = null;
    queueCookies(res, clearedCookies());
  }
  function setActivity(res, lastActive) {
    const session = res.siteSession;
    session.lastActive = lastActive;
    session.expiresAt = lastActive + IDLE_MS;
    const idle = sealIdle(lastActive, session.refreshToken || session.token);
    const values = [setCookie('kh_idle', idle, SESSION_COOKIE_AGE)];
    if (session.refreshToken)
      values.push(setCookie('kh_refresh', session.refreshToken, SESSION_COOKIE_AGE));
    queueCookies(res, values);
  }

  async function membershipOf(token) {
    const response = await authFetch('/rest/v1/workspace_members?select=*&active=eq.true', {
      headers: bearer(token),
    });
    if (isOutage(response)) throw unavailable();
    if (!response.ok) return null;
    const rows = await response.json();
    const membership = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    return ROLES.includes(membership?.role) ? membership : null;
  }

  const userAndMembership = token =>
    Promise.all([authFetch('/auth/v1/user', {headers: bearer(token)}), membershipOf(token)]);

  function refreshSession(refreshToken) {
    if (!refreshFlights.has(refreshToken)) {
      const pending = (async () => {
        const result = await authFetch('/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({refresh_token: refreshToken}),
        });
        if (isOutage(result)) throw unavailable();
        if (!result.ok) return null;
        const session = await result.json();
        const valid = token => typeof token === 'string' && token;
        return valid(session.access_token) && valid(session.refresh_token) ? session : null;
      })();
      refreshFlights.set(refreshToken, pending);
      pending.finally(() => refreshFlights.delete(refreshToken)).catch(() => {});
    }
    return refreshFlights.get(refreshToken);
  }

  /**
   * Who is asking? Returns null for a visitor, or
   * {mode, role, isOwner, userId, token, email, nickname} for a member.
   */
  async function authorize(req, res) {
    const cookies = parseCookies(req),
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
      refreshed = null,
      response,
      membership;
    if (token) [response, membership] = await userAndMembership(token);
    if ((!token || response.status === 401) && refreshToken) {
      refreshed = await refreshSession(refreshToken);
      if (!refreshed) return null;
      token = refreshed.access_token;
      refreshToken = refreshed.refresh_token;
      [response, membership] = await userAndMembership(token);
    }
    if (isOutage(response)) throw unavailable();
    if (!response?.ok) return null;
    const user = await response.json();
    if (!membership || membership.user_id !== user.id) return null;
    // Recheck after upstream calls, so a slow refresh cannot revive an idle session.
    if (idle && clock() >= idle.expiresAt) {
      clearSession(res);
      return null;
    }

    const lastActive = idle?.lastActive ?? now;
    res.siteSession = {
      token,
      refreshToken,
      userId: user.id,
      selectstarOnly: isSelectstarReader(membership),
      lastActive,
      expiresAt: lastActive + IDLE_MS,
    };
    if (refreshed) {
      const maxAge = Math.max(1, Math.min(3600, Number(refreshed.expires_in) || 3600));
      queueCookies(res, [setCookie('kh_access', token, maxAge)]);
    }
    // Opening a page counts as activity; background requests and prefetches do not.
    const purpose = String(req.headers['sec-purpose'] || req.headers.purpose || '');
    const navigation =
      req.method === 'GET' &&
      req.headers['sec-fetch-dest'] === 'document' &&
      !/prefetch|prerender/i.test(purpose);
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

  /** Same as authorize, but a Selectstar-only account gets 403 outside Selectstar. */
  async function authorizeOutsideSelectstar(req, res) {
    const access = await authorize(req, res);
    if (isSelectstarReader(access))
      throw Object.assign(new Error('Selectstar access only'), {status: 403});
    return access;
  }

  const loginScreen = (req, next, message = '') =>
    loginPage({configured, preview: preview(req), next, message});

  async function login(req, res) {
    if (!configured) return send(res, 503, {error: '인증 설정 전입니다.'});
    const address = req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const recent = (loginAttempts.get(address) || []).filter(t => now - t < 600000);
    if (recent.length >= LOGIN_LIMIT) return send(res, 429, {error: '잠시 후 다시 시도해 주세요.'});
    recent.push(now);
    loginAttempts.set(address, recent);
    if (loginAttempts.size > 500) loginAttempts.delete(loginAttempts.keys().next().value);

    const raw = await readBody(req, 16384);
    const values = String(req.headers['content-type'] || '').includes('application/json')
      ? JSON.parse(raw)
      : Object.fromEntries(new URLSearchParams(raw));
    const spaceHome =
      values.space === 'personal' ? '/personal' : values.space === 'work' ? '/work' : '/';
    const next = safeLoginDestination(values.next || spaceHome);

    const result = await authFetch('/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: values.email, password: values.password}),
    });
    if (!result.ok)
      return send(res, 401, loginScreen(req, next, '이메일 또는 비밀번호를 확인해 주세요.'), HTML);
    const session = await result.json();
    const membership = await membershipOf(session.access_token);
    if (!membership || membership.user_id !== session.user?.id)
      return send(
        res,
        403,
        loginScreen(req, next, '이 계정에는 업무 공간 접근 권한이 없습니다.'),
        HTML,
      );
    const idle = sealIdle(clock(), session.refresh_token || session.access_token);
    return redirect(res, memberLoginDestination(next, membership), [
      setCookie('kh_access', session.access_token),
      setCookie('kh_refresh', session.refresh_token, SESSION_COOKIE_AGE),
      setCookie('kh_idle', idle, SESSION_COOKIE_AGE),
    ]);
  }

  async function logout(req, res) {
    const token = parseCookies(req).kh_access;
    if (token && configured)
      await authFetch('/auth/v1/logout', {method: 'POST', headers: bearer(token)}).catch(() => {});
    res.setHeader('Clear-Site-Data', '"cache", "storage"');
    return redirect(res, '/', clearedCookies());
  }

  // The page's idle timer asks to log out; refuse while another tab was active more recently.
  function idleLogout(req, res) {
    const cookies = parseCookies(req),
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

  // The page reports the last time the visitor typed or clicked.
  async function activity(req, res) {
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
      incoming = JSON.parse((await readBody(req, 1024)) || '{}');
    } catch {
      return send(res, 400, {error: '활동 시간을 확인해 주세요.'});
    }
    const now = clock();
    const time = incoming?.lastActivity;
    if (!Number.isSafeInteger(time) || time > now + 60000 || time < now - IDLE_MS)
      return send(res, 400, {error: '활동 시간을 확인해 주세요.'});
    setActivity(res, Math.max(res.siteSession.lastActive, Math.min(now, time)));
    const {lastActive, expiresAt} = res.siteSession;
    return send(res, 200, {lastActive, expiresAt, serverNow: clock()});
  }

  async function loginRoute(req, res, url) {
    if (!isRead(req)) return send(res, 405, METHOD_NOT_ALLOWED);
    const next = safeLoginDestination(url.searchParams.get('next'));
    const access = await authorize(req, res);
    if (access) return redirect(res, memberLoginDestination(next, access));
    const message =
      url.searchParams.get('reason') === 'idle'
        ? '3시간 동안 활동이 없어 로그아웃되었습니다. 다시 로그인해 주세요.'
        : '';
    return send(res, 200, req.method === 'HEAD' ? '' : loginScreen(req, next, message), HTML);
  }

  /** Routes under /api/auth and the /login page. Returns true when it answered. */
  async function handleAuth(req, res, url) {
    const p = url.pathname,
      post = req.method === 'POST';
    if (p === '/api/auth/idle-logout' && post) await idleLogout(req, res);
    else if (p === '/api/auth/activity' && post) await activity(req, res);
    else if (p === '/api/auth/login' && post) await login(req, res);
    else if (p === '/api/auth/logout' && post) await logout(req, res);
    else if (p === '/login' || p === '/login/') await loginRoute(req, res, url);
    else return false;
    return true;
  }

  return {
    configured,
    preview,
    localToken,
    authFetch,
    bearer,
    setCookie,
    authorize,
    authorizeOutsideSelectstar,
    handleAuth,
  };
}
