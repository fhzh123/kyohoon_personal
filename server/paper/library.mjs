// 논문 아카이브: 논문 한 편이 한 행(paper_library)이고, 대표 그림은 paper-figures 버킷에 둡니다.
// 그림은 브라우저가 줄여서(목록용 thumb, 크게 보기용 full) 올리고, 이 서버가 권한을 확인한 뒤 내보냅니다.
// 주소 자동 채우기는 arXiv, DOI(Crossref), ACL Anthology, OpenReview의 공개 API만 부릅니다.
import {readFile, writeFile, mkdir, rename, unlink} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fail, text, uuid} from './core.mjs';

export const LIBRARY_STATUSES = ['backlog', 'skimming', 'reading', 'review', 'author'];
// 예전에 오타(scheming)로 저장된 값은 읽을 때와 저장할 때 skimming으로 바꿉니다. 저장소(jsonb)에는 제약이 없어 SQL 변경은 필요 없습니다.
const LEGACY_STATUS = {scheming: 'skimming'};
export const normalizeStatus = s => LEGACY_STATUS[s] ?? s;
const normalizeRow = row =>
  row?.data && LEGACY_STATUS[row.data.status]
    ? {...row, data: {...row.data, status: normalizeStatus(row.data.status)}}
    : row;
export const MAX_FIGURE_BYTES = 5_000_000;
export const MAX_REMOTE_FIGURE_BYTES = 8_000_000;
const FIGURE_TYPES = {'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg'};
const LOOKUP_TIMEOUT = 9000;
const AGENT = 'kyohoon.app paper archive (+https://www.kyohoon.app)';

const keyOf = value =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_\-–—/.]+/g, '');
export function figurePathOk(value, uid, paperId) {
  if (typeof value !== 'string') return false;
  const parts = value.split('/');
  return (
    parts.length === 3 &&
    parts[0] === uid &&
    parts[1] === paperId &&
    /^[a-f0-9-]{36}-(thumb|full)\.(webp|png|jpg)$/.test(parts[2])
  );
}

// 들어온 값에서 허용한 모양만 다시 만듭니다.
export function validateLibraryPaper(p, uid) {
  if (!p || typeof p !== 'object') throw fail('논문 정보를 확인해 주세요.');
  uuid(p.id);
  const title = text(p.title ?? '', 500).trim();
  if (!title) throw fail('논문 제목을 입력해 주세요.');
  const url = text(p.url ?? '', 2000).trim();
  if (url && !/^https?:\/\/[^\s]+$/i.test(url))
    throw fail('URL은 http 또는 https 주소로 적어 주세요.');
  const status = LIBRARY_STATUSES.includes(normalizeStatus(p.status))
    ? normalizeStatus(p.status)
    : null;
  if (!status) throw fail('읽기 상태를 확인해 주세요.');
  let year = null;
  if (p.year !== null && p.year !== undefined && p.year !== '') {
    year = Number(p.year);
    if (!Number.isInteger(year) || year < 1900 || year > 2100)
      throw fail('발표 연도를 확인해 주세요.');
  }
  if (!Array.isArray(p.keywords) || p.keywords.length > 30)
    throw fail('키워드는 30개까지 붙일 수 있습니다.');
  const keywords = [],
    seen = new Set();
  for (const k of p.keywords) {
    const v = text(k, 60).trim().replace(/\s+/g, ' ');
    if (!v) continue;
    const key = keyOf(v);
    if (seen.has(key)) continue;
    seen.add(key);
    keywords.push(v);
  }
  let figure = null;
  if (p.figure) {
    const f = p.figure;
    if (!figurePathOk(f.thumb, uid, p.id) || !figurePathOk(f.full, uid, p.id))
      throw fail('그림 경로가 올바르지 않습니다.');
    const w = Number(f.width),
      h = Number(f.height);
    figure = {
      thumb: f.thumb,
      full: f.full,
      width: Number.isInteger(w) && w > 0 && w < 20000 ? w : 0,
      height: Number.isInteger(h) && h > 0 && h < 20000 ? h : 0,
      caption: text(f.caption ?? '', 1000),
    };
  }
  const ids = {arxiv: text(p.ids?.arxiv ?? '', 40), doi: text(p.ids?.doi ?? '', 200)};
  const date = v =>
    typeof v === 'string' && !Number.isNaN(Date.parse(v))
      ? new Date(v).toISOString()
      : new Date().toISOString();
  const paper = {
    id: p.id,
    title,
    authors: text(p.authors ?? '', 3000).trim(),
    url,
    venue: text(p.venue ?? '', 120).trim(),
    year,
    keywords,
    status,
    tldr: text(p.tldr ?? '', 500),
    summary: text(p.summary ?? ''),
    takeaways: text(p.takeaways ?? ''),
    note: text(p.note ?? '', 2000),
    abstract: text(p.abstract ?? '', 12000),
    figure,
    ids,
    addedAt: date(p.addedAt),
  };
  if (Buffer.byteLength(JSON.stringify(paper)) > 400000)
    throw fail('이 논문의 기록이 너무 깁니다.', 413);
  return paper;
}

