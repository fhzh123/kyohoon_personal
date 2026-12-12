// Small HTTP helpers every route uses: sending answers, reading request bodies and cookies,
// and serving files from one folder without letting a path escape it.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash, timingSafeEqual} from 'node:crypto';
import {gzipSync, gunzipSync} from 'node:zlib';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {safeRelativePath} from './policy.mjs';
import {IDLE_MS} from './idle-session.mjs';
import {asset, versionAssetLinks} from './assets.mjs';
export {contentVersion} from './assets.mjs';

export const HTML = 'text/html; charset=utf-8';
export const JSON_TYPE = 'application/json; charset=utf-8';
export const MIME = {
  '.html': HTML,
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.json': JSON_TYPE,
  '.webmanifest': 'application/manifest+json',
  '.pdf': 'application/pdf',
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
export const NOT_FOUND = {error: '찾을 수 없습니다.'};
export const METHOD_NOT_ALLOWED = {error: '허용되지 않은 요청입니다.'};

export const isRead = req => req.method === 'GET' || req.method === 'HEAD';

/**
 * send(res, status, value, contentType?, extraHeaders?) writes one answer.
 * Answers are never cached unless extraHeaders says so. A signed-in HTML page also gets the
 * idle-logout script, and a Selectstar-only account loses the settings button.
 */
export function createSend({clock}) {
  return function send(res, status, value, contentType = JSON_TYPE, extras = {}) {
    if (contentType.startsWith('text/html') && value) {
      if (status === 200 && res.siteSession)
        value = withSessionScript(value, res.siteSession, clock(), extras['Content-Encoding']);
      const text = typeof value === 'string' || Buffer.isBuffer(value);
      if (text && !extras['Content-Encoding'] && !res.assetsVersioned)
        value = versionAssetLinks(String(value));
    }
    res.writeHead(status, {
      ...SECURITY_HEADERS,
      'Cache-Control': 'private, no-store, max-age=0',
      'Content-Type': contentType,
      ...extras,
    });
    if (value instanceof Readable) return pipeline(value, res);
    res.end(Buffer.isBuffer(value) || typeof value === 'string' ? value : JSON.stringify(value));
  };
}

function withSessionScript(value, session, now, encoding) {
  const key = createHash('sha256').update(session.userId).digest('hex').slice(0, 24);
  const script = `<script src="${asset('/session-activity.js')}" data-idle-ms="${IDLE_MS}" data-server-now="${now}" data-last-active="${session.lastActive}" data-session-key="${key}" defer></script>`;
  const gzipped = encoding === 'gzip';
  let html = gzipped ? gunzipSync(value).toString('utf8') : String(value);
  // Keep the settings link for every account so Selectstar accounts can also switch Display mode.
  html = html.replace(/<\/head>/i, script + '</head>');
  return gzipped ? gzipSync(Buffer.from(html)) : html;
}

/** Helpers built on send: redirects, HTML pages (empty for HEAD) and file serving. */
export function createResponders(send) {
  const redirect = (res, location, cookies) =>
    send(res, 303, '', 'text/plain', {
      Location: location,
      ...(cookies ? {'Set-Cookie': cookies} : {}),
    });

  const applyAppIcon = (html, req) => {
    if (typeof html !== 'string' || parseCookies(req).kh_app_icon !== 'ddyonning') return html;
    return html
      .replace(
        '<link rel="icon" href="/mascot/face-icon.png">',
        '<link rel="icon" href="/mascot/ddyonning-face-icon.png">',
      )
      .replace('href="/apple-touch-icon.png"', 'href="/apple-touch-icon-ddyonning.png"');
  };

  const page = (req, res, status, render) =>
    send(res, status, req.method === 'HEAD' ? '' : applyAppIcon(render(), req), HTML);

  async function serveFile(req, res, base, relative, headersFor) {
    const safe = safeRelativePath(relative);
    if (safe === null) return send(res, 404, NOT_FOUND);
    const resolved = path.resolve(base, safe);
    if (resolved !== base && !resolved.startsWith(base + path.sep))
      return send(res, 404, NOT_FOUND);
    let data;
    try {
      data = await readFile(resolved);
    } catch {
      return send(res, 404, NOT_FOUND);
    }
    const type = MIME[path.extname(resolved)] || 'application/octet-stream';
    return send(res, 200, req.method === 'HEAD' ? '' : data, type, headersFor?.(data) || {});
  }

  return {redirect, page, serveFile};
}

/** Reads a request body as text, failing with 413 above `max` bytes. */
export async function readBody(req, max) {
  // Vercel Node functions may already have parsed the incoming request body.
  if (req.body !== undefined) {
    const value = Buffer.isBuffer(req.body)
      ? req.body.toString('utf8')
      : typeof req.body === 'string'
        ? req.body
        : String(req.headers['content-type'] || '').includes('application/x-www-form-urlencoded')
          ? new URLSearchParams(req.body).toString()
          : JSON.stringify(req.body);
    if (Buffer.byteLength(value) > max) throw tooLarge();
    return value;
  }
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += Buffer.byteLength(chunk);
    if (length > max) throw tooLarge();
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

const tooLarge = () => Object.assign(new Error('too large'), {status: 413});

export function parseCookies(req) {
  return Object.fromEntries(
    String(req.headers.cookie || '')
      .split(';')
      .map(x => x.trim().split(/=(.*)/s))
      .filter(x => x.length > 1)
      .map(([name, value]) => [name, decodeCookie(value)]),
  );
}

function decodeCookie(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return '';
  }
}

/** Writes (POST, PUT, PATCH, DELETE) must come from this site's own pages. */
export function sameOrigin(req, environment) {
  const origin = req.headers.origin;
  if (!origin) return req.headers['sec-fetch-site'] !== 'cross-site';
  const protocol = environment.VERCEL || req.socket?.encrypted ? 'https:' : 'http:';
  try {
    return new URL(origin).origin === `${protocol}//${req.headers.host}`;
  } catch {
    return false;
  }
}

export function secureEqual(a, b) {
  const left = Buffer.from(a || '');
  const right = Buffer.from(b || '');
  return left.length === right.length && timingSafeEqual(left, right);
}
