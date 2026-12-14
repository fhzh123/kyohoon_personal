import test from 'node:test';
import assert from 'node:assert/strict';
import {matchRecentNames} from '../public/ledger/tab-transactions.js';
import {buildCalendarMonth} from '../public/ledger/tab-calendar.js';
import {sankey} from '../public/ledger/ledger-core.js';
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

test('sankey keeps pinned categories like cat-finance out of 그 밖의 지출 even when outside top N', () => {
  const cats = [
    ...Array.from({length: 9}, (_, i) => ({
      id: `cat-${i}`,
      name: `카테고리${i}`,
      parentId: null,
      kind: 'expense',
      color: '#4c7fd1',
      icon: '',
    })),
    {
      id: 'cat-finance',
      name: '금융',
      parentId: null,
      kind: 'expense',
      color: '#5f6f86',
      icon: '🏦',
    },
  ];
  const book = {
    accounts: [
      {id: 'a1', name: '현금', kind: 'cash', openingBalance: 0, openingDate: '2026-01-01'},
    ],
    categories: cats,
  };
  const txs = [
    ...Array.from({length: 9}, (_, i) => ({
      id: `t-${i}`,
      date: '2026-11-10',
      kind: 'expense',
      amount: (10 - i) * 10000,
      accountId: 'a1',
      categoryId: `cat-${i}`,
    })),
    {
      id: 't-fin',
      date: '2026-11-10',
      kind: 'expense',
      amount: 5000,
      accountId: 'a1',
      categoryId: 'cat-finance',
    },
  ];
  const flow = sankey(book, txs, '2026-11-01', '2026-11-30', {
    maxTargets: 8,
    pinTargets: ['cat-finance'],
  });
  assert.ok(flow.nodes.some(n => n.id === 'out:cat-finance' && n.label === '금융'));
  assert.ok(flow.nodes.some(n => n.id === 'out:rest'));
});
