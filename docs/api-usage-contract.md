# API 관리: 화면과 데이터의 약속

화면은 `/work/api-usage`, 이름은 `API 관리`입니다. Claude, Gemini, OpenAI API 키의 주간 사용량을 AI연구1팀 기준으로 보여 줍니다. 수집은 Claude 앱의 예약 작업이 브라우저로 콘솔을 읽어 Supabase에 올립니다(`docs/api-usage-sync.md`). 관리자 키는 쓰지 않고, 사이트에는 쓰기 API가 없습니다. 프로젝트 축은 지금은 없습니다.

저장소는 public입니다. 실제 끝 4자리, 금액, 프로젝트명, 계정 주소를 파일에 넣지 않습니다. 예시 값은 `abcd`처럼 누가 봐도 가짜인 것을 씁니다.

## 화면 함수

`views/api-usage.mjs`가 내보냅니다.

```js
apiUsagePage({access, board, now, unavailable}) // HTML 문자열
```

`unavailable`이 true면 데이터를 못 읽은 상태이고 `board`는 빈 값입니다. 주 선택은 서버가 `?week=YYYY-MM-DD`를 읽어 `board.selectedWeek`에 넣습니다. 화면은 링크로 주를 바꿉니다(JS 없이 동작).

## board

```js
{
  weeks: [            // 오래된 주부터. 월~일(UTC). 2026-10-01 ~ 2026-12-31 안의 날짜만 셉니다.
    {start: '2026-09-28', end: '2026-10-04', complete: true,
     totals: {openai: M, claude: M, gemini: M},   // 팀 키만
     total: M}
  ],
  selectedWeek: '2026-12-07',  // weeks 중 하나의 start. 기본은 마지막으로 끝난 주. 데이터가 없으면 null
  keys: [             // 팀이 AI연구1팀이고 활성인 키. 선택한 주의 금액이 큰 순
    {id: 'key_fake1', provider: 'openai', last4: 'abcd', label: '용도', weeks: {'2026-12-07': M}}
  ],
  unattributed: [     // 콘솔이 키별로 나눠 주지 않는 값. 합계(total)에 넣지 않고 따로 보여 줍니다.
    {provider: 'gemini', weeks: {'2026-12-07': M}}
  ],
  syncs: [            // 제공자마다 하나
    {provider: 'openai', syncedAt: 1797000000000, through: '2026-12-13', status: 'ready' | 'partial' | 'unavailable', note: ''}
  ]
}
// M = {costUsd: number|null, costPartial: boolean, requests: number|null, inputTokens: number|null, outputTokens: number|null}
```

`null`은 "콘솔에서 확인하지 못함"이며 0과 다릅니다. 화면에 0으로 보이면 안 됩니다. `costPartial`은 합계에 금액을 모르는 항목이 섞였다는 뜻입니다.

## 권한

메뉴와 카드는 누구에게나 보입니다. 로그인하지 않으면 `/login?next=/work/api-usage`, 허용 목록(`api_usage_viewers`)에 없으면 `accessDeniedPage`입니다. 로컬 개발(`access.mode === 'local'`)은 통과합니다.

## 파일 담당

| 담당 | 파일 |
|---|---|
| Engineer | `supabase/api-usage.sql`, `server/work/api-usage.mjs`, `scripts/api-usage-sync.mjs`, `docs/api-usage-sync.md`, `tests/api-usage.test.mjs`, `server/app.mjs` 라우트 등록 |
| Frontend | `views/api-usage.mjs`, `work/app/api-usage.css`(정적 파일 허용이 필요하면 Manager에게 알림) |
| Designer | `public/mascot/api-usage.webp` |
| Manager | `server/policy.mjs`, `views/navigation.mjs`, `views/pages.mjs`, `views/work-shell.mjs`, `tests/space-navigation.test.mjs`, `CLAUDE.md` |

자기 파일만 고칩니다. 커밋은 자기 브랜치에만 하고 push와 PR은 Manager가 합니다.
