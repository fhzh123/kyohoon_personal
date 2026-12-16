// The one request handler behind both the local server (server/dev.mjs) and Vercel (api/index.mjs).
// It checks the method and origin, then asks each group of routes in turn whether the request is
// theirs. Anything left over is a file from public/. Every private route checks the visitor
// itself before reading any data or file.
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {accessDeniedPage} from '../views/pages.mjs';
import {
  createSend,
  createResponders,
  readBody,
  sameOrigin,
  METHOD_NOT_ALLOWED,
  isRead,
} from './http.mjs';
import {createAuth} from './auth.mjs';
import {contentSecurityPolicy} from './csp.mjs';
import {pageRoutes} from './page-routes.mjs';
import {researchJournalRoutes} from './research-journal.mjs';
import {demoRoutes} from './work/demos.mjs';
import {teamResourceRoutes} from './work/team-resources.mjs';
import {expenseRoutes} from './work/expenses.mjs';
import {councilRoutes} from './work/council.mjs';
import {automationRoutes} from './work/automations.mjs';
import {apiUsageRoutes} from './work/api-usage.mjs';
import {paperRoutes} from './paper/routes.mjs';
import {appearanceRoutes} from './appearance-routes.mjs';
import {travelRoutes} from './travel-routes.mjs';
import {markdownRoutes} from './markdown/routes.mjs';
import {calendarRoutes} from './calendar/routes.mjs';
import {todayRoutes} from './today/routes.mjs';
import {ledgerRoutes} from './ledger/routes.mjs';
import {createLedgerReader} from './ledger/links.mjs';
import {storageUsageRoutes} from './storage-usage.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];
// PATCH and DELETE are only used for single documents, calendar entries, Today tasks and ledger transactions.
const allowsPatchAndDelete = p =>
  p === '/api/markdown' ||
  p.startsWith('/api/markdown/') ||
  p.startsWith('/api/calendar/entries/') ||
  p.startsWith('/api/today/tasks/') ||
  p.startsWith('/api/ledger/transactions/') ||
  p.startsWith('/api/ledger/receipts/');

export function createHandler({
  localPreview = false,
  rootDir = root,
  environment = process.env,
  fetcher = fetch,
  clock = () => Date.now(),
} = {}) {
  const send = createSend({clock});
  const {redirect, page, serveFile} = createResponders(send);
  const auth = createAuth({environment, fetcher, clock, localPreview, send, redirect});
  const {authorize, authorizeOutsideSelectstar, authFetch, bearer} = auth;
  // What most route groups need. Paper, settings and travel refuse Selectstar-only accounts.
  const shared = {
    authorize,
    authFetch,
    bearer,
    send,
    body: readBody,
    redirect,
    rootDir,
    environment,
  };
  const outsideSelectstar = {...shared, authorize: authorizeOutsideSelectstar};

  // The ledger as other pages read it: bill days in the Calendar, today's bills in Today.
  const ledger = createLedgerReader(shared);
  const calendar = calendarRoutes({...shared, fetcher, clock, ledger});
  // Each group answers only its own addresses, so the order matters only where they share a
  // prefix: Paper owns /api/settings/llm, Appearance, Travel and Storage usage own their own /api/settings/*.
  const routes = [
    auth.handleAuth,
    pageRoutes({...shared, page, calendar, fetcher, clock}),
    researchJournalRoutes({
      ...shared,
      serveFile,
      preview: auth.preview,
      localToken: auth.localToken,
      setCookie: auth.setCookie,
    }),
    calendar,
    todayRoutes({...shared, clock, calendar, ledger}),
    ledgerRoutes({...shared, fetcher, clock}),
    appearanceRoutes(shared),
    travelRoutes(outsideSelectstar),
    storageUsageRoutes({...shared, fetcher, clock}),
    paperRoutes({...shared, fetcher}),
    markdownRoutes(shared),
    demoRoutes(shared),
    expenseRoutes({...shared, serveFile}),
    teamResourceRoutes(shared),
    councilRoutes({...shared, fetcher}),
    automationRoutes({...shared, clock}),
    apiUsageRoutes({...shared, clock}),
  ];

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://local.invalid');
      const p = url.pathname;
      // Routes that answer with their own stricter policy override this one.
      res.setHeader?.('Content-Security-Policy', contentSecurityPolicy(p, environment));
      const allowed =
        ['GET', 'HEAD', 'POST', 'PUT'].includes(req.method) ||
        (['PATCH', 'DELETE'].includes(req.method) && allowsPatchAndDelete(p));
      if (!allowed) return send(res, 405, METHOD_NOT_ALLOWED);
      if (WRITE_METHODS.includes(req.method) && !sameOrigin(req, environment))
        return send(res, 403, {error: '다른 출처의 요청은 허용되지 않습니다.'});

      for (const route of routes) if (await route(req, res, url)) return;

      // Only public/ is exposed. Never project files, source, private data or docs.
      if (!isRead(req)) return send(res, 405, METHOD_NOT_ALLOWED);
      return serveFile(req, res, path.join(rootDir, 'public'), p);
    } catch (error) {
      // Never log passwords, tokens, upstream bodies, file contents or private filenames.
      const status = error?.status || 503;
      const p = String(req.url || '').split('?')[0];
      const selectstarOnly = ['/paper', '/paper/', '/settings', '/settings/'].includes(p);
      if (status === 403 && selectstarOnly && isRead(req))
        return page(req, res, 403, () => accessDeniedPage({selectstarOnly: true}));
      const message =
        status === 413
          ? '요청이 너무 큽니다.'
          : '요청을 처리하지 못했습니다. 설정과 연결 상태를 확인해 주세요.';
      return send(res, status, {error: message});
    }
  };
}
