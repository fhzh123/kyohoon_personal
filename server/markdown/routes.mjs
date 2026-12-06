import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {MARKDOWN_THEME_KEYS} from '../../views/markdown-themes.mjs';
import {canAccessMarkdown} from '../policy.mjs';
import {
  IMAGE_BUCKET,
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  MAX_PDF_IMAGE_BYTES,
  newImagePath,
  parseImagePath,
  imageLink,
  imagePathsIn,
  sniffImage,
} from './images.mjs';
// The PDF stack (Chromium, sanitizer) loads only when a PDF is requested, so a
// problem there can never stop the rest of the site from starting.
const loadPdf = () => import('./pdf.mjs');
const streamMarkdownPdf = async options => (await loadPdf()).streamMarkdownPdf(options);

export const THEMES = MARKDOWN_THEME_KEYS;
const DOCUMENT_FIELDS = 'id,folder_id,title,content,theme,revision,updated_at';
const TREE_FIELDS = 'id,folder_id,title,theme,updated_at';
const FOLDER_FIELDS = 'id,name,position';
// A full document may contain 500,000 multi-byte characters or JSON escapes.
const BODY_LIMIT = 4 * 1024 * 1024;
const fail = (message, status = 400, extra = {}) =>
  Object.assign(new Error(message), {status, markdownMessage: message, ...extra});
const uuid = value => {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value))
    throw fail('문서와 폴더 ID를 확인해 주세요.');
  return value.toLowerCase();
};
const text = (value, max, message) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw fail(message);
  return value.trim();
};
const pick = (row, fields) => Object.fromEntries(fields.split(',').map(key => [key, row[key]]));
const folderOut = row => pick(row, FOLDER_FIELDS);
const documentOut = row => pick(row, DOCUMENT_FIELDS);
const conflict = document =>
  fail('다른 곳에서 먼저 수정되었습니다.', 409, {document: documentOut(document)});

