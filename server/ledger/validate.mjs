// Checks for everything the browser sends to the ledger API (docs/ledger/SPEC.md 2장, 4장, 8장).
// Every check throws a `fail` with a Korean message and status 400.
import {randomUUID} from 'node:crypto';
import {
  isDate,
  isMonth,
  TX_KINDS,
  ASSET_KINDS,
  LIABILITY_KINDS,
} from '../../public/ledger/ledger-core.js';
import {DEFAULT_CATEGORIES} from './seed.mjs';
import {MAX_RECEIPTS, parseReceiptPath} from './receipts.mjs';

export const MAX_AMOUNT = 1e12;
export const MAX_BOOK_BYTES = 1024 * 1024;
export const MAX_ITEMS = 2000;
export const MAX_BULK = 5000;
export const MAX_RESTORE_TRANSACTIONS = 100000;
const BACKUP_OBJECT_FIELDS = ['budgets', 'prices', 'settings'];
const BACKUP_BOOK_FIELDS = [
  'version',
  'accounts',
  'categories',
  'budgets',
  'bills',
  'goals',
  'prices',
  'rules',
  'settings',
];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const ACCOUNT_KINDS = [...ASSET_KINDS, ...LIABILITY_KINDS];
const SOURCES = ['manual', 'csv', 'rule'];
const SIDES = ['buy', 'sell', 'dividend'];
const CURRENCIES = ['KRW', 'USD'];

export const fail = (message, status = 400, code) =>
  Object.assign(new Error(message), {status, ledgerMessage: message, code});

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

const text = (value, max, label, {required = false} = {}) => {
  if (value == null) value = '';
  if (typeof value !== 'string') throw fail(`${label}을(를) 확인해 주세요.`);
  const out = value.trim();
  if (required && !out) throw fail(`${label}을(를) 입력해 주세요.`);
  if (out.length > max) throw fail(`${label}은(는) ${max}자까지 쓸 수 있습니다.`);
  return out;
};
const id = (value, label) => {
  if (typeof value !== 'string' || !ID.test(value)) throw fail(`${label}을(를) 확인해 주세요.`);
  return value;
};
const optionalId = (value, label) => (value == null || value === '' ? null : id(value, label));
const amount = (value, label = '금액') => {
  if (!Number.isInteger(value) || value < 0 || value > MAX_AMOUNT)
    throw fail(`${label}은(는) 0원부터 1조 원까지의 정수로 입력해 주세요.`);
  return value;
};
const optionalAmount = (value, label) => (value == null ? null : amount(value, label));
const number = (value, label, {min = 0, max = 1e15} = {}) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    throw fail(`${label}을(를) 확인해 주세요.`);
  return value;
};
const date = (value, label = '날짜') => {
  if (!isDate(value)) throw fail(`${label}을(를) 확인해 주세요.`);
  return value;
};
const optionalDate = (value, label) => (value == null || value === '' ? null : date(value, label));
const bool = (value, label, fallback = false) => {
  if (value == null) return fallback;
  if (typeof value !== 'boolean') throw fail(`${label}을(를) 확인해 주세요.`);
  return value;
};
const oneOf = (value, list, label) => {
  if (!list.includes(value)) throw fail(`${label}을(를) 확인해 주세요.`);
  return value;
};
const list = (value, max, label) => {
  if (value == null) return [];
  if (!Array.isArray(value)) throw fail(`${label}을(를) 확인해 주세요.`);
  if (value.length > max) throw fail(`${label}은(는) ${max}개까지 둘 수 있습니다.`);
  return value;
};
const day = (value, label, max = 31) => {
  if (value == null) return null;
  if (!Number.isInteger(value) || value < 1 || value > max)
    throw fail(`${label}을(를) 확인해 주세요.`);
  return value;
};
const uniqueIds = (items, label) => {
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.id)) throw fail(`${label} id가 겹칩니다.`);
    seen.add(item.id);
  }
};
const color = value => {
  if (value == null || value === '') return '#8a8a8a';
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))
    throw fail('색상을 확인해 주세요.');
  return value.toLowerCase();
};

export function defaultBook() {
  return {
    version: 1,
    accounts: [],
    categories: structuredClone(DEFAULT_CATEGORIES),
    budgets: {},
    bills: [],
    goals: [],
    prices: {},
    rules: [],
    settings: {
      payday: 25,
      spousePayday: null,
      monthStartDay: 1,
      classifier: {minSamples: 20, threshold: 0.7},
    },
    dismissedInsights: [],
  };
}

