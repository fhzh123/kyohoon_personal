// Live stock quotes (domestic KRW + overseas USD) and USD/KRW exchange rate via Yahoo Finance.
const YAHOO_CHART = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; KyohoonLedger/1.0)',
  Accept: 'application/json',
};

export function normalizeSymbol(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase();
}

export function isKoreanCode(symbol) {
  return /^\d{6}$/.test(symbol);
}

/** Candidate Yahoo Finance ticker(s) for a user-entered symbol. */
export function yahooCandidates(symbol) {
  const s = normalizeSymbol(symbol);
  if (!s) return [];
  if (isKoreanCode(s)) return [`${s}.KS`, `${s}.KQ`];
  if (/\.(KS|KQ|T|HK|L|TO|DE|PA|AS|SW|SS|SZ)$/.test(s)) return [s];
  // US class shares like BRK.B are listed as BRK-B on Yahoo Finance.
  return s.includes('.') ? [s.replace(/\./g, '-'), s] : [s];
}

async function fetchChart(ticker, fetcher) {
  const url = `${YAHOO_CHART}${encodeURIComponent(ticker)}?interval=1d&range=5d`;
  const res = await fetcher(url, {
    headers: HEADERS,
    signal: AbortSignal.timeout?.(10000),
  });
  if (!res?.ok) return null;
  const json = await res.json().catch(() => null);
  const meta = json?.chart?.result?.[0]?.meta;
  if (!meta) return null;
  const closes = json?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || [];
  const lastClose = [...closes].reverse().find(v => typeof v === 'number' && Number.isFinite(v));
  const price =
    typeof meta.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice)
      ? meta.regularMarketPrice
      : typeof meta.chartPreviousClose === 'number' && Number.isFinite(meta.chartPreviousClose)
        ? meta.chartPreviousClose
        : lastClose;
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return null;
  const currency = String(meta.currency || '').toUpperCase() === 'USD' ? 'USD' : 'KRW';
  const keepDecimal = ticker === 'KRW=X' || currency === 'USD';
  return {
    price: keepDecimal ? Math.round(price * 10000) / 10000 : Math.round(price),
    currency,
    name: typeof meta.shortName === 'string' ? meta.shortName.trim().slice(0, 80) : '',
    ticker,
  };
}

/**
 * Fetch live USD/KRW rate and quotes for up to 40 symbols.
 * @param {string[]} rawSymbols
 * @param {{fetcher?: typeof fetch, now?: string}} [options]
 */
export async function fetchQuotes(
  rawSymbols,
  {fetcher = fetch, now = new Date().toISOString()} = {},
) {
  const symbols = [...new Set((rawSymbols || []).map(normalizeSymbol).filter(Boolean))].slice(
    0,
    40,
  );
  const fxPromise = fetchChart('KRW=X', fetcher).catch(() => null);
  const quotePromises = symbols.map(async symbol => {
    for (const candidate of yahooCandidates(symbol)) {
      const hit = await fetchChart(candidate, fetcher).catch(() => null);
      if (hit) return [symbol, {...hit, updatedAt: now}];
    }
    return [symbol, null];
  });

  const [fxHit, ...results] = await Promise.all([fxPromise, ...quotePromises]);
  const fx =
    fxHit && fxHit.price > 100 && fxHit.price < 100000
      ? {USDKRW: Math.round(fxHit.price * 100) / 100, updatedAt: now}
      : null;

  const quotes = {};
  const failed = [];
  for (const [symbol, quote] of results) {
    if (quote) quotes[symbol] = quote;
    else failed.push(symbol);
  }
  return {fx, quotes, failed};
}
