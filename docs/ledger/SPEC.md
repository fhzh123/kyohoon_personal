# 가계부 (Personal › Ledger) 스펙

Manager가 관리하는 공통 계약서입니다. 모든 담당자는 이 문서를 기준으로 작업하고, 바꿔야 할 점이 생기면 직접 고치지 말고 Manager에게 알려 주세요.

- 참고 자료: `/Users/selectstar/Code/.worktrees/_ledger-ref/Sure_전체_기능_정리.md` (Sure 기능 정리, 끝부분 "만약 kyohoon.app에 가계부를 만든다면"이 이번 작업의 출발점), 이미지는 같은 폴더 `sure-images/`.
- Sure 소스코드는 AGPL-3.0이므로 **코드를 복사하지 않습니다.** 기능과 데이터 구조만 참고합니다.
- 통합 브랜치: `Manager` (worktree `kyohoon_personal-Manager`). 각자 자기 브랜치에서 커밋하면 Manager가 병합합니다. 다른 사람의 최신 작업이 필요하면 `git merge Manager`.

## 1. 위치와 권한

| 항목 | 값 |
| --- | --- |
| 페이지 | `/personal/ledger` (서버 렌더 셸 + 브라우저 스크립트) |
| 권한 | 주인만 (`canManageHomeSettings(access)`), Today·Calendar와 같음. 비로그인 → `/login?next=%2Fpersonal%2Fledger`, 다른 역할 → `denied(...)` |
| Personal 허브 | `views/pages.mjs`의 `personalPage` 카드 목록에 "가계부" 카드 추가. 주인이 아니면 meta에 `Owner 전용` |
| API 접두사 | `/api/ledger` (모든 API 주인 전용, 아니면 403) |
| 저장소 | Supabase (`supabase/ledger.sql`). Supabase가 설정되지 않은 개발 환경에서는 `private/ledger/state.json` (Today·Travel과 같은 방식) |
| 통화 | 기본 KRW. 금액은 **원 단위 정수** (소수 없음). 외화는 `currency` 필드만 두고 1차에서는 KRW만 계산 |
| 시간대 | `Asia/Seoul`. 날짜는 `YYYY-MM-DD` 문자열 |

## 2. 데이터 모델

저장은 두 덩어리입니다.

1. **book** (한 행, jsonb, `revision` uuid로 낙관적 잠금): 계좌, 카테고리, 예산, 청구서, 목표, 시세, 규칙, 설정 등 개수가 적은 것.
2. **transactions** (테이블, 행 단위): 거래. 수천 건까지 늘어날 수 있음.

### 2-1. book

```js
{
  version: 1,
  accounts: [{
    id, name, kind,            // kind: 'cash'|'investment'|'crypto'|'property'|'vehicle'|'other_asset'
                               //       |'credit_card'|'loan'|'other_liability'
    institution: '',           // 은행/카드사 이름 (자유 입력)
    currency: 'KRW',
    openingBalance: 0,         // openingDate 기준 잔액. 부채 계좌는 갚아야 할 금액을 양수로
    openingDate: 'YYYY-MM-DD',
    archived: false,
    excludeFromReports: false,
    order: 0,
    creditLimit: null,         // credit_card
    statementDay: null,        // credit_card: 명세서 마감일 (1~31)
    dueDay: null,              // credit_card: 결제일
    loan: null                 // loan: {principal, rate(연 %), termMonths, startDate, paymentDay, method:'annuity'|'equal_principal'|'bullet'}
  }],
  categories: [{id, name, parentId: null, kind: 'expense'|'income', color: '#rrggbb', icon: ''}],
  budgets: {
    'YYYY-MM': {expectedIncome: 0, total: 0, lines: {categoryId: amount}, rollover: {categoryId: true}}
  },
  bills: [{
    id, name, kind: 'bill'|'subscription'|'installment',
    amount, amountMin: null, amountMax: null,   // 변동 요금이면 범위
    accountId, categoryId,
    cadence: 'monthly'|'yearly'|'weekly'|'every_n_days', interval: 1, day: 1,  // monthly: 일, yearly: startDate의 월/일, weekly: 0(일)~6
    startDate, endDate: null, trialEnd: null,
    installmentsTotal: null,   // installment: 전체 회차
    autopay: false, url: '', paused: false, memo: '',
    payments: {'YYYY-MM-DD': {status: 'paid'|'skipped'|'partial', amount, transactionId: null}}
  }],
  goals: [{
    id, name, kind: 'one_time'|'maintain', target, targetDate: null,
    allocations: [{accountId, amount: null}],  // amount null = 계좌 잔액 전체 배정 (earmarking)
    status: 'active'|'paused'|'done'|'archived', createdAt
  }],
  prices: {SYMBOL: {price, currency: 'KRW', updatedAt}},   // 투자 종목 시세 (수동 입력)
  rules: [{
    id, name, enabled: true, order: 0, match: 'all'|'any',
    conditions: [{field: 'name'|'merchant'|'memo'|'amount'|'accountId'|'kind', op: 'contains'|'equals'|'starts'|'ends'|'regex'|'gt'|'lt'|'empty', value}],
    actions: [{type: 'category'|'merchant'|'tag'|'exclude', value}],
    stop: false
  }],
  settings: {payday: 25, monthStartDay: 1, classifier: {minSamples: 20, threshold: 0.7}},
  dismissedInsights: ['insightKey']
}
```

