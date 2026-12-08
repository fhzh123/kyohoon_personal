// 투자: holdings (quantity, average cost, value, profit, return, weight) with a weight donut,
// a buy / sell / dividend form and manual price updates.
import {evalAmount, formatDay, isDate} from './state.js';
import {accountOptions, card, emptyState, icon, option, pct, uuid} from './ui.js';
import {donut, PALETTE} from './charts.js';

const SIDES = {buy: '매수', sell: '매도', dividend: '배당'};
const INVEST_KINDS = ['investment', 'crypto'];

/**
 * Trade form -> {tx} or {error}. Spec 8-12: amount = buy q×p+fee, sell q×p−fee,
 * dividend q×(dividend per share); trade.price holds the per-share dividend.
 */
export function validateTradeForm(v, book) {
  if (!isDate(v.date)) return {error: '날짜를 실제 날짜로 적어 주세요.'};
  const account = (book.accounts || []).find(a => a.id === v.accountId);
  if (!account || !INVEST_KINDS.includes(account.kind)) return {error: '투자 계좌를 골라 주세요.'};
  const symbol = String(v.symbol || '')
    .trim()
    .toUpperCase();
  if (!symbol || symbol.length > 20 || !/^[0-9A-Z가-힣._\-]+$/.test(symbol))
    return {error: '종목 코드나 이름을 20자 안으로 적어 주세요. 예: 005930, AAPL'};
  if (!SIDES[v.side]) return {error: '매수·매도·배당 중 하나를 골라 주세요.'};
  const quantity = Number(String(v.quantity || '').replace(/,/g, ''));
  const price = evalAmount(v.price);
  const fee = v.fee === '' || v.fee == null ? 0 : evalAmount(v.fee);
  if (!Number.isFinite(quantity) || quantity <= 0) return {error: '수량을 0보다 크게 적어 주세요.'};
  if (!Number.isFinite(price) || price < 0)
    return {error: v.side === 'dividend' ? '1주당 배당금을 적어 주세요.' : '단가를 적어 주세요.'};
  if (!Number.isFinite(fee) || fee < 0) return {error: '수수료는 0 이상으로 적어 주세요.'};
  const gross = Math.round(quantity * price);
  const amount = v.side === 'buy' ? gross + fee : v.side === 'sell' ? gross - fee : gross;
  if (amount <= 0 || amount > 1e12) return {error: '거래 금액이 0보다 커야 합니다.'};
  return {
    tx: {
      id: uuid(),
      date: v.date,
      kind: 'trade',
      amount,
      accountId: account.id,
      toAccountId: null,
      name: `${symbol} ${SIDES[v.side]}`,
      merchant: '',
      categoryId: null,
      tags: [],
      memo: String(v.memo || '')
        .trim()
        .slice(0, 500),
      splits: [],
      trade: {symbol, side: v.side, quantity, price, fee: v.side === 'dividend' ? 0 : fee},
      excluded: false,
      locked: true,
      source: 'manual',
    },
  };
}

