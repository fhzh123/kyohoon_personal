import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {buffer} from 'node:stream/consumers';
import {JSDOM} from 'jsdom';
import {
  buildMarkdownPdfHtml,
  pdfDisposition,
  allowPdfRequest,
  createMarkdownPdfRenderer,
  localChromePath,
} from '../server/markdown/pdf.mjs';
import {MARKDOWN_THEME_KEYS} from '../views/markdown-themes.mjs';

test('PDF embeds the bundled colour emoji font in body and every theme font stack', async () => {
  const font = await readFile(new URL('../public/fonts/Noto-COLRv1.ttf', import.meta.url));
  assert.equal(
    createHash('sha256').update(font).digest('hex'),
    'b8e25ea68db82f9e4d0aee921f4420be2be39887bd5c893a2ad98710531f9d0c',
  );
  const html = await buildMarkdownPdfHtml({
    theme: 'sprinkles',
    content: '# Emoji\n\n😀 🎉 ✅ 🇰🇷 👍🏽',
  });
  const styles = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  const face = styles.match(
    /@font-face\{font-family:"PDF Emoji";src:url\(data:font\/ttf;base64,([^)]+)\)[^}]+\}/,
  );
  assert.ok(face, 'The emoji webfont is embedded as a CSP-permitted data URL');
  assert.deepEqual(Buffer.from(face[1], 'base64'), font);
  assert.match(face[0], /unicode-range:.*U\+200D.*U\+FE0E-FE0F.*U\+1F000-1FAFF.*U\+E0020-E007F/);
  assert.match(styles, /body \{ font-family:"PDF Korean","PDF Emoji",sans-serif; \}/);
  const stacks = [...styles.matchAll(/--md-[\w-]+-(?:sans|serif|mono|heading-font):([^;]+);/g)];
  assert.ok(stacks.length > MARKDOWN_THEME_KEYS.length);
  for (const [declaration, stack] of stacks)
    assert.ok(stack.includes('"PDF Korean","PDF Emoji"'), declaration);
  assert.match(styles, /h1::before \{ content: "🔨 "; \}/);
  assert.match(styles, /h2::before \{ content: "✏️ "; \}/);
  assert.match(styles, /font-family: var\(--md-sp-mono\)/);
  assert.match(styles, /Georgia/);
  assert.match(styles, /Consolas/);
  const styleHash = createHash('sha256').update(styles).digest('base64');
  assert.ok(html.includes(`style-src 'sha256-${styleHash}'`));
  const vercel = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.ok(vercel.functions['api/index.mjs'].includeFiles.includes('public'));
});

test('PDF HTML embeds theme styles and Korean font, escapes the title and preserves safe Markdown', async () => {
  const html = await buildMarkdownPdfHtml({
    title: '한글 </title><script>alert("x")</script>',
    theme: 'github-dark',
    content:
      '# 제목\n\n<u>밑줄</u> **강조**\n\n- [x] 완료\n- [ ] 대기\n\nhttps://example.com\n\n| 한글 | English |\n| --- | --- |\n| 값 | text |\n\n![그림](data:image/png;base64,AAAA)',
  });
  const doc = new JSDOM(html).window.document;
  assert.equal(doc.title, '한글 </title><script>alert("x")</script>');
  const policy = doc.querySelector('meta[http-equiv="Content-Security-Policy"]').content;
  for (const directive of [
    "default-src 'none'",
    "script-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    'font-src data:',
    'img-src data: http: https:',
  ])
    assert.ok(policy.includes(directive));
  const article = doc.querySelector('article.md-doc[data-md-theme="github-dark"]');
  assert.equal(article.querySelector('h1').textContent, '제목');
  assert.equal(article.querySelector('u').textContent, '밑줄');
  assert.ok(article.querySelector('strong'));
  const boxes = [...article.querySelectorAll('input')];
  assert.equal(boxes.length, 2);
  assert.ok(boxes.every(input => input.disabled && input.type === 'checkbox'));
  assert.equal(boxes[0].checked, true);
  assert.equal(boxes[1].checked, false);
  assert.equal(article.querySelector('a').href, 'https://example.com/');
  assert.equal(article.querySelector('table th').textContent, '한글');
  assert.match(article.querySelector('img').src, /^data:image\/png/);
  assert.match(html, /data:font\/ttf;base64,/);
  assert.match(html, /box-decoration-break:clone/);
  assert.match(html, /padding:20mm/);
  assert.equal(doc.querySelector('link,script'), null);
});