### 2-2. transaction

```js
{
  id: uuid, date: 'YYYY-MM-DD',
  kind: 'expense'|'income'|'transfer'|'trade'|'valuation',
  amount,                     // 항상 양수 정수(원). 방향은 kind로 정함. valuation은 그 날짜의 평가액(새 잔액)
  accountId,                  // expense/income/trade/valuation: 대상 계좌, transfer: 보내는 계좌
  toAccountId: null,          // transfer: 받는 계좌 (카드대금 납부 = cash → credit_card, 대출 상환 = cash → loan)
  name: '',                   // 거래명
  merchant: '', categoryId: null, tags: [], memo: '',
  splits: [],                 // [{amount, categoryId, memo}] 합이 amount와 같아야 함. 비어 있으면 분할 없음
  trade: null,                // trade: {symbol, side: 'buy'|'sell'|'dividend', quantity, price, fee}
  excluded: false,            // 리포트 제외
  locked: false,              // 사용자가 직접 고친 값 → 규칙/자동 분류가 덮어쓰지 않음
  source: 'manual'|'csv'|'rule',
  createdAt, updatedAt
}
```

계산 규칙 (Sure에서 가져온 핵심):

- **이체는 소비가 아니다.** transfer는 수입·지출·저축률·예산에서 빠지고 순자산 변화도 0. 신용카드 대금 납부도 transfer라서 소비가 두 번 잡히지 않음.
- 신용카드에서 쓴 expense는 카드 부채를 늘림. 대출·카드 계좌로 들어오는 transfer는 부채를 줄임.
- 자산 계좌 잔액 = openingBalance + income − expense ± transfer. valuation 거래가 있으면 그 날짜부터 그 값으로 다시 시작.
- 순자산 = 자산 계좌 합 − 부채 계좌 합 (archived 계좌도 포함, excludeFromReports 계좌는 리포트에서만 제외).
- 환불은 expense가 아니라 같은 카테고리의 income으로 넣되 리포트에서 "순지출"을 계산할 때 해당 카테고리 지출에서 뺌 (expense 카테고리가 지정된 income = 환불).

## 3. 공용 계산 모듈 `public/ledger/ledger-core.js`

브라우저(`<script type="module">`)와 Node 테스트, 서버(AI 요약)가 모두 import하는 **순수 ES 모듈**. DOM, fetch, Date.now() 직접 호출 금지 (오늘 날짜는 인자로 받음). 아래 이름과 반환 모양은 계약이므로 바꾸려면 Manager에게 먼저 알립니다.

