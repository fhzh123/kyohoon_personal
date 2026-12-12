import test from 'node:test';
import assert from 'node:assert/strict';
import {matchRecentNames} from '../public/ledger/tab-transactions.js';
import {buildCalendarMonth} from '../public/ledger/tab-calendar.js';
import {validateBook, defaultBook} from '../server/ledger/validate.mjs';

test('matchRecentNames returns 1-char prefix matches before substring matches, newest first', () => {
  const txs = [
    {id: '1', date: '2026-11-01', name: '점심) 고엔스시', amount: 37800, kind: 'expense'},
    {id: '2', date: '2026-11-05', name: '점심) 김치찌개', amount: 12000, kind: 'expense'},
    {id: '3', date: '2026-11-06', name: '회사 점심 모임', amount: 45000, kind: 'expense'},
    {id: '4', date: '2026-11-07', name: '점심) 고엔스시', amount: 38000, kind: 'expense'},
    {id: '5', date: '2026-11-08', name: '스타벅스', amount: 5500, kind: 'expense'},
  ];
  assert.deepEqual(matchRecentNames(txs, ''), []);
  const oneChar = matchRecentNames(txs, '점');
  assert.deepEqual(
    oneChar.map(x => x.name),
    ['점심) 고엔스시', '점심) 김치찌개', '회사 점심 모임'],
  );
  assert.equal(oneChar[0].tx.amount, 38000);
});

test('buildCalendarMonth groups monthly transactions and computes daily/monthly totals', () => {
  const txs = [
    {id: 'a', date: '2026-11-01', kind: 'expense', amount: 7800, excluded: false},
    {id: 'b', date: '2026-11-01', kind: 'expense', amount: 37800, excluded: false},
    {id: 'c', date: '2026-11-10', kind: 'income', amount: 5298887, excluded: false},
    {id: 'd', date: '2026-11-10', kind: 'expense', amount: 100000, excluded: true},
    {id: 'e', date: '2026-10-31', kind: 'expense', amount: 50000, excluded: false},
  ];
  const m = buildCalendarMonth(txs, '2026-11');
  assert.equal(m.income, 5298887);
  assert.equal(m.expense, 45600);
  assert.equal(m.net, 5298887 - 45600);
  assert.equal(m.days.get('2026-11-01').expense, 45600);
  assert.equal(m.days.get('2026-11-01').items.length, 2);
  assert.equal(m.days.get('2026-11-10').income, 5298887);
  assert.equal(m.days.get('2026-11-10').expense, 0);
  assert.equal(m.days.has('2026-10-31'), false);
});

test('validateBook accepts optional spousePayday alongside payday', () => {
  const base = defaultBook();
  assert.equal(base.settings.spousePayday, null);
  const saved = validateBook({...base, settings: {...base.settings, payday: 25, spousePayday: 10}});
  assert.equal(saved.settings.payday, 25);
  assert.equal(saved.settings.spousePayday, 10);
  assert.throws(
    () => validateBook({...base, settings: {...base.settings, spousePayday: 32}}),
    /아내 급여일/,
  );
});