// ---- 주소 자동 채우기 ----
const decode = s =>
  String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
const squash = s => decode(s).replace(/\s+/g, ' ').trim();
const stripTags = s => String(s ?? '').replace(/<[^>]+>/g, ' ');

export function identify(raw) {
  const value = String(raw ?? '').trim();
  if (!value || value.length > 2000) return null;
  let m = value.match(/^(?:arxiv:)?(\d{4}\.\d{4,5})(v\d+)?$/i);
  if (m) return {kind: 'arxiv', id: m[1]};
  m = value.match(/^(?:https?:\/\/)?(?:doi\.org\/|dx\.doi\.org\/)?(10\.\d{4,9}\/\S+)$/i);
  if (m && !/arxiv\.org/i.test(value)) {
    const doi = m[1].replace(/[.,;]+$/, '');
    const acl = doi.match(/^10\.18653\/v1\/(.+)$/i);
    return acl ? {kind: 'acl', id: acl[1]} : {kind: 'doi', id: doi};
  }
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  if (host === 'arxiv.org' || host === 'export.arxiv.org') {
    m = u.pathname.match(
      /^\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(v\d+)?(?:\.pdf)?\/?/i,
    );
    return m ? {kind: 'arxiv', id: m[1]} : null;
  }
  if (host === 'aclanthology.org' || host === 'aclweb.org') {
    m = u.pathname.match(/^\/(?:anthology\/)?([A-Za-z0-9][\w.-]*?\d)(?:\.pdf|\.bib)?\/?$/);
    return m ? {kind: 'acl', id: m[1]} : null;
  }
  if (host === 'openreview.net') {
    const id = u.searchParams.get('id');
    return id && /^[\w-]{4,40}$/.test(id) ? {kind: 'openreview', id} : null;
  }
  if (host === 'doi.org' || host === 'dx.doi.org') {
    const doi = decodeURIComponent(u.pathname.slice(1));
    if (/^10\.\d{4,9}\/\S+$/.test(doi)) return identify(doi);
  }
  return null;
}

async function get(fetcher, url, accept) {
  const r = await fetcher(url, {
    headers: {'User-Agent': AGENT, Accept: accept},
    redirect: 'follow',
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT),
  });
  if (r.status === 404) throw fail('해당 논문을 찾지 못했습니다. 주소를 확인해 주세요.', 404);
  if (!r.ok)
    throw fail('논문 정보를 가져오지 못했습니다. 잠시 뒤 다시 시도하거나 직접 입력해 주세요.', 502);
  return r;
}

