// Content-Security-Policy: the second line of defence against injected script (XSS).
// The browser runs only this site's script files and the few inline snippets hashed below, so
// HTML slipped into a page cannot run code.
import {readFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
// Files in this repository whose inline scripts are part of our own pages.
const SOURCES = [
  'views/pages.mjs',
  'views/work-shell.mjs',
  ...readdirSync(root + 'views')
    .filter(name => name.endsWith('.html'))
    .map(name => 'views/' + name),
  'work/app/index.html',
  'work/expenses/index.html',
];
// Written per request by server/page-routes.mjs; it has only these two forms.
const RESUME_SESSIONS = [true, false].map(
  value => `window.RESUME_SESSION={authenticated:${value}};`,
);

// The Google Calendar callback page (server/calendar/google.mjs) submits itself.
const GOOGLE_CALLBACK =
  "history.replaceState(null,'','/api/calendar/google/callback');document.forms[0].submit();";

const inlineScripts = text =>
  [...text.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(match => match[1])
    .filter(body => body && !body.includes('${'));

const HASHES = [
  ...new Set([
    ...SOURCES.flatMap(file => inlineScripts(readFileSync(root + file, 'utf8'))),
    ...RESUME_SESSIONS,
    GOOGLE_CALLBACK,
  ]),
].map(body => `'sha256-${createHash('sha256').update(body).digest('base64')}'`);

const originOf = value => {
  try {
    return new URL(value).origin;
  } catch {
    return '';
  }
};

/** The policy for one request path. Demos are self-contained pages with their own inline code. */
export function contentSecurityPolicy(pathname, environment) {
  const demo = pathname.startsWith('/work/demos/');
  const storage = originOf(environment.SUPABASE_URL);
  return [
    "default-src 'self'",
    demo ? "script-src 'self' 'unsafe-inline'" : `script-src 'self' ${HASHES.join(' ')}`,
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
    "font-src 'self' data: https://cdn.jsdelivr.net https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    `connect-src 'self' ${storage}`.trim(),
    "frame-src 'self' blob:",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
