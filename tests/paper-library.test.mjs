import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {JSDOM} from 'jsdom';
import {paperPage} from '../views/paper.mjs';
import {
  identify,
  parseArxiv,
  arxivFigures,
  parseCrossref,
  parseOpenReview,
  parseBibtex,
  venueFromAclId,
  venueFromText,
  lookupPaper,
  remoteFigureUrl,
  validateLibraryPaper,
  libraryRoutes,
  figurePathOk,
} from '../server/paper/library.mjs';

const uid = '11111111-2222-4333-8444-555555555555';
const paper = (over = {}) => ({
  id: randomUUID(),
  title: 'A paper',
  authors: '',
  url: '',
  venue: 'ACL',
  year: 2025,
  keywords: [],
  status: 'backlog',
  tldr: '',
  summary: '',
  takeaways: '',
  note: '',
  abstract: '',
  figure: null,
  ids: {arxiv: '', doi: ''},
  addedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

test("a saved paper keeps only known fields, merges keywords that differ only in spelling, and rejects other users' figures", () => {
  const p = paper({
    keywords: ['Multi-agent', 'multi agent', ' LLM  judge ', 'MULTI_AGENT', ''],
    extra: 'drop me',
    status: 'reading',
  });
  const v = validateLibraryPaper(p, uid);
  assert.deepEqual(v.keywords, ['Multi-agent', 'LLM judge']);
  assert.equal('extra' in v, false);
  assert.throws(() => validateLibraryPaper(paper({status: 'done'}), uid), /읽기 상태/);
  for (const s of ['backlog', 'skimming', 'reading', 'review', 'author'])
    assert.equal(validateLibraryPaper(paper({status: s}), uid).status, s);
  assert.equal(validateLibraryPaper(paper({status: 'scheming'}), uid).status, 'skimming');
  assert.throws(() => validateLibraryPaper(paper({year: 20251}), uid), /연도/);
  assert.throws(() => validateLibraryPaper(paper({url: 'javascript:alert(1)'}), uid), /URL/);
  assert.equal(validateLibraryPaper(paper({year: ''}), uid).year, null);
  const id = randomUUID(),
    own = uid + '/' + id + '/' + randomUUID() + '-thumb.webp',
    full = uid + '/' + id + '/' + randomUUID() + '-full.webp';
  assert.equal(
    validateLibraryPaper(
      paper({id, figure: {thumb: own, full, width: 1200, height: 800, caption: 'Figure 1'}}),
      uid,
    ).figure.caption,
    'Figure 1',
  );
  assert.throws(
    () =>
      validateLibraryPaper(
        paper({id, figure: {thumb: 'someone/' + id + '/' + randomUUID() + '-thumb.webp', full}}),
        uid,
      ),
    /그림 경로/,
  );
  assert.equal(figurePathOk(uid + '/' + id + '/../../x-thumb.webp', uid, id), false);
});

test('paper addresses from arXiv, DOI, ACL Anthology and OpenReview are recognised', () => {
  assert.deepEqual(identify('https://arxiv.org/abs/2310.06825v2'), {
    kind: 'arxiv',
    id: '2310.06825',
  });
  assert.deepEqual(identify('arxiv.org/pdf/2310.06825v1.pdf'), {kind: 'arxiv', id: '2310.06825'});
  assert.deepEqual(identify('https://arxiv.org/html/2401.12345'), {
    kind: 'arxiv',
    id: '2401.12345',
  });
  assert.deepEqual(identify('2310.06825'), {kind: 'arxiv', id: '2310.06825'});
  assert.deepEqual(identify('https://arxiv.org/abs/cs/0112017'), {kind: 'arxiv', id: 'cs/0112017'});
  assert.deepEqual(identify('https://doi.org/10.1038/s41586-024-07421-0'), {
    kind: 'doi',
    id: '10.1038/s41586-024-07421-0',
  });
  assert.deepEqual(identify('10.18653/v1/2023.acl-long.1'), {kind: 'acl', id: '2023.acl-long.1'});
  assert.deepEqual(identify('https://aclanthology.org/2025.acl-long.741/'), {
    kind: 'acl',
    id: '2025.acl-long.741',
  });
  assert.deepEqual(identify('https://aclanthology.org/2024.findings-emnlp.12.pdf'), {
    kind: 'acl',
    id: '2024.findings-emnlp.12',
  });
  assert.deepEqual(identify('https://openreview.net/forum?id=dq6eKD_x1'), {
    kind: 'openreview',
    id: 'dq6eKD_x1',
  });
  assert.deepEqual(identify('https://openreview.net/pdf?id=abcd1234'), {
    kind: 'openreview',
    id: 'abcd1234',
  });
  assert.equal(identify('https://example.com/paper.pdf'), null);
  assert.equal(venueFromAclId('2025.acl-long.741'), 'ACL');
  assert.equal(venueFromAclId('2024.findings-emnlp.12'), 'Findings of EMNLP');
  assert.equal(venueFromAclId('2024.lrec-main.3'), 'LREC-COLING');
  assert.equal(venueFromAclId('P19-1001'), 'ACL');
  assert.equal(venueFromText('ICLR 2026 Poster'), 'ICLR');
  assert.equal(venueFromText('Advances in Neural Information Processing Systems'), 'NeurIPS');
  assert.equal(
    venueFromText('Findings of the Association for Computational Linguistics: ACL 2024'),
    'Findings of ACL',
  );
});

const ATOM = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom"><entry><id>http://arxiv.org/abs/2310.06825v1</id><updated>2023-10-10T17:54:58Z</updated><published>2023-10-10T17:54:58Z</published><title>Mistral
  7B</title><summary>  We introduce Mistral 7B, a 7-billion-parameter &amp; fast model.
</summary><author><name>Albert Q. Jiang</name></author><author><name>Alexandre Sablayrolles</name></author><arxiv:doi>10.48550/x</arxiv:doi><link href="http://arxiv.org/abs/2310.06825v1" rel="alternate" type="text/html"/></entry></feed>`;
const HTML = `<html><head><title>x</title></head><body><img src="images/header.jpeg">
<figure class="ltx_figure" id="S2.F1"><img src="swa.png" class="ltx_graphics"><figcaption class="ltx_caption"><span>Figure 1: </span>Sliding Window Attention.</figcaption></figure>
<figure class="ltx_table" id="T1"><img src="table.png"><figcaption>Table 1</figcaption></figure>
<figure class="ltx_figure" id="S2.F2"><img src="/html/2310.06825v1/x2.png"><figcaption>Figure 2: Rolling buffer cache.</figcaption></figure>
<figure class="ltx_figure"><img src="https://evil.example/x.png"><figcaption>bad</figcaption></figure></body></html>`;

test('arXiv metadata and figure candidates come from the API and the HTML version', async () => {
  const m = parseArxiv(ATOM);
  assert.equal(m.title, 'Mistral 7B');
  assert.equal(m.authors, 'Albert Q. Jiang, Alexandre Sablayrolles');
  assert.equal(m.year, 2023);
  assert.equal(m.venue, 'arXiv');
  assert.equal(m.abstract, 'We introduce Mistral 7B, a 7-billion-parameter & fast model.');
  assert.deepEqual(m.ids, {arxiv: '2310.06825', doi: '10.48550/x'});
  const figs = arxivFigures(HTML, 'https://arxiv.org/html/2310.06825v1/');
  assert.deepEqual(
    figs.map(f => f.src),
    ['https://arxiv.org/html/2310.06825v1/swa.png', 'https://arxiv.org/html/2310.06825v1/x2.png'],
  );
  assert.equal(figs[0].caption, 'Figure 1: Sliding Window Attention.');
  const calls = [];
  const fetcher = async url => {
    calls.push(url);
    if (url.startsWith('https://export.arxiv.org/api/query'))
      return new Response(ATOM, {status: 200});
    if (url === 'https://arxiv.org/html/2310.06825v1/') return new Response(HTML, {status: 200});
    return new Response('', {status: 404});
  };
  const r = await lookupPaper('https://arxiv.org/pdf/2310.06825', fetcher);
  assert.equal(r.title, 'Mistral 7B');
  assert.equal(r.figures.length, 2);
  assert.equal(r.url, 'https://arxiv.org/abs/2310.06825');
  assert.deepEqual(calls, [
    'https://export.arxiv.org/api/query?id_list=2310.06825&max_results=1',
    'https://arxiv.org/html/2310.06825v1/',
  ]);
  // A paper without an HTML version still fills in its details.
  const noHtml = await lookupPaper('2310.06825', async url =>
    url.includes('export') ? new Response(ATOM) : new Response('', {status: 404}),
  );
  assert.deepEqual(noHtml.figures, []);
  await assert.rejects(lookupPaper('https://example.com/x', fetcher), /직접 적어/);
});

test('DOI, ACL Anthology and OpenReview answers are mapped to the same fields', async () => {
  const c = parseCrossref({
    message: {
      title: ['Detecting <i>hallucinations</i> in LLMs'],
      author: [
        {given: 'Sebastian', family: 'Farquhar'},
        {given: 'Jannik', family: 'Kossen'},
      ],
      'container-title': ['Nature'],
      issued: {'date-parts': [[2024, 6, 19]]},
      abstract: '<jats:p>Abstract Large language models…</jats:p>',
      URL: 'https://doi.org/10.1038/x',
      DOI: '10.1038/x',
    },
  });
  assert.deepEqual(
    [c.title, c.authors, c.venue, c.year, c.abstract],
    [
      'Detecting hallucinations in LLMs',
      'Sebastian Farquhar, Jannik Kossen',
      'Nature',
      2024,
      'Large language models…',
    ],
  );
  const v2 = parseOpenReview({
    notes: [
      {
        id: 'abc',
        forum: 'abc',
        pdate: Date.UTC(2025, 0, 22),
        content: {
          title: {value: 'Debate Helps'},
          authors: {value: ['A B', 'C D']},
          abstract: {value: 'We show…'},
          venue: {value: 'ICLR 2025 Oral'},
          keywords: {value: ['debate', 'LLM']},
        },
      },
    ],
  });
  assert.deepEqual(
    [v2.title, v2.authors, v2.venue, v2.year, v2.url],
    ['Debate Helps', 'A B, C D', 'ICLR', 2025, 'https://openreview.net/forum?id=abc'],
  );
  assert.deepEqual(v2.suggestedKeywords, ['debate', 'LLM']);
  const v1 = parseOpenReview({
    notes: [
      {
        id: 'x',
        forum: 'x',
        cdate: Date.UTC(2021, 3, 1),
        content: {
          title: 'Old one',
          authors: ['E F'],
          abstract: 'abs',
          venue: 'Submitted to ICLR 2022',
        },
      },
    ],
  });
  assert.deepEqual([v1.title, v1.venue, v1.year], ['Old one', '', 2022]);
  const bib =
    '@inproceedings{x,\n    title = "Ontology-Guided {R}everse Thinking",\n    author = "Liu, Runxuan  and\n      Bo, Luobei",\n    booktitle = "Proceedings of ACL",\n    year = "2025",\n    doi = "10.18653/v1/2025.acl-long.741",\n    abstract = "Large language models \\& KGQA."\n}';
  assert.equal(parseBibtex(bib).title, 'Ontology-Guided Reverse Thinking');
  const acl = await lookupPaper('https://aclanthology.org/2025.acl-long.741/', async url => {
    assert.equal(url, 'https://aclanthology.org/2025.acl-long.741.bib');
    return new Response(bib);
  });
  assert.deepEqual(
    [acl.authors, acl.venue, acl.year, acl.abstract, acl.ids.doi],
    [
      'Runxuan Liu, Luobei Bo',
      'ACL',
      2025,
      'Large language models & KGQA.',
      '10.18653/v1/2025.acl-long.741',
    ],
  );
  const or = await lookupPaper('https://openreview.net/forum?id=old1', async url =>
    url.startsWith('https://api2.')
      ? Response.json({notes: []})
      : Response.json({
          notes: [
            {
              id: 'old1',
              forum: 'old1',
              content: {title: 'v1 paper', authors: [], abstract: '', venue: 'NeurIPS 2021 Poster'},
            },
          ],
        }),
  );
  assert.deepEqual([or.title, or.venue, or.year], ['v1 paper', 'NeurIPS', 2021]);
});

test('only arXiv HTML figures can be fetched through the site', () => {
  assert.equal(
    remoteFigureUrl('https://arxiv.org/html/2310.06825v1/swa.png'),
    'https://arxiv.org/html/2310.06825v1/swa.png',
  );
  for (const bad of [
    'http://arxiv.org/html/1/x.png',
    'https://arxiv.org/abs/x.png',
    'https://arxiv.org.evil.com/html/x.png',
    'https://arxiv.org/html/x.svg',
    'https://user@arxiv.org/html/x.png',
    'https://arxiv.org:8443/html/x.png',
    'file:///etc/passwd',
  ])
    assert.throws(() => remoteFigureUrl(bad), /arXiv|주소/, bad);
});

test('library routes save with revisions, keep readers read-only and serve only their own figures', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'library-'));
  try {
    const handle = libraryRoutes({
      authFetch: () => {
        throw Error('no network');
      },
      bearer: () => ({}),
      rootDir: root,
      environment: {},
      fetcher: () => {
        throw Error('no network');
      },
      send: (res, status, value, type, extras) => {
        res.status = status;
        res.value = value;
        res.type = type;
        res.extras = extras;
      },
      body: async req => req.text,
    });
    const call = async (
      method,
      p,
      payload,
      access = {mode: 'local', role: 'editor', userId: 'localhost'},
    ) => {
      const req = {method, url: p, text: payload ? JSON.stringify(payload) : ''},
        res = {};
      try {
        await handle(req, res, p.split('?')[0], access);
      } catch (e) {
        res.status = e.status;
        res.value = {error: e.paperMessage};
      }
      return res;
    };
    const p = paper({title: 'Saved'});
    const first = await call('PUT', '/api/paper/library/paper', {paper: p, expectedRevision: null});
    assert.equal(first.status, 200);
    assert.equal(
      (await call('PUT', '/api/paper/library/paper', {paper: p, expectedRevision: null})).status,
      409,
    );
    const second = await call('PUT', '/api/paper/library/paper', {
      paper: {...p, title: 'Saved again'},
      expectedRevision: first.value.paper.revision,
    });
    assert.equal(second.status, 200);
    const list = await call('GET', '/api/paper/library');
    assert.deepEqual(
      list.value.papers.map(r => r.data.title),
      ['Saved again'],
    );
    // 예전에 오타로 저장된 scheming 행은 읽을 때 skimming으로 바뀐다.
    const stored = path.join(root, 'private/paper/library.json');
    const data = JSON.parse(await readFile(stored, 'utf8'));
    data.papers[0].data.status = 'scheming';
    await writeFile(stored, JSON.stringify(data));
    assert.equal((await call('GET', '/api/paper/library')).value.papers[0].data.status, 'skimming');
    assert.equal(
      (
        await call(
          'PUT',
          '/api/paper/library/paper',
          {paper: p, expectedRevision: null},
          {mode: 'local', role: 'reader', userId: 'localhost'},
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await call('GET', '/api/paper/library', null, {
          mode: 'local',
          role: 'reader',
          userId: 'localhost',
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await call(
          'GET',
          '/api/paper/library/figure?path=' +
            encodeURIComponent('other/' + p.id + '/' + randomUUID() + '-thumb.webp'),
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await call(
          'GET',
          '/api/paper/library/figure?path=' +
            encodeURIComponent('localhost/' + p.id + '/../../library.json'),
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await call(
          'GET',
          '/api/paper/library/remote-figure?src=' +
            encodeURIComponent('https://example.com/html/x.png'),
        )
      ).status,
      400,
    );
    const ticket = await call('POST', '/api/paper/library/figure/upload', {
      paperId: p.id,
      kind: 'thumb',
      type: 'image/webp',
      size: 100,
    });
    assert.equal(ticket.value.local, true);
    assert.ok(figurePathOk(ticket.value.path, 'localhost', p.id));
    assert.equal(
      (
        await call('POST', '/api/paper/library/figure/upload', {
          paperId: p.id,
          kind: 'thumb',
          type: 'image/svg+xml',
          size: 100,
        })
      ).status,
      400,
    );
    const bytes = Buffer.from('RIFF0000WEBPVP8 ');
    assert.equal(
      (
        await call('POST', '/api/paper/library/figure', {
          path: ticket.value.path,
          base64: bytes.toString('base64'),
        })
      ).status,
      200,
    );
    const got = await call(
      'GET',
      '/api/paper/library/figure?path=' + encodeURIComponent(ticket.value.path),
    );
    assert.equal(got.status, 200);
    assert.equal(got.type, 'image/webp');
    assert.match(got.extras['Cache-Control'], /private, max-age=31536000, immutable/);
    assert.deepEqual(got.value, bytes);
    const stale = (await call('GET', '/api/paper/library')).value.papers[0];
    assert.equal(
      (
        await call('POST', '/api/paper/library/delete', {
          id: p.id,
          expectedRevision: first.value.paper.revision,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await call('POST', '/api/paper/library/delete', {
          id: p.id,
          expectedRevision: stale.revision,
        })
      ).status,
      200,
    );
    assert.deepEqual((await call('GET', '/api/paper/library')).value.papers, []);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

test('the archive shows figure cards, narrows by status, keywords and text, switches to a list and opens one paper', async () => {
  const fig = id => ({
    thumb: '/mascot/paper.webp',
    full: '/mascot/paper.webp',
    width: 400,
    height: 300,
    caption: '',
  });
  const rows = [
    paper({
      title: 'Debate for factuality',
      keywords: ['Multi-agent', 'Debate'],
      status: 'reading',
      year: 2024,
      venue: 'ICML',
      summary: 'judges disagree',
    }),
    paper({
      title: 'Ontology reasoning',
      keywords: ['Ontology', 'Reasoning'],
      status: 'backlog',
      year: 2025,
      venue: 'ACL',
    }),
    paper({
      title: 'Chain of thought',
      keywords: ['Reasoning', 'Multi-agent'],
      status: 'review',
      year: 2022,
      venue: 'NeurIPS',
    }),
  ].map((p, i) => ({
    id: p.id,
    data: {
      ...p,
      figure: i === 2 ? null : fig(p.id),
      addedAt: '2026-12-0' + (i + 1) + 'T00:00:00.000Z',
    },
    revision: randomUUID(),
    updated_at: '2026-12-01T00:00:00.000Z',
  }));
  const w = new JSDOM(paperPage({mode: 'supabase', role: 'editor'}), {
    url: 'https://fixture.invalid/paper',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  }).window;
  Object.defineProperty(w, 'crypto', {value: {randomUUID}});
  w.scrollTo = () => {};
  w.confirm = () => true;
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  w.PAPER_PREVIEW = {
    projects: [],
    settings: {provider: 'openai', models: {openai: 'x'}, keys: {openai: {configured: false}}},
    defaults: {},
  };
  w.PAPER_LIBRARY_PREVIEW = {papers: rows, role: 'editor'};
  w.eval(await readFile(new URL('../public/kh-util.js', import.meta.url), 'utf8'));
  w.eval(await readFile(new URL('../public/paper-library.js', import.meta.url), 'utf8'));
  w.eval(await readFile(new URL('../public/paper.js', import.meta.url), 'utf8'));
  const d = w.document,
    settle = () => new Promise(r => setTimeout(r, 15)),
    click = async s => {
      d.querySelector(s).click();
      await settle();
    };
  const titles = () =>
    [...d.querySelectorAll('.lib-card h2, .lib-td-title strong')].map(n => n.textContent);
  await settle();
  assert.equal(d.querySelectorAll('.space-cards .space-card').length, 4);
  await click('[data-action=choose-library]');
  assert.equal(w.location.hash, '#library');
  assert.deepEqual(titles(), ['Chain of thought', 'Ontology reasoning', 'Debate for factuality']);
  assert.equal(d.querySelectorAll('.lib-card img').length, 2);
  assert.ok(d.querySelector('.lib-plate.is-empty'));
  // The graph view is announced but cannot be chosen yet.
  const soon = d.querySelector('.lib-view-soon');
  assert.ok(soon);
  assert.equal(soon.tagName, 'SPAN');
  assert.match(soon.textContent, /준비 중/);
  await click('[data-lib-kw="Multi-agent"]');
  assert.deepEqual(titles(), ['Chain of thought', 'Debate for factuality']);
  await click('[data-lib-kw="Reasoning"]');
  assert.deepEqual(titles(), ['Chain of thought']);
  await click('[data-lib-unset="kw"]');
  await click('[data-lib-unset="kw"]');
  assert.equal(titles().length, 3);
  await click('[data-lib-status="backlog"]');
  assert.deepEqual(titles(), ['Ontology reasoning']);
  await click('[data-lib-status="all"]');
  const search = d.querySelector('#lib-search');
  search.value = 'judges';
  search.dispatchEvent(new w.Event('input', {bubbles: true}));
  await settle();
  assert.deepEqual(titles(), ['Debate for factuality']);
  search.value = '';
  search.dispatchEvent(new w.Event('input', {bubbles: true}));
  await settle();
  await click('[data-lib-year="2025"]');
  assert.deepEqual(titles(), ['Ontology reasoning']);
  await click('[data-lib=clear]');
  await click('[data-lib-view="list"]');
  assert.ok(d.querySelector('.lib-table'));
  assert.equal(titles().length, 3);
  await click('[data-lib-view="grid"]');
  d.querySelector('.lib-card[aria-label^="Debate"]').click();
  await settle();
  assert.match(w.location.hash, /^#library\//);
  assert.equal(d.querySelector('.lib-detail-head h1').textContent, 'Debate for factuality');
  assert.deepEqual(
    [...d.querySelectorAll('[data-lib-field]')].map(n => n.dataset.libField),
    ['abstract', 'tldr', 'summary', 'takeaways', 'note'],
  );
  assert.equal(
    d.querySelector('[data-lib-set-status="reading"]').getAttribute('aria-checked'),
    'true',
  );
  assert.match(w.PaperLibrary._bibtex(rows[0].data), /^@inproceedings\{/);
  await click('[data-lib=index]');
  assert.equal(w.location.hash, '#library');
  assert.equal(titles().length, 3);
  await click('[data-lib=home]');
  await settle();
  assert.equal(d.querySelectorAll('.space-cards .space-card').length, 4);
  w.close();
});
