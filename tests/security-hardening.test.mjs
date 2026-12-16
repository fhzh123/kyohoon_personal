import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createHandler} from '../server/app.mjs';

const environment = {
  NODE_ENV: 'production',
  SUPABASE_URL: 'https://fixture.invalid',
  SUPABASE_ANON_KEY: 'public-fixture',
};
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {status, headers: {'Content-Type': 'application/json'}});

async function request(
  handler,
  url,
  {method = 'GET', body, headers = {}, address = '10.0.0.1'} = {},
) {
  const req = Readable.from(body ? [new URLSearchParams(body).toString()] : []);
  Object.assign(req, {
    url,
    method,
    headers: {
      host: 'fixture.invalid',
      'content-type': 'application/x-www-form-urlencoded',
      ...headers,
    },
    socket: {remoteAddress: address},
  });
  const res = {
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    writeHead(status, values) {
      this.status = status;
      for (const [k, v] of Object.entries(values)) this.setHeader(k, v);
    },
    end(text) {
      this.text = String(text ?? '');
    },
  };
  await handler(req, res);
  return res;
}
const cookieHeader = res =>
  []
    .concat(res.headers['set-cookie'] || [])
    .filter(c => !/Max-Age=0/.test(c))
    .map(c => c.split(';')[0])
    .join('; ');

const credentials = {email: 'owner@example.com', password: 'pw', next: '/work'};

test('login attempts are counted per visitor address that Vercel reports', async () => {
  const fetcher = async () => json({}, 400);
  const handler = createHandler({environment: {...environment, VERCEL: '1'}, fetcher});
  const attempt = ip =>
    request(handler, '/api/auth/login', {
      method: 'POST',
      body: credentials,
      headers: {'x-real-ip': ip},
      address: '127.0.0.1',
    });
  for (let i = 0; i < 8; i++) assert.equal((await attempt('1.1.1.1')).status, 401);
  assert.equal((await attempt('1.1.1.1')).status, 429);
  assert.equal((await attempt('2.2.2.2')).status, 401, 'another visitor is not locked out');
});

test('a self-hosted server ignores an address header the visitor can forge', async () => {
  const handler = createHandler({environment, fetcher: async () => json({}, 400)});
  const attempt = ip =>
    request(handler, '/api/auth/login', {
      method: 'POST',
      body: credentials,
      headers: {'x-real-ip': ip},
    });
  for (let i = 0; i < 8; i++) await attempt(`9.9.9.${i}`);
  assert.equal((await attempt('9.9.9.99')).status, 429);
});

test('every inline script on our pages is allowed by the security policy, and nothing else', async () => {
  const handler = createHandler({
    environment: {NODE_ENV: 'development'},
    localPreview: true,
  });
  const opened = await request(handler, '/work/preview', {
    address: '127.0.0.1',
    headers: {host: 'localhost:3000'},
  });
  const headers = {host: 'localhost:3000', cookie: cookieHeader(opened)};
  for (const route of [
    '/',
    '/login',
    '/personal',
    '/personal/ledger',
    '/personal/travel',
    '/personal/gallery',
    '/personal/markdown',
    '/calendar',
    '/today',
    '/work',
    '/work/app/index.html',
    '/work/expenses/index.html',
    '/work/team-resources',
    '/work/council',
    '/work/automations',
    '/paper',
    '/settings',
    '/resume',
    '/work/demos',
  ]) {
    const page = await request(handler, route, {address: '127.0.0.1', headers});
    const policy = page.headers['content-security-policy'];
    assert.ok(policy, `${route} has a policy`);
    const scripts = policy.split(';').find(part => part.trim().startsWith('script-src '));
    assert.doesNotMatch(scripts, /unsafe-inline|unsafe-eval/, route);
    for (const [, attributes, body] of page.text.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
      if (/\ssrc=|application\/(?:ld\+)?json/.test(attributes)) continue;
      const hash = createHash('sha256').update(body).digest('base64');
      assert.ok(scripts.includes(`'sha256-${hash}'`), `${route}: ${body.slice(0, 60)}`);
    }
    assert.doesNotMatch(page.text, /<[a-z][^>]*\son[a-z]+=["']/i, `${route}: inline handler`);
  }
});

test('the policy closes plugins and framing, and demos keep their own scripts', async () => {
  const handler = createHandler({environment});
  const home = (await request(handler, '/')).headers['content-security-policy'];
  for (const part of ["object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'"])
    assert.ok(home.includes(part), part);
  assert.ok(home.includes('https://fixture.invalid'), 'uploads go straight to Supabase');
  const demo = await request(handler, '/work/demos/ontology/');
  assert.match(demo.headers['content-security-policy'], /script-src 'self' 'unsafe-inline'/);
});

test('the hardening SQL narrows what the server already refuses', async () => {
  const sql = await readFile(
    new URL('../supabase/security-hardening.sql', import.meta.url),
    'utf8',
  );
  assert.match(sql, /selectstar_reader/);
  assert.match(sql, /markdown_images_member_read[\s\S]*?is_site_owner\(\)/);
});

test('the Google Calendar callback page may still submit itself', async () => {
  const handler = createHandler({environment});
  const page = await request(handler, '/api/calendar/google/callback?code=a&state=b');
  assert.equal(page.status, 200);
  const [, body] = page.text.match(/<script>([\s\S]*?)<\/script>/);
  const hash = createHash('sha256').update(body).digest('base64');
  assert.ok(page.headers['content-security-policy'].includes(`'sha256-${hash}'`));
});
