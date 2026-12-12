import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchQuotes, yahooCandidates} from '../server/ledger/quotes.mjs';
import {tradeAmount, validateBook, validateTransaction} from '../server/ledger/validate.mjs';
import {holdings} from '../public/ledger/ledger-core.js';
import {validateTradeForm} from '../public/ledger/tab-invest.js';

test('yahooCandidates maps Korean 6-digit codes to KS/KQ and US dot tickers to dash', () => {
  assert.deepEqual(yahooCandidates('005930'), ['005930.KS', '005930.KQ']);
  assert.deepEqual(yahooCandidates('oxy'), ['OXY']);
  assert.deepEqual(yahooCandidates('BRK.B'), ['BRK-B', 'BRK.B']);
  assert.deepEqual(yahooCandidates('005930.KS'), ['005930.KS']);
});

test('fetchQuotes retrieves USD stocks, Korean stocks and USD/KRW FX rate', async () => {
  const fetcher = async url => {
    const u = String(url);
    if (u.includes('KRW%3DX'))
      return Response.json({
        chart: {result: [{meta: {regularMarketPrice: 1432.45, currency: 'KRW'}}]},
      });
    if (u.includes('/OXY?'))
      return Response.json({
        chart: {
          result: [{meta: {regularMarketPrice: 55.42, currency: 'USD', shortName: 'Occidental'}}],
        },
      });
    if (u.includes('/005930.KS?'))
      return Response.json({
        chart: {
          result: [{meta: {regularMarketPrice: 56400, currency: 'KRW', shortName: 'Samsung'}}],
        },
      });
    return new Response('', {status: 404});
  };
  const out = await fetchQuotes(['OXY', '005930', 'UNKNOWN999'], {
    fetcher,
    now: '2026-12-12T01:00:00.000Z',
  });
  assert.equal(out.fx.USDKRW, 1432.45);
  assert.equal(out.quotes.OXY.price, 55.42);
  assert.equal(out.quotes.OXY.currency, 'USD');
  assert.equal(out.quotes['005930'].price, 56400);
  assert.equal(out.quotes['005930'].currency, 'KRW');
  assert.deepEqual(out.failed, ['UNKNOWN999']);
});

test('USD trades validate, convert to KRW won, and compute USD/KRW holdings accurately', () => {
  const book = validateBook({
    version: 1,
    accounts: [
      {
        id: 'acc-inv',
        name: '국내외 주식 (교훈)',
        kind: 'investment',
        openingBalance: 0,
        openingDate: '2026-07-01',
      },
    ],
    categories: [],
    budgets: {},
    bills: [],
    goals: [],
    prices: {OXY: {price: 60.5, currency: 'USD', updatedAt: '2026-12-12'}},
    fx: {USDKRW: 1450, updatedAt: '2026-12-12'},
    rules: [],
    settings: {},
    dismissedInsights: [],
  });
  assert.equal(book.prices.OXY.currency, 'USD');
  assert.equal(book.fx.USDKRW, 1450);

  const form = validateTradeForm(
    {
      date: '2026-12-12',
      accountId: 'acc-inv',
      side: 'buy',
      symbol: 'oxy',
      currency: 'USD',
      quantity: '14',
      price: '55.50',
      fxRate: '1400',
      fee: '0',
    },
    book,
  );
  assert.equal(form.error, undefined);
  assert.equal(form.tx.amount, Math.round(14 * 55.5 * 1400));
  assert.equal(form.tx.trade.currency, 'USD');
  assert.equal(form.tx.trade.fxRate, 1400);

  const validated = validateTransaction(form.tx, {book});
  assert.equal(validated.amount, 1087800);
  assert.equal(tradeAmount(validated.trade), 1087800);

  const result = holdings(book, [validated]);
  assert.equal(result.items.length, 1);
  const oxy = result.items[0];
  assert.equal(oxy.currency, 'USD');
  assert.equal(oxy.nativeAvgCost, 55.5);
  assert.equal(oxy.nativePrice, 60.5);
  assert.equal(oxy.costBasis, 1087800);
  assert.equal(oxy.value, Math.round(14 * 60.5 * 1450));
  assert.equal(oxy.pnl, oxy.value - 1087800);
});
