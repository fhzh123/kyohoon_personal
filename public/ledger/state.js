// The ledger screen's one door to ledger-core.js. Every number the screen shows comes from a core
// function called here, never from arithmetic in a tab, so the screen, the server's AI summary and
// the tests all agree. The core is passed in (ledger.js imports the real one, tests pass a stub).
// A core function that is missing or throws is logged and answers null, so one bad calculation
// empties one card instead of the whole page.
//
// Also here: date helpers (Asia/Seoul days as 'YYYY-MM-DD' strings) and the amount box's
// arithmetic, which are input handling rather than bookkeeping.

const pad = n => String(n).padStart(2, '0');

/** Today in Seoul as YYYY-MM-DD. */
export function seoulToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = type => parts.find(p => p.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export const isDate = s =>
  typeof s === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(s + 'T00:00:00Z')) &&
  new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
export const isMonth = s => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

const toUtc = day => new Date(day + 'T00:00:00Z');
const fromUtc = d => d.toISOString().slice(0, 10);

export const dates = {
  addDays: (day, n) => {
    const d = toUtc(day);
    d.setUTCDate(d.getUTCDate() + n);
    return fromUtc(d);
  },
  /** Same day n months later, clamped to the end of a shorter month. */
  addMonths: (day, n) => {
    const [y, m, dd] = day.split('-').map(Number);
    const total = y * 12 + (m - 1) + n;
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    return `${ny}-${pad(nm)}-${pad(Math.min(dd, dates.daysInMonth(`${ny}-${pad(nm)}`)))}`;
  },
  month: day => day.slice(0, 7),
  monthStart: month => month + '-01',
  monthEnd: month => `${month}-${pad(dates.daysInMonth(month))}`,
  daysInMonth: month => {
    const [y, m] = month.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  },
  shiftMonth: (month, n) => dates.addMonths(month + '-01', n).slice(0, 7),
  weekday: day => toUtc(day).getUTCDay(),
  diffDays: (a, b) => Math.round((toUtc(b) - toUtc(a)) / 86400000),
};

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
/** '2026-12-08' -> '12월 8일 (화)'; withYear adds the year. */
export function formatDay(day, {withYear = false, weekday = true} = {}) {
  if (!isDate(day)) return '';
  const [y, m, d] = day.split('-').map(Number);
  return `${withYear ? y + '년 ' : ''}${m}월 ${d}일${weekday ? ` (${WEEKDAYS[dates.weekday(day)]})` : ''}`;
}
export const formatMonth = month => {
  const [y, m] = month.split('-').map(Number);
  return `${y}년 ${m}월`;
};

/**
 * The amount box takes arithmetic: '12,000 + 3500*2' -> 19000. Also '1.5만' and a trailing '원'.
 * Returns a whole number of won, or NaN when the text is not a sum.
 */
