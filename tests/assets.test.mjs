import test from 'node:test';
import assert from 'node:assert/strict';
import {asset, versionAssetLinks} from '../server/assets.mjs';

test('local scripts and styles get a content hash; other links stay as they are', () => {
  assert.match(asset('/home.js'), /^\/home\.js\?v=[0-9a-f]{12}$/);
  assert.equal(asset('/missing-file.js'), '/missing-file.js');
  assert.equal(asset('/../package.json'), '/../package.json');
  const html =
    '<link rel="stylesheet" href="/home.css?v=old"><script src="/home.js" defer></script>' +
    '<script src="https://cdn.example/x.js"></script><link href="lab.css?v=keep"><img src="/mascot/face.png">';
  const out = versionAssetLinks(html);
  assert.ok(out.includes(`href="${asset('/home.css')}"`));
  assert.ok(out.includes(`src="${asset('/home.js')}"`));
  assert.ok(out.includes('src="https://cdn.example/x.js"'));
  assert.ok(out.includes('href="lab.css?v=keep"'));
  assert.ok(out.includes('src="/mascot/face.png"'));
});
