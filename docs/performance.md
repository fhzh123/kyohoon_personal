# 속도 측정 기록

목표: 접속, Today, Calendar, 연구 일지가 0.5초 안에 보이게 하기.
측정일: 2026-12-17. 브랜치 `perf/speed-under-500ms`.

## 어떻게 쟀나

운영 계정으로 로그인해서 잴 수는 없어서, 아래 세 가지를 함께 썼습니다.

1. **운영 실측.** Supabase 엣지 로그(최근 24시간, 경로별 `response.origin_time`)와 공개 페이지 `curl` 응답 시간입니다. Vercel 런타임 로그는 Hobby 요금제라 1시간만 남고, 그 시간대에 기록이 없었습니다.
2. **로컬 bench.** `scripts/perf/bench.mjs`가 실제 요청 처리기(`server/app.mjs`)를 로컬 포트에 띄웁니다. Supabase, Outlook, Google, 날씨는 정해 둔 지연 뒤에 메모리에서 가짜 응답을 줍니다. 요청마다 외부 호출 수와 직렬 단계 수(앞 호출이 끝나야 시작한 호출 사슬의 길이)도 셉니다. 실제 키나 데이터는 쓰지 않습니다.
3. **클라이언트.** Frontend_Engineer가 bench 서버(`--serve`)에 headless Chrome을 붙여 쟀습니다. CPU 4배 감속과 slow 4G 조건입니다.

환경: Apple M1 Pro, Node 26.13.0, 반복 3회(전)·5회(후)의 중앙값. 재는 방법:

```
SB_MS=35  node scripts/perf/bench.mjs --runs 5 --json after-35.json
SB_MS=120 node scripts/perf/bench.mjs --runs 5 --json after-120.json
node scripts/perf/bench.mjs --serve 4321   # 브라우저: http://127.0.0.1:4321/bench-login
```

### bench에 넣은 지연: 실측과 가정

| 항목 | 값 | 근거 |
|---|---:|---|
| Supabase REST·Auth 한 번 (p50) | 35 ms | **실측**: 엣지 로그 `workspace_members` p50 37, `/auth/v1/user` p50 27, `workspaces` p50 40 |
| Supabase REST·Auth 한 번 (p90) | 120 ms | **실측**: 같은 로그 p90 87~128 |
| Supabase 세션 갱신 `/auth/v1/token` | 420 ms | **실측**: p50 418, p90 1115 |
| Outlook 게시 피드(ICS) 한 번 | 700 ms | **가정**: 피드 주소가 비밀이라 운영에서 재지 못함 |
| Google 토큰 / 일정 목록 | 150 / 400 ms | **가정** |
| 날씨 | 200 ms | **가정** |
| 공개 페이지 `/`, `/login`, 로그인 전 `/work`·`/calendar`·`/today` | 100~185 ms | **실측**: `curl`, 첫 바이트까지 |

크기(KB)는 압축 전 값입니다. 운영의 Vercel은 함수 응답도 `content-encoding: br`로 압축해 보냅니다(실측). 그래서 함수 안에 압축을 따로 넣지 않았습니다.

가짜 자료는 bench의 설정값일 뿐, 사이트 DB에서 가져온 것이 아닙니다(`scripts/perf/bench.mjs` 위쪽). 연구 일지 상태 약 46 KB, 가계부 거래 700건(카드 결제 이체 포함), 일정 행 13개로 두었습니다. Outlook 피드는 피드마다 일정 250개와 끝없는 주간 반복 15개라, Calendar 응답 크기는 실제 피드와 다를 수 있습니다.

"새 인스턴스"는 메모리 캐시가 빈 처리기입니다. Vercel이 새 인스턴스를 띄우는 시간(모듈 로드, 플랫폼 시작)은 들어 있지 않습니다. 플랫폼 콜드 스타트는 재지 못했습니다(아래 "남은 것" 참고).

## 전/후: 서버 시간 (총 ms, Supabase p50 = 35 ms)