test('PDF HTML rejects unknown themes and removes scripts, CSS, navigation and unsafe markup', async () => {
  await assert.rejects(buildMarkdownPdfHtml({theme: '"><script>'}), /Unknown Markdown theme/);
  const html = await buildMarkdownPdfHtml({
    content:
      '<script>alert(1)</script><style>body{display:none}</style><meta http-equiv="refresh" content="0;url=https://bad.invalid"><base href="https://bad.invalid"><iframe src="file:///secret"></iframe><form><input type="text"></form><img src="file:///secret" onerror="alert(1)" style="position:fixed"><u id="evil" style="color:red">안전</u><a href="javascript:alert(1)">링크</a>',
  });
  const doc = new JSDOM(html).window.document,
    article = doc.querySelector('article');
  assert.equal(
    article.querySelector('script,style,meta,base,iframe,form,input,[onerror],[style],[id]'),
    null,
  );
  assert.equal(article.querySelector('img').hasAttribute('src'), false);
  assert.equal(article.querySelector('a').hasAttribute('href'), false);
  assert.equal(article.querySelector('u').textContent, '안전');
  for (const theme of MARKDOWN_THEME_KEYS)
    assert.ok(html.includes(`.md-doc[data-md-theme="${theme}"]`));
});

test('PDF attachment filename uses RFC 5987 encoding and cannot inject headers', () => {
  const header = pdfDisposition('보고서 "A" (최종)\r\n/\\');
  assert.ok(header.startsWith('attachment; filename="document.pdf"; filename*=UTF-8\'\''));
  const encoded = header.split("UTF-8''")[1];
  assert.equal(decodeURIComponent(encoded), '보고서 "A" (최종)____.pdf');
  assert.ok(encoded.includes('%28') && encoded.includes('%29'));
  assert.doesNotMatch(header, /[\r\n]/);
  assert.doesNotThrow(() => pdfDisposition('\ud800'));
});

test('PDF request guard permits data resources and HTTP images, blocking navigation and other requests', () => {
  const request = (url, type = 'image', navigation = false) => ({
    url: () => url,
    resourceType: () => type,
    isNavigationRequest: () => navigation,
  });
  for (const url of [
    'https://example.com/image.png',
    'http://example.com/image.png',
    'data:image/png;base64,AAAA',
  ])
    assert.equal(allowPdfRequest(request(url)), true);
  assert.equal(allowPdfRequest(request('data:font/ttf;base64,AAAA', 'font')), true);
  for (const url of [
    'file:///secret',
    'ftp://example.com/image',
    'javascript:alert(1)',
    'blob:example',
  ])
    assert.equal(allowPdfRequest(request(url)), false);
  for (const type of ['script', 'stylesheet', 'document', 'fetch', 'font'])
    assert.equal(allowPdfRequest(request('https://example.com/', type)), false);
  assert.equal(allowPdfRequest(request('https://example.com/image.png', 'image', true)), false);
  assert.equal(allowPdfRequest(request('data:text/html,test', 'document', true)), false);
});