function validateLoan(value) {
  if (value == null) return null;
  if (!isObject(value)) throw fail('대출 정보를 확인해 주세요.');
  return {
    principal: amount(value.principal, '대출 원금'),
    rate: number(value.rate, '금리', {max: 100}),
    termMonths: number(value.termMonths, '대출 기간', {min: 1, max: 600}),
    startDate: date(value.startDate, '대출 시작일'),
    paymentDay: day(value.paymentDay, '상환일') ?? 1,
    method: oneOf(value.method ?? 'annuity', ['annuity', 'equal_principal', 'bullet'], '상환 방식'),
  };
}

function validateAccount(a, index) {
  if (!isObject(a)) throw fail('계좌를 확인해 주세요.');
  const kind = oneOf(a.kind, ACCOUNT_KINDS, '계좌 종류');
  if ((a.currency ?? 'KRW') !== 'KRW') throw fail('지금은 원화(KRW) 계좌만 쓸 수 있습니다.');
  return {
    id: id(a.id, '계좌'),
    name: text(a.name, 60, '계좌 이름', {required: true}),
    kind,
    institution: text(a.institution, 60, '기관 이름'),
    currency: 'KRW',
    openingBalance: (() => {
      if (!Number.isInteger(a.openingBalance ?? 0) || Math.abs(a.openingBalance ?? 0) > MAX_AMOUNT)
        throw fail('시작 잔액을 확인해 주세요.');
      return a.openingBalance ?? 0;
    })(),
    openingDate: date(a.openingDate, '시작일'),
    archived: bool(a.archived, '보관 여부'),
    excludeFromReports: bool(a.excludeFromReports, '리포트 제외 여부'),
    order: Number.isInteger(a.order) ? a.order : index,
    creditLimit: optionalAmount(a.creditLimit, '카드 한도'),
    statementDay: day(a.statementDay, '명세서 마감일'),
    dueDay: day(a.dueDay, '결제일'),
    benefitTiers:
      kind === 'credit_card'
        ? [
            ...new Set(
              list(a.benefitTiers, 6, '카드 실적 구간').map(v => {
                const n = amount(v, '카드 실적 구간');
                if (n <= 0) throw fail('카드 실적 구간은 0원보다 커야 합니다.');
                return n;
              }),
            ),
          ].sort((x, y) => x - y)
        : [],
    loan: kind === 'loan' ? validateLoan(a.loan) : null,
  };
}

function validateCategory(c) {
  if (!isObject(c)) throw fail('카테고리를 확인해 주세요.');
  return {
    id: id(c.id, '카테고리'),
    name: text(c.name, 40, '카테고리 이름', {required: true}),
    parentId: optionalId(c.parentId, '상위 카테고리'),
    kind: oneOf(c.kind, ['expense', 'income'], '카테고리 종류'),
    color: color(c.color),
    icon: text(c.icon, 8, '아이콘'),
  };
}

function validateBudgets(value, categoryIds) {
  if (value == null) return {};
  if (!isObject(value)) throw fail('예산을 확인해 주세요.');
  const out = {};
  const months = Object.keys(value);
  if (months.length > 600) throw fail('예산은 600개월까지 둘 수 있습니다.');
  for (const month of months) {
    if (!isMonth(month)) throw fail('예산 월을 확인해 주세요.');
    const b = value[month];
    if (!isObject(b)) throw fail('예산을 확인해 주세요.');
    const lines = {};
    for (const [key, v] of Object.entries(b.lines || {})) {
      if (!categoryIds.has(key)) throw fail('예산에 없는 카테고리가 있습니다.');
      lines[key] = amount(v, '카테고리 예산');
    }
    const rollover = {};
    for (const [key, v] of Object.entries(b.rollover || {})) {
      if (!categoryIds.has(key)) throw fail('예산에 없는 카테고리가 있습니다.');
      if (v === true) rollover[key] = true;
    }
    out[month] = {
      expectedIncome: amount(b.expectedIncome ?? 0, '예상 수입'),
      total: amount(b.total ?? 0, '총예산'),
      lines,
      rollover,
    };
  }
  return out;
}