| 구간 | 인스턴스 | 전 | 후 | 전 KB | 후 KB | Supabase 호출/직렬 단계 (전 → 후) |
|---|---|---:|---:|---:|---:|---|
| 홈 `/` | 새 | 44 | 41 | 30 | 30 | 2/1 → 2/1 |
| 홈 `/api/home-plan` (마스코트) | 새 | 955 | 752 | 0 | 0 | 5/5 → 5/4 |
| 홈 `/api/home-plan` | 같은 | 74 | 79 | 0 | 0 | 5/2 → 5/2 |
| Today `/today` | 새 | 40 | 44 | 20 | 20 | 2/1 → 2/1 |
| Today `/api/today?fast=1` | 새 | 110 | 113 | 1 | 1 | 12/3 → 12/3 |
| Today `/api/today` (Outlook 대기) | 새 | 747 | 754 | 1 | 1 | 12/5 → 12/5 |
| Today `/api/today` | 같은 | 146 | 112 | 1 | 1 | 12/4 → 10/3 |
| Calendar `/calendar` | 새 | 37 | 40 | 18 | 18 | 2/1 → 2/1 |
| Calendar 첫 요청 `?fast=1` | 새 | 85 (Outlook 없음) | 106 (Outlook 사본 포함) | 69 | 223 | 9/2 → 10/2 |
| Calendar 첫 요청 `?fast=1` | 같은 | 91 | 90 | 936 | 230 | 8/2 → 7/2 |
| Calendar 두 번째 요청 (Outlook 대기) | 새 | 764 | 775 | 936 | 234 | 9/5 → 9/5 |
| Calendar 두 번째 요청 | 같은 | 192 | 97 | 936 | 234 | 8/4 → 6/2 |
| 연구 일지 `/work` | 새 | 37 | 42 | 17 | 17 | 2/1 → 2/1 |
| 연구 일지 `/work/app/index.html` (자료 포함) | 새 | 78 | 82 | 89 | 89 | 3/2 → 3/2 |
| 연구 일지 `/api/work-bootstrap` | 새 | 81 | 79 | 61 | 61 | 3/2 → 3/2 |
| 연구 일지 `/api/research-state` | 새 | 76 | 79 | 43 | 43 | 3/2 → 3/2 |
| 로그인 화면 `/login` | 새 | 1 | 1 | 7 | 7 | 0 → 0 |
| 1시간마다 세션 갱신 뒤 `/` | 새 | 463 | 462 | 30 | 30 | 3/2 → 3/2 |

"후"의 Calendar 행은 페이지가 보내는 기간 요청(오늘 -45일~+120일)입니다. "전"에는 서버가 기간을 받지 않아 늘 ±400일을 보냈습니다.

## 전/후: 서버 시간 (Supabase p90 = 120 ms)

| 구간 | 인스턴스 | 전 | 후 |
|---|---|---:|---:|
| 홈 `/` | 새 | 130 | 127 |
| 홈 `/api/home-plan` | 새 | 1047 | 832 |
| Today `/api/today?fast=1` | 새 | 367 | 366 |
| Today `/api/today` | 새 / 같은 | 834 / 486 | 838 / 367 |
| Calendar 첫 요청 `?fast=1` | 새 | 257 (Outlook 없음) | 278 (Outlook 사본 포함) |
| Calendar 두 번째 요청 | 새 / 같은 | 851 / 520 | 857 / 271 |
| 연구 일지 `/work/app/index.html` | 새 | 248 | 250 |
| 1시간마다 세션 갱신 뒤 `/` | 새 | 543 | 549 |

## 체감 지표

| 지표 | 전 (p50 / p90) | 후 (p50 / p90) |
|---|---:|---:|
| 새 인스턴스에서 Calendar에 Outlook 일정이 처음 보이기까지 (서버) | 849 / 1108 ms (첫 요청은 빈 Outlook, 두 번째 요청이 Outlook을 기다림) | **106 / 278 ms** (첫 요청이 저장된 사본을 보여 줌, `supabase/calendar-feed-cache.sql` 적용 뒤에만) |
| 같은 인스턴스에서 Calendar 전체 응답 | 192 / 520 ms | **97 / 271 ms** |
| Calendar 응답 크기 (압축 전 / gzip) | 936 KB / 76 KB | **230 KB / 약 19 KB** |
| Calendar 메인 스레드 (CPU 4배 감속) | 1438 ms | **758 ms** |
| 연구 일지 인증 함수를 거치는 파일 / 전체 요청 | 5 / 37 | **3 / 35** |

