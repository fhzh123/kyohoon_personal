// Pages built on the server (Home, Resume, Calendar, Today, Personal, Selectstar) and the two small
// APIs the home screen reads (weather and the owner's next plan).
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {isSelectstarReader, canManageHomeSettings, canAccessMarkdown} from './policy.mjs';
import {METHOD_NOT_ALLOWED, JSON_TYPE, isRead} from './http.mjs';
import {kstDay} from './today/routes.mjs';
import {loadHomeWeather, fetchSeoulForecast} from './home-weather.mjs';
import {nextPersonalPlan, planMessage, planShortMessage} from './home-plan.mjs';
import {
  homePage,
  workPage,
  demosPage,
  personalPage,
  markdownPage,
  accessDeniedPage,
} from '../views/pages.mjs';
import {travelPage} from '../views/travel.mjs';
import {galleryPage} from '../views/gallery.mjs';
import {calendarPage} from '../views/calendar.mjs';
import {todayPage} from '../views/today.mjs';

const DAY = 86_400_000;

export function pageRoutes({
  authorize,
  send,
  redirect,
  page,
  calendar,
  fetcher,
  clock,
  environment,
  rootDir,
}) {
  // Public pages still show who is signed in, but open for everyone if sign-in is unavailable.
  const visitor = (req, res) => authorize(req, res).catch(() => null);
  const denied = (req, res, access, which) =>
    page(req, res, 403, () =>
      accessDeniedPage({[which]: true, selectstarOnly: isSelectstarReader(access), access}),
    );

  // The home plan reads hourly codes the public weather answer leaves out; keep one copy for 10 minutes.
  let forecastCache = null;
  async function seoulForecast() {
    if (forecastCache && clock() - forecastCache.at < 600_000) return forecastCache.data;
    const data = await fetchSeoulForecast(fetcher);
    forecastCache = {at: clock(), data};
    return data;
  }

  const pages = {
    async '/'(req, res) {
      const access = await authorize(req, res);
      return page(req, res, 200, () =>
        homePage({
          authenticated: Boolean(access),
          selectstarOnly: isSelectstarReader(access),
          markdownAllowed: !access || canAccessMarkdown(access),
          manageHome: canManageHomeSettings(access),
          access,
        }),
      );
    },

    // The public CV is a prebuilt page; the server only tells it whether to show the Home link.
    async '/resume'(req, res) {
      const access = await authorize(req, res);
      const html = await readFile(path.join(rootDir, 'public/resume/index.html'), 'utf8');
      const session = `<script>window.RESUME_SESSION={authenticated:${Boolean(access)}};</script>`;
      return page(req, res, 200, () => html.replace('<head>', '<head>' + session));
    },

    // Calendar is the owner's schedule: anyone sees the link, only the owner gets in.
    // The local dev server alone opens it without signing in, with sample events.
    async '/calendar'(req, res) {
      const access = await visitor(req, res);
      const draft = environment.NODE_ENV === 'development' && !environment.VERCEL;
      if (!draft && !access) return redirect(res, '/login?next=%2Fcalendar');
      if (access && !canManageHomeSettings(access)) return denied(req, res, access, 'calendar');
      return page(req, res, 200, () => calendarPage(access));
    },

    // Today is the owner's day: routines, to-dos, links, the schedule and starred deadlines.
    async '/today'(req, res) {
      const access = await visitor(req, res);
      if (!access) return redirect(res, '/login?next=%2Ftoday');
      if (!canManageHomeSettings(access)) return denied(req, res, access, 'today');
      return page(req, res, 200, () => todayPage(access));
    },

    async '/personal'(req, res) {
      const access = await visitor(req, res);
      return page(req, res, 200, () => personalPage(access));
    },

    // The ledger (가계부) is the owner's money: only the owner gets in.
    async '/personal/ledger'(req, res) {
      // A sign-in outage is an error page (5xx), not a trip to the login page.
      const access = await authorize(req, res);
      if (!access) return redirect(res, '/login?next=%2Fpersonal%2Fledger');
      if (!canManageHomeSettings(access)) return denied(req, res, access, 'ledger');
      // views/ledger.mjs comes from the front-end branch; it is loaded here so the rest of the site
      // keeps working until it is merged.
      const {ledgerPage} = await import('../views/ledger.mjs');
      return page(req, res, 200, () => ledgerPage(access));
    },

    async '/personal/gallery'(req, res) {
      const access = await visitor(req, res);
      return page(req, res, 200, () => galleryPage(access));
    },

    async '/personal/travel'(req, res) {
      const access = await visitor(req, res);
      return page(req, res, 200, () => travelPage(isSelectstarReader(access) ? null : access));
    },

    async '/personal/markdown'(req, res) {
      const access = await authorize(req, res);
      if (access && !canAccessMarkdown(access)) return denied(req, res, access, 'markdown');
      return page(req, res, access ? 200 : 401, () => markdownPage(access));
    },

    // Demos are public (Resume links to them); the Selectstar menu shows only after signing in.
    async '/work/demos'(req, res) {
      const access = await visitor(req, res);
      return page(req, res, 200, () => demosPage(access));
    },

    async '/work'(req, res, url) {
      const access = await authorize(req, res);
      if (!access)
        return redirect(res, '/login?next=' + encodeURIComponent(url.pathname + url.search));
      return page(req, res, 200, () => workPage(access));
    },
  };

  async function homeWeather(req, res) {
    if (!isRead(req)) return send(res, 405, METHOD_NOT_ALLOWED);
    const forecast = await loadHomeWeather(fetcher, clock()).catch(() => null);
    if (!forecast) return send(res, 503, {error: '날씨를 불러올 수 없습니다.'});
    return send(res, 200, req.method === 'HEAD' ? '' : forecast, JSON_TYPE, {
      'Cache-Control': 'public, max-age=120',
      'Vercel-CDN-Cache-Control': 'public, s-maxage=600',
    });
  }

  // The owner's next Personal appointment (today or tomorrow) for the home mascot. Never cached publicly.
  async function homePlan(req, res) {
    if (req.method !== 'GET') return send(res, 405, METHOD_NOT_ALLOWED);
    const access = await visitor(req, res);
    if (!access) return send(res, 401, {error: '로그인 후 볼 수 있습니다.'});
    if (!canManageHomeSettings(access)) return send(res, 403, {error: '소유자만 볼 수 있습니다.'});
    const now = clock(),
      date = kstDay(now);
    const start = Date.parse(date + 'T00:00:00+09:00');
    const schedule = await calendar.eventsBetween(access, start, start + 2 * DAY).catch(() => null);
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

  return async function handlePages(req, res, url) {
    const p = url.pathname;
    if (p === '/api/home-weather') await homeWeather(req, res);
    else if (p === '/api/home-plan') await homePlan(req, res);
    else {
      const render = pages[p.length > 1 ? p.replace(/\/$/, '') : p];
      if (!render) return false;
      if (!isRead(req)) send(res, 405, METHOD_NOT_ALLOWED);
      else await render(req, res, url);
    }
    return true;
  };
}