| 함수 | 반환 |
| --- | --- |
| `accountBalances(book, txs, asOf)` | `{[accountId]: number}` (부채는 양수 = 갚을 돈) |
| `netWorth(book, txs, asOf)` | `{assets, liabilities, netWorth, byKind: {kind: number}}` |
| `netWorthSeries(book, txs, from, to, step='month')` | `[{date, assets, liabilities, netWorth}]` |
| `cashflow(book, txs, from, to)` | `{income, expense, net, savingsRate, byCategory: [{categoryId, amount}]}` (이체·제외 거래 빠짐, 분할 반영, 환불 차감) |
| `dailyCumulativeSpend(book, txs, month)` | `{current: [{day, amount}], previous: [{day, amount}]}` |
| `budgetStatus(book, txs, month, today)` | `{month, expectedIncome, total, spent, remaining, dailyAllowance, lines: [{categoryId, budget, carried, spent, remaining, pct, status: 'ok'|'warn'|'over'}]}` (rollover 반영, 하위 카테고리 지출은 상위 예산에 합산) |
| `copyBudget(book, fromMonth, toMonth)` | 새 budget 객체 |
| `billOccurrences(bill, from, to)` | `[{date, amount, status: 'paid'|'skipped'|'partial'|'due'|'overdue', payment}]` (today 대비 overdue는 `billSchedule`에서) |
| `billSchedule(book, from, to, today)` | `{items: [{billId, name, date, amount, status, autopay}], total, unpaid, overdue}` |
| `billYearlyCost(bill)` | number |
| `paycheckPlan(book, txs, today)` | `{nextPayday, cash, billsUntilPayday, reserve, available}` |
| `goalProgress(goal, book, txs, today)` | `{saved, target, pct, monthlyNeeded, pace90d, eta, status: 'on_track'|'behind'|'achieved'|'no_deadline'|'paused'}` |
| `loanSchedule(account, today)` | `{rows: [{n, date, payment, principal, interest, balance}], payoffDate, totalInterest}` |
| `holdings(book, txs)` | `[{accountId, symbol, quantity, avgCost, costBasis, price, value, pnl, roi, weight}]` (FIFO 원가) + 합계 |
| `sankey(book, txs, from, to)` | `{nodes: [{id, label}], links: [{source, target, value}]}` (수입 → 지출 카테고리 + 저축/잔여) |
| `spendingVsNormal(book, txs, today, months=12)` | `[{categoryId, current, normal, changePct}]` (진행 중인 달은 과거 달의 같은 날짜까지와 비교) |
| `applyRules(rules, tx)` | 고친 tx (locked면 그대로) + `{matched: [ruleId]}` |
| `trainClassifier(txs)` / `classify(model, tx)` | Naive Bayes, `{categoryId, confidence}` 또는 null. 2개 이상 카테고리, 20건 이상일 때만 |
| `detectRecurring(txs, today)` | 반복 지출/수입 후보 `[{name, merchant, amount, cadence, nextDate, count}]` |
| `findDuplicates(txs)` | `[[txId, txId]]` 같은 날짜·금액·계좌·비슷한 이름 |
| `insights(book, txs, today)` | `[{key, type, severity: 'info'|'warn'|'alert', title, body, link}]` 템플릿 문장, LLM 사용 안 함. 유형: spending_anomaly, cash_flow_warning, net_worth_milestone, subscription_audit, savings_rate_change, idle_cash, budget_at_risk, budget_on_track, goal_depleted, bill_coverage, fixed_commitments |
| `parseCsv(text)` / `mapCsv(rows, mapping, defaults)` | CSV → 거래 후보. 한국 은행·카드 내보내기 형식(쉼표 금액 `12,300`, `-` 출금, `2026.12.08` 날짜) 처리 |
| `formatWon(n)` | `₩1,234,000` |

## 4. API (`server/ledger/routes.mjs`)

모두 JSON, 주인 전용. 실패하면 `{error: '한국어 메시지'}`와 상태 코드.