export default {
  id: 'invest',
  label: '투자',
  render(ctx) {
    const {esc, calc, book, today} = ctx;
    const accs = (book.accounts || []).filter(a => INVEST_KINDS.includes(a.kind) && !a.archived);
    const h = calc.holdings() || {items: [], total: {}};
    const items = h.items.filter(i => i.quantity > 0);
    const t = h.total || {};
    const form = accs.length
      ? `<form class="lg-card lg-trade" data-form="trade-add" aria-labelledby="lg-trade-title" novalidate><div class="lg-card-head"><h2 id="lg-trade-title">매매 기록</h2></div>
        <div class="lg-form-grid lg-form-grid-4">
          <div class="lg-field"><label for="lg-t-date">날짜</label><input id="lg-t-date" name="date" type="date" value="${esc(today)}"></div>
          <div class="lg-field"><label for="lg-t-acc">계좌</label><select id="lg-t-acc" name="accountId">${accountOptions(esc, book, '', {kinds: INVEST_KINDS})}</select></div>
          <div class="lg-field"><label for="lg-t-side">구분</label><select id="lg-t-side" name="side">${Object.entries(
            SIDES,
          )
            .map(([k, l]) => option(esc, k, l, k === 'buy'))
            .join('')}</select></div>
          <div class="lg-field"><label for="lg-t-symbol">종목</label><input id="lg-t-symbol" name="symbol" maxlength="20" autocomplete="off" list="lg-t-symbols" placeholder="005930"><datalist id="lg-t-symbols">${[...new Set(h.items.map(i => i.symbol))].map(s => `<option value="${esc(s)}"></option>`).join('')}</datalist></div>
          <div class="lg-field"><label for="lg-t-qty">수량</label><input id="lg-t-qty" name="quantity" inputmode="decimal"></div>
          <div class="lg-field"><label for="lg-t-price">단가 (배당은 1주당 배당금)</label><input id="lg-t-price" name="price" inputmode="decimal"></div>
          <div class="lg-field"><label for="lg-t-fee">수수료</label><input id="lg-t-fee" name="fee" inputmode="decimal" placeholder="0"></div>
          <div class="lg-field lg-field-end"><button type="submit" class="btn btn--primary">${icon('plus')}<span>기록</span></button></div>
        </div><p class="lg-error" role="alert" data-trade-error hidden></p></form>`
      : `<section class="lg-card">${emptyState(esc, {title: '투자 계좌가 없습니다', body: '자산 탭에서 종류가 ‘투자’나 ‘가상자산’인 계좌를 추가하면 매매를 기록할 수 있습니다.', action: '<button type="button" class="btn btn--primary" data-act="goto" data-tab="accounts">계좌 추가하기</button>'})}</section>`;
    // Review 10: totals (realised profit, dividends) outlive the holdings, so they are shown
    // whenever there is anything to total, and the table and donut only when something is held.
    const trades = ctx.txs.filter(x => x.kind === 'trade');
    const hasTotals = items.length || trades.length || t.realized || t.dividends;
    if (!hasTotals) return form;
    const summary = `<section class="lg-card lg-stat-row" aria-label="투자 요약"><div class="lg-stat"><span class="lg-stat-label">평가액</span><strong class="lg-stat-value">${ctx.money(t.value)}</strong></div><div class="lg-stat"><span class="lg-stat-label">투자 원금</span><strong class="lg-stat-value">${ctx.money(t.costBasis)}</strong></div><div class="lg-stat"><span class="lg-stat-label">평가 손익</span><strong class="lg-stat-value">${ctx.money(t.pnl, {sign: 'auto'})}</strong><span class="lg-stat-note">수익률 ${pct(t.roi)}</span></div>${t.realized != null ? `<div class="lg-stat"><span class="lg-stat-label">실현 손익</span><strong class="lg-stat-value">${ctx.money(t.realized, {sign: 'auto'})}</strong></div>` : ''}${t.dividends != null ? `<div class="lg-stat"><span class="lg-stat-label">받은 배당</span><strong class="lg-stat-value">${ctx.money(t.dividends, {sign: 'in'})}</strong></div>` : ''}</section>`;
    const rows = items
      .map(
        i =>
          `<tr><th scope="row">${esc(i.symbol)}<span class="lg-small lg-muted"> · ${esc(ctx.accName(i.accountId))}</span></th><td class="is-num">${Number(i.quantity).toLocaleString('ko-KR')}</td><td class="is-num">${ctx.won(i.avgCost)}</td><td class="is-num"><label class="sr-only" for="lg-price-${esc(i.accountId)}-${esc(i.symbol)}">${esc(i.symbol)} 현재가</label><input class="lg-price-input" id="lg-price-${esc(i.accountId)}-${esc(i.symbol)}" inputmode="decimal" value="${esc(book.prices?.[i.symbol]?.price ?? '')}" placeholder="${esc(i.price ?? '')}" data-change="price-set" data-symbol="${esc(i.symbol)}"></td><td class="is-num">${ctx.won(i.value)}</td><td class="is-num">${ctx.money(i.pnl, {sign: 'auto'})}</td><td class="is-num">${i.roi > 0 ? '+' : ''}${pct(i.roi)}</td><td class="is-num">${pct(i.weight)}</td></tr>`,
      )
      .join('');
    const updated = Object.values(book.prices || {})
      .map(p => p.updatedAt)
      .filter(Boolean)
      .sort()
      .pop();
    const table = card({
      title: '보유 종목',
      id: 'lg-hold-title',
      action: `<span class="lg-small lg-muted">${updated ? `시세 ${esc(formatDay(String(updated).slice(0, 10)))} 입력` : '현재가를 적으면 평가액이 바뀝니다'}</span>`,
      body: `<div class="lg-table-wrap"><table class="lg-table"><caption class="sr-only">보유 종목과 손익. 현재가 칸에서 시세를 고칠 수 있습니다.</caption><thead><tr><th scope="col">종목</th><th scope="col" class="is-num">수량</th><th scope="col" class="is-num">평단</th><th scope="col" class="is-num">현재가</th><th scope="col" class="is-num">평가액</th><th scope="col" class="is-num">손익</th><th scope="col" class="is-num">수익률</th><th scope="col" class="is-num">비중</th></tr></thead><tbody>${rows}</tbody></table></div>`,
    });
    const weights = card({
      title: '비중',
      id: 'lg-weight-title',
      body: donut(
        esc,
        items.map((i, n) => ({
          label: i.symbol,
          value: i.value,
          color: PALETTE[n % PALETTE.length],
        })),
        {
          ariaLabel: `종목 비중: ${items.map(i => `${i.symbol} ${pct(i.weight)}`).join(', ')}`,
          format: v => ctx.won(v),
        },
      ),
    });
    const recentTrades = [...trades].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);
    const recent = card({
      title: '최근 매매',
      id: 'lg-trades-title',
      body: `<ul class="lg-rows">${recentTrades.map(x => `<li><span><strong>${esc(x.name)}</strong><span class="lg-muted"> · ${esc(formatDay(x.date))} · ${Number(x.trade?.quantity || 0).toLocaleString('ko-KR')}주 × ${ctx.won(x.trade?.price || 0)}</span></span><span>${ctx.money(x.amount, {sign: x.trade?.side === 'buy' ? 'out' : 'in'})}<button type="button" class="lg-icon-btn" data-act="tx-delete" data-id="${esc(x.id)}" aria-label="${esc(x.name)} 기록 지우기">${icon('trash')}</button></span></li>`).join('')}</ul>`,
    });
    return `<div class="lg-invest">${summary}${form}${items.length ? table : ''}<div class="lg-grid-2">${items.length ? weights : ''}${recentTrades.length ? recent : ''}</div></div>`;
  },
  actions: {
    'trade-add': async (ctx, form) => {
      const v = Object.fromEntries(
        [...form.elements].filter(e => e.name).map(e => [e.name, e.value]),
      );
      const {tx, error} = validateTradeForm(v, ctx.book);
      const err = form.querySelector('[data-trade-error]');
      if (error) {
        err.textContent = error;
        err.hidden = false;
        return;
      }
      err.hidden = true;
      await ctx.tx.create([tx], {message: `${tx.name} ${ctx.won(tx.amount)}을 기록했습니다.`});
    },
    'price-set': (ctx, el) => {
      const symbol = el.dataset.symbol;
      const raw = el.value.trim();
      const price = raw === '' ? null : evalAmount(raw);
      if (price != null && (!Number.isFinite(price) || price < 0))
        return ctx.toast('현재가를 숫자로 적어 주세요.', {error: true});
      return ctx.saveBook(
        book => {
          book.prices = {...(book.prices || {})};
          if (price == null) delete book.prices[symbol];
          else book.prices[symbol] = {price, currency: 'KRW', updatedAt: ctx.today};
        },
        {message: `${symbol} 시세를 저장했습니다.`},
      );
    },
  },
};
