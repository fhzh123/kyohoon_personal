import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {JSDOM} from 'jsdom';
import {
  travelRoutes,
  travelColors,
  travelEntry,
  travelImage,
  TRAVEL_COLORS,
} from '../server/travel-routes.mjs';
import {travelPage} from '../views/travel.mjs';
import {personalPage, markdownPage} from '../views/pages.mjs';
import {createHandler} from '../server/app.mjs';
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
async function harness(role = 'editor') {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'travel-test-'));
  await mkdir(path.join(rootDir, 'public/travel'), {recursive: true});
  await writeFile(
    path.join(rootDir, 'public/travel/regions.json'),
    JSON.stringify([{id: 'JPN-1860'}]),
  );
  const handler = travelRoutes({
    rootDir,
    environment: {NODE_ENV: 'development'},
    authorize: async () => (role ? {mode: 'local', role, userId: 'localhost'} : null),
    authFetch: () => {
      throw Error('network disabled');
    },
    bearer: () => ({}),
    body: async req => JSON.stringify(req.input),
    send: (res, status, value, type) => Object.assign(res, {status, value, type}),
  });
  return {
    rootDir,
    call: async (url, method = 'GET', input) => {
      const res = {};
      await handler({method, input}, res, new URL(url, 'https://test.invalid'));
      return res;
    },
    close: () => rm(rootDir, {recursive: true, force: true}),
  };
}
test('public visitors and Reader can read travel but cannot save records, sign uploads or change colors', async () => {
  for (const role of [null, 'reader']) {
    const h = await harness(role);
    try {
      const r = await h.call('/api/travel/bootstrap');
      assert.equal(r.status, 200);
      assert.equal(r.value.role, 'reader');
      assert.deepEqual(r.value.entries, []);
      assert.deepEqual(r.value.settings.config, TRAVEL_COLORS);
      for (const [url, method, input] of [
        ['/api/travel/entries/JPN-1860', 'PUT', {}],
        ['/api/travel/upload', 'POST', {type: 'image/png', size: 12}],
        ['/api/travel/complete', 'POST', {}],
        ['/api/settings/travel', 'PUT', {config: TRAVEL_COLORS}],
      ])
        assert.equal((await h.call(url, method, input)).status, role ? 403 : 401, url);
    } finally {
      await h.close();
    }
  }
});
test('Editor can upload, publish and read photos after creating a fresh handler; stale saves cannot overwrite', async () => {
  const h = await harness();
  try {
    const upload = await h.call('/api/travel/file', 'POST', {
      type: 'image/png',
      base64: png.toString('base64'),
    });
    assert.equal(upload.status, 200);
    const photo = upload.value.photo;
    const input = {
      title: '도쿄의 기억',
      description: '사진과 이야기',
      purpose: 'tour',
      photos: [photo.path],
      expectedRevision: null,
    };
    const save = await h.call('/api/travel/entries/JPN-1860', 'PUT', input);
    assert.equal(save.status, 200);
    assert.equal(save.value.entry.title, input.title);
    assert.equal(save.value.entry.photos[0].url, photo.url);
    assert.equal((await h.call('/api/travel/entries/JPN-1860', 'PUT', input)).status, 409);
    const fresh = await h.call('/api/travel/bootstrap');
    assert.equal(fresh.value.entries[0].revision, save.value.entry.revision);
    assert.equal((await h.call(photo.url)).value.equals(png), true);
    assert.equal(
      (
        await h.call('/api/travel/entries/JPN-1860', 'PUT', {
          ...input,
          photos: [],
          expectedRevision: save.value.entry.revision,
        })
      ).status,
      200,
    );
    const state = JSON.parse(await readFile(path.join(h.rootDir, 'private/travel/state.json')));
    assert.deepEqual(state.entries['JPN-1860'].photos, []);
  } finally {
    await h.close();
  }
});
test('unverified photos, foreign paths, unknown regions and duplicate photo references are rejected', async () => {
  const h = await harness();
  try {
    const base = {title: '도쿄', description: '', purpose: 'tour', photos: []};
    const missing = 'localhost/' + randomUUID() + '.png';
    assert.equal(
      (await h.call('/api/travel/entries/JPN-1860', 'PUT', {...base, photos: [missing]})).status,
      400,
    );
    assert.equal(
      (
        await h.call('/api/travel/entries/JPN-1860', 'PUT', {
          ...base,
          photos: [randomUUID() + '/' + randomUUID() + '.png'],
        })
      ).status,
      400,
    );
    assert.equal((await h.call('/api/travel/entries/XXX-1', 'PUT', base)).status, 404);
    assert.throws(() => travelEntry({...base, photos: [missing, missing]}), /사진/);
    assert.equal((await h.call('/api/travel/file?path=..%2Fsecret.png')).status, 404);
    assert.equal(
      (
        await h.call('/api/travel/file', 'POST', {
          type: 'image/png',
          base64: Buffer.from('<svg>invalid</svg>').toString('base64'),
        })
      ).status,
      400,
    );
  } finally {
    await h.close();
  }
});
test('concurrent entry writes and color changes preserve revision consistency', async () => {
  const h = await harness();
  try {
    const input = {title: '기록', description: '', purpose: 'conference', photos: []};
    const results = await Promise.all([
      h.call('/api/travel/entries/JPN-1860', 'PUT', input),
      h.call('/api/travel/entries/JPN-1860', 'PUT', {...input, title: '다른 창'}),
    ]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const saved = await h.call('/api/settings/travel', 'PUT', {
      config: {...TRAVEL_COLORS, tour: '#123456'},
      expectedRevision: null,
    });
    assert.equal(saved.status, 200);
    assert.equal((await h.call('/api/travel/bootstrap')).value.settings.config.tour, '#123456');
    assert.equal(
      (await h.call('/api/settings/travel', 'PUT', {config: TRAVEL_COLORS, expectedRevision: null}))
        .status,
      409,
    );
  } finally {
    await h.close();
  }
});
test('image limits and color validation reject disguised files and unsafe CSS values', () => {
  assert.throws(() => travelImage(Buffer.alloc(8000001), 'image/png'), /8 MB/);
  assert.throws(() => travelImage(png, 'image/svg+xml'), /8 MB/);
  travelImage(png, 'image/png');
  assert.throws(
    () => travelColors({...TRAVEL_COLORS, tour: 'url(https://outside.invalid)'}),
    /색상/,
  );
  assert.deepEqual(travelColors({...TRAVEL_COLORS, tour: '#AABBCC'}), {
    ...TRAVEL_COLORS,
    tour: '#aabbcc',
  });
});
test('travel HTTP writes reject foreign origins before auth or storage, public pages keep native links', async () => {
  let calls = 0;
  const handler = createHandler({
    environment: {SUPABASE_URL: 'https://project.supabase.co', SUPABASE_ANON_KEY: 'fixture'},
    fetcher: async () => {
      calls++;
      throw Error('must not run');
    },
  });
  const req = Readable.from([]);
  Object.assign(req, {
    url: '/api/travel/entries/JPN-1860',
    method: 'PUT',
    headers: {
      host: 'test.invalid',
      origin: 'https://evil.invalid',
      'content-type': 'application/json',
    },
    body: {},
    socket: {},
  });
  const res = {
    setHeader() {},
    writeHead(s) {
      this.status = s;
    },
    end() {},
  };
  await handler(req, res);
  assert.equal(res.status, 403);
  assert.equal(calls, 0);
  const d = new JSDOM(personalPage()).window.document;
  assert.equal(d.querySelectorAll('.personal-tools .tool-card').length, 4);
  assert.equal(d.querySelectorAll('.personal-tools .is-pending').length, 0);
  const t = new JSDOM(travelPage()).window.document;
  assert.equal(t.querySelector('[data-role=editor]'), null);
  assert.deepEqual(
    [...t.querySelectorAll('[data-preset]')].map(b => b.textContent),
    ['대한민국', '일본', '유럽', '중국'],
  );
  assert.ok(t.querySelector('[data-region-select]'));
  assert.equal(
    t.querySelector('[data-travel-colors-open]'),
    null,
    'visitors do not see the color settings',
  );
  assert.equal(t.querySelector('a[href="/settings#travel"]'), null);
  const signed = new JSDOM(travelPage({role: 'editor'})).window.document;
  assert.ok(signed.querySelector('[data-travel-colors-open]'));
  assert.ok(signed.querySelector('dialog#travel-colors-dialog #travel-settings'));
  assert.ok(signed.querySelector('script[src^="/travel-settings.js"]'));
});
test('travel color controls reflect permissions and only show saved success after a server response', async () => {
  const source =
    (await readFile(new URL('../public/kh-util.js', import.meta.url), 'utf8')) +
    (await readFile(new URL('../public/travel-settings.js', import.meta.url), 'utf8'));
  for (const role of ['reader', 'editor']) {
    const w = new JSDOM('<div id="travel-settings" data-authenticated="true"></div>', {
      url: 'https://test.invalid',
      runScripts: 'outside-only',
    }).window;
    let writes = 0;
    w.fetch = async (url, opt = {}) => {
      if (opt.method === 'PUT') {
        writes++;
        return Response.json({error: '저장 실패'}, {status: 503});
      }
      return Response.json({config: TRAVEL_COLORS, revision: randomUUID(), role});
    };
    try {
      w.eval(source);
      await new Promise(r => setTimeout(r, 20));
      const input = w.document.querySelector('[data-travel-color]');
      assert.equal(input.disabled, role === 'reader');
      if (role === 'editor') {
        input.value = '#123456';
        input.dispatchEvent(new w.Event('input', {bubbles: true}));
        w.document.querySelector('[data-travel-color-save]').click();
        await new Promise(r => setTimeout(r, 20));
        assert.equal(writes, 1);
        assert.match(w.document.querySelector('[role=status]').textContent, /저장 실패/);
        assert.equal(w.document.querySelector('[data-travel-color-save]').disabled, false);
      }
    } finally {
      w.close();
    }
  }
});
test('remote photo completion validates uploaded bytes before publishing and preserves existing photos', async () => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'travel-remote-'));
  const owner = randomUUID(),
    other = randomUUID(),
    file = owner + '/' + randomUUID() + '.png',
    previous = other + '/' + randomUUID() + '.png';
  let registered = false,
    current = null;
  const calls = [];
  await mkdir(path.join(rootDir, 'public/travel'), {recursive: true});
  await writeFile(path.join(rootDir, 'public/travel/regions.json'), '[{"id":"JPN-1860"}]');
  const handler = travelRoutes({
    rootDir,
    environment: {SUPABASE_URL: 'https://project.supabase.co'},
    authorize: async () => ({role: 'editor', userId: owner, token: 'synthetic'}),
    bearer: () => ({Authorization: 'Bearer synthetic'}),
    body: async req => JSON.stringify(req.input),
    send: (res, status, value) => Object.assign(res, {status, value}),
    authFetch: async (url, opt = {}) => {
      calls.push({url, method: opt.method || 'GET'});
      if (url.startsWith('/storage/v1/object/upload/sign/'))
        return Response.json({
          url:
            '/object/upload/sign/travel-photos/' +
            url.split('/travel-photos/')[1] +
            '?token=synthetic',
        });
      if (url.includes('/object/authenticated/')) return new Response(png);
      if (url.startsWith('/rest/v1/travel_media')) {
        if (opt.method === 'POST') {
          registered = true;
          return Response.json([]);
        }
        return Response.json(registered ? [{path: file}] : []);
      }
      if (url.startsWith('/rest/v1/travel_entries')) {
        if (opt.method === 'POST' || opt.method === 'PATCH') {
          current = JSON.parse(opt.body);
          return Response.json([current]);
        }
        return Response.json(current ? [current] : []);
      }
      throw Error('unexpected ' + url);
    },
  });
  const call = async (url, input) => {
    const res = {};
    await handler({method: 'POST', input}, res, new URL(url, 'https://test.invalid'));
    return res;
  };
  try {
    const ticket = await call('/api/travel/upload', {type: 'image/png', size: 12});
    assert.equal(ticket.status, 200);
    assert.match(
      ticket.value.uploadUrl,
      /^https:\/\/project.supabase.co\/storage\/v1\/object\/upload\/sign\/travel-photos\//,
    );
    assert.equal((await call('/api/travel/complete', {path: previous})).status, 400);
    const done = await call('/api/travel/complete', {path: file});
    assert.equal(done.status, 200);
    assert.equal(registered, true);
    assert.match(done.value.photo.url, /\/object\/public\/travel-photos\//);
    const save = async input => {
      const res = {};
      await handler(
        {method: 'PUT', input},
        res,
        new URL('/api/travel/entries/JPN-1860', 'https://test.invalid'),
      );
      return res;
    };
    const first = await save({title: '도쿄', description: '', purpose: 'tour', photos: [file]});
    assert.equal(first.status, 200);
    current.photos.push(previous);
    const second = await save({
      title: '내용 수정',
      description: '',
      purpose: 'conference',
      photos: [file, previous],
      expectedRevision: first.value.entry.revision,
    });
    assert.equal(second.status, 200);
    assert.ok(calls.some(c => c.url.includes('/object/authenticated/')));
  } finally {
    await rm(rootDir, {recursive: true, force: true});
  }
});
test('Editor form uploads a photo, saves its path and renders the persisted entry', async () => {
  const w = new JSDOM(travelPage({role: 'editor'}), {
    url: 'https://fixture.invalid/personal/travel',
    runScripts: 'outside-only',
  }).window;
  const file = 'localhost/' + randomUUID() + '.png';
  let entry = null;
  const requests = [];
  const context = new Proxy(
    {createRadialGradient: () => ({addColorStop() {}})},
    {get: (o, k) => o[k] || (() => {})},
  );
  w.HTMLCanvasElement.prototype.getContext = () => context;
  w.ResizeObserver = class {
    observe() {}
  };
  w.MutationObserver = class {
    observe() {}
  };
  w.structuredClone = structuredClone;
  w.Response = Response;
  w.DecompressionStream = DecompressionStream;
  w.requestAnimationFrame = () => 1;
  w.cancelAnimationFrame = () => {};
  w.confirm = () => true;
  w.fetch = async (url, opt = {}) => {
    requests.push({url, method: opt.method || 'GET', body: opt.body ? JSON.parse(opt.body) : null});
    if (url === '/travel/world-regions.topo.bin')
      return new Response(
        gzipSync(
          JSON.stringify({
            type: 'Topology',
            objects: {
              regions: {
                type: 'GeometryCollection',
                geometries: [
                  {type: 'Polygon', arcs: [[0]], properties: {i: 'JPN-1860', n: '도쿄도', c: 'JP'}},
                ],
              },
            },
            arcs: [
              [
                [139, 35],
                [139, 36],
                [140, 36],
                [140, 35],
                [139, 35],
              ],
            ],
          }),
        ),
      );
    if (url === '/api/travel/bootstrap')
      return Response.json({
        entries: entry ? [entry] : [],
        settings: {config: TRAVEL_COLORS},
        role: 'editor',
      });
    if (url === '/api/travel/upload') return Response.json({local: true});
    if (url === '/api/travel/file')
      return Response.json({photo: {path: file, url: '/api/travel/file?path=' + file}});
    if (url === '/api/travel/entries/JPN-1860') {
      const input = JSON.parse(opt.body);
      entry = {
        ...input,
        regionId: 'JPN-1860',
        revision: randomUUID(),
        photos: input.photos.map(path => ({path, url: '/api/travel/file?path=' + path})),
      };
      return Response.json({entry});
    }
    throw Error('unexpected ' + url);
  };
  try {
    w.eval(await readFile(new URL('../public/travel/d3.min.js', import.meta.url), 'utf8'));
    w.eval(
      await readFile(new URL('../public/travel/topojson-client.min.js', import.meta.url), 'utf8'),
    );
    w.eval(await readFile(new URL('../public/travel/travel.js', import.meta.url), 'utf8'));
    const settle = () => new Promise(r => setTimeout(r, 25));
    const d = w.document,
      select = d.querySelector('[data-region-select]');
    // The region list fills in once the map has been fetched and decoded, which can take
    // longer than one short pause on a busy CI runner: wait for the region itself.
    for (let i = 0; i < 200 && !select.querySelector('option[value="JPN-1860"]'); i++)
      await settle();
    select.value = 'JPN-1860';
    select.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.equal(d.querySelector('[data-overlay]').hidden, false);
    d.querySelector('[data-edit]').click();
    const form = d.querySelector('[data-editor]');
    form.elements.title.value = '도쿄에서';
    form.elements.description.value = '사진 기록';
    const input = form.elements.photos;
    Object.defineProperty(input, 'files', {
      value: [new w.File([png], 'travel.png', {type: 'image/png'})],
    });
    input.dispatchEvent(new w.Event('change', {bubbles: true}));
    await settle();
    await settle();
    assert.equal(d.querySelector('[data-photo]').hidden, false);
    form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
    await settle();
    assert.equal(entry.title, '도쿄에서');
    assert.deepEqual(
      entry.photos.map(p => p.path),
      [file],
    );
    assert.equal(d.querySelector('[data-editor]').hidden, true);
    assert.match(d.querySelector('[data-records]').textContent, /도쿄도/);
    assert.match(d.querySelector('[data-status]').textContent, /저장했습니다/);
    assert.equal(requests.filter(r => r.url === '/api/travel/file').length, 1);
  } finally {
    w.close();
  }
});