export function evalAmount(text) {
  const src = String(text ?? '')
    .replace(/[,\s원₩]/g, '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/');
  if (!src || src.length > 120) return NaN;
  let i = 0;
  const peek = () => src[i];
  const number = () => {
    const m = /^\d+(\.\d+)?(만|천)?/.exec(src.slice(i));
    if (!m) throw new Error('number');
    i += m[0].length;
    const unit = m[2] === '만' ? 10000 : m[2] === '천' ? 1000 : 1;
    return parseFloat(m[0]) * unit;
  };
  const factor = () => {
    if (peek() === '-') {
      i++;
      return -factor();
    }
    if (peek() === '+') {
      i++;
      return factor();
    }
    if (peek() === '(') {
      i++;
      const v = expr();
      if (peek() !== ')') throw new Error('paren');
      i++;
      return v;
    }
    return number();
  };
  const term = () => {
    let v = factor();
    while (peek() === '*' || peek() === '/') {
      const op = src[i++];
      const r = factor();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  const expr = () => {
    let v = term();
    while (peek() === '+' || peek() === '-') {
      const op = src[i++];
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  try {
    const v = expr();
    if (i !== src.length || !Number.isFinite(v)) return NaN;
    return Math.round(v);
  } catch {
    return NaN;
  }
}

/** Plain won text, used only if the core has no formatWon. */
const fallbackWon = n => '₩' + Math.round(Number(n) || 0).toLocaleString('ko-KR');

/**
 * Wraps the core. Results that depend only on (book, txs) are cached until setData() is called
 * with new data, so switching tabs does not recompute a year of transactions.
 */
export function createCalc(
  core = {},
  {onError = (name, error) => console.error(name, error)} = {},
) {
  let book = null;
  let txs = [];
  let cache = new Map();
  const call = (name, ...args) => {
    const fn = core[name];
    if (typeof fn !== 'function') {
      onError(name, new Error('ledger-core에 ' + name + ' 함수가 없습니다.'));
      return null;
    }
    try {
      return fn(...args);
    } catch (error) {
      onError(name, error);
      return null;
    }
  };
  const memo = (key, compute) => {
    if (!cache.has(key)) cache.set(key, compute());
    return cache.get(key);
  };
  const train = () =>
    call('trainClassifier', txs, {
      minSamples: book?.settings?.classifier?.minSamples ?? 20,
      // a45de10: the model keeps its own confidence bar for classify (0.7 when unset).
      threshold: book?.settings?.classifier?.threshold ?? 0.7,
    });
  const k = (...parts) => parts.map(p => (typeof p === 'object' ? JSON.stringify(p) : p)).join('|');

  return {
    has: name => typeof core[name] === 'function',
    setData(nextBook, nextTxs) {
      book = nextBook;
      txs = nextTxs;
      cache = new Map();
    },
    won: n => (typeof core.formatWon === 'function' ? call('formatWon', n) : fallbackWon(n)),

    accountBalances: asOf => memo(k('bal', asOf), () => call('accountBalances', book, txs, asOf)),
    netWorth: (asOf, options = {}) =>
      memo(k('nw', asOf, options), () => call('netWorth', book, txs, asOf, options)),
    netWorthSeries: (from, to, step = 'month', options = {}) =>
      memo(k('nws', from, to, step, options), () =>
        call('netWorthSeries', book, txs, from, to, step, options),
      ),
    cashflow: (from, to) => memo(k('cf', from, to), () => call('cashflow', book, txs, from, to)),
    dailyCumulativeSpend: month =>
      memo(k('dcs', month), () => call('dailyCumulativeSpend', book, txs, month)),
    budgetStatus: (month, today) =>
      memo(k('bs', month, today), () => call('budgetStatus', book, txs, month, today)),
    copyBudget: (fromMonth, toMonth) => call('copyBudget', book, fromMonth, toMonth),
    billOccurrences: (bill, from, to) => call('billOccurrences', bill, from, to),
    billSchedule: (from, to, today) =>
      memo(k('bsch', from, to, today), () => call('billSchedule', book, from, to, today)),
    billYearlyCost: bill => call('billYearlyCost', bill),
    paycheckPlan: today => memo(k('pp', today), () => call('paycheckPlan', book, txs, today)),
    goalProgress: (goal, today) =>
      memo(k('gp', goal.id, goal, today), () => call('goalProgress', goal, book, txs, today)),
    loanSchedule: (account, today) => call('loanSchedule', account, today),
    holdings: () =>
      memo('hold', () => {
        const result = call('holdings', book, txs);
        if (!result) return null;
        // Either a bare list or {items/holdings, total}: the screen always gets {items, total}.
        const items = Array.isArray(result) ? result : result.items || result.holdings || [];
        const total =
          (!Array.isArray(result) && result.total) ||
          (Array.isArray(result) && result.total) ||
          items.reduce(
            (sum, h) => ({
              costBasis: sum.costBasis + (h.costBasis || 0),
              value: sum.value + (h.value || 0),
              pnl: sum.pnl + (h.pnl || 0),
            }),
            {costBasis: 0, value: 0, pnl: 0},
          );
        if (total.roi == null) total.roi = total.costBasis ? total.pnl / total.costBasis : 0;
        return {items, total};
      }),
    sankey: (from, to, opts) =>
      memo(k('sk', from, to, opts ? JSON.stringify(opts) : ''), () =>
        call('sankey', book, txs, from, to, opts),
      ),
    spendingVsNormal: (today, months = 12) =>
      memo(k('svn', today, months), () => call('spendingVsNormal', book, txs, today, months)),
    applyRules: (rules, tx) => call('applyRules', rules, tx),
    classifier: () => memo('model', () => train()),
    classify: tx => {
      const model = memo('model', () => train());
      return model ? call('classify', model, tx) : null;
    },
    detectRecurring: today => memo(k('rec', today), () => call('detectRecurring', txs, today)),
    cardStatement: (account, today) =>
      memo(k('card', account.id, today), () => call('cardStatement', book, txs, account, today)),
    findDuplicates: () => memo('dup', () => call('findDuplicates', txs)),
    insights: today => memo(k('ins', today), () => call('insights', book, txs, today)),
    /** CSV text -> {headers, rows}. The core may give rows only (first row = headers) or both. */
    // Spec 8-18: over 2MB or 5,000 rows the core throws an Error with a Korean message. That is
    // an answer for the person, not a failed calculation, so it is thrown on to the caller.
    parseCsv: text => {
      if (typeof core.parseCsv !== 'function') return null;
      const parsed = core.parseCsv(text);
      if (!parsed) return null;
      if (Array.isArray(parsed)) return {headers: parsed[0] || [], rows: parsed.slice(1)};
      return {headers: parsed.headers || parsed.header || [], rows: parsed.rows || []};
    },
    /** Spec 8-14: rows include the header row; answers {items, errors}. */
    mapCsv: (rows, mapping, defaults) => {
      const result = call('mapCsv', rows, mapping, defaults);
      if (!result) return {items: [], errors: []};
      return Array.isArray(result) ? {items: result, errors: []} : result;
    },
  };
}