// arXiv Atom: <entry><id>…/abs/2310.06825v1</id><title/><summary/><author><name/></author><published/><arxiv:journal_ref/><arxiv:doi/>
export function parseArxiv(xml) {
  const entry = (xml.match(/<entry>([\s\S]*?)<\/entry>/) || [])[1];
  if (!entry) throw fail('해당 arXiv 논문을 찾지 못했습니다.', 404);
  const tag = name =>
    squash(
      (entry.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>')) || [])[1],
    );
  const idUrl = tag('id'),
    m = idUrl.match(/abs\/(.+?)(v\d+)?$/);
  if (!m || !tag('title')) throw fail('해당 arXiv 논문을 찾지 못했습니다.', 404);
  const journal = tag('arxiv:journal_ref');
  return {
    title: tag('title'),
    authors: [...entry.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>/g)]
      .map(x => squash(x[1]))
      .join(', '),
    abstract: tag('summary'),
    year: Number(tag('published').slice(0, 4)) || null,
    venue: journal ? venueFromText(journal) || 'arXiv' : 'arXiv',
    url: 'https://arxiv.org/abs/' + m[1],
    ids: {arxiv: m[1], doi: tag('arxiv:doi')},
    version: m[2] || '',
  };
}

// 학회 이름을 짧게: "Proceedings of ACL 2024" → "ACL", "ICLR 2026 Poster" → "ICLR"
const KNOWN = [
  'ACL',
  'EMNLP',
  'NAACL',
  'EACL',
  'AACL',
  'COLING',
  'LREC',
  'CoNLL',
  'TACL',
  'COLM',
  'ICLR',
  'ICML',
  'NeurIPS',
  'NIPS',
  'AAAI',
  'IJCAI',
  'CVPR',
  'ICCV',
  'ECCV',
  'KDD',
  'WSDM',
  'WWW',
  'SIGIR',
  'CIKM',
  'TMLR',
  'JMLR',
  'UAI',
  'AISTATS',
  'ICASSP',
  'INTERSPEECH',
  'Interspeech',
  'SIGDIAL',
  'WACV',
  'BMVC',
  'RecSys',
  'CHI',
  'UIST',
  'ICRA',
  'IROS',
  'CoRL',
  'RSS',
  'MICCAI',
  'ICDE',
  'VLDB',
  'SIGMOD',
  'EAAMO',
  'FAccT',
  'Nature',
  'Science',
];
export function venueFromText(value) {
  const s = String(value ?? '');
  if (/findings/i.test(s)) {
    const k = KNOWN.find(v => new RegExp('\\b' + v + '\\b', 'i').test(s.replace(/findings/gi, '')));
    return k ? 'Findings of ' + (k === 'NIPS' ? 'NeurIPS' : k) : 'Findings';
  }
  if (/neural information processing systems/i.test(s)) return 'NeurIPS';
  if (/international conference on learning representations/i.test(s)) return 'ICLR';
  if (/international conference on machine learning/i.test(s)) return 'ICML';
  if (/empirical methods in natural language processing/i.test(s)) return 'EMNLP';
  if (/north american chapter/i.test(s)) return 'NAACL';
  if (/european chapter/i.test(s)) return 'EACL';
  if (/annual meeting of the association for computational linguistics/i.test(s)) return 'ACL';
  if (/transactions of the association for computational linguistics/i.test(s)) return 'TACL';
  const k = KNOWN.find(v => new RegExp('(^|[^A-Za-z])' + v + '([^A-Za-z]|$)').test(s));
  return k ? (k === 'NIPS' ? 'NeurIPS' : k === 'Interspeech' ? 'INTERSPEECH' : k) : '';
}

