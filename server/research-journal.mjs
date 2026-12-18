// The research journal (/work/app): its page, its saved state and its attachments.
// The journal's data lives in the Supabase `workspaces` row "research". The local dev server can
// instead open a copy in private/work/ through /work/preview.
import {readFile, writeFile, rename, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {safeRelativePath, validState, canEditWork} from './policy.mjs';
import {HTML, MIME, METHOD_NOT_ALLOWED, NOT_FOUND, isRead, contentVersion} from './http.mjs';
import {withWorkSiteBar} from '../views/pages.mjs';
import {versionAssetLinks} from './assets.mjs';

const CONFLICT = '다른 변경이 먼저 저장되었습니다.';

export function researchJournalRoutes({
  authorize,
  authFetch,
  bearer,
  send,
  redirect,
  serveFile,
  body,
  preview,
  localToken,
  setCookie,
  rootDir,
  environment,
}) {
  const privateFile = name => path.join(rootDir, 'private/work', name);
  const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
  // Local writes run one after another; the revision is checked inside this queue, never before it.
  let localWrites = Promise.resolve();

  const localEnvelope = () => readJson(privateFile('workspace-state.json'));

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
  const envelopeOf = row => ({
    revision: String(row.revision),
    state: row.state,
    updatedAt: row.updated_at,
  });

  async function stateEnvelope(access) {
    if (access.mode === 'local') return localEnvelope();
    return envelopeOf(await remoteRecord(access));
  }

  /** Everything the journal needs to start: its state, taxonomy and the original seed data. */
  async function bootstrapEnvelope(access) {
    let workspace, taxonomySource, legacySeed;
    if (access.mode === 'local') {
      [workspace, taxonomySource, legacySeed] = await Promise.all([
        localEnvelope(),
        readJson(privateFile('taxonomy-source.json')),
        readJson(privateFile('legacy-seed.json')),
      ]);
    } else {
      const row = await remoteRecord(access);
      workspace = envelopeOf(row);
      taxonomySource = row.taxonomy_source;
      legacySeed = row.legacy_seed;
    }
    const context = {
      mode: access.mode,
      storageKey: `kyohoon-work-${access.mode}-${access.userId}`,
      role: canEditWork(access) ? 'editor' : 'reader',
    };
    return {workspace, taxonomySource, legacySeed, context};
  }

  // Journal scripts and styles carry a hash of their content in ?v=, so the browser may keep
  // them (privately) until the content changes. Logging out clears the browser cache.
  const assetVersions = new Map();
  function assetVersion(name) {
    // Deployed files never change, so hash each one once; the local server rereads them while you edit.
    if (!environment.VERCEL) assetVersions.delete(name);
    if (!assetVersions.has(name))
      assetVersions.set(
        name,
        readFile(path.join(rootDir, 'work/app', name)).then(contentVersion, () => null),
      );
    return assetVersions.get(name);
  }
  const ASSET_LINK = /((?:href|src)=")([a-z0-9][a-z0-9.-]*\.(?:css|js))\?v=[^"]*"/g;
  async function versionAssets(html) {
    const names = [...new Set([...html.matchAll(ASSET_LINK)].map(m => m[2]))];
    const versions = new Map(
      await Promise.all(names.map(async name => [name, await assetVersion(name)])),
    );
    return html.replace(ASSET_LINK, (all, lead, name) =>
      versions.get(name) ? `${lead}${name}?v=${versions.get(name)}"` : all,
    );
  }

  async function journalPage(req, res, access, authTiming) {
    const dataStart = performance.now();
    const [html, value] = await Promise.all([
      readFile(path.join(rootDir, 'work/app/index.html'), 'utf8')
        .then(versionAssets)
        .then(versionAssetLinks),
      bootstrapEnvelope(access),
    ]);
    // Escape script delimiters before embedding confidential JSON in an authorized response.
    const json = JSON.stringify(value)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    const document = withWorkSiteBar(html, access, '/work/app/index.html').replace(
      '<!--WORK_INITIAL_DATA-->',
      () => `<script id="work-initial-data" type="application/json">${json}</script>`,
    );
    const dataTiming = `data;dur=${(performance.now() - dataStart).toFixed(1)}`;
    res.setHeader('Server-Timing', `${authTiming}, ${dataTiming}`);
    // Links were versioned above, before the (large) data went in; send need not scan it again.
    res.assetsVersioned = true;
    return send(res, 200, req.method === 'HEAD' ? '' : document, HTML);
  }

  async function saveState(req, res, access) {
    if (!canEditWork(access)) return send(res, 403, {error: '읽기 전용 계정입니다.'});
    const incoming = JSON.parse(await body(req, 5 * 1024 * 1024));
    if (!validState(incoming.state))
      return send(res, 400, {error: '업무 자료 형식이 올바르지 않습니다.'});
    if (access.mode === 'local') return saveLocalState(res, incoming);

    if (!/^\d+$/.test(String(incoming.revision)))
      return send(res, 409, {error: '자료를 새로 불러와 주세요.'});
    // Only the row that still has the revision the browser started from is updated.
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
          revision: Number(incoming.revision) + 1,
          updated_at: new Date().toISOString(),
        }),
      },
    );
    if (!result.ok) return send(res, 503, {error: '저장에 실패했습니다. 다시 시도해 주세요.'});
    const rows = await result.json();
    if (!rows.length) return send(res, 409, {error: CONFLICT, ...(await stateEnvelope(access))});
    return send(res, 200, envelopeOf(rows[0]));
  }

  function saveLocalState(res, incoming) {
    const operation = localWrites.then(async () => {
      const current = await localEnvelope();
      if (String(incoming.revision) !== String(current.revision))
        return send(res, 409, {error: CONFLICT, ...current});
      const next = {
        revision: randomUUID(),
        updatedAt: new Date().toISOString(),
        state: incoming.state,
      };
      const destination = privateFile('workspace-state.json');
      await mkdir(privateFile('backups'), {recursive: true});
      await writeFile(
        path.join(privateFile('backups'), `${Date.now()}-${randomUUID()}.json`),
        JSON.stringify(current),
      );
      await writeFile(destination + '.tmp', JSON.stringify(next, null, 2));
      await rename(destination + '.tmp', destination);
      return send(res, 200, next);
    });
    localWrites = operation.catch(() => {});
    return operation;
  }

  async function attachment(req, res, access, relative) {
    if (access.mode === 'local') return serveFile(req, res, privateFile('assets'), relative);
    const safe = safeRelativePath(relative);
    if (!safe) return send(res, 404, NOT_FOUND);
    const objectPath = safe.split('/').map(encodeURIComponent).join('/');
    const result = await authFetch(
      `/storage/v1/object/authenticated/work-attachments/research/${objectPath}`,
      {headers: bearer(access.token)},
    );
    if (!result.ok) return send(res, 404, {error: '첨부파일을 찾을 수 없습니다.'});
    const type = MIME[path.extname(safe)] || 'application/octet-stream';
    return send(res, 200, Buffer.from(await result.arrayBuffer()), type);
  }

  /** Opens the local copy without signing in (development only). */
  async function localPreview(req, res) {
    if (req.method !== 'GET') return send(res, 405, METHOD_NOT_ALLOWED);
    if (!preview(req)) return send(res, 404, NOT_FOUND);
    try {
      await localEnvelope();
    } catch {
      return send(res, 503, {error: '프로젝트에 업무 자료를 먼저 가져와 주세요.'});
    }
    return redirect(res, '/work', setCookie('kh_local', localToken, 3600));
  }

  return async function handleResearchJournal(req, res, url) {
    const p = url.pathname;
    if (p === '/work/preview') {
      await localPreview(req, res);
      return true;
    }
    if (!p.startsWith('/work/app/') && p !== '/api/research-state' && p !== '/api/work-bootstrap')
      return false;

    const authStart = performance.now();
    const access = await authorize(req, res);
    if (!access) {
      if (isRead(req) && p === '/work/app/index.html')
        redirect(res, '/login?next=' + encodeURIComponent(p + url.search));
      else send(res, 401, {error: '허용된 사용자로 로그인해 주세요.'});
      return true;
    }
    const authTiming = `auth;dur=${(performance.now() - authStart).toFixed(1)}`;
    res.setHeader('Server-Timing', authTiming);

    if (p === '/work/app/index.html' && isRead(req))
      await journalPage(req, res, access, authTiming);
    else if (p === '/api/work-bootstrap' && req.method === 'GET')
      send(res, 200, await bootstrapEnvelope(access));
    else if (p === '/api/research-state' && req.method === 'GET')
      send(res, 200, await stateEnvelope(access));
    else if (p === '/api/research-state' && req.method === 'PUT') await saveState(req, res, access);
    else if (p.startsWith('/api/')) send(res, 405, METHOD_NOT_ALLOWED);
    else if (p.startsWith('/work/app/assets/'))
      await attachment(req, res, access, p.slice('/work/app/assets/'.length));
    else if (!isRead(req)) send(res, 405, METHOD_NOT_ALLOWED);
    else {
      // The journal's own code: cache for a year when the request names the current hash.
      const requested = url.searchParams.get('v');
      await serveFile(
        req,
        res,
        path.join(rootDir, 'work/app'),
        p.slice('/work/app/'.length),
        data =>
          requested && requested === contentVersion(data)
            ? {'Cache-Control': 'private, max-age=31536000, immutable'}
            : p.startsWith('/work/app/plan/')
              ? {'Cache-Control': 'private, max-age=86400'}
              : null,
      );
    }
    return true;
  };
}
