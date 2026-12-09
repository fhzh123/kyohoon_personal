import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';

const tick = w => new Promise(resolve => w.setTimeout(resolve, 0));

// jsdom checks the wiring (values, events, keyboard, typing). It does not paint, so the look is
// checked with screenshots in the pull request.
const source = await readFile(new URL('../public/kh-datepicker.js', import.meta.url), 'utf8');

async function page(body) {
  const w = new JSDOM(`<!doctype html><html><body>${body}</body></html>`, {
    url: 'https://fixture.invalid/',
    runScripts: 'outside-only',
  }).window;
  w.eval(source);
  await tick(w); // the first scan runs on DOMContentLoaded
  return w;
}
const fieldOf = input => input.closest('.kh-date').querySelector('.kh-date-text');

test('date inputs keep their name, value format and required flag behind the new field', async () => {
  const w = await page(
    '<form><label for="d">날짜</label><input id="d" name="date" type="date" value="2026-12-08" required></form>',
  );
  const input = w.document.querySelector('#d');
  const text = fieldOf(input);
  assert.equal(input.type, 'date');
  assert.equal(input.name, 'date');
  assert.equal(input.value, '2026-12-08');
  assert.equal(new w.FormData(input.form).get('date'), '2026-12-08');
  assert.equal(text.value, '2026.12.08 (화)');
  assert.equal(text.getAttribute('aria-label'), '날짜');
  assert.equal(text.required, true);
  assert.equal(text.name, '', 'the visible field is not sent with the form');
});

test('setting value from code updates the field, and picking a day fires input and change', async () => {
  const w = await page('<input id="d" name="date" type="date" min="2026-12-02">');
  const input = w.document.querySelector('#d');
  const events = [];
  input.addEventListener('input', () => events.push('input:' + input.value));
  input.addEventListener('change', () => events.push('change:' + input.value));
  input.value = '2026-12-10';
  assert.equal(fieldOf(input).value, '2026.12.10 (목)');

  input.closest('.kh-date').querySelector('.kh-date-button').click();
  const panel = w.document.querySelector('#kh-datepicker');
  assert.equal(panel.hidden, false);
  assert.match(panel.querySelector('.kh-dp-title').textContent, /2026년 12월/);
  assert.equal(panel.querySelector('[data-day="2026-12-01"]').disabled, true, 'before min');
  assert.equal(
    panel.querySelector('[data-day="2026-12-10"]').getAttribute('aria-selected'),
    'true',
  );
  assert.match(panel.querySelector('.kh-dp-foot').textContent, /지우기/);
  panel.querySelector('[data-day="2026-12-24"]').click();
  assert.equal(input.value, '2026-12-24');
  assert.deepEqual(events, ['input:2026-12-24', 'change:2026-12-24']);
  assert.equal(panel.hidden, true);
});

test('arrow keys move through days, a click picks one and Escape closes', async () => {
  const w = await page('<input id="d" type="date" value="2026-12-31">');
  const input = w.document.querySelector('#d');
  const text = fieldOf(input);
  text.focus();
  text.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true}));
  const panel = w.document.querySelector('#kh-datepicker');
  assert.equal(w.document.activeElement.dataset.day, '2026-12-31');
  w.document.activeElement.dispatchEvent(
    new w.KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}),
  );
  assert.equal(w.document.activeElement.dataset.day, '2027-01-01');
  assert.match(panel.querySelector('.kh-dp-title').textContent, /2027년 1월/);
  w.document.activeElement.dispatchEvent(
    new w.KeyboardEvent('keydown', {key: 'PageUp', bubbles: true}),
  );
  assert.equal(w.document.activeElement.dataset.day, '2026-12-01');
  w.document.activeElement.click();
  assert.equal(input.value, '2026-12-01');
  text.dispatchEvent(new w.KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true}));
  w.document.activeElement.dispatchEvent(
    new w.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}),
  );
  assert.equal(panel.hidden, true);
  assert.equal(w.document.activeElement, text);
});

test('typed dates are read in the usual Korean forms', async () => {
  const {parseTyped} = (await page('')).KHDatePicker;
  assert.equal(parseTyped('date', '2026.12.8'), '2026-12-08');
  assert.equal(parseTyped('date', '2026-12-08'), '2026-12-08');
  assert.equal(parseTyped('date', '20261208'), '2026-12-08');
  assert.equal(parseTyped('date', '2026년 12월 8일'), '2026-12-08');
  assert.equal(parseTyped('date', '2026.12.08 (화)'), '2026-12-08');
  assert.equal(parseTyped('date', '3/1', '2027-01-05'), '2027-03-01');
  assert.equal(parseTyped('date', ''), '');
  assert.equal(parseTyped('date', '2026.02.30'), null);
  assert.equal(parseTyped('date', '내일'), null);
  assert.equal(parseTyped('month', '2026.12'), '2026-12');
  assert.equal(parseTyped('month', '2026년 3월'), '2026-03');
  assert.equal(parseTyped('month', '2026.13'), null);
});

test('typing a date and leaving the field writes it back; nonsense is undone', async () => {
  const w = await page('<input id="d" type="date" value="2026-12-08">');
  const input = w.document.querySelector('#d');
  const text = fieldOf(input);
  let changes = 0;
  input.addEventListener('change', () => changes++);
  text.focus();
  text.value = '2026-11-25';
  text.dispatchEvent(new w.Event('input', {bubbles: true}));
  text.blur();
  assert.equal(input.value, '2026-11-25');
  assert.equal(changes, 1);
  text.focus();
  text.value = 'abc';
  text.dispatchEvent(new w.Event('input', {bubbles: true}));
  text.blur();
  assert.equal(input.value, '2026-11-25');
  assert.equal(text.value, '2026.11.25 (수)');
  assert.equal(changes, 1);
});

