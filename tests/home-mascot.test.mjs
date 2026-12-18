import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {setImmediate as flushEvents} from 'node:timers/promises';
import {JSDOM} from 'jsdom';
import {homePage} from '../views/pages.mjs';

const script = await readFile(new URL('../public/home.js', import.meta.url), 'utf8');

test('home swaps one mascot after decoding and ignores superseded hover requests', async () => {
  const {window} = new JSDOM(homePage(), {runScripts: 'outside-only'});
  const pending = new Map();
  window.Image = class {
    decode() {
      return new Promise((resolve, reject) => pending.set(this.src, {resolve, reject}));
    }
  };
  window.requestIdleCallback = () => {};
  window.fetch = () => new Promise(() => {});
  const stage = window.document.querySelector('[data-home-stage]');
  const mascot = stage.querySelector('[data-default-pose]');
  const original = mascot.getAttribute('src');
  const nav = window.document.querySelector('.home-spaces');
  const links = nav.querySelectorAll('[data-pose]');
  const [resume, work, paper] = links;
  const hover = link => link.dispatchEvent(new window.Event('pointerenter'));
  const shown = () => [...stage.querySelectorAll('img')].map(img => img.getAttribute('src'));
  const settle = async (link, method = 'resolve') => {
    pending.get(link.dataset.pose)[method]();
    await flushEvents();
  };

  try {
    window.eval(script);
    assert.deepEqual(shown(), [original]);
    hover(resume);
    hover(work);
    assert.deepEqual(shown(), [original]);
    await settle(resume);
    assert.deepEqual(shown(), [original]);
    await settle(work);
    assert.deepEqual(shown(), [work.dataset.pose]);

    hover(paper);
    await settle(paper, 'reject');
    assert.deepEqual(shown(), [work.dataset.pose]);

    resume.focus();
    await flushEvents();
    assert.deepEqual(shown(), [resume.dataset.pose]);
    resume.blur();
    // Going back to the default pose decodes it first, like any other pose.
    pending.get(original).resolve();
    await flushEvents();
    assert.deepEqual(shown(), [original]);
    assert.equal(mascot.classList.contains('is-space-pose'), false);

    hover(paper);
    nav.dispatchEvent(new window.Event('pointerleave'));
    await settle(paper);
    assert.deepEqual(shown(), [original]);
  } finally {
    window.close();
  }
});

function greetingSetup({motion, reduced = false, readyState} = {}) {
  const {window} = new JSDOM(homePage(), {runScripts: 'outside-only'});
  if (motion) window.document.documentElement.dataset.homeMotion = motion;
  window.matchMedia = query => ({matches: query.includes('reduced-motion') && reduced});
  window.Image = class {
    decode() {
      return Promise.resolve();
    }
  };
  window.requestIdleCallback = () => {};
  window.fetch = () => new Promise(() => {});
  const timers = [];
  window.setTimeout = (fn, ms) => timers.push({fn, ms});
  if (readyState) Object.defineProperty(window.document, 'readyState', {value: readyState});
  const mascot = window.document.querySelector('[data-default-pose]');
  return {window, mascot, timers};
}

test('default mascot waves once on arrival and returns to the standing image', async () => {
  const {window, mascot, timers} = greetingSetup({readyState: 'complete'});
  try {
    window.eval(script);
    await flushEvents();
    assert.equal(mascot.getAttribute('src'), '/mascot/wave.webp?v=2');
    const back = timers.find(timer => timer.ms === 3150);
    assert.ok(back);
    back.fn();
    await flushEvents();
    assert.equal(mascot.getAttribute('src'), '/mascot/original.webp');
  } finally {
    window.close();
  }
});

test('greeting wave stays off when motion is reduced or turned off', async () => {
  for (const options of [{reduced: true}, {motion: 'off'}]) {
    const {window, mascot} = greetingSetup({...options, readyState: 'complete'});
    try {
      window.eval(script);
      await flushEvents();
      assert.equal(mascot.getAttribute('src'), '/mascot/original.webp');
    } finally {
      window.close();
    }
  }
});

test('greeting wave does not cover a pose the visitor hovered meanwhile', async () => {
  const {window, mascot, timers} = greetingSetup({readyState: 'complete'});
  try {
    window.eval(script);
    await flushEvents();
    const link = window.document.querySelector('.home-spaces [data-pose]');
    link.dispatchEvent(new window.Event('pointerenter'));
    await flushEvents();
    assert.equal(mascot.getAttribute('src'), link.dataset.pose);
    timers.find(timer => timer.ms === 3150).fn();
    await flushEvents();
    assert.equal(mascot.getAttribute('src'), link.dataset.pose);
  } finally {
    window.close();
  }
});

// The clip is swapped into the same box as the standing image. If its canvas, length or end
// frames drift, the character visibly jumps when the wave hands back to the standing image.
test('wave clip matches the standing image canvas and ends within the greeting timer', async () => {
  const canvas = async name => {
    const bytes = await readFile(new URL(`../public/mascot/${name}.webp`, import.meta.url));
    const at = bytes.indexOf('VP8X');
    return [1 + bytes.readUIntLE(at + 12, 3), 1 + bytes.readUIntLE(at + 15, 3), bytes];
  };
  const [ow, oh] = await canvas('original');
  const [ww, wh, wave] = await canvas('wave');
  assert.deepEqual([ww, wh], [ow, oh]);
  let total = 0;
  for (let at = wave.indexOf('ANMF'); at >= 0; at = wave.indexOf('ANMF', at + 4))
    total += wave.readUIntLE(at + 20, 3);
  assert.ok(total <= 3000 && total >= 2500, `clip lasts ${total}ms`);
  assert.equal(wave.readUInt16LE(wave.indexOf('ANIM') + 12), 1, 'plays once');
});
