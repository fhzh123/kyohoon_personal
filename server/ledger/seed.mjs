// 가계부 기본 카테고리와 개발 화면용 예시 데이터. 모양은 docs/ledger/SPEC.md 2장을 따릅니다.
// demoLedger는 같은 today에 항상 같은 결과를 돌려줍니다 (Math.random·Date.now 사용 안 함).

// ---------------------------------------------------------------------------
// 기본 카테고리
// ---------------------------------------------------------------------------

const EXPENSE_GROUPS = [
  {
    id: 'cat-food',
    name: '식비',
    color: '#e8743b',
    icon: '🍚',
    children: [
      ['cat-food-dining', '외식'],
      ['cat-food-delivery', '배달'],
      ['cat-food-cafe', '카페'],
      ['cat-food-grocery', '장보기'],
    ],
  },
  {
    id: 'cat-housing',
    name: '주거·통신',
    color: '#4c7fd1',
    icon: '🏠',
    children: [
      ['cat-housing-rent', '월세·관리비'],
      ['cat-housing-phone', '통신'],
      ['cat-housing-internet', '인터넷'],
    ],
  },
  {
    id: 'cat-transport',
    name: '교통',
    color: '#2fa4a0',
    icon: '🚌',
    children: [
      ['cat-transport-transit', '대중교통'],
      ['cat-transport-taxi', '택시'],
      ['cat-transport-fuel', '주유'],
      ['cat-transport-parking', '주차'],
    ],
  },
  {
    id: 'cat-living',
    name: '생활',
    color: '#8a6fd1',
    icon: '🧺',
    children: [
      ['cat-living-goods', '생활용품'],
      ['cat-living-medical', '의료'],
      ['cat-living-beauty', '미용'],
    ],
  },
  {
    id: 'cat-shopping',
    name: '쇼핑',
    color: '#d9519d',
    icon: '🛍️',
    children: [
      ['cat-shopping-clothes', '의류'],
      ['cat-shopping-electronics', '전자기기'],
      ['cat-shopping-online', '온라인쇼핑'],
    ],
  },
  {
    id: 'cat-subscription',
    name: '구독',
    color: '#c9a227',
    icon: '🔁',
    children: [
      ['cat-subscription-ai', 'AI 서비스'],
      ['cat-subscription-ott', 'OTT'],
      ['cat-subscription-software', '소프트웨어'],
    ],
  },
  {
    id: 'cat-leisure',
    name: '여가',
    color: '#3fae6a',
    icon: '🎬',
    children: [
      ['cat-leisure-travel', '여행'],
      ['cat-leisure-culture', '문화'],
      ['cat-leisure-fitness', '운동'],
    ],
  },
  {id: 'cat-education', name: '교육', color: '#7a8c3a', icon: '📚', children: []},
  {id: 'cat-gift', name: '경조사·선물', color: '#d9594f', icon: '🎁', children: []},
  {
    id: 'cat-finance',
    name: '금융',
    color: '#5f6f86',
    icon: '🏦',
    children: [
      ['cat-finance-interest', '이자'],
      ['cat-finance-fee', '수수료'],
      ['cat-finance-insurance', '보험'],
    ],
  },
  {id: 'cat-etc', name: '기타', color: '#8b8f98', icon: '📦', children: []},
];

const INCOME_CATEGORIES = [
  ['cat-income-salary', '급여', '#2e9e6b', '💼'],
  ['cat-income-bonus', '상여', '#4aa8d8', '🎉'],
  ['cat-income-interest', '이자·배당', '#8fbf3f', '🌱'],
  ['cat-income-side', '부수입', '#e0a030', '✨'],
  ['cat-income-refund', '환급', '#7a7fd9', '↩️'],
  ['cat-income-etc', '기타수입', '#9aa0a8', '📥'],
];

export const DEFAULT_CATEGORIES = [
  ...EXPENSE_GROUPS.flatMap(group => [
    {
      id: group.id,
      name: group.name,
      parentId: null,
      kind: 'expense',
      color: group.color,
      icon: group.icon,
    },
    ...group.children.map(([id, name]) => ({
      id,
      name,
      parentId: group.id,
      kind: 'expense',
      color: group.color,
      icon: '',
    })),
  ]),
  ...INCOME_CATEGORIES.map(([id, name, color, icon]) => ({
    id,
    name,
    parentId: null,
    kind: 'income',
    color,
    icon,
  })),
];