test('month inputs get a month grid, and inputs drawn later are upgraded too', async () => {
  const w = await page('<div id="host"></div>');
  w.document.querySelector('#host').innerHTML =
    '<label>기준 월 <input id="m" type="month" min="2026-11" value="2026-12"></label>';
  await tick(w);
  const input = w.document.querySelector('#m');
  assert.ok(input.closest('.kh-date'), 'upgraded after innerHTML');
  assert.equal(fieldOf(input).value, '2026년 12월');
  let seen = '';
  input.onchange = event => (seen = event.target.value);
  input.closest('.kh-date').querySelector('.kh-date-button').click();
  const panel = w.document.querySelector('#kh-datepicker');
  assert.equal(panel.querySelector('[data-month="2026-10"]').disabled, true);
  panel.querySelector('[data-dp="next-year"]').click();
  panel.querySelector('[data-month="2027-02"]').click();
  assert.equal(seen, '2027-02');
  assert.equal(fieldOf(input).value, '2027년 2월');
});

test('disabled, read-only and hidden states follow the original input', async () => {
  const w = await page('<input id="d" type="date" value="2026-12-08">');
  const input = w.document.querySelector('#d');
  input.disabled = true;
  input.hidden = true;
  await tick(w);
  const wrap = input.closest('.kh-date');
  assert.equal(fieldOf(input).disabled, true);
  assert.equal(wrap.hidden, true);
  input.disabled = false;
  input.readOnly = true;
  await tick(w);
  wrap.querySelector('.kh-date-button').click();
  assert.equal(w.document.querySelector('#kh-datepicker'), null, 'read-only does not open');
});

test('data-native-date keeps the browser input', async () => {
  const w = await page('<input id="d" type="date" data-native-date>');
  assert.equal(w.document.querySelector('.kh-date'), null);
});

test('the year in the month view opens a year grid, and picking a year goes back to its months', async () => {
  const w = await page('<input id="d" type="date" value="2026-12-08" min="2020-03-01">');
  const input = w.document.querySelector('#d');
  input.closest('.kh-date').querySelector('.kh-date-button').click();
  const panel = w.document.querySelector('#kh-datepicker');
  panel.querySelector('[data-dp="months"]').click();
  panel.querySelector('[data-dp="years"]').click();
  assert.match(panel.querySelector('.kh-dp-title').textContent, /2020 – 2029/);
  const years = [...panel.querySelectorAll('[data-year]')].map(b => +b.dataset.year);
  assert.deepEqual(years, [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030]);
  assert.equal(panel.querySelector('[data-year="2026"]').getAttribute('aria-selected'), 'true');
  assert.ok(panel.querySelector('[data-year="2019"]').classList.contains('is-other'));
  assert.equal(panel.querySelector('[data-year="2019"]').disabled, true, 'before min');
  assert.equal(panel.querySelector('[data-year="2020"]').disabled, false, 'the min year itself');
  assert.equal(
    panel.querySelector('[data-dp="prev-decade"]').disabled,
    true,
    'nothing before 2020',
  );

  panel.querySelector('[data-dp="next-decade"]').click();
  assert.match(panel.querySelector('.kh-dp-title').textContent, /2030 – 2039/);
  panel.querySelector('[data-dp="prev-decade"]').click();
  assert.equal(panel.querySelector('[data-dp="prev-decade"]').disabled, true);
  panel.querySelector('[data-year="2021"]').click();
  assert.match(panel.querySelector('.kh-dp-title').textContent, /2021년/);
  panel.querySelector('[data-month="2021-05"]').click();
  assert.match(panel.querySelector('.kh-dp-title').textContent, /2021년 5월/);
  panel.querySelector('[data-day="2021-05-08"]').click();
  assert.equal(input.value, '2021-05-08');
  assert.equal(panel.hidden, true);
});

test('month inputs reach the year grid too, and arrow keys move through years', async () => {
  const w = await page('<input id="m" type="month" value="2026-12">');
  const input = w.document.querySelector('#m');
  input.closest('.kh-date').querySelector('.kh-date-button').click();
  const panel = w.document.querySelector('#kh-datepicker');
  panel.querySelector('[data-dp="years"]').click();
  panel.querySelector('[data-year="2026"]').focus();
  w.document.activeElement.dispatchEvent(
    new w.KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true}),
  );
  assert.equal(w.document.activeElement.dataset.year, '2029');
  w.document.activeElement.dispatchEvent(
    new w.KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}),
  );
  assert.equal(w.document.activeElement.dataset.year, '2030');
  assert.match(panel.querySelector('.kh-dp-title').textContent, /2030 – 2039/);
  w.document.activeElement.dispatchEvent(
    new w.KeyboardEvent('keydown', {key: 'PageUp', bubbles: true}),
  );
  assert.equal(w.document.activeElement.dataset.year, '2020');
  w.document.activeElement.click();
  panel.querySelector('[data-month="2020-02"]').click();
  assert.equal(input.value, '2020-02');
});

test('a 29 February cursor stays a real day when the year changes', async () => {
  const w = await page('<input id="d" type="date" value="2024-02-29">');
  const input = w.document.querySelector('#d');
  input.closest('.kh-date').querySelector('.kh-date-button').click();
  const panel = w.document.querySelector('#kh-datepicker');
  panel.querySelector('[data-dp="months"]').click();
  panel.querySelector('[data-dp="years"]').click();
  panel.querySelector('[data-year="2025"]').click();
  panel.querySelector('[data-month="2025-02"]').click();
  assert.match(panel.querySelector('.kh-dp-title').textContent, /2025년 2월/);
  assert.equal(panel.querySelector('[data-day="2025-02-28"]').getAttribute('tabindex'), '0');
});
