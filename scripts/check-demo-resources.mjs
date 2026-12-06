import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {demoRoutes} from '../server/work/demos.mjs';

const rootDir = fileURLToPath(new URL('../', import.meta.url));
const expected = [
  [
    'work/demos/document-parsing/resources/047c89eaa02f90744b54c841.webp',
    '1f6d031f847f92dd833a8d1c200d501a001d166b',
  ],
  [
    'work/demos/document-parsing/resources/090fd9f82d724bc7ddc1a7cd.webp',
    'd2a416db85c7827df758d2e13edebe209faee256',
  ],
  [
    'work/demos/document-parsing/resources/094889a4c60a02c9e7684c05.webp',
    '4844563ba5efcbeec264bfdf5883c8f49d7a1f67',
  ],
  [
    'work/demos/document-parsing/resources/10d24d210eadb309be0ba1a3.webp',
    'c30546bf3252b3787ff03204e00d74eae522f60c',
  ],
  [
    'work/demos/document-parsing/resources/14637fef0b1d3afd17fd35b9.webp',
    '12c732dd0a75e80c7691ef8aad3f0953e12f60a5',
  ],
  [
    'work/demos/document-parsing/resources/1a79ef90df22fe562289510b.webp',
    '30c8662e0f2dfa318cf6bd893cba56e2fc22d64f',
  ],
  [
    'work/demos/document-parsing/resources/1acddac774a286dfa0bf3f9f.webp',
    '8a79538e37986b0fc16bc4300f89d6ff4ed39d3e',
  ],
  [
    'work/demos/document-parsing/resources/1d367b91960a9330ef0e0466.webp',
    '6f41a80bb3b356e449733f10f957801e43a43a12',
  ],
  [
    'work/demos/document-parsing/resources/24780938861632e18af3acfb.webp',
    '04df628b5fb5a6ed2a445316b44544ffda65df1e',
  ],
  [
    'work/demos/document-parsing/resources/257235e194fc141f341fc00d.webp',
    'b98f27ce5f9342ddeff4bae9031be04cf0d919b9',
  ],
  [
    'work/demos/document-parsing/resources/280486a04ecbdae432e6daeb.webp',
    '4ceb2824e766906452e9931cec6c7842572ff601',
  ],
  [
    'work/demos/document-parsing/resources/3b7b04acafa9e85e2f0c6397.webp',
    'd5278c1c11bb9de589e9561ce7926c6d59e863c6',
  ],
  [
    'work/demos/document-parsing/resources/4c930c29cb6ead895b176514.webp',
    '4d8f9357eefd7210cddcb3acd7e1989e21aaa7db',
  ],
  [
    'work/demos/document-parsing/resources/4c98f47ce66e969e5d8f702f.webp',
    '6b6c2e214bf43a2a8e7f45cc4b2d37f68aef6a2f',
  ],
  [
    'work/demos/document-parsing/resources/77aa93d5f6a7142de04a1a4a.webp',
    '55554a2431415844ff6d5a2bc99fcf45f1022402',
  ],
  [
    'work/demos/document-parsing/resources/7f06cf9a75162f43888e59f8.webp',
    'c73544c14358e720528eec18a7a10804161ca4c8',
  ],
  [
    'work/demos/document-parsing/resources/7f3e3444b6c18cd034e0703a.webp',
    '92a04c19f538db5c4275d43658666bf485fa1368',
  ],
  [
    'work/demos/document-parsing/resources/857ba1c5c7b12f700ff4ad70.webp',
    '328e31a9c4fc130446c6367fdadc810ff7805afc',
  ],
  [
    'work/demos/document-parsing/resources/98c0b615c788ae667a915b06.webp',
    'b43529df24bd0ddb6abfe5936a2e839d42fdd243',
  ],
  [
    'work/demos/document-parsing/resources/a492c3e7d48127129a96ab67.webp',
    '62b9dd960fe80d5720769f9ef10c70c8f4fb18d0',
  ],
  [
    'work/demos/document-parsing/resources/aaf2cf717563f09c2fe9c523.webp',
    'ed21d935573a6989b7988072bf88b8bb025d092d',
  ],
  [
    'work/demos/document-parsing/resources/be4472be13583a59ca95f4cb.webp',
    '18c9a98ebde546728e7a402a77660c58653da1ca',
  ],
  [
    'work/demos/document-parsing/resources/c81d281858f0257764037cc1.webp',
    'dcb07623ca59db9d5ffa7bea3d92528d964fa904',
  ],
  [
    'work/demos/document-parsing/resources/cc784a8791ffa9af85f7ec01.webp',
    '48c6d0575784d458c3d0ce49164f11424036eda3',
  ],
  [
    'work/demos/document-parsing/resources/db77eebcb476369fb4aad11d.webp',
    'a9a22ef3d98d9e0247750c2834907e81b67d94b2',
  ],
  [
    'work/demos/document-parsing/resources/df8f40395bee99aa1199487a.webp',
    'ce6772a33710e076b09fae40f139edff9913530f',
  ],
  [
    'work/demos/document-parsing/resources/eb713aba43a0bf1a2b1a049e.webp',
    '1b1291d304e2e916adb279be9f10f74b92df75fc',
  ],
  [
    'work/demos/document-parsing/resources/f20c6724f0d7807d9ae36d83.webp',
    '8bd17d7de4cb8182c71f8c138506c1e6e2a35367',
  ],
  [
    'work/demos/ontology/resources/44774fa2abb216e96d969d04.png',
    '5e1d8cf0a6f1eb5290e9213777171b84569afbc1',
  ],
  [
    'work/demos/ontology/resources/5fb4dea859442aff90be10c9.png',
    '87d4a55147a86fa8b08edabda8f403236f983ce4',
  ],
  [
    'work/demos/ontology/resources/7a3cd3a4db62b0580c79fbd9.png',
    'a45208dcf0f6c3456583929a477ddd6933f6d17b',
  ],
  ['work/demos/ontology/resources/widget-data-00.js', '84d3b21d1ffd8efa9c3b9c55e4ed7ea0cea2b5c4'],
  [
    'work/demos/ontology/resources/widget-data-00.js.gz',
    'ae60545f5a9febfed126bdc9c877d276bbf1bd6e',
  ],
  ['work/demos/ontology/resources/widget-data-01.js', '7e0e96edaf188c2cabeb1d13cc3b223ada9aa403'],
  [
    'work/demos/ontology/resources/widget-data-01.js.gz',
    '3d2c23b90ef42659520a9bc609a847159940c237',
  ],
  ['work/demos/ontology/resources/widget-data-02.js', '1f28752ff94b147d0282f20752c9f607ba18bf4d'],
  [
    'work/demos/ontology/resources/widget-data-02.js.gz',
    '2bee5406eddb1405902ac66c6cb8e7fbe89e13fa',
  ],
  ['work/demos/ontology/resources/widget-data-03.js', 'bd36ad104d170ce9a4b5c0021b2a44a16a9072ad'],
  [
    'work/demos/ontology/resources/widget-data-03.js.gz',
    '8fa2a63551bfa249ef15f1e0fa679f7edd5667d4',
  ],
  ['work/demos/ontology/resources/widget-data-04.js', 'c5c1666a6d1be67d8268e978df805cfcd0769238'],
  [
    'work/demos/ontology/resources/widget-data-04.js.gz',
    'bf4df38a6e9017db66f5802d6985666ae875f9c0',
  ],
  ['work/demos/ontology/resources/widget-data-05.js', '5383f160b51c291955000e385332f2a906638e39'],
  [
    'work/demos/ontology/resources/widget-data-05.js.gz',
    '5446e7e96a4b18d4fff4eeb1147ef631e8e32ca0',
  ],
  ['work/demos/ontology/resources/widget-data-06.js', '7648a3534da993fcc173fbe2fc4c5989511736a0'],
  [
    'work/demos/ontology/resources/widget-data-06.js.gz',
    '4e1e6efac93000d13d2e96d9ace583601617d171',
  ],
  ['work/demos/ontology/resources/widget-data-07.js', '8e29208398b4fcef955b8c771d54780e7c0eef73'],
  [
    'work/demos/ontology/resources/widget-data-07.js.gz',
    '009eb7ffb7147707940cd6ce519e0faaa39af046',
  ],
  ['work/demos/ontology/resources/widget-data-08.js', '91ead37b46231b323dfe326f620c3f4fd6d4d1e7'],
  [
    'work/demos/ontology/resources/widget-data-08.js.gz',
    '7183ad2b82ef86e0ecbd880216b4b1888d676d5b',
  ],
  ['work/demos/ontology/resources/widget-data-09.js', 'afcbcbedbd3904063cd70759d34ffe1ccc090635'],
  [
    'work/demos/ontology/resources/widget-data-09.js.gz',
    'cefda3bb61680fd64431e95b523a40eed885898c',
  ],
  ['work/demos/ontology/resources/widget-data-10.js', '366beeabada572bc504fa5917b7e7450571ba4d0'],
  [
    'work/demos/ontology/resources/widget-data-10.js.gz',
    '6a15902b92f169c784c2a4445ead187ff890ace4',
  ],
  ['work/demos/ontology/resources/widget-data-11.js', 'ad0bc49718d278977471eb6a8012a9a2b9dca260'],
  [
    'work/demos/ontology/resources/widget-data-11.js.gz',
    'ff4766bc1c271da85b9facc4ca8560a9bdbe5e27',
  ],
  ['work/demos/ontology/resources/widget-data-12.js', 'c8931f13f1c6c3ed85f0cbbdbe7ca193638672b4'],
  [
    'work/demos/ontology/resources/widget-data-12.js.gz',
    'd97127abc2fde03782073134308fcdd9e311d1bd',
  ],
  ['work/demos/ontology/resources/widget-data-13.js', '0e4ff013b715ed543fcb8f04acf39c122e1aa215'],
  [
    'work/demos/ontology/resources/widget-data-13.js.gz',
    '14d53ff277ac5162bb75513fb8d07a30ca820517',
  ],
  ['work/demos/ontology/resources/widget-data-14.js', '17d9b1925d8ae49b8ce8cfffeb876b7021bbc771'],
  [
    'work/demos/ontology/resources/widget-data-14.js.gz',
    '8e209a006dbe3a5c0aca4bbea57b873288598597',
  ],
  ['work/demos/ontology/resources/widget-data-15.js', '5a36f6e881695c296bacae2299e1bcdcf083561e'],
  [
    'work/demos/ontology/resources/widget-data-15.js.gz',
    'c3296134d2af059802d30b649a5b2101c557ce2f',
  ],
  ['work/demos/ontology/resources/widget-data-16.js', 'e802e760407cd361598a2e2deb1146f8b811e77b'],
  [
    'work/demos/ontology/resources/widget-data-16.js.gz',
    '15a7c834946c8bad390f7eacc4d36768f24e9f1c',
  ],
  ['work/demos/ontology/resources/widget-data-17.js', '2846b6625c9df8647a35b54048cca74d677a336e'],
  [
    'work/demos/ontology/resources/widget-data-17.js.gz',
    '7d2af84eb3c2eb9b7d3760b38fae7da393476f89',
  ],
  ['work/demos/ontology/resources/widget-data-18.js', '2d6a4a9ed7037a34b1ab5b9ef30390e278639b5a'],
  [
    'work/demos/ontology/resources/widget-data-18.js.gz',
    'b5092783a6df63d9bdb3a1b1c08893df0792dbaa',
  ],
  ['work/demos/ontology/resources/widget-data-19.js', '3cd0b2ccbd39f940003d4f55a0447de2d458547c'],
  [
    'work/demos/ontology/resources/widget-data-19.js.gz',
    '08d906d43660aa8ba3c62b370dbf513fa96be5da',
  ],
];
let delivered = 0;
for (const [name, sha] of expected) {
  const bytes = await readFile(path.join(rootDir, name));
  assert.equal(
    createHash('sha1')
      .update('blob ' + bytes.length + '\0')
      .update(bytes)
      .digest('hex'),
    sha,
    'Demo resource is missing or damaged: ' + name,
  );
  if (name.endsWith('.gz')) continue;
  for (const legacy of [false, true]) {
    const url = new URL(
      '/work/demos/' +
        name
          .slice('work/demos/'.length)
          .replace('/resources/', legacy ? '/assets/' : '/resources/'),
      'https://fixture.invalid',
    );
    let response;
    const handler = demoRoutes({
      rootDir,
      authorize: async () => ({role: 'reader'}),
      send: (_res, status, body, type, headers = {}) => {
        response = {status, body, type, headers};
      },
    });
    assert.equal(
      await handler({method: 'GET', headers: {'accept-encoding': 'gzip'}}, {}, url),
      true,
    );
    assert.equal(response.status, 200, 'Demo delivery failed: ' + url.pathname);
    const body = Buffer.isBuffer(response.body) ? response.body : Buffer.from(response.body);
    const decoded = response.headers['Content-Encoding'] === 'gzip' ? gunzipSync(body) : body;
    assert.ok(decoded.equals(bytes), 'Demo response bytes changed: ' + url.pathname);
    assert.ok(
      body.length < 4_000_000,
      'Demo response exceeds the delivery budget: ' + url.pathname,
    );
    assert.match(response.type, name.endsWith('.js') ? /^text\/javascript/ : /^image\//);
    delivered++;
  }
}
console.log(
  'Demo deployment verified: ' +
    expected.length +
    ' artifacts, ' +
    delivered +
    ' image/data responses; original URLs preserved.',
);