## 바꾼 것

- **가계부 읽기 재사용** (`server/ledger/links.mjs`, `store.mjs`). Calendar, Today, 마스코트가 매번 가계부 책 → 거래 약 350 KB → 책을 직렬로 읽고 있었습니다. 이제 사용자별로 마지막 읽기 결과를 하나 보관합니다. 요청마다 그 사용자의 토큰으로 revision만 읽어, 같을 때만 보관본을 씁니다. RLS가 매번 권한을 다시 확인하고, revision을 읽지 못하면 보관본을 버립니다. 가계부의 모든 쓰기는 같은 DB 함수 안에서 revision을 바꾸므로 오래된 내용이 나갈 수 없습니다. 보관본은 고정(freeze)되어 요청끼리 바꿀 수 없습니다.
- **새 인스턴스용 Outlook 사본** (`server/calendar/feed-copies.mjs`, `supabase/calendar-feed-cache.sql`). 새 인스턴스는 메모리 캐시가 비어 있어서 첫 응답에 Outlook 일정이 없었고, 두 번째 응답이 Outlook을 기다렸습니다. Outlook을 받을 때마다, 화면에 그리는 필드(id, 캘린더, 제목, 시작, 끝, 종일)만 `PAPER_ENCRYPTION_KEY`로 암호화해 저장합니다. 장소, 메모, 참석자, 회의 링크, 피드 주소는 저장하지 않습니다. 피드 주소의 HMAC이 같을 때만 사본을 씁니다. 사본으로 답할 때도 `refreshing: true`를 유지해서 페이지가 다시 묻고, 다음 응답은 예전처럼 Outlook에서 새로 받습니다. 표가 없으면(SQL 적용 전) 예전과 똑같이 동작합니다.
- **Calendar 기간 요청.** 서버는 `GET /api/calendar/events?from=YYYY-MM-DD&to=YYYY-MM-DD`를 받습니다. 끝 날짜를 포함하고, 최대 401일이며, 형식이 틀리면 400입니다. Outlook과 Google은 서버가 전체 창으로 캐시하고 요청 기간으로 걸러서, 달을 옮길 때마다 외부를 다시 부르지 않습니다. 페이지(`public/calendar/calendar.js`, Frontend_Engineer)는 오늘 -45~+120일을 먼저 받습니다. 보는 달이 그 밖이면 그 달 둘레를, 연 보기면 그해를 한 번 더 받습니다.
- **마스코트 일정** (`/api/home-plan`). 쓰는 것이 Personal 일정뿐이라 Personal 피드만 읽고, 날씨를 같이 받습니다(전에는 일정 다음에 받음).
- **연구 일지 CSS** (`scripts/build.mjs`, `work/app/index.html`, Frontend_Engineer). `research-tone`, `refine`, `lab` 세 파일을 `workspace.late.css` 하나로 합쳤습니다. 순서는 그대로라 캐스케이드도 같습니다. `/work/app/*` 파일은 하나하나 인증 함수를 거치므로, 요청 수가 줄면 함수 호출도 줄어듭니다.
- **함수 묶음** (`vercel.json`, `.vercelignore`, `server/storage-usage.mjs`, Engineer(Codex)). 정적 배포(CDN)에는 그대로 두고, 함수 `api/index.mjs`의 includeFiles에서 public의 png·jpg·webp·gif를 뺐습니다. 함수가 읽는 Resume HTML, `regions.json`, CSS·JS 해시 대상, PDF용 CSS·폰트·Chromium은 남겼습니다.
- **Server-Timing.** `/api/calendar/events`와 `/api/today`의 응답에 `auth`, `outlook`, `google`, `store`, `ledger`, `schedule`에 걸린 시간(ms)을 붙였습니다. 인증을 통과한 응답에만 붙고, 이름과 숫자뿐입니다. 연구 일지는 전부터 `auth`, `data`를 붙이고 있었습니다. 배포 뒤 주인 계정의 브라우저 개발자 도구 Network → Timing에서 운영 숫자를 볼 수 있습니다.