// ACL Anthology ID: 2025.acl-long.741, 2024.findings-emnlp.12, P19-1001
export function venueFromAclId(id) {
  const m = id.match(/^\d{4}\.([a-z]+)(?:-([a-z]+))?\./i);
  if (m) {
    const a = m[1].toLowerCase(),
      b = (m[2] || '').toLowerCase();
    const name = x =>
      ({
        acl: 'ACL',
        emnlp: 'EMNLP',
        naacl: 'NAACL',
        eacl: 'EACL',
        aacl: 'AACL',
        coling: 'COLING',
        lrec: 'LREC',
        conll: 'CoNLL',
        tacl: 'TACL',
        cl: 'CL',
        findings: 'Findings',
        semeval: 'SemEval',
        wmt: 'WMT',
        ijcnlp: 'IJCNLP',
        sigdial: 'SIGDIAL',
        inlg: 'INLG',
      })[x] || x.toUpperCase();
    if (a === 'findings') return 'Findings of ' + name(b);
    if (a === 'lrec' && b === 'main') return 'LREC-COLING';
    return name(a);
  }
  const old = {
    P: 'ACL',
    D: 'EMNLP',
    N: 'NAACL',
    E: 'EACL',
    C: 'COLING',
    Q: 'TACL',
    J: 'CL',
    K: 'CoNLL',
    L: 'LREC',
    W: 'Workshop',
  }[id[0]];
  return /^[A-Z]\d{2}-\d{4}$/.test(id) && old ? old : '';
}

export function parseBibtex(bib) {
  const out = {};
  // 값이 {…} 또는 "…" 로 감싸인 필드만 읽습니다. 중괄호는 한 겹 중첩까지 허용합니다.
  for (const m of bib.matchAll(
    /(\w+)\s*=\s*(?:\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}|"([^"]*)"|(\d+))/g,
  ))
    out[m[1].toLowerCase()] = (m[2] ?? m[3] ?? m[4] ?? '')
      .replace(/[{}]/g, '')
      .replace(/\\&/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
  return out;
}
const bibAuthors = s =>
  String(s || '')
    .split(/\s+and\s+/)
    .map(a =>
      a.includes(',') ? a.split(',').slice(1).join(',').trim() + ' ' + a.split(',')[0].trim() : a,
    )
    .map(a => a.trim())
    .filter(Boolean)
    .join(', ');

export function parseCrossref(json) {
  const m = json?.message;
  if (!m?.title?.[0]) throw fail('DOI에 해당하는 논문을 찾지 못했습니다.', 404);
  const container = (m['container-title'] || [])[0] || '',
    short = (m['short-container-title'] || [])[0] || '';
  const year = m.issued?.['date-parts']?.[0]?.[0] || m.published?.['date-parts']?.[0]?.[0] || null;
  return {
    title: squash(stripTags(m.title[0])),
    authors: (m.author || [])
      .map(a => [a.given, a.family].filter(Boolean).join(' ') || a.name || '')
      .filter(Boolean)
      .join(', '),
    abstract: squash(stripTags(m.abstract || '')).replace(/^Abstract\s+/i, ''),
    year: Number(year) || null,
    venue: venueFromText(container) || venueFromText(short) || short || container.slice(0, 120),
    url: m.URL || 'https://doi.org/' + m.DOI,
    ids: {arxiv: '', doi: m.DOI || ''},
  };
}

export function parseOpenReview(json) {
  const note = json?.notes?.[0];
  if (!note) throw fail('OpenReview에서 논문을 찾지 못했습니다.', 404);
  const c = note.content || {},
    v = x => (x && typeof x === 'object' && 'value' in x ? x.value : x);
  const venue = String(v(c.venue) || ''),
    stamp = note.pdate || note.odate || note.cdate || note.tcdate;
  const year =
    Number((venue.match(/\b(19|20)\d{2}\b/) || [])[0]) ||
    (stamp ? new Date(stamp).getUTCFullYear() : null);
  const keywords = Array.isArray(v(c.keywords))
    ? v(c.keywords)
        .filter(k => typeof k === 'string')
        .slice(0, 12)
    : [];
  return {
    title: squash(v(c.title)),
    authors: (Array.isArray(v(c.authors)) ? v(c.authors) : []).join(', '),
    abstract: squash(v(c.abstract)),
    year,
    venue: /submitted to/i.test(venue)
      ? ''
      : venueFromText(venue) || venue.replace(/\b(19|20)\d{2}\b.*$/, '').trim(),
    url: 'https://openreview.net/forum?id=' + (note.forum || note.id),
    ids: {arxiv: '', doi: ''},
    suggestedKeywords: keywords.map(k => String(k).trim()).filter(Boolean),
  };
}