async function travelUiFixture(onRequest, entries = []) {
  const w = new JSDOM(travelPage({role: 'editor'}), {
    url: 'https://fixture.invalid/personal/travel',
    runScripts: 'outside-only',
  }).window;
  const context = new Proxy(
    {createRadialGradient: () => ({addColorStop() {}})},
    {get: (o, k) => o[k] || (() => {})},
  );
  w.HTMLCanvasElement.prototype.getContext = () => context;
  w.ResizeObserver = class {
    observe() {}
  };
  w.MutationObserver = class {
    observe() {}
  };
  w.structuredClone = structuredClone;
  w.Response = Response;
  w.DecompressionStream = DecompressionStream;
  w.requestAnimationFrame = () => 1;
  w.cancelAnimationFrame = () => {};
  w.confirm = () => true;
  const requests = [];
  w.fetch = async (url, opt = {}) => {
    requests.push({
      url,
      method: opt.method || 'GET',
      body: opt.body && typeof opt.body === 'string' ? JSON.parse(opt.body) : null,
    });
    if (url === '/travel/world-regions.topo.bin')
      return new Response(
        gzipSync(
          JSON.stringify({
            type: 'Topology',
            objects: {
              regions: {
                type: 'GeometryCollection',
                geometries: [
                  {type: 'Polygon', arcs: [[0]], properties: {i: 'JPN-1860', n: '도쿄도', c: 'JP'}},
                ],
              },
            },
            arcs: [
              [
                [139, 35],
                [139, 36],
                [140, 36],
                [140, 35],
                [139, 35],
              ],
            ],
          }),
        ),
      );
    if (url === '/api/travel/bootstrap')
      return Response.json({entries, settings: {config: TRAVEL_COLORS}, role: 'editor'});
    return onRequest(url, opt);
  };
  const until = async predicate => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(r => setTimeout(r, 10));
    }
    assert.fail('Travel UI did not settle');
  };
  w.eval(await readFile(new URL('../public/travel/d3.min.js', import.meta.url), 'utf8'));
  w.eval(
    await readFile(new URL('../public/travel/topojson-client.min.js', import.meta.url), 'utf8'),
  );
  w.eval(await readFile(new URL('../public/travel/travel.js', import.meta.url), 'utf8'));
  await until(() => w.document.querySelector('[data-loading]').hidden);
  const d = w.document,
    select = d.querySelector('[data-region-select]');
  select.value = 'JPN-1860';
  select.dispatchEvent(new w.Event('change', {bubbles: true}));
  d.querySelector('[data-edit]').click();
  return {w, d, select, form: d.querySelector('[data-editor]'), requests, until};
}
test('pending saves keep the active editor in place and restore controls after completion', async () => {
  let finish;
  const pending = new Promise(resolve => {
    finish = resolve;
  });
  const ui = await travelUiFixture(() => pending);
  const {w, d, form, select, until} = ui;
  try {
    form.elements.title.value = '저장 중인 기록';
    form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
    assert.equal(d.querySelector('#travel-app').getAttribute('aria-busy'), 'true');
    for (const selector of [
      '[data-close]',
      '[data-cancel]',
      '[data-photo-delete]',
      '[data-region-select]',
    ])
      assert.equal(d.querySelector(selector).disabled, true, selector);
    d.querySelector('[data-close]').click();
    d.querySelector('[data-cancel]').click();
    d.querySelector('#travel-app').dispatchEvent(
      new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}),
    );
    select.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.equal(d.querySelector('[data-overlay]').hidden, false);
    assert.equal(form.hidden, false);
    finish(
      Response.json({
        entry: {
          regionId: 'JPN-1860',
          title: '저장 중인 기록',
          description: '',
          purpose: 'tour',
          photos: [],
          revision: randomUUID(),
        },
      }),
    );
    await until(() => d.querySelector('#travel-app').getAttribute('aria-busy') === 'false');
    assert.equal(form.hidden, true);
    assert.equal(d.querySelector('[data-title]').textContent, '저장 중인 기록');
    assert.equal(d.querySelector('[data-close]').disabled, false);
    d.querySelector('[data-close]').click();
    assert.equal(d.querySelector('[data-overlay]').hidden, true);
  } finally {
    w.close();
  }
});
test('a later upload failure keeps earlier successful photos available for saving', async () => {
  const owner = randomUUID();
  let uploads = 0,
    saved;
  const {w, d, form, until} = await travelUiFixture(async (url, opt) => {
    if (url === '/api/travel/upload') {
      uploads++;
      return Response.json({
        path: owner + '/' + uploads + '.png',
        uploadUrl: 'https://uploads.invalid/' + uploads,
      });
    }
    if (url === 'https://uploads.invalid/1') return new Response('');
    if (url === 'https://uploads.invalid/2') return new Response('', {status: 503});
    if (url === '/api/travel/complete') {
      const file = JSON.parse(opt.body).path;
      return Response.json({photo: {path: file, url: 'https://photos.invalid/first.png'}});
    }
    if (url === '/api/travel/entries/JPN-1860') {
      saved = JSON.parse(opt.body);
      return Response.json({
        entry: {
          ...saved,
          regionId: 'JPN-1860',
          revision: randomUUID(),
          photos: saved.photos.map(path => ({path, url: 'https://photos.invalid/first.png'})),
        },
      });
    }
    throw Error('unexpected ' + url);
  });
  try {
    form.elements.title.value = '사진 기록';
    Object.defineProperty(form.elements.photos, 'files', {
      value: [
        new w.File([png], 'first.png', {type: 'image/png'}),
        new w.File([png], 'second.png', {type: 'image/png'}),
      ],
    });
    form.elements.photos.dispatchEvent(new w.Event('change', {bubbles: true}));
    assert.equal(d.querySelector('[data-cancel]').disabled, true);
    d.querySelector('[data-cancel]').click();
    assert.equal(form.hidden, false);
    await until(() => !d.querySelector('[data-error]').hidden);
    assert.equal(d.querySelector('[data-photo]').hidden, false);
    assert.equal(d.querySelector('[data-photo]').src, 'https://photos.invalid/first.png');
    assert.equal(form.querySelector('[type=submit]').disabled, false);
    form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
    await until(() => form.hidden);
    assert.deepEqual(saved.photos, [owner + '/1.png']);
  } finally {
    w.close();
  }
});
test('stale editor saves never adopt an unseen newer revision for a retry', async () => {
  const revision = randomUUID(),
    writes = [];
  const ui = await travelUiFixture(
    async (url, opt) => {
      writes.push(JSON.parse(opt.body));
      return Response.json({error: '다른 변경이 먼저 저장되었습니다.'}, {status: 409});
    },
    [
      {
        regionId: 'JPN-1860',
        title: '원래 기록',
        description: '',
        purpose: 'tour',
        photos: [],
        revision,
      },
    ],
  );
  const {w, d, form, until} = ui;
  try {
    form.elements.title.value = '수정 중인 기록';
    for (let i = 0; i < 2; i++) {
      form.dispatchEvent(new w.Event('submit', {bubbles: true, cancelable: true}));
      await until(() => d.querySelector('#travel-app').getAttribute('aria-busy') === 'false');
    }
    assert.equal(writes.length, 2);
    assert.ok(writes.every(input => input.expectedRevision === revision));
    assert.equal(ui.requests.filter(r => r.url === '/api/travel/bootstrap').length, 1);
    assert.equal(form.elements.title.value, '수정 중인 기록');
    assert.match(d.querySelector('[data-error]').textContent, /최신 기록/);
  } finally {
    w.close();
  }
});
test('Owner sees all five Personal tools and travel links back to Personal', () => {
  const d = new JSDOM(personalPage({mode: 'supabase', role: 'editor', isOwner: true})).window
    .document;
  assert.deepEqual(
    [...d.querySelectorAll('.personal-tools h2')].map(n => n.textContent),
    ['여행의 흔적', '갤러리', '마크다운 에디터', '가계부', '이력서'],
  );
  assert.equal(
    d.querySelector('a.space-card[href="/resume"] img').getAttribute('src'),
    '/mascot/resume-hover.webp',
  );
  assert.equal(
    d.querySelector('a.space-card[href="/personal/markdown"] img').getAttribute('src'),
    '/mascot/markdown-editor.webp',
  );
  const m = new JSDOM(markdownPage(null)).window.document;
  assert.equal(m.querySelector('h1').textContent, '마크다운 에디터');
  assert.ok(m.querySelector('.md-gate a[href="/login?next=%2Fpersonal%2Fmarkdown"]'));
  assert.doesNotMatch(m.body.textContent, /공사 중/);
  const t = new JSDOM(travelPage({role: 'editor'})).window.document;
  assert.equal(
    t.querySelector('.site-bar .home-spaces .space-item > a[aria-current]').getAttribute('href'),
    '/personal',
  );
  assert.equal(
    t.querySelector('.site-bar .home-spaces a[aria-current="page"]').getAttribute('href'),
    '/personal/travel',
  );
});