// ---------------------------------------------------------------------------
// 날짜·난수 도우미
// ---------------------------------------------------------------------------

const pad = n => String(n).padStart(2, '0');
const fmtDate = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const monthShift = (y, m, delta) => {
  const t = y * 12 + (m - 1) + delta;
  return {y: Math.floor(t / 12), m: (t % 12) + 1};
};
// 월의 day일 (그 달에 없으면 말일)
const dayOf = ({y, m}, day) => fmtDate(y, m, Math.min(day, daysIn(y, m)));

function hashSeed(text) {
  let h = 2166136261;
  for (const ch of text) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const roundTo = (n, unit) => Math.max(unit, Math.round(n / unit) * unit);

// ---------------------------------------------------------------------------
// 개발용 예시 가계부
// ---------------------------------------------------------------------------

const SPENDING = [
  {
    cat: 'cat-food-dining',
    n: [5, 8],
    amt: [9000, 42000],
    names: ['김밥천국', '한솥도시락', '본죽', '칼국수집', '돈까스 식당', '고깃집 회식'],
  },
  {
    cat: 'cat-food-delivery',
    n: [4, 6],
    amt: [14000, 29000],
    names: ['배달의민족', '요기요', '쿠팡이츠'],
  },
  {
    cat: 'cat-food-cafe',
    n: [8, 12],
    amt: [4300, 7800],
    names: ['스타벅스', '스타벅스', '투썸플레이스', '메가커피', '컴포즈커피'],
  },
  {
    cat: 'cat-food-grocery',
    n: [4, 5],
    amt: [24000, 110000],
    names: ['이마트', '홈플러스', '마켓컬리', '동네마트'],
  },
  {
    cat: 'cat-transport-transit',
    n: [16, 22],
    amt: [1400, 2800],
    names: ['지하철', '버스'],
    card: 'B',
  },
  {cat: 'cat-transport-taxi', n: [1, 2], amt: [6500, 21000], names: ['카카오T']},
  {
    cat: 'cat-transport-fuel',
    n: [1, 1],
    amt: [55000, 82000],
    names: ['GS칼텍스', 'SK에너지'],
    card: 'B',
  },
  {
    cat: 'cat-transport-parking',
    n: [1, 3],
    amt: [2000, 9000],
    names: ['공영주차장', '건물 주차'],
    card: 'B',
  },
  {cat: 'cat-living-goods', n: [1, 2], amt: [8000, 46000], names: ['다이소', '올리브영']},
  {cat: 'cat-living-medical', n: [0, 1], amt: [9000, 38000], names: ['동네 약국', '내과의원']},
  {cat: 'cat-living-beauty', n: [1, 1], amt: [18000, 35000], names: ['미용실']},
  {cat: 'cat-shopping-clothes', n: [0, 2], amt: [19000, 89000], names: ['유니클로', '무신사']},
  {
    cat: 'cat-shopping-electronics',
    n: [0, 1],
    amt: [19000, 160000],
    names: ['하이마트', '충전기·케이블'],
  },
  {
    cat: 'cat-shopping-online',
    n: [1, 3],
    amt: [9000, 64000],
    names: ['쿠팡', '쿠팡', '네이버쇼핑'],
  },
  {
    cat: 'cat-leisure-culture',
    n: [1, 2],
    amt: [11000, 38000],
    names: ['CGV', '교보문고', '전시회'],
  },
  {cat: 'cat-education', n: [1, 1], amt: [15000, 45000], names: ['온라인 강의', '전공 서적']},
  {cat: 'cat-gift', n: [0, 1], amt: [20000, 100000], names: ['경조사비', '선물'], pay: 'cash'},
  {cat: 'cat-etc', n: [0, 1], amt: [3000, 25000], names: ['기타 지출']},
];

// 월마다 반복되는 청구서·구독. 거래와 청구서 payments를 같이 만든다.
const RECURRING = [
  {
    key: 'rent',
    name: '월세',
    kind: 'bill',
    amount: 700000,
    day: 1,
    pay: 'cash',
    cat: 'cat-housing-rent',
    autopay: false,
  },
  {
    key: 'phone',
    name: '통신비',
    kind: 'bill',
    amount: 55000,
    day: 20,
    pay: 'A',
    cat: 'cat-housing-phone',
    autopay: true,
  },
  {
    key: 'netflix',
    name: '넷플릭스',
    kind: 'subscription',
    amount: 17000,
    day: 7,
    pay: 'A',
    cat: 'cat-subscription-ott',
    autopay: true,
    url: 'https://www.netflix.com',
  },
  {
    key: 'chatgpt',
    name: 'ChatGPT',
    kind: 'subscription',
    amount: 28000,
    day: 12,
    pay: 'A',
    cat: 'cat-subscription-ai',
    autopay: true,
    url: 'https://chatgpt.com',
  },
  {
    key: 'gym',
    name: '헬스장',
    kind: 'subscription',
    amount: 60000,
    day: 3,
    pay: 'B',
    cat: 'cat-leisure-fitness',
    autopay: true,
  },
  {
    key: 'insurance',
    name: '실손보험',
    kind: 'bill',
    amount: 95000,
    day: 18,
    pay: 'cash',
    cat: 'cat-finance-insurance',
    autopay: true,
  },
];

const RULE_SOURCE = name =>
  name.includes('스타벅스') || ['배달의민족', '요기요', '쿠팡이츠', '쿠팡'].includes(name);

export function demoLedger(today) {
  if (typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    throw new Error('today는 YYYY-MM-DD 형식이어야 합니다.');
  }
  const rng = mulberry32(hashSeed(`ledger-demo:${today}`));
  const idRng = mulberry32(hashSeed(`ledger-demo-id:${today}`));
  const int = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const pick = list => list[Math.floor(rng() * list.length)];
  const chance = p => rng() < p;

  const [ty, tm] = today.split('-').map(Number);
  const months = [-5, -4, -3, -2, -1, 0].map(delta => monthShift(ty, tm, delta));
  const start = dayOf(months[0], 1);

  const uuid = () => {
    const h = Array.from({length: 32}, () => Math.floor(idRng() * 16).toString(16));
    h[12] = '4';
    h[16] = '89ab'[Math.floor(idRng() * 4)];
    const s = h.join('');
    return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
  };

  const ACCOUNT = {
    cash: 'acc-salary',
    A: 'acc-card-main',
    B: 'acc-card-sub',
  };

  const txs = [];
  // 오늘 이후 날짜는 만들지 않는다 (난수는 항상 같은 순서로 소비해 결과가 흔들리지 않게 한다).
  const add = (date, kind, amount, accountId, extra = {}) => {
    if (date > today || date < start) return null;
    const tx = {
      id: uuid(),
      date,
      kind,
      amount,
      accountId,
      toAccountId: null,
      name: '',
      merchant: '',
      categoryId: null,
      tags: [],
      memo: '',
      splits: [],
      trade: null,
      excluded: false,
      locked: false,
      source: 'manual',
      createdAt: `${date}T09:00:00.000Z`,
      updatedAt: `${date}T09:00:00.000Z`,
      ...extra,
    };
    txs.push(tx);
    return tx;
  };

  // --- 청구서와 고정 지출 ---
  const bills = RECURRING.map(r => ({
    id: `bill-${r.key}`,
    name: r.name,
    kind: r.kind,
    amount: r.amount,
    amountMin: null,
    amountMax: null,
    accountId: ACCOUNT[r.pay],
    categoryId: r.cat,
    cadence: 'monthly',
    interval: 1,
    day: r.day,
    startDate: start,
    endDate: null,
    trialEnd: null,
    installmentsTotal: null,
    autopay: r.autopay,
    url: r.url || '',
    paused: false,
    memo: '',
    payments: {},
  }));
  // 통신비는 사용량에 따라 달라지는 변동 요금으로 둔다.
  Object.assign(bills[1], {amountMin: 52000, amountMax: 61000});

  months.forEach((month, index) => {
    const isCurrent = index === months.length - 1;
    RECURRING.forEach((r, i) => {
      const date = dayOf(month, r.day);
      if (date > today) return;
      if (r.key === 'gym' && index === 2) {
        bills[i].payments[date] = {status: 'skipped', amount: 0, transactionId: null};
        return;
      }
      // 이번 달 보험료는 일부러 미납으로 남겨 연체 표시를 보여 준다.
      if (r.key === 'insurance' && isCurrent) return;
      const amount = r.key === 'phone' ? roundTo(int(52000, 61000), 10) : r.amount;
      const tx = add(date, 'expense', amount, ACCOUNT[r.pay], {
        name: r.name,
        merchant: r.name,
        categoryId: r.cat,
        source: r.autopay ? 'csv' : 'manual',
      });
      if (tx) bills[i].payments[date] = {status: 'paid', amount, transactionId: tx.id};
    });
    // 관리비·인터넷
    add(dayOf(month, 10), 'expense', roundTo(int(150000, 215000), 100), ACCOUNT.cash, {
      name: '관리비',
      merchant: '관리사무소',
      categoryId: 'cat-housing-rent',
    });
    add(dayOf(month, 20), 'expense', 33000, ACCOUNT.A, {
      name: '인터넷',
      merchant: '인터넷 회선',
      categoryId: 'cat-housing-internet',
      source: 'csv',
    });
  });

  // --- 일상 지출 ---
  months.forEach(month => {
    for (const spec of SPENDING) {
      const count = int(spec.n[0], spec.n[1]);
      for (let k = 0; k < count; k++) {
        const date = dayOf(month, int(1, 31));
        const name = pick(spec.names);
        const step = spec.amt[1] > 30000 ? 100 : 10;
        const amount = roundTo(int(spec.amt[0], spec.amt[1]), step);
        const pay = spec.pay || spec.card || (chance(0.65) ? 'A' : 'B');
        const onCard = pay !== 'cash';
        add(date, 'expense', amount, ACCOUNT[pay], {
          name,
          merchant: name,
          categoryId: spec.cat,
          tags: spec.cat === 'cat-food-dining' && chance(0.12) ? ['모임'] : [],
          source: RULE_SOURCE(name) ? 'rule' : onCard && chance(0.3) ? 'csv' : 'manual',
        });
      }
    }
  });

  // --- 한 번씩 있는 거래 ---
  const prev = months[4];
  add(dayOf(prev, 12), 'expense', 87400, ACCOUNT.A, {
    name: '이마트 장보기',
    merchant: '이마트',
    categoryId: 'cat-food-grocery',
    splits: [
      {amount: 62400, categoryId: 'cat-food-grocery', memo: ''},
      {amount: 25000, categoryId: 'cat-living-goods', memo: '세제·휴지'},
    ],
    locked: true,
    memo: '분할 예시',
  });
  add(dayOf(months[2], 9), 'expense', 186000, ACCOUNT.A, {
    name: '제주 항공권',
    merchant: '항공사',
    categoryId: 'cat-leisure-travel',
    tags: ['여행'],
  });
  add(dayOf(months[3], 9), 'income', 38000, ACCOUNT.A, {
    name: '의류 환불',
    merchant: '무신사',
    categoryId: 'cat-shopping-clothes',
    memo: '환불 (지출 카테고리의 수입)',
  });

  // --- 수입 ---
  months.forEach((month, index) => {
    add(dayOf(month, 25), 'income', 4800000, ACCOUNT.cash, {
      name: '급여',
      merchant: '회사',
      categoryId: 'cat-income-salary',
    });
    add(dayOf(month, 28), 'income', roundTo(int(14000, 22000), 10), 'acc-cma', {
      name: 'CMA 이자',
      merchant: '증권사',
      categoryId: 'cat-income-interest',
    });
    if (index === 2) {
      add(dayOf(month, 10), 'income', 2000000, ACCOUNT.cash, {
        name: '성과 상여',
        merchant: '회사',
        categoryId: 'cat-income-bonus',
      });
    }
    if (index === 1) {
      add(dayOf(month, 20), 'income', 112000, ACCOUNT.cash, {
        name: '건강보험료 환급',
        merchant: '건강보험공단',
        categoryId: 'cat-income-refund',
      });
    }
    if (index === 4) {
      add(dayOf(month, 15), 'income', 150000, ACCOUNT.cash, {
        name: '번역 외주',
        merchant: '',
        categoryId: 'cat-income-side',
      });
    }
  });

  // --- 대출 상환 (이자는 지출, 원금은 이체) ---
  let loanBalance = 190000000;
  months.forEach(month => {
    const date = dayOf(month, 5);
    const interest = roundTo((loanBalance * 0.032) / 12, 10);
    const principal = roundTo(864950 - interest, 10);
    const paid = add(date, 'transfer', principal, ACCOUNT.cash, {
      toAccountId: 'acc-mortgage',
      name: '주택담보대출 원금 상환',
    });
    add(date, 'expense', interest, ACCOUNT.cash, {
      name: '주택담보대출 이자',
      merchant: '은행',
      categoryId: 'cat-finance-interest',
    });
    if (paid) loanBalance -= principal;
  });

  // --- 적금·투자 이체 ---
  months.forEach(month => {
    add(dayOf(month, 26), 'transfer', 400000, ACCOUNT.cash, {
      toAccountId: 'acc-emergency',
      name: '비상금 적립',
    });
    add(dayOf(month, 26), 'transfer', 200000, ACCOUNT.cash, {
      toAccountId: 'acc-cma',
      name: 'CMA 이체',
    });
    add(dayOf(month, 27), 'transfer', 400000, ACCOUNT.cash, {
      toAccountId: 'acc-broker',
      name: '증권 계좌 입금',
    });
  });

  // --- 증권 매매 ---
  const held = {VOO: 0, QQQ: 0, '005930': 0};
  const trade = (date, symbol, label, side, quantity, price) => {
    const gross = quantity * price;
    const fee = side === 'dividend' ? 0 : roundTo(gross * 0.0025, 10);
    const amount = side === 'buy' ? gross + fee : side === 'sell' ? gross - fee : gross;
    const tx = add(date, 'trade', amount, 'acc-broker', {
      name: `${label} ${side === 'buy' ? '매수' : side === 'sell' ? '매도' : '배당'}`,
      merchant: '',
      trade: {symbol, side, quantity, price, fee},
    });
    if (tx && side === 'buy') held[symbol] += quantity;
    if (tx && side === 'sell') held[symbol] -= quantity;
    return tx;
  };
  months.forEach((month, index) => {
    const date = dayOf(month, 28);
    const drift = 1 + index * 0.012;
    trade(date, '005930', '삼성전자', 'buy', 5, roundTo(69000 * drift + int(-800, 800), 100));
    if (index % 2 === 0)
      trade(date, 'VOO', 'VOO', 'buy', 1, roundTo(640000 * drift + int(-6000, 6000), 100));
    if (index === 1 || index === 4)
      trade(date, 'QQQ', 'QQQ', 'buy', 1, roundTo(690000 * drift + int(-7000, 7000), 100));
    if (index === 4)
      trade(
        dayOf(month, 14),
        '005930',
        '삼성전자',
        'sell',
        5,
        roundTo(73500 + int(-500, 500), 100),
      );
    if (index === 3 && held.VOO > 0)
      trade(dayOf(month, 20), 'VOO', 'VOO', 'dividend', held.VOO, 2400);
  });

  // --- 자산 평가 ---
  add(dayOf(months[3], 1), 'valuation', 17400000, 'acc-car', {name: '중고 시세 반영'});

  // --- 카드대금 납부 (이체라서 소비가 두 번 잡히지 않는다) ---
  const CARDS = [
    {id: ACCOUNT.A, label: '메인 카드', statementDay: 31, dueDay: 14},
    {id: ACCOUNT.B, label: '서브 카드', statementDay: 15, dueDay: 5},
  ];
  for (const card of CARDS) {
    months.forEach((month, index) => {
      const dueDate = dayOf(month, card.dueDay);
      const closed = dayOf(monthShift(ty, tm, index - 6), card.statementDay);
      const prevClosed = dayOf(monthShift(ty, tm, index - 7), card.statementDay);
      const total = txs
        .filter(t => t.accountId === card.id && t.date > prevClosed && t.date <= closed)
        .reduce(
          (sum, t) => sum + (t.kind === 'expense' ? t.amount : t.kind === 'income' ? -t.amount : 0),
          0,
        );
      if (total > 0) {
        add(dueDate, 'transfer', total, ACCOUNT.cash, {
          toAccountId: card.id,
          name: `${card.label} 대금 납부`,
        });
      }
    });
  }

  txs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // --- book ---
  const account = (id, name, kind, extra = {}) => ({
    id,
    name,
    kind,
    institution: '',
    currency: 'KRW',
    openingBalance: 0,
    openingDate: start,
    archived: false,
    excludeFromReports: false,
    order: 0,
    creditLimit: null,
    statementDay: null,
    dueDay: null,
    loan: null,
    ...extra,
  });
  const accounts = [
    account('acc-salary', '월급통장', 'cash', {institution: '시중은행', openingBalance: 4000000}),
    account('acc-emergency', '비상금 통장', 'cash', {
      institution: '인터넷은행',
      openingBalance: 8000000,
    }),
    account('acc-cma', 'CMA', 'cash', {institution: '증권사', openingBalance: 5000000}),
    account('acc-card-main', '메인 신용카드', 'credit_card', {
      institution: '카드사 A',
      creditLimit: 5000000,
      statementDay: 31,
      dueDay: 14,
    }),
    account('acc-card-sub', '서브 신용카드', 'credit_card', {
      institution: '카드사 B',
      creditLimit: 3000000,
      statementDay: 15,
      dueDay: 5,
    }),
    account('acc-broker', '증권 계좌', 'investment', {
      institution: '증권사',
      openingBalance: 4000000,
    }),
    account('acc-jeonse', '전세보증금', 'other_asset', {openingBalance: 150000000}),
    account('acc-car', '자동차', 'vehicle', {openingBalance: 18000000}),
    account('acc-mortgage', '주택담보대출', 'loan', {
      institution: '시중은행',
      openingBalance: 190000000,
      loan: {
        principal: 200000000,
        rate: 3.2,
        termMonths: 360,
        startDate: dayOf(monthShift(months[0].y, months[0].m, -24), 5),
        paymentDay: 5,
        method: 'annuity',
      },
    }),
  ].map((a, order) => ({...a, order}));

  const budgetLines = {
    'cat-food': 650000,
    'cat-housing': 1100000,
    'cat-transport': 180000,
    'cat-living': 130000,
    'cat-shopping': 200000,
    'cat-subscription': 110000,
    'cat-leisure': 200000,
    'cat-education': 50000,
    'cat-gift': 60000,
    'cat-finance': 650000,
  };
  const budgetTotal = Object.values(budgetLines).reduce((a, b) => a + b, 0);
  const budgets = {};
  for (const month of months.slice(-2)) {
    budgets[`${month.y}-${pad(month.m)}`] = {
      expectedIncome: 4800000,
      total: budgetTotal,
      lines: {...budgetLines},
      rollover: {'cat-food': true},
    };
  }

  const tripDate = dayOf(monthShift(ty, tm, 4), 15);
  const goals = [
    {
      id: 'goal-japan',
      name: '일본 여행',
      kind: 'one_time',
      target: 3000000,
      targetDate: tripDate,
      allocations: [{accountId: 'acc-cma', amount: 1500000}],
      status: 'active',
      createdAt: `${start}T09:00:00.000Z`,
    },
    {
      id: 'goal-emergency',
      name: '비상금',
      kind: 'maintain',
      target: 15000000,
      targetDate: null,
      allocations: [{accountId: 'acc-emergency', amount: null}],
      status: 'active',
      createdAt: `${start}T09:00:00.000Z`,
    },
    {
      id: 'goal-car',
      name: '자동차',
      kind: 'one_time',
      target: 30000000,
      targetDate: dayOf(monthShift(ty, tm, 24), 1),
      allocations: [{accountId: 'acc-cma', amount: 2000000}],
      status: 'active',
      createdAt: `${start}T09:00:00.000Z`,
    },
  ];

  const rules = [
    {
      id: 'rule-cafe',
      name: '스타벅스 → 카페',
      enabled: true,
      order: 0,
      match: 'all',
      conditions: [{field: 'name', op: 'contains', value: '스타벅스'}],
      actions: [{type: 'category', value: 'cat-food-cafe'}],
      stop: false,
    },
    {
      id: 'rule-delivery',
      name: '배달 앱 → 배달',
      enabled: true,
      order: 1,
      match: 'any',
      conditions: [
        {field: 'name', op: 'contains', value: '배달의민족'},
        {field: 'name', op: 'contains', value: '요기요'},
        {field: 'name', op: 'contains', value: '쿠팡이츠'},
      ],
      actions: [{type: 'category', value: 'cat-food-delivery'}],
      stop: true,
    },
    {
      id: 'rule-online',
      name: '쿠팡 → 온라인쇼핑',
      enabled: true,
      order: 2,
      match: 'all',
      conditions: [{field: 'name', op: 'equals', value: '쿠팡'}],
      actions: [{type: 'category', value: 'cat-shopping-online'}],
      stop: false,
    },
  ];

  const book = {
    version: 1,
    accounts,
    categories: DEFAULT_CATEGORIES.map(c => ({...c})),
    budgets,
    bills,
    goals,
    prices: {
      VOO: {price: 668000, currency: 'KRW', updatedAt: today},
      QQQ: {price: 712000, currency: 'KRW', updatedAt: today},
      '005930': {price: 73800, currency: 'KRW', updatedAt: today},
    },
    rules,
    settings: {payday: 25, monthStartDay: 1, classifier: {minSamples: 20, threshold: 0.7}},
    dismissedInsights: [],
  };

  return {book, transactions: txs};
}