| 메서드 · 경로 | 요청 | 응답 |
| --- | --- | --- |
| `GET /api/ledger` | `?from=YYYY-MM-DD` (선택) | `{ready, book, revision, transactions}` (ready=false: 테이블 없음, 화면은 안내 문구) |
| `PUT /api/ledger/book` | `{book, revision}` | `{revision}` / 409 `{error, revision}` |
| `POST /api/ledger/transactions` | `{items: [tx]}` (id 없으면 서버가 만듦, 최대 2000) | `{items}` |
| `PATCH /api/ledger/transactions/:id` | 고칠 필드 | `{item}` |
| `DELETE /api/ledger/transactions/:id` | – | `{ok: true}` |
| `POST /api/ledger/transactions/bulk` | `{ids, patch}` 또는 `{ids, delete: true}` | `{count}` |
| `GET /api/ledger/export.csv` | – | CSV (UTF-8 BOM) |
| `GET /api/ledger/backup.json` | – | `{book, transactions}` |
| `POST /api/ledger/restore` | `{book, transactions}` | `{revision}` |
| `POST /api/ledger/assistant` | `{question, history: [{role, text}]}` | `{answer}` 사이트 LLM 설정(`server/paper/providers.mjs`)으로 호출. 원본 거래 전체가 아니라 `ledger-core` 요약(이번 달 현금흐름, 카테고리 상위, 예산, 청구서, 목표, 인사이트)을 컨텍스트로 보냄 |
| `POST /api/ledger/report` | `{month}` | `{markdown}` 월간 소비 리포트 (assistant와 같은 LLM) |

검증: 금액 0~1e13 정수, 문자열 길이 제한, id는 uuid, 날짜 형식, kind 목록, splits 합 일치, transfer는 toAccountId 필수이며 accountId와 달라야 함.

## 5. 화면 (`views/ledger.mjs`, `public/ledger/ledger.js`, `public/ledger/ledger.css`)

사이트 공통 헤더·라이트/다크 모드·배경 위에서 읽혀야 함 (`PRODUCT.md` 원칙). 데스크톱 우선, 모바일 완전 지원. 한국어 UI. 차트는 외부 라이브러리 없이 SVG로 직접 그림. 브라우저 스크립트는 `KH.esc`, `KH.fetchJson` 사용.

| 탭 | 내용 |
| --- | --- |
| Overview | 순자산·총자산·총부채 카드, 순자산 추이(기간 1M/3M/1Y/5Y/전체), 이번 달 수입·지출·저축률 링, 일별 누적 소비 vs 지난달, 카테고리 상위, 계좌별 잔액, 인사이트 카드(숨기기 가능), 이번 주 납부 예정 |
| 거래 | 빠른 입력(금액 칸 사칙연산, 최근 거래명 추천), 목록(날짜별 묶음), 검색·복합 필터(기간·금액·유형·계좌·카테고리·태그·미분류), 일괄 수정/삭제, 분할, 이체, 규칙 자동 적용, 자동 분류 제안, 중복 후보, CSV 가져오기(미리보기 후 저장) |
| 자산 | 계좌 유형별 그룹(접기), 계좌 추가/수정/보관, 잔액 조정(valuation), 계좌별 거래, 신용카드 사용률·결제 예정, 대출 상환 일정표와 잔액 추이 |
| 예산 | 월 선택, 예상 수입·총예산, 카테고리별 진행 막대(초과 강조), 이월, 일일 권장 소비액, 지난달 복사, 카테고리 관리(대분류/하위, 색상, 병합) |
| 청구서·구독 | 이번 달 총액·미납·연체, 납부 달력, 목록(납부 완료/건너뛰기/되돌리기), 구독 연간 환산, 반복 거래 자동 탐지에서 등록, 급여일까지 여유 자금(Paycheck Planner) |
| 목표 | 목표 카드(진행률, 월 필요 저축액, 최근 90일 속도, 상태), 계좌 배정(earmarking), 일시정지/완료/보관 |
| 투자 | 보유 종목(수량·평단·평가액·손익·수익률·비중), 매매 기록 입력, 시세 수동 갱신, 비중 도넛 |
| 리포트 | 기간 선택, 수입·지출·순수입·저축률, Sankey, 카테고리 추세, 평소 대비 소비(Spending vs Normal), 가장 큰 지출, 인쇄, CSV 내보내기 |
| AI | 재무 질의 채팅, 월간 소비 리포트 생성(마크다운), 예시 질문 칩 |
| 설정 | 자동 분류 규칙(조건/동작 편집, 미리보기, 기존 거래에 적용), 분류 모델 상태, 급여일, 백업/복원, CSV 내보내기 |

## 6. 사이트 연결 (2차)