function fakeBrowser({failPdf = false, stall = false} = {}) {
  const calls = [],
    handlers = {};
  const page = Object.fromEntries(
    [
      'setDefaultTimeout',
      'setDefaultNavigationTimeout',
      'setJavaScriptEnabled',
      'setRequestInterception',
      'emulateMediaType',
      'setContent',
    ].map(name => [
      name,
      async (...args) => {
        calls.push([name, ...args]);
      },
    ]),
  );
  page.on = (event, listener) => {
    handlers[event] = listener;
  };
  page.createPDFStream = async options => {
    calls.push(['pdf', options]);
    if (failPdf) throw Error('print failed');
    return new ReadableStream({
      start(controller) {
        if (!stall) {
          controller.enqueue(Buffer.from('%PDF'));
          controller.close();
        }
      },
    });
  };
  const context = {
    newPage: async () => page,
    close: async () => {
      calls.push(['close']);
    },
  };
  return {browser: {createBrowserContext: async () => context}, calls, handlers};
}

test('PDF renderer disables JS before loading, emits A4 without headers, and always closes pages', async () => {
  for (const failPdf of [false, true]) {
    const fake = fakeBrowser({failPdf}),
      render = createMarkdownPdfRenderer({getBrowser: async () => fake.browser});
    if (failPdf) await assert.rejects(render({content: '본문'}), /print failed/);
    else {
      const stream = await render({content: '본문'});
      assert.equal(
        fake.calls.some(([name]) => name === 'close'),
        false,
      );
      assert.equal((await buffer(stream)).toString(), '%PDF');
    }
    assert.ok(
      fake.calls.findIndex(([name]) => name === 'setJavaScriptEnabled') <
        fake.calls.findIndex(([name]) => name === 'setContent'),
    );
    assert.deepEqual(
      fake.calls.find(([name]) => name === 'setJavaScriptEnabled'),
      ['setJavaScriptEnabled', false],
    );
    assert.deepEqual(
      fake.calls.find(([name]) => name === 'setRequestInterception'),
      ['setRequestInterception', true],
    );
    const options = fake.calls.find(([name]) => name === 'pdf')[1];
    assert.equal(options.format, 'A4');
    assert.equal(options.printBackground, true);
    assert.equal(options.displayHeaderFooter, false);
    assert.equal(options.waitForFonts, true);
    assert.equal(fake.calls.find(([name]) => name === 'setContent')[2].waitUntil, 'load');
    assert.deepEqual(options.margin, {top: 0, right: 0, bottom: 0, left: 0});
    assert.equal(fake.calls.at(-1)[0], 'close');
  }
});

test('PDF render deadline closes an in-progress page and reports timeout', async () => {
  const fake = fakeBrowser({stall: true}),
    render = createMarkdownPdfRenderer({getBrowser: async () => fake.browser, timeout: 100});
  await assert.rejects(async () => buffer(await render({content: '본문'})), /PDF timeout/);
  assert.equal(fake.calls.at(-1)[0], 'close');
});

test('Local browser path honors an explicit override', async () => {
  const filename = new URL('../package.json', import.meta.url);
  assert.equal(await localChromePath({CHROME_PATH: filename}), filename);
  await assert.rejects(localChromePath({CHROME_PATH: 'artifacts/no-such-chrome.exe'}));
});

test('PDF HTML swaps the editor image links it was given for inline bytes and leaves other images alone', async () => {
  const link =
    '/api/markdown/images/22222222-2222-4222-8222-222222222222/20261204-33333333-3333-4333-8333-333333333333.png';
  const data = 'data:image/png;base64,iVBORw0KGgo=';
  const html = await buildMarkdownPdfHtml({
    content: `![붙여넣음](${link})\n\n![외부](https://example.com/a.png)\n\n![모름](/api/markdown/images/other.png)`,
    images: new Map([[link, data]]),
  });
  const images = [...new JSDOM(html).window.document.querySelectorAll('img')].map(img => [
    img.alt,
    img.getAttribute('src'),
  ]);
  assert.deepEqual(images, [
    ['붙여넣음', data],
    ['외부', 'https://example.com/a.png'],
    ['모름', '/api/markdown/images/other.png'],
  ]);
});
