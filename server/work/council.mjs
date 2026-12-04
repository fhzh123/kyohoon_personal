// 노사협의회 설문 대시보드. 화면과 데이터는 사이트 주인만 엽니다 (canViewCouncil).
// 응답은 구글 시트의 Apps Script가 /api/council/webhook으로 보내 주고, 새 응답이면 등록한 기기에 알림을 보냅니다.
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import path from 'node:path';
import {createHash, timingSafeEqual} from 'node:crypto';
import {withWorkSiteBar, accessDeniedPage} from '../../views/pages.mjs';
import {canViewCouncil, isSelectstarReader} from '../policy.mjs';
import {sendPush} from './web-push.mjs';
import {sheetRowsToRaw} from '../../public/council/analysis.js';

const PAGE = '/work/council';
const TOPICS = new Set(['vision', 'people', 'work', 'food', 'welfare', 'office', 'council', 'other']);
const INTERVIEW = new Set(['candidate', 'need', 'none', 'done']);
const html = 'text/html; charset=utf-8';

export const responseId = (submittedAt, email) => createHash('sha256').update(`${submittedAt}|${String(email || '').toLowerCase()}`).digest('hex').slice(0, 24);

/** Apps Script가 보낸 행을 검사하고 저장할 모양으로 바꿉니다. */
export function cleanIncoming(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw Object.assign(new Error('rows'), {status: 400});
  return rows.map(row => {
    const submittedAt = new Date(row?.submittedAt);
    const values = row?.values;
    if (Number.isNaN(submittedAt.getTime()) || !values || typeof values !== 'object' || Array.isArray(values)) throw Object.assign(new Error('row'), {status: 400});
    const entries = Object.entries(values).slice(0, 60).map(([k, v]) => [String(k).slice(0, 300), String(v ?? '').slice(0, 20000)]);
    const email = String(row.email ?? values['Email Address'] ?? '').slice(0, 200);
    const iso = submittedAt.toISOString();
    return {id: responseId(iso, email), submittedAt: iso, email, values: Object.fromEntries(entries)};
  });
}