- Calendar: 청구서·카드 결제일을 Calendar의 Personal 일정 소스로 보여주기.
- 여행의 흔적: 거래 태그 `trip:<region_id>`로 여행 지출 합계를 여행 기록 옆에 표시 (주인에게만).
- Today: 오늘 납부할 청구서 한 줄.

## 7. 담당

| 담당 | 브랜치 / worktree | 맡은 파일 |
| --- | --- | --- |
| Engineer (백엔드·계산) | `Engineer` / `kyohoon_personal-Engineer` | `public/ledger/ledger-core.js`, `server/ledger/*`, `supabase/ledger.sql`, `server/app.mjs` 한 줄, `server/page-routes.mjs` 라우트, `tests/ledger-core.test.mjs`, `tests/ledger-routes.test.mjs` |
| Engineer (프론트) | `Engineer_FE` / `kyohoon_personal-Engineer_FE` | `views/ledger.mjs`, `public/ledger/ledger.js` (필요하면 `public/ledger/*.js`로 나눔), `public/ledger/ledger.css`, `views/pages.mjs`의 허브 카드 |
| Junior_Engineer | `Junior_Engineer` | `server/ledger/seed.mjs` (기본 카테고리 + 개발용 예시 데이터), README·PRODUCT 문서 갱신, 이후 잔일 |
| Designer | `Designer` | `public/mascot/ledger*.webp` 등 이미지 |
| QA_Engineer | `QA_Engineer` | `tests/ledger-qa.test.mjs` (스펙 기반 독립 테스트), 실제 화면 점검 보고 |
| Code_Reviewer | `Code_Reviewer` | 코드 수정 없음. 스펙 리뷰와 병합 전 리뷰 보고 |

공통: `npm run format`, `npm test` 통과 후 커밋. 다른 담당의 파일은 고치지 말고 Manager에게 요청. 커밋 메시지는 한국어, 기존 스타일 따름.

## 8. 결정 사항 (Code_Reviewer 스펙 리뷰 반영, 2026-12-08)

위 본문과 충돌하면 이 장이 우선합니다. 범위는 줄이지 않습니다 (사용자 요청: 추천 기능 전반). 대신 정확성·보안 항목은 모두 반영합니다.

1. **라우팅 허용 목록.** `server/policy.mjs`의 `safeLoginDestination` 허용 목록에 `/personal/ledger` 추가. `server/app.mjs`의 `allowsPatchAndDelete`에 `/api/ledger/transactions/` 경로 추가. (백엔드 담당)
2. **권한.** 페이지·모든 API는 저장소에 닿기 전에 확인. API는 비로그인 401, 로그인한 비주인 403 (Today와 같음). Personal 허브의 가계부 카드는 **주인에게만** 보임 (다른 사람에게는 카드 자체를 숨김). RLS는 `is_site_owner()`, `anon`에는 아무 권한도 주지 않음.
3. **부호표.** 잔액은 자산 계좌 = 가진 돈, 부채 계좌 = 갚을 돈(양수).

   | 거래 | 자산 계좌 | 부채 계좌 |
   | --- | --- | --- |
   | expense (accountId) | − amount | + amount (카드 사용) |
   | income (accountId) | + amount | − amount (카드 환불·캐시백) |
   | transfer 보냄 (accountId) | − amount | + amount (현금서비스 등) |
   | transfer 받음 (toAccountId) | + amount | − amount (카드대금·대출 원금 상환) |
   | valuation | 그날 **일말** 잔액으로 덮어씀 | 같음 |

   - 부채 잔액이 음수(초과납부)여도 자르지 않음.
   - `openingBalance`는 `openingDate` **일초** 잔액. valuation은 계좌·날짜당 최대 1건이며, 같은 날 다른 거래는 valuation에 이미 포함된 것으로 봄. 0원 valuation 허용.
   - 대출 납입은 화면에서 "원금 이체(transfer → loan) + 이자 지출(expense, 금융·이자 카테고리)" 두 건으로 한 번에 만듦.
   - 환불 = expense 카테고리가 붙은 income. 수입 합계에서 빼고, 그 카테고리 지출에서 차감 (음수가 되면 0이 아니라 음수 그대로).