## 0.5초를 못 맞춘 곳과 이유

- **새 인스턴스에서 Outlook과 Google을 기다리는 두 번째 요청** (p50 기준 Calendar 775 ms, Today 754 ms). 이 시간은 Outlook과 Google의 응답 시간 자체입니다(가정 700 ms, 150+400 ms). 이제 화면은 첫 응답(0.1~0.3초)에 저장된 사본으로 채워지고, 두 번째 요청은 최신으로 바꾸는 일만 합니다. Google 일정은 아직 저장 사본이 없어서 새 인스턴스의 첫 응답에 빠집니다.
- **1시간마다 세션 갱신** (`/` 462~549 ms). Supabase `/auth/v1/token` 자체가 p50 418 ms, p90 1115 ms입니다(실측). 서버에서 더 줄일 수 있는 것은 갱신 뒤 사용자·회원 확인 한 단계(35~120 ms)뿐입니다. 크게 줄이려면 Supabase의 JWT 만료 시간을 늘려 갱신을 드물게 해야 하는데, 이건 보안과 맞바꾸는 일이라 사용자가 정할 문제입니다.
- **마스코트 일정** (`/api/home-plan`, 새 인스턴스 752 ms). 화면을 막지 않는 배경 요청이지만, 여전히 Outlook과 Google을 기다립니다. 기다리지 않게 바꾸면 사본에 없는 Google 일정이 말풍선에서 빠질 수 있어서 이번에는 바꾸지 않았습니다.
- **플랫폼 콜드 스타트는 재지 못함.** 함수 묶음에 `server`, `views`, `work`(demos 19 MB), `public`(44 MB, 그중 mascot 18 MB·gallery 15 MB·fonts 7 MB), `@sparticuz/chromium/bin`(67 MB)이 모두 들어 약 150 MB입니다. 모듈 import 자체는 로컬에서 28~40 ms입니다. Engineer(Codex)가 CDN이 먼저 내보내는 public 래스터 이미지 203개를 함수 묶음에서 뺐습니다(로컬 빌드 기준 명시 포함량 154.7 → 120.1 MiB, -22%). import 시간은 28.4 → 27.9 ms로 거의 같습니다. 묶음이 작아지면 새 인스턴스를 띄우는 시간이 줄 것으로 보지만, Vercel에서 직접 재지는 못했습니다.

## 남은 후보

1. Google 가져온 일정도 같은 방식으로 암호화한 최소 필드 사본으로 저장(새 인스턴스 첫 응답에 Google 일정 포함).
2. PDF용 chromium을 별도 함수로 떼기(Engineer 제안). 같은 인증·출처 검사를 쓰는 PDF 전용 엔트리를 두고, 기본 함수에서 PDF import와 `chromium/bin`을 빼면 명시 포함량이 120.1 → 약 53.3 MiB로 줄어듭니다.
3. `workspace.bundle.js` 최소화(terser, gzip 72.7 → 54.8 KB). terser를 직접 의존성으로 넣어야 합니다.
4. Calendar 응답 필드 줄이기: `id`가 cal·uid·시작을 반복합니다. 클라이언트 계약을 같이 바꿔야 합니다.
5. 접근 토큰 쿠키가 남아 있는데 이미 만료됐을 때(지금은 실패 → 갱신 → 재확인으로 직렬 3단계), JWT의 `exp`만 보고 바로 갱신하기. 쿠키 수명이 토큰 수명과 같아서 드문 경우입니다.
6. 홈 `public/home.js`, Today `public/today/*` 클라이언트는 아직 재지 않았습니다.

## 운영에 적용해야 하는 것

- `supabase/calendar-feed-cache.sql`(새 표 `calendar_feed_cache`, 함수 `calendar_feed_cache_put`, 주인 전용 RLS). 사용자 승인 뒤 적용합니다. 적용 전에도 사이트는 예전처럼 동작합니다. PGlite로 검증한 것: 더 새로운 사본만 덮어씀, 주인이 아닌 계정은 읽기 0행·쓰기 거부, anon은 표와 함수 모두 거부, id 체크.