export function councilRoutes({authorize, authFetch, bearer, send, body, redirect, rootDir, environment = {}, fetcher = fetch}) {
  const local = dir => path.join(rootDir, 'private/council', dir);
  const readJson = async (file, fallback) => { try { return JSON.parse(await readFile(local(file), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; } };
  const writeJson = async (file, value) => { await mkdir(local(''), {recursive: true}); await writeFile(local(file) + '.tmp', JSON.stringify(value, null, 2)); await rename(local(file) + '.tmp', local(file)); };
  let writes = Promise.resolve();
  const queue = fn => { const op = writes.then(fn); writes = op.catch(() => {}); return op; };
  const supabase = Boolean(environment.SUPABASE_URL && environment.SUPABASE_ANON_KEY);
  const vapid = environment.VAPID_PUBLIC_KEY && environment.VAPID_PRIVATE_KEY
    ? {publicKey: environment.VAPID_PUBLIC_KEY, privateKey: environment.VAPID_PRIVATE_KEY, subject: environment.VAPID_SUBJECT || 'mailto:owner@kyohoon.app'} : null;

  async function loadLocal() {
    const sheet = await readJson('sheet.json', null);
    const fromSheet = (sheet?.values ? sheetRowsToRaw(sheet.values) : []).map(r => ({...r, id: responseId(new Date(r.submittedAt).toISOString(), r.email)}));
    const fromHook = await readJson('responses.json', []);
    const byId = new Map([...fromSheet, ...fromHook].map(r => [r.id, r]));
    return {responses: [...byId.values()], reviews: await readJson('reviews.json', {}), subscriptions: await readJson('subscriptions.json', [])};
  }

  async function ingest(secret, rows) {
    if (supabase) {
      const result = await authFetch('/rest/v1/rpc/council_ingest', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({p_secret: secret, p_rows: rows})});
      if (result.status === 401 || result.status === 403 || result.status === 400) return null;
      if (!result.ok) throw Object.assign(new Error('ingest'), {status: 503});
      return result.json();
    }
    // 로컬 개발용: Supabase 없이 .env.local의 COUNCIL_WEBHOOK_SECRET과 비교합니다.
    const expected = Buffer.from(environment.COUNCIL_WEBHOOK_SECRET || '');
    const given = Buffer.from(String(secret || ''));
    if (expected.length < 24 || expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    return queue(async () => {
      const saved = await readJson('responses.json', []);
      const known = new Set((await loadLocal()).responses.map(r => r.id));
      const inserted = rows.filter(r => !known.has(r.id)).length;
      const byId = new Map([...saved, ...rows].map(r => [r.id, r]));
      await writeJson('responses.json', [...byId.values()]);
      return {inserted, total: known.size + inserted, subscriptions: await readJson('subscriptions.json', [])};
    });
  }

  return async (req, res, url) => {
    const {pathname} = url;
    if (pathname === '/api/council/webhook') {
      if (req.method !== 'POST') { send(res, 405, {error: '허용되지 않은 요청입니다.'}); return true; }
      const input = JSON.parse(await body(req, 2 * 1024 * 1024) || '{}');
      const rows = cleanIncoming(input.rows);
      const result = await ingest(req.headers['x-council-secret'], rows);
      if (!result) { send(res, 401, {error: '비밀값이 맞지 않습니다.'}); return true; }
      let notified = 0;
      if (result.inserted > 0 && vapid && result.subscriptions?.length) {
        const message = {title: '노사협의회 설문', body: result.inserted === 1 ? `새 응답이 들어왔습니다. 지금까지 ${result.total}건입니다.` : `새 응답 ${result.inserted}건이 들어왔습니다. 지금까지 ${result.total}건입니다.`, url: PAGE};
        const pushed = await sendPush(result.subscriptions, message, vapid, fetcher);
        notified = pushed.sent;
        if (supabase) await Promise.all(pushed.gone.map(endpoint => authFetch('/rest/v1/rpc/council_forget_subscription', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({p_secret: req.headers['x-council-secret'], p_endpoint: endpoint})}).catch(() => null)));
      }
      send(res, 200, {ok: true, inserted: result.inserted, total: result.total, notified});
      return true;
    }

    const isPage = pathname === PAGE || pathname === PAGE + '/';
    if (!isPage && !pathname.startsWith('/api/council')) return false;

    const access = await authorize(req, res);
    if (!access) {
      if (isPage && ['GET', 'HEAD'].includes(req.method)) redirect(res, '/login?next=' + encodeURIComponent(PAGE));
      else send(res, 401, {error: '로그인해 주세요.'});
      return true;
    }
    if (!canViewCouncil(access)) {
      if (isPage) send(res, 403, req.method === 'HEAD' ? '' : accessDeniedPage({council: true, selectstarOnly: isSelectstarReader(access), access}), html);
      else send(res, 403, {error: '사이트 주인만 볼 수 있습니다.'});
      return true;
    }

    if (isPage) {
      if (!['GET', 'HEAD'].includes(req.method)) { send(res, 405, {error: '허용되지 않은 요청입니다.'}); return true; }
      const template = await readFile(new URL('../../views/council.html', import.meta.url), 'utf8');
      send(res, 200, req.method === 'HEAD' ? '' : withWorkSiteBar(template, access, PAGE), html);
      return true;
    }

    const upstream = async (p, options = {}) => {
      const result = await authFetch(p, {...options, headers: {...bearer(access.token), ...options.headers}});
      if (!result.ok) throw Object.assign(new Error('upstream'), {status: 503});
      return result;
    };

    if (pathname === '/api/council' && req.method === 'GET') {
      let responses, reviews, devices;
      if (access.mode === 'local') {
        const data = await loadLocal();
        ({responses, reviews} = data); devices = data.subscriptions.length;
      } else {
        const [r, v, s] = await Promise.all([
          upstream('/rest/v1/council_responses?select=id,submitted_at,email,answers&order=submitted_at.asc'),
          upstream('/rest/v1/council_reviews?select=opinion_id,topic,interview,note'),
          upstream('/rest/v1/council_push_subscriptions?select=endpoint'),
        ]);
        responses = (await r.json()).map(row => ({id: row.id, submittedAt: row.submitted_at, email: row.email, values: row.answers}));
        reviews = Object.fromEntries((await v.json()).map(row => [row.opinion_id, {topic: row.topic, interview: row.interview, note: row.note}]));
        devices = (await s.json()).length;
      }
      send(res, 200, {responses, reviews, push: {publicKey: vapid?.publicKey || null, devices}, sheetUrl: environment.COUNCIL_SHEET_URL || null});
      return true;
    }

    if (pathname === '/api/council/review' && req.method === 'PUT') {
      const input = JSON.parse(await body(req, 16 * 1024) || '{}');
      const id = String(input.opinionId || '');
      if (!/^[A-Za-z0-9|:+._@-]{8,120}$/.test(id)) { send(res, 400, {error: '의견을 찾을 수 없습니다.'}); return true; }
      const review = {
        topic: input.topic == null ? null : TOPICS.has(input.topic) ? input.topic : undefined,
        interview: input.interview == null ? null : INTERVIEW.has(input.interview) ? input.interview : undefined,
        note: String(input.note ?? '').slice(0, 2000),
      };
      if (review.topic === undefined || review.interview === undefined) { send(res, 400, {error: '값을 확인해 주세요.'}); return true; }
      if (access.mode === 'local') await queue(async () => { const all = await readJson('reviews.json', {}); all[id] = review; await writeJson('reviews.json', all); });
      else await upstream('/rest/v1/council_reviews?on_conflict=opinion_id', {method: 'POST', headers: {'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal'}, body: JSON.stringify({opinion_id: id, ...review, updated_at: new Date().toISOString()})});
      send(res, 200, {ok: true, review});
      return true;
    }

    if (pathname === '/api/council/push' && ['POST', 'DELETE'].includes(req.method)) {
      const input = JSON.parse(await body(req, 8 * 1024) || '{}');
      const endpoint = String(input.subscription?.endpoint || input.endpoint || '');
      if (!/^https:\/\/[^\s]{8,1000}$/.test(endpoint)) { send(res, 400, {error: '알림 주소가 올바르지 않습니다.'}); return true; }
      if (req.method === 'POST') {
        const row = {endpoint, p256dh: String(input.subscription?.keys?.p256dh || '').slice(0, 200), auth: String(input.subscription?.keys?.auth || '').slice(0, 100), label: String(input.label || '').slice(0, 120)};
        if (!row.p256dh || !row.auth) { send(res, 400, {error: '알림 키가 없습니다.'}); return true; }
        if (access.mode === 'local') await queue(async () => { const all = (await readJson('subscriptions.json', [])).filter(s => s.endpoint !== endpoint); all.push({endpoint, keys: {p256dh: row.p256dh, auth: row.auth}, label: row.label}); await writeJson('subscriptions.json', all); });
        else await upstream('/rest/v1/council_push_subscriptions?on_conflict=endpoint', {method: 'POST', headers: {'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal'}, body: JSON.stringify(row)});
      } else if (access.mode === 'local') {
        await queue(async () => writeJson('subscriptions.json', (await readJson('subscriptions.json', [])).filter(s => s.endpoint !== endpoint)));
      } else {
        await upstream(`/rest/v1/council_push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`, {method: 'DELETE', headers: {Prefer: 'return=minimal'}});
      }
      send(res, 200, {ok: true});
      return true;
    }

    send(res, 404, {error: '찾을 수 없습니다.'});
    return true;
  };
}