export function markdownRoutes({
  authorize,
  authFetch,
  bearer,
  send,
  body,
  rootDir,
  environment = {},
  renderPdf = streamMarkdownPdf,
}) {
  const statePath = path.join(rootDir, 'private/markdown/state.json');
  const imageDir = path.join(rootDir, 'private/markdown/images');
  const imageFile = image => path.join(imageDir, image.documentId, image.file);
  let queue = Promise.resolve();
  const read = async () => {
    try {
      return JSON.parse(await readFile(statePath, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return {folders: {}, documents: {}};
      throw error;
    }
  };
  const write = async state => {
    await mkdir(path.dirname(statePath), {recursive: true});
    await writeFile(statePath + '.tmp', JSON.stringify(state), {mode: 0o600});
    await rename(statePath + '.tmp', statePath);
  };
  const serialize = fn => {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  };
  const inputOf = async req => {
    const input = JSON.parse(await body(req, BODY_LIMIT));
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw fail('입력 형식을 확인해 주세요.');
    return input;
  };
  const remote = async (url, options) => {
    const response = await authFetch(url, options);
    if (!response.ok) {
      if (response.status === 401) throw fail('로그인이 필요합니다.', 401);
      if (response.status === 403) throw fail('읽기 전용 계정입니다.', 403);
      const details = await response.json().catch(() => ({}));
      if (details.code === '23503') throw fail('폴더를 찾을 수 없습니다.', 404);
      throw fail('마크다운 저장소에 연결하지 못했습니다.', 503);
    }
    return response.json();
  };

  return async (req, res, url) => {
    const pathname = url.pathname;
    if (pathname !== '/api/markdown' && !pathname.startsWith('/api/markdown/')) return false;
    try {
      const access = await authorize(req, res);
      if (!access) throw fail('로그인이 필요합니다.', 401);
      if (!canAccessMarkdown(access))
        throw fail('소유자만 마크다운 에디터를 사용할 수 있습니다.', 403);
      const headers = {
        ...bearer(access.token),
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      };
      const local = access.mode === 'local';
      const rows = (resource, query, method = 'GET', value) =>
        remote('/rest/v1/markdown_' + resource + (query ? '?' + query : ''), {
          method,
          headers,
          ...(value === undefined ? {} : {body: JSON.stringify(value)}),
        });
      const getDocument = async id => {
        const document = (await rows('documents', 'id=eq.' + id + '&select=' + DOCUMENT_FIELDS))[0];
        if (!document) throw fail('문서를 찾을 수 없습니다.', 404);
        return document;
      };
      const storage = (route, options = {}) =>
        authFetch('/storage/v1/' + route, {
          ...options,
          headers: {...bearer(access.token), ...options.headers},
        });
      const documentExists = async documentId => {
        if (local) {
          if (!(await read()).documents[documentId]) throw fail('문서를 찾을 수 없습니다.', 404);
        } else await getDocument(documentId);
      };
      // Image bytes for the PDF renderer, which has no login and cannot follow site links.
      const loadImage = async image => {
        if (local) return readFile(imageFile(image));
        const response = await storage('object/authenticated/' + IMAGE_BUCKET + '/' + image.path);
        if (!response.ok) throw new Error('image ' + response.status);
        return Buffer.from(await response.arrayBuffer());
      };
      const pdfImages = async content => {
        const images = new Map();
        let total = 0;
        for (const image of imagePathsIn(content)
          .map(parseImagePath)
          .filter(Boolean)
          .slice(0, 60)) {
          try {
            const bytes = await loadImage(image),
              type = sniffImage(bytes);
            if (
              !type ||
              bytes.length > MAX_IMAGE_BYTES ||
              total + bytes.length > MAX_PDF_IMAGE_BYTES
            )
              continue;
            total += bytes.length;
            images.set(
              imageLink(image.path),
              'data:' + type + ';base64,' + bytes.toString('base64'),
            );
          } catch {}
        }
        return images;
      };
      // Best effort: a document that is gone takes its images with it.
      const removeImages = async documentIds => {
        for (const documentId of documentIds) {
          try {
            if (local) {
              await rm(path.join(imageDir, documentId), {recursive: true, force: true});
              continue;
            }
            for (let round = 0; round < 20; round++) {
              const listed = await storage('object/list/' + IMAGE_BUCKET, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({prefix: documentId, limit: 1000, offset: 0}),
              });
              const names = listed.ok
                ? (await listed.json())
                    .map(item => item?.name)
                    .filter(
                      name => typeof name === 'string' && parseImagePath(documentId + '/' + name),
                    )
                : [];
              if (!names.length) break;
              const removed = await storage('object/' + IMAGE_BUCKET, {
                method: 'DELETE',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({prefixes: names.map(name => documentId + '/' + name)}),
              });
              if (!removed.ok || names.length < 1000) break;
            }
          } catch {}
        }
      };
      const storageProblem = async response => {
        const details = await response.json().catch(() => ({}));
        if (/bucket not found/i.test(String(details.message || details.error || '')))
          return fail(
            '이미지 저장소가 아직 준비되지 않았습니다. supabase/markdown-images.sql을 먼저 실행해 주세요.',
            503,
          );
        if (response.status === 401) return fail('로그인이 필요합니다.', 401);
        if (response.status === 403) return fail('이미지를 올릴 권한이 없습니다.', 403);
        return fail('이미지 저장소에 연결하지 못했습니다.', 503);
      };
      let result;
      if (pathname === '/api/markdown/images/upload') {
        // Step 1: the server picks the file name and hands out a one-time upload address.
        if (req.method !== 'POST') throw fail('허용하지 않는 요청입니다.', 405);
        const input = await inputOf(req);
        const documentId = uuid(input.documentId);
        if (!IMAGE_TYPES[input.type])
          throw fail('PNG, JPG, GIF, WebP 이미지만 넣을 수 있습니다.', 415);
        if (!Number.isInteger(input.size) || input.size < 12)
          throw fail('이미지를 읽지 못했습니다.');
        if (input.size > MAX_IMAGE_BYTES) throw fail('이미지는 10MB까지 넣을 수 있습니다.', 413);
        await documentExists(documentId);
        const file = newImagePath(documentId, input.type);
        if (local) {
          send(res, 200, {local: true, path: file, url: imageLink(file)});
          return true;
        }
        const response = await storage('object/upload/sign/' + IMAGE_BUCKET + '/' + file, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: '{}',
        });
        if (!response.ok) throw await storageProblem(response);
        const signed = await response.json();
        if (
          typeof signed.url !== 'string' ||
          !signed.url.startsWith('/object/upload/sign/' + IMAGE_BUCKET + '/' + file + '?') ||
          !environment.SUPABASE_URL
        )
          throw fail('이미지 업로드를 준비하지 못했습니다.', 503);
        send(res, 200, {
          path: file,
          url: imageLink(file),
          uploadUrl: environment.SUPABASE_URL.replace(/\/$/, '') + '/storage/v1' + signed.url,
        });
        return true;
      }
      if (pathname === '/api/markdown/images') {
        // Local preview only: the browser sends the bytes here instead of to Supabase.
        if (req.method !== 'POST' || !local) throw fail('허용하지 않는 요청입니다.', 405);
        const input = JSON.parse(await body(req, Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4096));
        const image = parseImagePath(input?.path);
        if (!image) throw fail('이미지 경로가 올바르지 않습니다.');
        await documentExists(image.documentId);
        if (typeof input.base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64))
          throw fail('이미지를 읽지 못했습니다.');
        const bytes = Buffer.from(input.base64, 'base64');
        if (bytes.length > MAX_IMAGE_BYTES) throw fail('이미지는 10MB까지 넣을 수 있습니다.', 413);
        if (sniffImage(bytes) !== image.type)
          throw fail('PNG, JPG, GIF, WebP 이미지만 넣을 수 있습니다.', 415);
        await mkdir(path.dirname(imageFile(image)), {recursive: true});
        await writeFile(imageFile(image), bytes, {mode: 0o600, flag: 'wx'});
        send(res, 200, {path: image.path, url: imageLink(image.path)});
        return true;
      }
      if (pathname.startsWith('/api/markdown/images/')) {
        if (!['GET', 'HEAD'].includes(req.method)) throw fail('허용하지 않는 요청입니다.', 405);
        let image = null;
        try {
          image = parseImagePath(
            decodeURIComponent(pathname.slice('/api/markdown/images/'.length)),
          );
        } catch {}
        if (!image) throw fail('이미지를 찾을 수 없습니다.', 404);
        if (local) {
          const bytes = await readFile(imageFile(image)).catch(() => {
            throw fail('이미지를 찾을 수 없습니다.', 404);
          });
          const type = sniffImage(bytes);
          if (!type) throw fail('이미지를 찾을 수 없습니다.', 404);
          send(res, 200, req.method === 'HEAD' ? '' : bytes, type, {
            'Cache-Control': 'private, max-age=31536000, immutable',
            'Content-Security-Policy': "default-src 'none'; sandbox",
          });
          return true;
        }
        // The bytes come straight from Supabase through a private address that
        // lasts five minutes, so large images never pass through this function.
        const response = await storage('object/sign/' + IMAGE_BUCKET + '/' + image.path, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({expiresIn: 300}),
        });
        if (!response.ok) {
          if (response.status === 400 || response.status === 404)
            throw fail('이미지를 찾을 수 없습니다.', 404);
          throw await storageProblem(response);
        }
        const signed = await response.json(),
          relative = signed.signedURL || signed.signedUrl;
        if (
          typeof relative !== 'string' ||
          !relative.startsWith('/object/sign/' + IMAGE_BUCKET + '/' + image.path + '?') ||
          !environment.SUPABASE_URL
        )
          throw fail('이미지를 불러오지 못했습니다.', 503);
        send(res, 302, '', 'text/plain; charset=utf-8', {
          Location: environment.SUPABASE_URL.replace(/\/$/, '') + '/storage/v1' + relative,
          'Cache-Control': 'private, max-age=240',
        });
        return true;
      }
      const pdfMatch = pathname.match(/^\/api\/markdown\/documents\/([^/]+)\/pdf$/);
      if (pdfMatch) {
        if (req.method !== 'GET') throw fail('허용하지 않는 요청입니다.', 405);
        const id = uuid(pdfMatch[1]);
        const requestedTheme = url.searchParams.get('theme');
        if (requestedTheme !== null && !THEMES.includes(requestedTheme))
          throw fail('테마를 확인해 주세요.');
        const document = local ? (await read()).documents[id] : await getDocument(id);
        if (!document) throw fail('문서를 찾을 수 없습니다.', 404);
        const theme = requestedTheme ?? document.theme;
        if (!THEMES.includes(theme)) throw fail('테마를 확인해 주세요.');
        let pdf;
        const images = await pdfImages(document.content);
        try {
          pdf = await renderPdf({
            title: document.title,
            content: document.content,
            theme,
            ...(images.size ? {images} : {}),
          });
        } catch {
          throw fail('PDF를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.', 503);
        }
        await send(res, 200, pdf, 'application/pdf', {
          'Content-Disposition': (await loadPdf()).pdfDisposition(document.title),
          'Cache-Control': 'no-store',
        });
        return true;
      }
      if (pathname === '/api/markdown/tree' && req.method === 'GET') {
        let folders, documents;
        if (local) {
          const state = await read();
          folders = Object.values(state.folders)
            .sort(
              (a, b) =>
                a.position - b.position ||
                a.created_at.localeCompare(b.created_at) ||
                a.id.localeCompare(b.id),
            )
            .map(folderOut);
          documents = Object.values(state.documents)
            .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id))
            .map(row => pick(row, TREE_FIELDS));
        } else {
          [folders, documents] = await Promise.all([
            rows(
              'folders',
              'select=' + FOLDER_FIELDS + '&order=position.asc,created_at.asc,id.asc',
            ),
            rows('documents', 'select=' + TREE_FIELDS + '&order=updated_at.desc,id.asc'),
          ]);
        }
        result = {folders, documents, role: access.role};
      } else {
        const match = pathname.match(/^\/api\/markdown\/(folders|documents)(?:\/([^/]+))?$/);
        if (!match) throw fail('찾을 수 없습니다.', 404);
        const resource = match[1],
          id = match[2] === undefined ? null : uuid(match[2]);
        const isFolder = resource === 'folders';
        if (id && !isFolder && req.method === 'GET') {
          const document = local ? (await read()).documents[id] : await getDocument(id);
          if (!document) throw fail('문서를 찾을 수 없습니다.', 404);
          result = documentOut(document);
        } else if ((!id && req.method === 'POST') || (id && req.method === 'PATCH')) {
          const input = await inputOf(req);
          const changes = {};
          let expected;
          if (isFolder) {
            changes.name = text(input.name, 80, '폴더 이름을 1~80자로 입력해 주세요.');
          } else {
            if (!id || Object.hasOwn(input, 'title'))
              changes.title = text(input.title, 120, '제목을 1~120자로 입력해 주세요.');
            if (!id || Object.hasOwn(input, 'folder_id')) changes.folder_id = uuid(input.folder_id);
            if (id) {
              expected = uuid(input.revision);
              if (Object.hasOwn(input, 'content')) {
                if (typeof input.content !== 'string' || input.content.length > 500000)
                  throw fail('내용은 500,000자까지 입력할 수 있습니다.');
                changes.content = input.content;
              }
              if (Object.hasOwn(input, 'theme')) {
                if (!THEMES.includes(input.theme)) throw fail('테마를 확인해 주세요.');
                changes.theme = input.theme;
              }
              if (!Object.keys(changes).length) throw fail('변경할 내용을 입력해 주세요.');
            } else Object.assign(changes, {content: '', theme: 'ivory'});
          }
          const persist = async () => {
            const state = local ? await read() : null;
            const current = state && id ? state[resource][id] : null;
            if (state && id && !current)
              throw fail(isFolder ? '폴더를 찾을 수 없습니다.' : '문서를 찾을 수 없습니다.', 404);
            if (state && id && !isFolder && current.revision !== expected) throw conflict(current);
            if (state && changes.folder_id && !state.folders[changes.folder_id])
              throw fail('폴더를 찾을 수 없습니다.', 404);
            const now = new Date().toISOString();
            const row = {...changes, updated_at: now, updated_by: local ? null : access.userId};
            if (!id)
              Object.assign(
                row,
                {id: randomUUID(), created_at: now},
                isFolder ? {position: 0} : {},
              );
            if (!isFolder) row.revision = randomUUID();
            if (state) {
              const saved = {...current, ...row};
              state[resource][id || row.id] = saved;
              await write(state);
              return saved;
            }
            // The revision predicate is checked by PostgreSQL in the same write.
            const query =
              (id ? 'id=eq.' + id + (!isFolder ? '&revision=eq.' + expected : '') + '&' : '') +
              'select=' +
              (isFolder ? FOLDER_FIELDS : DOCUMENT_FIELDS);
            const saved = (await rows(resource, query, id ? 'PATCH' : 'POST', row))[0];
            if (!saved) {
              if (id && !isFolder) throw conflict(await getDocument(id));
              throw fail(isFolder ? '폴더를 찾을 수 없습니다.' : '문서를 찾을 수 없습니다.', 404);
            }
            return saved;
          };
          const saved = local ? await serialize(persist) : await persist();
          result = isFolder ? folderOut(saved) : documentOut(saved);
        } else if (id && req.method === 'DELETE') {
          let gone = [id];
          const remove = async () => {
            if (local && isFolder)
              gone = Object.values((await read()).documents)
                .filter(document => document.folder_id === id)
                .map(document => document.id);
            if (!local && isFolder)
              gone = (await rows('documents', 'folder_id=eq.' + id + '&select=id')).map(
                document => document.id,
              );
            if (local) {
              const state = await read();
              if (!state[resource][id])
                throw fail(isFolder ? '폴더를 찾을 수 없습니다.' : '문서를 찾을 수 없습니다.', 404);
              delete state[resource][id];
              if (isFolder)
                for (const document of Object.values(state.documents))
                  if (document.folder_id === id) delete state.documents[document.id];
              await write(state);
            } else if (!(await rows(resource, 'id=eq.' + id + '&select=id', 'DELETE')).length) {
              throw fail(isFolder ? '폴더를 찾을 수 없습니다.' : '문서를 찾을 수 없습니다.', 404);
            }
          };
          if (local) await serialize(remove);
          else await remove();
          await removeImages(gone);
          result = {ok: true};
        } else throw fail('허용되지 않은 요청입니다.', 405);
      }
      send(res, 200, result);
    } catch (error) {
      if (res.headersSent || res.destroyed) return true;
      send(res, error.status || (error instanceof SyntaxError ? 400 : 503), {
        error:
          error.markdownMessage ||
          (error.status === 413
            ? '요청이 너무 큽니다.'
            : error instanceof SyntaxError
              ? '입력 형식을 확인해 주세요.'
              : '마크다운 문서를 처리하지 못했습니다.'),
        ...(error.document ? {document: error.document} : {}),
      });
    }
    return true;
  };
}
