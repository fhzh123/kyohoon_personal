import assert from 'node:assert/strict';
import test from 'node:test';
import {findBrand, institutionBadge, monogram} from '../public/ledger/brands.js';
import {escapeHtml} from '../public/ledger/ui.js';

test('institutions match their brand by name, and look-alikes do not', () => {
  const id = name => findBrand(name)?.id || null;
  assert.equal(id('국민은행'), 'kb');
  assert.equal(id('KB국민카드'), 'kb');
  assert.equal(id('삼성카드'), 'samsung');
  assert.equal(id('신한은행'), 'shinhan');
  assert.equal(id('한국투자'), 'koreainvest');
  assert.equal(id('한국투자증권'), 'koreainvest');
  assert.equal(id('토스뱅크'), 'toss');
  assert.equal(id('현대카드'), 'hyundaicard');
  assert.equal(id('Kbank'), null);
  assert.equal(id('현대캐피탈'), null);
  assert.equal(id('키움증권'), null);
  // The account name is the fallback when no institution is written.
  assert.equal(findBrand('', '삼성카드 taptap')?.id, 'samsung');
});

test('unknown institutions get a monogram, accounts without one get the kind icon', () => {
  assert.equal(monogram('IBK기업은행'), 'IBK');
  assert.equal(monogram('Kbank'), 'K');
  assert.equal(monogram('한국투자증권'), '한국');
  const brand = institutionBadge(escapeHtml, {institution: '국민은행', kind: 'cash'});
  assert.match(brand, /data-brand="kb"/);
  assert.match(brand, /src="\/ledger\/brands\/kb\.png"/);
  assert.match(brand, /aria-hidden="true"/);
  assert.match(
    institutionBadge(escapeHtml, {institution: '한국투자', kind: 'investment'}),
    /src="\/ledger\/brands\/koreainvest\.png"/,
  );
  assert.match(institutionBadge(escapeHtml, {institution: '키움증권'}), />키움</);
  assert.match(institutionBadge(escapeHtml, {institution: '', kind: 'vehicle'}), /is-kind/);
  assert.doesNotMatch(institutionBadge(escapeHtml, {institution: '<b>'}), /<b>/);
});
