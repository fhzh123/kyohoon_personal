import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {JSDOM} from 'jsdom';
import {paperPage} from '../views/paper.mjs';
import {DEFAULT_PROMPTS, publicSettings} from '../server/paper/core.mjs';
test('review tabs retain rough notes and offer direct editing without Markdown import', async () => {
  const p = {
    id: randomUUID(),
    type: 'review',
    title: 'Review fixture',
    venue: 'ARR',
    deadline: '',
    status: 'active',
    charLimit: 0,
    context: '',
    pdf: null,
    reviewers: [],
    sections: {
      summary: 'rough summary',
      strength: 'rough strength',
      weakness: 'rough weakness',
      etc: '',
    },
    reviewDraft: '',
    history: [],
  };
  const w = new JSDOM(paperPage(), {
    url: 'https://fixture.invalid/paper',
    runScripts: 'outside-only',
  }).window;
  Object.defineProperty(w, 'crypto', {value: {randomUUID}});
  w.scrollTo = () => {};
  w.confirm = () => true;
  w.PAPER_PREVIEW = {
    projects: [{id: p.id, data: p, revision: randomUUID(), updated_at: new Date().toISOString()}],
    settings: publicSettings(null, {}),
    defaults: DEFAULT_PROMPTS,
  };
  w.eval(await readFile(new URL('../public/kh-util.js', import.meta.url), 'utf8'));
  w.eval(await readFile(new URL('../public/paper.js', import.meta.url), 'utf8'));
  await new Promise(r => setTimeout(r, 10));
  const click = s => w.document.querySelector(s).click();
  click('[data-action=choose-review]');
  await new Promise(r => setTimeout(r, 10));
  click('[data-open]');
  await new Promise(r => setTimeout(r, 10));
  click('[data-section=weakness]');
  let n = w.document.querySelector('[data-field="sections.weakness"]');
  n.value = 'specific concern';
  n.dispatchEvent(new w.Event('input', {bubbles: true}));
  click('[data-section=summary]');
  click('[data-section=weakness]');
  assert.equal(
    w.document.querySelector('[data-field="sections.weakness"]').value,
    'specific concern',
  );
  assert.equal(w.document.querySelector('#paper-md'), null);
  assert.equal(w.document.body.textContent.includes('MD 메모 가져오기'), false);
  assert.match(w.document.body.textContent, /네 가지 항목\(Summary, Strength, Weakness, ETC\)/);
  assert.equal(w.document.body.textContent.includes('음슴체'), false);
  w.close();
});