// arXiv HTML(LaTeXML)의 <figure class="ltx_figure">에서 그림 후보를 고릅니다. 표(ltx_table)는 건너뜁니다.
export function arxivFigures(html, base) {
  const out = [],
    seen = new Set();
  const baseHref = (html.match(/<base\s+href="([^"]+)"/i) || [])[1];
  const root = baseHref ? new URL(baseHref, base).href : base;
  for (const m of html.matchAll(/<figure\b([^>]*)>([\s\S]*?)<\/figure>/gi)) {
    if (!/ltx_figure/.test(m[1]) || /ltx_table/.test(m[1])) continue;
    const img = m[2].match(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/i);
    if (!img) continue;
    let src;
    try {
      src = new URL(decode(img[1]), root);
    } catch {
      continue;
    }
    if (
      src.hostname !== 'arxiv.org' ||
      !src.pathname.startsWith('/html/') ||
      !/\.(png|jpe?g|gif|webp)$/i.test(src.pathname) ||
      seen.has(src.href)
    )
      continue;
    seen.add(src.href);
    const caption = squash(
      stripTags((m[2].match(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/i) || [])[1] || ''),
    ).slice(0, 600);
    out.push({src: src.href, caption});
    if (out.length >= 8) break;
  }
  return out;
}

export async function lookupPaper(raw, fetcher) {
  const ref = identify(raw);
  if (!ref)
    throw fail(
      'arXiv, DOI, ACL Anthology, OpenReview 주소에서 정보를 가져올 수 있습니다. 다른 주소는 직접 적어 주세요.',
    );
  if (ref.kind === 'arxiv') {
    const xml = await (
      await get(
        fetcher,
        'https://export.arxiv.org/api/query?id_list=' +
          encodeURIComponent(ref.id) +
          '&max_results=1',
        'application/atom+xml',
      )
    ).text();
    const meta = parseArxiv(xml);
    let figures = [];
    // 그림 후보는 있으면 좋은 정도라, 실패해도 나머지 정보는 돌려줍니다.
    try {
      const base = 'https://arxiv.org/html/' + meta.ids.arxiv + meta.version + '/';
      const r = await fetcher(base, {
        headers: {'User-Agent': AGENT, Accept: 'text/html'},
        redirect: 'follow',
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT),
      });
      if (r.ok) {
        const final =
          r.url && r.url.startsWith('https://arxiv.org/html/')
            ? r.url.endsWith('/')
              ? r.url
              : r.url + '/'
            : base;
        figures = arxivFigures(await r.text(), final);
      }
    } catch {}
    delete meta.version;
    return {...meta, figures, source: 'arXiv'};
  }
  if (ref.kind === 'acl') {
    const bib = await (
      await get(
        fetcher,
        'https://aclanthology.org/' + encodeURIComponent(ref.id) + '.bib',
        'text/plain',
      )
    ).text();
    const b = parseBibtex(bib);
    if (!b.title) throw fail('ACL Anthology에서 논문을 찾지 못했습니다.', 404);
    return {
      title: b.title,
      authors: bibAuthors(b.author),
      abstract: b.abstract || '',
      year: Number(b.year) || null,
      venue: venueFromAclId(ref.id) || venueFromText(b.booktitle || b.journal),
      url: 'https://aclanthology.org/' + ref.id + '/',
      ids: {arxiv: '', doi: b.doi || ''},
      figures: [],
      source: 'ACL Anthology',
    };
  }
  if (ref.kind === 'doi') {
    const json = await (
      await get(
        fetcher,
        'https://api.crossref.org/works/' + encodeURIComponent(ref.id),
        'application/json',
      )
    ).json();
    return {...parseCrossref(json), figures: [], source: 'Crossref'};
  }
  let json = await (
    await get(
      fetcher,
      'https://api2.openreview.net/notes?id=' + encodeURIComponent(ref.id),
      'application/json',
    )
  ).json();
  // 2023년 이전 학회는 예전 API에만 있습니다.
  if (!json?.notes?.length)
    json = await (
      await get(
        fetcher,
        'https://api.openreview.net/notes?id=' + encodeURIComponent(ref.id),
        'application/json',
      )
    ).json();
  return {...parseOpenReview(json), figures: [], source: 'OpenReview'};
}