function validateBill(b, accountIds, categoryIds) {
  if (!isObject(b)) throw fail('청구서를 확인해 주세요.');
  const accountId = optionalId(b.accountId, '청구서 계좌');
  if (accountId && !accountIds.has(accountId)) throw fail('청구서의 계좌가 없습니다.');
  const categoryId = optionalId(b.categoryId, '청구서 카테고리');
  if (categoryId && !categoryIds.has(categoryId)) throw fail('청구서의 카테고리가 없습니다.');
  const cadence = oneOf(
    b.cadence ?? 'monthly',
    ['monthly', 'yearly', 'weekly', 'every_n_days'],
    '납부 주기',
  );
  const payments = {};
  if (b.payments != null && !isObject(b.payments)) throw fail('납부 기록을 확인해 주세요.');
  const paymentDates = Object.keys(b.payments || {});
  if (paymentDates.length > 2000) throw fail('납부 기록이 너무 많습니다.');
  for (const key of paymentDates) {
    const p = b.payments[key];
    date(key, '납부일');
    if (!isObject(p)) throw fail('납부 기록을 확인해 주세요.');
    payments[key] = {
      status: oneOf(p.status, ['paid', 'skipped', 'partial'], '납부 상태'),
      amount: optionalAmount(p.amount, '납부 금액'),
      transactionId:
        p.transactionId == null
          ? null
          : (() => {
              if (!UUID.test(p.transactionId)) throw fail('납부 거래를 확인해 주세요.');
              return p.transactionId.toLowerCase();
            })(),
    };
  }
  return {
    id: id(b.id, '청구서'),
    name: text(b.name, 60, '청구서 이름', {required: true}),
    kind: oneOf(b.kind ?? 'bill', ['bill', 'subscription', 'installment'], '청구서 종류'),
    amount: amount(b.amount, '청구 금액'),
    amountMin: optionalAmount(b.amountMin, '최소 금액'),
    amountMax: optionalAmount(b.amountMax, '최대 금액'),
    accountId,
    categoryId,
    cadence,
    interval: b.interval == null ? 1 : number(b.interval, '주기 간격', {min: 1, max: 3650}),
    day:
      b.day == null
        ? null
        : cadence === 'weekly'
          ? (() => {
              if (!Number.isInteger(b.day) || b.day < 0 || b.day > 6)
                throw fail('요일을 확인해 주세요.');
              return b.day;
            })()
          : day(b.day, '납부일'),
    startDate: date(b.startDate, '시작일'),
    endDate: optionalDate(b.endDate, '종료일'),
    trialEnd: optionalDate(b.trialEnd, '무료 체험 종료일'),
    installmentsTotal:
      b.installmentsTotal == null
        ? null
        : number(b.installmentsTotal, '할부 회차', {min: 1, max: 600}),
    autopay: bool(b.autopay, '자동이체 여부'),
    url: (() => {
      // 화면에서 링크로 여는 값이라 http(s)만 받는다 (javascript: 등 차단). 저장·복원 모두 이 검사를 거친다.
      const value = text(b.url, 500, '링크');
      if (!value) return value;
      // 화면의 링크 판정(tab-bills.js safeUrl)과 같은 규칙: '//'까지 쓴 http(s) 주소만,
      // 공백·따옴표·꺾쇠 없이. 저장은 new URL이 정규화한 href로.
      let parsed = null;
      if (/^https?:\/\/[^\s"'<>]+$/i.test(value)) {
        try {
          parsed = new URL(value);
        } catch {}
      }
      if (!parsed || !['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname)
        throw fail('청구서 링크는 http:// 또는 https://로 시작하는 주소여야 합니다.');
      if (parsed.href.length > 500) throw fail('링크는 500자까지 쓸 수 있습니다.');
      return parsed.href;
    })(),
    paused: bool(b.paused, '일시정지 여부'),
    memo: text(b.memo, 500, '메모'),
    payments,
  };
}

function validateGoal(g, accountIds) {
  if (!isObject(g)) throw fail('목표를 확인해 주세요.');
  return {
    id: id(g.id, '목표'),
    name: text(g.name, 60, '목표 이름', {required: true}),
    kind: oneOf(g.kind ?? 'one_time', ['one_time', 'maintain'], '목표 종류'),
    target: amount(g.target, '목표 금액'),
    targetDate: optionalDate(g.targetDate, '목표일'),
    allocations: list(g.allocations, 50, '목표 배정').map(a => {
      if (!isObject(a) || !accountIds.has(a.accountId))
        throw fail('목표에 배정한 계좌가 없습니다.');
      return {accountId: a.accountId, amount: optionalAmount(a.amount, '배정 금액')};
    }),
    status: oneOf(g.status ?? 'active', ['active', 'paused', 'done', 'archived'], '목표 상태'),
    createdAt: typeof g.createdAt === 'string' ? g.createdAt.slice(0, 40) : null,
  };
}

function validateRule(r, index) {
  if (!isObject(r)) throw fail('규칙을 확인해 주세요.');
  const conditions = list(r.conditions, 20, '규칙 조건').map(c => {
    if (!isObject(c)) throw fail('규칙 조건을 확인해 주세요.');
    const op = oneOf(
      c.op,
      ['contains', 'equals', 'starts', 'ends', 'regex', 'gt', 'lt', 'empty'],
      '조건 방식',
    );
    const value = c.value == null ? '' : c.value;
    if (typeof value !== 'string' && typeof value !== 'number')
      throw fail('조건 값을 확인해 주세요.');
    if (String(value).length > 200) throw fail('조건 값은 200자까지 쓸 수 있습니다.');
    if (op === 'regex') {
      try {
        new RegExp(String(value));
      } catch {
        throw fail('정규식을 확인해 주세요.');
      }
    }
    return {
      field: oneOf(
        c.field,
        ['name', 'merchant', 'memo', 'amount', 'accountId', 'kind'],
        '조건 항목',
      ),
      op,
      value,
    };
  });
  const actions = list(r.actions, 20, '규칙 동작').map(a => {
    if (!isObject(a)) throw fail('규칙 동작을 확인해 주세요.');
    const type = oneOf(a.type, ['category', 'merchant', 'tag', 'exclude'], '동작 종류');
    const value =
      type === 'exclude' ? a.value !== false : text(String(a.value ?? ''), 100, '동작 값');
    return {type, value};
  });
  return {
    id: id(r.id, '규칙'),
    name: text(r.name, 60, '규칙 이름'),
    enabled: bool(r.enabled, '사용 여부', true),
    order: Number.isInteger(r.order) ? r.order : index,
    match: oneOf(r.match ?? 'all', ['all', 'any'], '조건 결합'),
    conditions,
    actions,
    stop: bool(r.stop, '멈춤 여부'),
  };
}

/** The whole book. Size is checked by the caller on the raw JSON (1MB). */
export function validateBook(input) {
  if (!isObject(input)) throw fail('가계부 데이터를 확인해 주세요.');
  if (input.version != null && input.version !== 1) throw fail('지원하지 않는 가계부 버전입니다.');
  const accounts = list(input.accounts, 500, '계좌').map(validateAccount);
  uniqueIds(accounts, '계좌');
  const categories = list(input.categories, 500, '카테고리').map(validateCategory);
  uniqueIds(categories, '카테고리');
  const accountIds = new Set(accounts.map(a => a.id));
  const categoryIds = new Set(categories.map(c => c.id));
  for (const c of categories) {
    if (c.parentId && (!categoryIds.has(c.parentId) || c.parentId === c.id))
      throw fail('상위 카테고리를 확인해 주세요.');
  }
  const bills = list(input.bills, 500, '청구서').map(b => validateBill(b, accountIds, categoryIds));
  uniqueIds(bills, '청구서');
  const goals = list(input.goals, 200, '목표').map(g => validateGoal(g, accountIds));
  uniqueIds(goals, '목표');
  const rules = list(input.rules, 300, '규칙').map(validateRule);
  uniqueIds(rules, '규칙');
  const prices = {};
  if (input.prices != null && !isObject(input.prices)) throw fail('시세를 확인해 주세요.');
  const symbols = Object.keys(input.prices || {});
  if (symbols.length > 1000) throw fail('시세는 1,000종목까지 둘 수 있습니다.');
  for (const symbol of symbols) {
    const p = input.prices[symbol];
    if (!/^[A-Za-z0-9._-]{1,20}$/.test(symbol) || !isObject(p)) throw fail('시세를 확인해 주세요.');
    prices[symbol.toUpperCase()] = {
      price: number(p.price, '시세', {max: MAX_AMOUNT}),
      currency: oneOf(p.currency ?? 'KRW', CURRENCIES, '통화'),
      updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt.slice(0, 40) : null,
    };
  }
  const fxRaw = isObject(input.fx) ? input.fx : {};
  const fx =
    fxRaw.USDKRW != null
      ? {
          USDKRW: number(fxRaw.USDKRW, '환율', {min: 1, max: 100000}),
          updatedAt: typeof fxRaw.updatedAt === 'string' ? fxRaw.updatedAt.slice(0, 40) : null,
        }
      : {};
  const s = isObject(input.settings) ? input.settings : {};
  const classifier = isObject(s.classifier) ? s.classifier : {};
  const settings = {
    payday: day(s.payday ?? 25, '내 급여일'),
    spousePayday: day(s.spousePayday ?? null, '아내 급여일'),
    monthStartDay: day(s.monthStartDay ?? 1, '월 시작일', 28),
    classifier: {
      minSamples: number(classifier.minSamples ?? 20, '최소 학습 건수', {min: 1, max: 100000}),
      threshold: number(classifier.threshold ?? 0.7, '분류 기준', {min: 0, max: 1}),
    },
  };
  const dismissed = list(input.dismissedInsights, 1000, '숨긴 인사이트').map(k =>
    text(k, 200, '인사이트'),
  );
  return {
    version: 1,
    accounts,
    categories,
    budgets: validateBudgets(input.budgets, categoryIds),
    bills,
    goals,
    prices,
    fx,
    rules,
    settings,
    dismissedInsights: [...new Set(dismissed)],
  };
}

/**
 * One transaction. `book` (when given) checks that accounts and categories exist.
 * Returns a clean transaction with id, createdAt and updatedAt filled in.
 */
export function validateTransaction(input, {book = null, now = new Date().toISOString()} = {}) {
  if (!isObject(input)) throw fail('거래를 확인해 주세요.');
  const kind = oneOf(input.kind, TX_KINDS, '거래 종류');
  const txId = input.id == null ? randomUUID() : input.id;
  if (typeof txId !== 'string' || !UUID.test(txId)) throw fail('거래 id를 확인해 주세요.');
  const value = kind === 'trade' ? tradeAmount(input.trade) : amount(input.amount);
  const accountId = id(input.accountId, '계좌');
  let toAccountId = null;
  if (kind === 'transfer') {
    toAccountId = id(input.toAccountId, '받는 계좌');
    if (toAccountId === accountId) throw fail('보내는 계좌와 받는 계좌가 같습니다.');
  }
  const categoryId = optionalId(input.categoryId, '카테고리');
  const tags = list(input.tags, 20, '태그').map(t => text(t, 40, '태그', {required: true}));
  const splits = list(input.splits, 50, '분할').map(s => {
    if (!isObject(s)) throw fail('분할을 확인해 주세요.');
    return {
      amount: amount(s.amount, '분할 금액'),
      categoryId: optionalId(s.categoryId, '분할 카테고리'),
      memo: text(s.memo, 200, '분할 메모'),
    };
  });
  if (splits.length) {
    if (kind !== 'expense' && kind !== 'income') throw fail('분할은 수입·지출에만 쓸 수 있습니다.');
    if (splits.reduce((sum, s) => sum + s.amount, 0) !== value)
      throw fail('분할 금액의 합이 거래 금액과 같아야 합니다.');
  }
  const attachments = list(input.attachments, MAX_RECEIPTS, '영수증').map(a => {
    if (!isObject(a) || !parseReceiptPath(a.path)) throw fail('영수증 파일을 확인해 주세요.');
    return {path: a.path, name: text(a.name, 120, '영수증 이름')};
  });
  if (new Set(attachments.map(a => a.path)).size !== attachments.length)
    throw fail('같은 영수증이 두 번 들어 있습니다.');
  let trade = null;
  if (kind === 'trade') {
    const t = input.trade;
    if (!isObject(t)) throw fail('매매 내용을 확인해 주세요.');
    const symbol = text(t.symbol, 20, '종목', {required: true}).toUpperCase();
    if (!/^[A-Z0-9._-]{1,20}$/.test(symbol)) throw fail('종목 코드를 확인해 주세요.');
    const currency = oneOf(t.currency ?? 'KRW', CURRENCIES, '통화');
    const fxRate = currency === 'USD' ? number(t.fxRate, '환율', {min: 1, max: 100000}) : 1;
    trade = {
      symbol,
      side: oneOf(t.side, SIDES, '매매 종류'),
      quantity: number(t.quantity, '수량', {max: 1e12}),
      price: number(t.price, '가격', {max: MAX_AMOUNT}),
      fee: number(t.fee ?? 0, '수수료', {max: MAX_AMOUNT}),
      ...(currency === 'USD' ? {currency: 'USD', fxRate} : {}),
    };
    if (trade.side === 'dividend') trade.fee = 0;
  }
  if (book) {
    const accounts = new Set((book.accounts || []).map(a => a.id));
    if (!accounts.has(accountId)) throw fail('계좌를 찾을 수 없습니다.');
    if (toAccountId && !accounts.has(toAccountId)) throw fail('받는 계좌를 찾을 수 없습니다.');
    const categories = new Set((book.categories || []).map(c => c.id));
    for (const c of [categoryId, ...splits.map(s => s.categoryId)])
      if (c && !categories.has(c)) throw fail('카테고리를 찾을 수 없습니다.');
  }
  const stamp =
    typeof input.createdAt === 'string' && input.createdAt.length <= 40 ? input.createdAt : now;
  return {
    id: txId.toLowerCase(),
    date: date(input.date),
    kind,
    amount: value,
    accountId,
    toAccountId,
    name: text(input.name, 200, '거래명'),
    merchant: text(input.merchant, 200, '가맹점'),
    categoryId: kind === 'expense' || kind === 'income' ? categoryId : null,
    tags: [...new Set(tags)],
    memo: text(input.memo, 2000, '메모'),
    splits,
    trade,
    attachments,
    excluded: bool(input.excluded, '리포트 제외 여부'),
    locked: bool(input.locked, '잠금 여부'),
    source: oneOf(input.source ?? 'manual', SOURCES, '입력 경로'),
    seq: (() => {
      if (input.seq == null) return null;
      if (!Number.isSafeInteger(input.seq) || input.seq < 0)
        throw fail('거래 순서를 확인해 주세요.');
      return input.seq;
    })(),
    createdAt: stamp,
    updatedAt: now,
  };
}

/**
 * 매매 금액 (SPEC 8장 12번): 매수 = 수량×가격+수수료, 매도 = 수량×가격−수수료,
 * 배당 = 수량×1주당 배당금. 원 단위로 반올림하고 클라이언트가 보낸 amount 대신 쓴다.
 */
export function tradeAmount(t) {
  if (!isObject(t)) throw fail('매매 내용을 확인해 주세요.');
  const currency = oneOf(t.currency ?? 'KRW', CURRENCIES, '통화');
  const fxRate = currency === 'USD' ? number(t.fxRate, '환율', {min: 1, max: 100000}) : 1;
  const quantity = number(t.quantity, '수량', {max: 1e12});
  const price = number(t.price, '가격', {max: MAX_AMOUNT});
  const fee = t.side === 'dividend' ? 0 : number(t.fee ?? 0, '수수료', {max: MAX_AMOUNT});
  const gross = quantity * price * fxRate;
  const feeKrw = fee * fxRate;
  const total = Math.round(
    t.side === 'buy' ? gross + feeKrw : t.side === 'sell' ? gross - feeKrw : gross,
  );
  if (total < 0) throw fail('매도 수수료가 매도 금액보다 큽니다.');
  return amount(total, '매매 금액');
}

/** Fields a PATCH may change. id, createdAt and updatedAt are the server's. */
const PATCHABLE = [
  'date',
  'kind',
  'amount',
  'accountId',
  'toAccountId',
  'name',
  'merchant',
  'categoryId',
  'tags',
  'memo',
  'splits',
  'trade',
  'excluded',
  'locked',
  'source',
  'attachments',
];
/** Fields the bulk edit may change. */
export const BULK_PATCHABLE = ['categoryId', 'tags', 'excluded', 'locked', 'merchant', 'memo'];

export function patchFields(input, allowed = PATCHABLE) {
  if (!isObject(input)) throw fail('고칠 내용을 확인해 주세요.');
  const out = {};
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) throw fail('고칠 수 없는 항목이 있습니다.');
    out[key] = input[key];
  }
  if (!Object.keys(out).length) throw fail('고칠 내용을 확인해 주세요.');
  return out;
}

/** Valuations: one per account and date (SPEC 8장 3번). `existing` are stored transactions. */
export function checkValuations(
  items,
  existing = [],
  message = '한 계좌에 같은 날짜의 잔액 조정은 하나만 둘 수 있습니다.',
) {
  const keys = new Map();
  for (const tx of existing)
    if (tx.kind === 'valuation') keys.set(`${tx.accountId}|${tx.date}`, tx.id);
  for (const tx of items) {
    if (tx.kind !== 'valuation') continue;
    const key = `${tx.accountId}|${tx.date}`;
    if (keys.has(key) && keys.get(key) !== tx.id) throw fail(message);
    keys.set(key, tx.id);
  }
}

/** A backup file: {format, formatVersion, book, transactions}. Checks schema, duplicate ids and references. */
/**
 * 같은 날 거래의 순서(seq)를 1부터 다시 매긴다: 기존 seq 순서를 지키고, seq가 없거나 같으면
 * 목록 안의 순서를 따른다 (ledger-core와 같은 규칙). `transactions`를 직접 고친다.
 */
export function normalizeSeq(transactions) {
  const key = tx => (Number.isSafeInteger(tx.seq) ? tx.seq : Infinity);
  transactions
    .map((tx, index) => ({tx, index}))
    .sort((a, b) => key(a.tx) - key(b.tx) || a.index - b.index)
    .forEach(({tx}, rank) => (tx.seq = rank + 1));
  return transactions;
}

/**
 * Clears `transactionId` on bill payments whose transaction `gone(id)` says is gone; the payment's
 * status stays. Changes `book` in place and returns how many links were cleared.
 */
export function unlinkPayments(book, gone) {
  let count = 0;
  for (const bill of book?.bills || []) {
    for (const payment of Object.values(bill.payments || {})) {
      if (payment?.transactionId && gone(payment.transactionId)) {
        payment.transactionId = null;
        count += 1;
      }
    }
  }
  return count;
}

export function validateBackup(input) {
  if (!isObject(input)) throw fail('백업 파일을 확인해 주세요.');
  if (input.format !== 'kyohoon-ledger') throw fail('kyohoon.app 가계부 백업 파일이 아닙니다.');
  if (input.formatVersion !== 1) throw fail('지원하지 않는 백업 버전입니다.');
  if (!isObject(input.book)) throw fail('백업에 가계부 설정이 없습니다.');
  // 빠진 값이나 null을 기본값으로 바꾸지 않는다: 그대로 복원하면 빈 원장이 되기 때문.
  for (const key of BACKUP_BOOK_FIELDS) {
    const value = input.book[key];
    if (value == null) throw fail(`백업의 가계부 설정에 ${key}가 없습니다.`);
    const ok =
      key === 'version'
        ? true
        : BACKUP_OBJECT_FIELDS.includes(key)
          ? isObject(value)
          : Array.isArray(value);
    if (!ok) throw fail(`백업의 가계부 설정 ${key}의 형식이 맞지 않습니다.`);
  }
  if (input.book.version !== 1) throw fail('지원하지 않는 가계부 버전입니다.');
  if (!Array.isArray(input.transactions)) throw fail('백업에 거래 목록이 없습니다.');
  if (Buffer.byteLength(JSON.stringify(input.book)) > MAX_BOOK_BYTES)
    throw fail('가계부 설정이 1MB를 넘습니다.', 413);
  const book = validateBook(input.book);
  const raw = list(input.transactions, MAX_RESTORE_TRANSACTIONS, '거래');
  const seen = new Set();
  const transactions = raw.map((tx, index) => {
    if (!isObject(tx) || tx.id == null) throw fail(`${index + 1}번째 거래에 id가 없습니다.`);
    let clean;
    try {
      clean = validateTransaction(tx, {
        book,
        now: typeof tx.updatedAt === 'string' ? tx.updatedAt.slice(0, 40) : undefined,
      });
    } catch (error) {
      throw fail(`${index + 1}번째 거래: ${error.ledgerMessage || '내용을 확인해 주세요.'}`);
    }
    if (seen.has(clean.id)) throw fail('백업에 같은 id의 거래가 두 번 있습니다.');
    seen.add(clean.id);
    return clean;
  });
  normalizeSeq(transactions);
  checkValuations(transactions);
  // 예전에 내보낸 백업에는 지워진 거래를 가리키는 납부 기록이 남아 있을 수 있다:
  // 납부 상태는 두고 연결만 지워서 복원한다 (지울 때와 같은 처리).
  const unlinked = unlinkPayments(book, id => !seen.has(id));
  return {book, transactions, unlinked};
}