4. **조회 범위.** `GET /api/ledger`는 `?from` 없이 **전체 거래**를 반환 (서버가 Supabase를 1,000건씩 끝까지 페이지 조회). 잔액은 항상 전체 거래로 계산. 2만 건을 넘으면 커서 방식으로 바꾸는 것은 후속 과제. 백업·내보내기도 끝까지 조회.
5. **복원.** 백업에 `format: 'kyohoon-ledger', formatVersion: 1`. 복원은 스키마·중복 id·참조·크기를 먼저 검증하고, 화면은 바뀔 건수를 보여 준 뒤 확정. 확정 요청은 `revision`을 받고 불일치면 409. book의 `revision`은 **거래가 바뀔 때도 갱신**함 (원장 전체 리비전). DB는 한 트랜잭션의 함수(`ledger_restore`, security definer, `is_site_owner()` 확인)로 교체, 로컬은 쓰기 큐 안에서 임시 파일 → rename.
6. **AI 데이터 범위.** LLM에는 서버가 만든 **집계만** 보냄: 기간별 합계, 카테고리별 합계(카테고리 이름만), 예산 진행, 청구서 개수·합계, 목표 진행률. 거래명·메모·가맹점·계좌명·청구서/목표 이름은 보내지 않음. 대화 이력은 최근 10개, 한 건 2,000자로 자름. 화면은 호출 전 "어느 제공사로 집계만 전송" 안내를 표시하고, 응답은 사이트의 정화된 마크다운 렌더러로 표시. Paper 라우트의 사용자별 LLM 설정 조회·키 복호화는 서버 공용 모듈(예: `server/llm-settings.mjs`)로 꺼내서 Paper와 Ledger가 함께 씀. Paper 동작은 바뀌면 안 됨 (기존 paper 테스트 통과).
7. **한국 카드.** 1차는 `statementDay`·`dueDay`로 결제 예정 금액을 **추정**만 함. 할부·카드사별 이용기간은 후속.
8. **book 크기.** 서버에서 book JSON 1MB 상한. 사용 중인 계좌·카테고리는 삭제하지 않고 보관(archived) 또는 병합(거래를 옮긴 뒤 삭제, 한 요청에서 처리).
9. **숫자·CSV.** 거래 1건 금액 상한 1e12원(1조), 합계는 Number로 충분. KRW만 입력. 실제 존재하는 날짜만 허용. CSV 내보내기는 `=`,`+`,`-`,`@`, 탭, CR로 시작하는 자유 입력 셀 앞에 `'`를 붙이고 RFC 4180 인용. 가져오기는 2MB·5,000행 상한, 클라이언트가 uuid를 만들어 보내고 서버는 같은 id면 건너뜀 (재시도 중복 방지).
10. **로컬 저장.** `private/ledger/state.json`은 Today와 같이 `access.mode === 'local'`일 때만. 운영에서 설정·연결 오류는 오류 응답(5xx), `ready:false`는 테이블이 없을 때만.
11. **문서·응답.** README 설치 순서에 `ledger.sql`(calendar.sql 다음) 추가. CSV는 `text/csv; charset=utf-8`, `ledger-YYYY-MM-DD.csv`, 백업은 `application/json`, `ledger-backup-YYYY-MM-DD.json`. 모두 `private, no-store`.
12. **trade 금액 규칙** (Junior 시드에서 확정). `amount` = 매수: 수량×가격+수수료 (투자 계좌 현금 −), 매도: 수량×가격−수수료 (현금 +), 배당: 수량×1주당 배당금 (현금 +, `trade.quantity`는 보유 수량, `trade.price`는 1주당 배당금). 투자 계좌 잔액 = 현금 + 보유 종목 평가액 (평가액은 `prices` 기준, 없으면 평균 단가).
13. **카테고리 아이콘.** 대분류는 이모지 한 글자, 하위 분류는 `''` (상위 아이콘을 물려받아 표시).
14. **ledger-core 반환 모양 확정** (백엔드 b3de61b 기준, 3장 표보다 우선).
    - `holdings(book, txs)` → `{items: [{..., realized, dividends}], total: {costBasis, value, pnl, roi, realized, dividends}}`.
    - `applyRules(rules, tx)` → `{tx, matched}` (tx는 새 객체, locked면 원본).
    - `mapCsv(rows, mapping, defaults)` → `{items, errors: [{row, message}]}`. mapping: `{header=true, date, amount | withdrawal+deposit, name, merchant, memo, category, sign: 'negative_expense'(은행, 기본)|'positive_expense'(카드)}`; 열은 번호나 머리글 이름.
    - 비율(savingsRate, pct, roi, weight, changePct)은 **퍼센트(0~100, 소수 1자리)**. `classify`의 confidence만 0~1.
    - 추가 필드: `cashflow.incomeByCategory`, `paycheckPlan.cardsDue`, `loanSchedule.rows[].paid`·`currentBalance`, `billSchedule.items[]`의 `kind·accountId·categoryId`, `detectRecurring[]`의 `kind·accountId·categoryId·lastDate`.
    - 선택 인자: `netWorth(..., {reportsOnly})`, `netWorthSeries(..., step, {reportsOnly})`, `trainClassifier(txs, {minSamples})`.
    - 추가 export: `parseAmount, parseDate, isDate, isMonth, addDays, addMonths, daysBetween, daysInMonth, dateInMonth, monthOf, isLiability, ASSET_KINDS, LIABILITY_KINDS, TX_KINDS`.
    - 지난 `due` 회차는 overdue, 단 autopay면 paid로 봄. paused 청구서는 납부 기록이 있는 회차만. 예산 80% 이상 warn. insights의 `link`는 탭 해시(`#overview` 등).
    - 과거 날짜의 투자 평가도 현재 `prices` 사용 (시세 이력 없음).