export function remoteFigureUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || ''));
  } catch {
    throw fail('그림 주소를 확인해 주세요.');
  }
  if (
    u.protocol !== 'https:' ||
    u.hostname !== 'arxiv.org' ||
    u.port ||
    u.username ||
    !u.pathname.startsWith('/html/') ||
    !/\.(png|jpe?g|gif|webp)$/i.test(u.pathname)
  )
    throw fail('arXiv 논문 그림만 가져올 수 있습니다.');
  return u.href;
}

// ---- 라우트 ----
export function libraryRoutes({authFetch, bearer, send, body, rootDir, environment, fetcher}) {
  const localPath = path.join(rootDir, 'private/paper/library.json'),
    figureDir = path.join(rootDir, 'private/paper/figures');
  let writes = Promise.resolve();
  const queue = fn => {
    const p = writes.then(fn);
    writes = p.catch(() => {});
    return p;
  };
  const readLocal = async () => {
    try {
      return JSON.parse(await readFile(localPath, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return {papers: []};
      throw e;
    }
  };
  const writeLocal = async data => {
    await mkdir(path.dirname(localPath), {recursive: true});
    await writeFile(localPath + '.tmp', JSON.stringify(data), {mode: 0o600});
    await rename(localPath + '.tmp', localPath);
  };
  const json = 'application/json; charset=utf-8';
  return async (req, res, p, access) => {
    if (!p.startsWith('/api/paper/library')) return false;
    const uid = access.userId,
      local = access.mode === 'local';
    const upstream = async (route, options = {}) => {
      const r = await authFetch(route, {
        ...options,
        headers: {...bearer(access.token), ...options.headers},
      });
      if (!r.ok)
        throw fail(
          '논문 아카이브 저장소에 연결하지 못했습니다. 데이터베이스 준비 상태를 확인해 주세요.',
          503,
        );
      return r;
    };
    const getRow = async id => {
      uuid(id);
      const row = local
        ? (await readLocal()).papers.find(x => x.id === id)
        : (
            await (
              await upstream(
                '/rest/v1/paper_library?id=eq.' +
                  id +
                  '&user_id=eq.' +
                  encodeURIComponent(uid) +
                  '&select=id,data,revision,updated_at',
              )
            ).json()
          )[0];
      if (!row) throw fail('논문을 찾을 수 없습니다.', 404);
      return row;
    };
    const removeFigures = async paths => {
      if (!paths.length) return;
      if (local) {
        await Promise.all(
          paths.map(x => unlink(path.join(figureDir, ...x.split('/'))).catch(() => {})),
        );
        return;
      }
      await authFetch('/storage/v1/object/paper-figures', {
        method: 'DELETE',
        headers: {...bearer(access.token), 'Content-Type': 'application/json'},
        body: JSON.stringify({prefixes: paths}),
      }).catch(() => {});
    };

    if (p === '/api/paper/library' && req.method === 'GET') {
      const papers = local
        ? (await readLocal()).papers
        : await (
            await upstream(
              '/rest/v1/paper_library?user_id=eq.' +
                encodeURIComponent(uid) +
                '&select=id,data,revision,updated_at&order=updated_at.desc&limit=2000',
            )
          ).json();
      send(
        res,
        200,
        {papers: papers.map(normalizeRow), role: access.role, mode: access.mode},
        json,
        {
          'Cache-Control': 'private, no-store',
        },
      );
      return true;
    }
    if (p === '/api/paper/library/figure' && ['GET', 'HEAD'].includes(req.method)) {
      const file = new URL(req.url, 'http://local.invalid').searchParams.get('path') || '';
      const parts = file.split('/');
      if (parts.length !== 3 || !figurePathOk(file, uid, parts[1]))
        throw fail('그림 경로가 올바르지 않습니다.', 404);
      const type = Object.keys(FIGURE_TYPES).find(t => file.endsWith('.' + FIGURE_TYPES[t]));
      const bytes = local
        ? await readFile(path.join(figureDir, ...parts)).catch(() => {
            throw fail('그림을 찾을 수 없습니다.', 404);
          })
        : Buffer.from(
            await (
              await upstream('/storage/v1/object/authenticated/paper-figures/' + file)
            ).arrayBuffer(),
          );
      // 파일 이름이 매번 새 UUID라 내용이 바뀌지 않습니다. 이 브라우저에만 오래 보관합니다.
      send(res, 200, req.method === 'HEAD' ? '' : bytes, type, {
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      return true;
    }
    if (p === '/api/paper/library/remote-figure' && req.method === 'GET') {
      const src = remoteFigureUrl(new URL(req.url, 'http://local.invalid').searchParams.get('src'));
      const r = await fetcher(src, {
        headers: {'User-Agent': AGENT, Accept: 'image/*'},
        redirect: 'error',
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT),
      }).catch(() => null);
      if (!r?.ok) throw fail('arXiv에서 그림을 가져오지 못했습니다.', 502);
      const type = String(r.headers.get('content-type') || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(type))
        throw fail('그림 형식을 확인해 주세요.', 415);
      const bytes = Buffer.from(await r.arrayBuffer());
      if (bytes.length > MAX_REMOTE_FIGURE_BYTES) throw fail('그림이 너무 큽니다.', 413);
      send(res, 200, bytes, type, {
        'Cache-Control': 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      return true;
    }
    if (access.role !== 'editor') throw fail('읽기 전용 계정입니다.', 403);
    if (p === '/api/paper/library/lookup' && req.method === 'POST') {
      const input = JSON.parse(await body(req, 4000));
      send(res, 200, {paper: await lookupPaper(input.url, fetcher)});
      return true;
    }
    if (p === '/api/paper/library/paper' && req.method === 'PUT') {
      const input = JSON.parse(await body(req, 500000)),
        paper = validateLibraryPaper(input.paper, uid),
        expected = input.expectedRevision ?? null;
      if (expected !== null) uuid(expected);
      const row = {
        id: paper.id,
        user_id: uid,
        data: paper,
        revision: randomUUID(),
        updated_at: new Date().toISOString(),
      };
      const conflict = '다른 탭이나 기기에서 먼저 저장했습니다. 새로고침한 뒤 다시 적어 주세요.';
      if (local)
        await queue(async () => {
          const s = await readLocal(),
            old = s.papers.find(x => x.id === row.id);
          if ((old?.revision ?? null) !== expected) throw fail(conflict, 409);
          s.papers = [row, ...s.papers.filter(x => x.id !== row.id)];
          await writeLocal(s);
        });
      else if (expected) {
        const r = await upstream(
          '/rest/v1/paper_library?id=eq.' +
            row.id +
            '&user_id=eq.' +
            uid +
            '&revision=eq.' +
            expected,
          {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json', Prefer: 'return=representation'},
            body: JSON.stringify(row),
          },
        );
        if (!(await r.json()).length) throw fail(conflict, 409);
      } else {
        const r = await authFetch('/rest/v1/paper_library', {
          method: 'POST',
          headers: {...bearer(access.token), 'Content-Type': 'application/json'},
          body: JSON.stringify(row),
        });
        if (r.status === 409) throw fail(conflict, 409);
        if (!r.ok) throw fail('논문을 저장하지 못했습니다.', 503);
      }
      send(res, 200, {paper: row});
      return true;
    }
    if (p === '/api/paper/library/delete' && req.method === 'POST') {
      const input = JSON.parse(await body(req, 2000));
      uuid(input.id);
      uuid(input.expectedRevision);
      const row = await getRow(input.id);
      if (row.revision !== input.expectedRevision)
        throw fail('논문이 변경되었습니다. 새로고침해 주세요.', 409);
      if (local)
        await queue(async () => {
          const s = await readLocal();
          s.papers = s.papers.filter(x => x.id !== input.id);
          await writeLocal(s);
        });
      else {
        const r = await upstream(
          '/rest/v1/paper_library?id=eq.' +
            input.id +
            '&user_id=eq.' +
            uid +
            '&revision=eq.' +
            input.expectedRevision,
          {method: 'DELETE', headers: {Prefer: 'return=representation'}},
        );
        if (!(await r.json()).length) throw fail('논문이 변경되었습니다. 새로고침해 주세요.', 409);
      }
      const f = row.data.figure;
      if (f) await removeFigures([f.thumb, f.full].filter(x => figurePathOk(x, uid, row.id)));
      send(res, 200, {deleted: true});
      return true;
    }
    // 그림 업로드: Supabase는 서명된 주소로 브라우저가 바로 올리고, 로컬은 base64로 받습니다.
    if (p === '/api/paper/library/figure/upload' && req.method === 'POST') {
      const input = JSON.parse(await body(req, 2000));
      uuid(input.paperId);
      if (!['thumb', 'full'].includes(input.kind) || !FIGURE_TYPES[input.type])
        throw fail('그림 형식을 확인해 주세요.');
      if (!Number.isInteger(input.size) || input.size < 12 || input.size > MAX_FIGURE_BYTES)
        throw fail('그림 파일이 너무 큽니다.', 413);
      const file =
        uid +
        '/' +
        input.paperId +
        '/' +
        randomUUID() +
        '-' +
        input.kind +
        '.' +
        FIGURE_TYPES[input.type];
      if (local) {
        send(res, 200, {local: true, path: file});
        return true;
      }
      const signed = await (
        await upstream('/storage/v1/object/upload/sign/paper-figures/' + file, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: '{}',
        })
      ).json();
      if (
        typeof signed.url !== 'string' ||
        !signed.url.startsWith('/object/upload/sign/paper-figures/' + file + '?')
      )
        throw fail('그림 업로드를 준비하지 못했습니다.', 503);
      send(res, 200, {
        path: file,
        uploadUrl: environment.SUPABASE_URL.replace(/\/$/, '') + '/storage/v1' + signed.url,
      });
      return true;
    }
    if (p === '/api/paper/library/figure' && req.method === 'POST') {
      if (!local) throw fail('허용되지 않은 요청입니다.', 405);
      const input = JSON.parse(await body(req, Math.ceil(MAX_FIGURE_BYTES / 3) * 4 + 4096)),
        parts = String(input.path || '').split('/');
      if (parts.length !== 3 || !figurePathOk(input.path, uid, parts[1]))
        throw fail('그림 경로가 올바르지 않습니다.');
      if (typeof input.base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64))
        throw fail('그림 형식을 확인해 주세요.');
      const bytes = Buffer.from(input.base64, 'base64');
      if (bytes.length > MAX_FIGURE_BYTES) throw fail('그림 파일이 너무 큽니다.', 413);
      const dest = path.join(figureDir, ...parts);
      await mkdir(path.dirname(dest), {recursive: true});
      await writeFile(dest, bytes, {mode: 0o600});
      send(res, 200, {path: input.path});
      return true;
    }
    // 그림을 바꾼 뒤 예전 파일을 지웁니다. 지금 쓰는 그림은 지우지 않습니다.
    if (p === '/api/paper/library/figure/delete' && req.method === 'POST') {
      const input = JSON.parse(await body(req, 4000));
      uuid(input.paperId);
      if (!Array.isArray(input.paths) || input.paths.length > 8)
        throw fail('지울 그림을 확인해 주세요.');
      const paths = input.paths.filter(x => figurePathOk(x, uid, input.paperId));
      let current = [];
      try {
        const row = await getRow(input.paperId);
        current = row.data.figure ? [row.data.figure.thumb, row.data.figure.full] : [];
      } catch (e) {
        if (e.status !== 404) throw e;
      }
      await removeFigures(paths.filter(x => !current.includes(x)));
      send(res, 200, {deleted: true});
      return true;
    }
    throw fail('허용되지 않은 요청입니다.', 405);
  };
}