15. **예산 이월은 남은 금액(양수)만 넘김.** 초과분(음수)은 다음 달에서 빼지 않음 (Sure와 같음).
16. **API 응답 모양 확정** (백엔드 b7958b8 기준, 4장 표보다 우선).
    - 거래를 바꾸는 응답은 모두 원장 `revision`을 함께 줌: `POST transactions` → `{items, skipped, revision}`, `PATCH` → `{item, revision}`, `DELETE` → `{ok, revision}`, `bulk` → `{count, revision}`. 프론트는 항상 최신 revision을 들고 있다가 `PUT book`에 씀.
    - `GET /api/ledger` → `{ready, book, revision, transactions, today, llm: {provider, model, configured}}`. `ready:false`면 `book:null`.
    - `PUT /api/ledger/book` → 요청 `{book, revision, merge?: {accounts: {from: to}, categories: {from: to}}}`, 응답 `{revision, moved}`. 거래가 걸린 계좌·카테고리를 merge 없이 지우면 409.
    - `POST /api/ledger/restore` → 요청 `{format, formatVersion, book, transactions, revision, dryRun?}`. `dryRun:true` → `{preview: {accounts, categories, transactions, currentAccounts, currentTransactions}, revision}`. 확정은 revision 필수.
    - bulk patch 허용 필드: `categoryId, tags, excluded, locked, merchant, memo`.
    - assistant/report 응답에 `provider, model`. LLM 미설정 400, 동시 요청 429.
    - 로컬 모드에서 저장 파일이 없으면 `demoLedger(today)`로 시작.
17. **AI 집계 범위 보완** (6번 보완). 이름 없는 합계인 총자산·총부채·순자산, 목표별 진행률·월 필요 저축액(목표 이름 대신 "목표 1"), 인사이트 유형·심각도까지는 보냄. 호출 전 안내에는 "질문과 최근 대화도 함께 전송"을 명시.
18. **백엔드 리뷰 반영분** (31d3d2e). 거래에 `seq`(정수, 같은 날 순서, 서버가 채움) 추가. 서버가 `trade.amount`를 12번 산식으로 다시 계산. `ledger-core`에 `cardStatement(book, txs, account, today)` → `{dueDate, closeDate, amount}` 추가. `parseCsv`는 2MB·5,000행을 넘으면 한국어 메시지 Error를 던짐 (`CSV_LIMITS`). 복원 요청은 `format`·`formatVersion`·book 필수 필드·`transactions` 배열 필수. 모든 쓰기는 DB 함수(`ledger_save_book`, `ledger_write`, `ledger_restore`) 한 번 호출.
