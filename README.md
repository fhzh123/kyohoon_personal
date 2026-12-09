<div align="center">
  <img src="public/mascot/face.png" width="88" height="88" alt="마스코트">
  <h1>Kyohoon Jin</h1>
  <p>진교훈의 개인 홈페이지입니다. 이력서와 연구 기록을 공개하고, 회사 업무와 논문 작업, 개인 기록을 한곳에서 관리합니다.</p>
  <p><a href="https://www.kyohoon.app">www.kyohoon.app</a></p>
</div>

## 사이트 구성

| 공간 | 주소 | 내용 | 누가 볼 수 있나 |
| --- | --- | --- | --- |
| Home | `/` | 날씨와 바로가기, 이어쓰기가 있는 첫 화면. 마스코트가 메뉴에 따라 모습을 바꿉니다. | 모두 |
| Resume | `/resume` | 경력, 학력, 논문, 프로젝트, 연락처 | 모두 |
| Selectstar | `/work` | 연구일지, 팀 리소스, 연구 데모, 품의 사용내역, 노사협의회 설문 대시보드 | 등록 계정 (연구 데모는 모두, 노사협의회는 주인만) |
| Paper | `/paper` | 논문 리뷰와 리뷰탈 작성, AI 학회 마감일, 논문 아카이브 | 등록 계정 |
| Personal | `/personal` | 여행 기록, 마스코트 갤러리, 마크다운 에디터, 가계부(`/personal/ledger`) | 모두 (에디터와 가계부는 주인만) |
| Calendar | `/calendar` | Outlook 일정과 직접 넣은 일정, 학회 마감, 기념일. 구글 캘린더와 양방향으로 연동합니다. | 주인만 |
| Today | `/today` | 요일별 할 일 체크, 할 일(끝내지 못한 일은 다음 날로 자동으로 넘어감), 기한 있는 할 일, 자주 가는 링크, 오늘의 Outlook과 Personal 일정, 별표한 학회의 2주 안 마감 | 주인만 |
| 설정 | `/settings` | 화면, 홈 설정, 캘린더, 배경, LLM 설정. 배경은 천천히 옆으로 흐르고 속도를 고를 수 있습니다. | 메뉴는 모두 보입니다. 화면 모드는 누구나, 배경과 LLM은 로그인 후, 홈 설정과 캘린더는 주인만 바꿀 수 있습니다. |

메뉴와 각 공간의 카드는 누구에게나 모두 보입니다. 로그인이 필요한 곳을 누르면 로그인 화면으로 갔다가 원래 페이지로 돌아오고, 권한이 없는 계정은 안내 화면을 봅니다. 회사 계정만 Selectstar로 좁혀져 있습니다. 자세한 규칙은 [CLAUDE.md](CLAUDE.md)에 있습니다.

## 폴더 구조

```
api/          Vercel 함수 진입점 (server/app.mjs를 그대로 씁니다)
server/       요청 처리
  app.mjs       입구. 요청 방식과 출처를 확인한 뒤 아래 묶음에 차례로 넘기고, 남은 요청은 public/ 파일로 답합니다.
  http.mjs      응답 보내기, 요청 본문과 쿠키 읽기, 파일 내보내기
  auth.mjs      로그인, 로그아웃, 세션 갱신, 3시간 자동 로그아웃
  page-routes.mjs  서버가 만드는 페이지(Home, Resume, Calendar, Today, Personal, Selectstar)와 홈 화면 API
  research-journal.mjs  연구일지 페이지, 저장, 첨부파일
  assets.mjs    스크립트와 스타일 주소에 파일 내용의 해시를 붙임
  policy.mjs    역할별 접근 규칙
  calendar/     캘린더 API, Outlook .ics 해석, 학회 마감과 기념일 일정
  today/        Today API (할 일, 요일 체크, 링크, 학회 별표)
  ledger/       가계부(Ledger) API와 기본 카테고리·예시 데이터 (주인만)
  deadlines/    AI 학회 마감 데이터 (deadlines.json은 매주 자동 갱신)
  markdown/     마크다운 문서 API와 PDF 내보내기
  paper/        논문 리뷰와 리뷰탈 API, LLM 호출, 논문 아카이브 (library.mjs)
  work/         Selectstar 도구 (연구 데모, 팀 리소스, 품의 사용내역, 노사협의회 설문과 웹 푸시)
views/        서버에서 HTML을 만드는 템플릿
public/       브라우저가 받는 스크립트, 스타일, 이미지, 폰트
  kh-util.js    모든 페이지가 먼저 불러오는 공통 도우미 (KH.esc, KH.fetchJson)
  kh/           화면별 스타일 (공통 토큰은 kh-system.css, kh-site.css)
  ledger/       가계부 화면 스크립트와 스타일, 계산 모듈(ledger-core.js)
  mascot/       마스코트 이미지
work/         로그인해야 열리는 Selectstar 화면
  app/          연구일지
  expenses/     품의 사용내역
  demos/        연구 데모 (Ontology, Document Parsing, AX K2)
resume/       Resume 소스 (React와 Tailwind CSS). 빌드하면 public/resume/에 만들어집니다.
supabase/     테이블과 접근 정책 SQL
scripts/      빌드, 데이터 동기화, 점검 스크립트
tests/        자동 테스트
types/        접근 정책 타입 정의
```

로컬 서버와 Vercel 함수는 같은 핸들러(`server/app.mjs`)를 씁니다. 로그인이 필요한 화면과 API는 모두 각 묶음에서 권한을 확인한 뒤에 파일이나 데이터를 내보냅니다. 브라우저에 그대로 공개되는 폴더는 `public/` 하나뿐입니다.

### 코드를 읽고 고칠 때 알아 둘 것

- **요청이 지나가는 길.** `server/app.mjs`의 `routes` 목록이 순서대로 "내 요청인가?"를 묻습니다. 새 API는 기능 폴더(`server/calendar/` 등)에 `xxxRoutes()`를 만들고 이 목록에 한 줄 넣으면 됩니다. 각 묶음은 처리했으면 `true`, 아니면 `false`를 돌려줍니다.
- **새 페이지.** HTML은 `views/`에서 만들고, 주소는 `server/page-routes.mjs`의 `pages` 표에 한 줄 넣습니다.
- **스크립트와 스타일 주소에 버전을 적지 않습니다.** `<script src="/home.js">`처럼 적으면 서버가 HTML을 보낼 때 `/home.js?v=3f2a9c1b7e04`처럼 파일 내용의 해시를 붙입니다. 파일이 바뀌면 주소도 바뀌므로 브라우저는 일주일 동안 파일을 다시 받지 않다가도 바뀐 파일은 바로 받습니다. 스크립트 안에서 다른 파일을 부르는 곳(`theme.js`가 부르는 `background.js`, `background.js`가 부르는 `background.css`)만 손으로 적은 날짜 버전을 씁니다.
- **브라우저 스크립트의 공통 도우미.** HTML에 글자를 넣을 때는 `KH.esc(text)`, 사이트 API를 부를 때는 `KH.fetchJson(url, {method, body, error})`를 씁니다. 실패하면 서버가 준 메시지(없으면 `error`)와 `status`를 가진 오류를 던집니다.
- **코드 모양.** 모든 코드는 [Prettier](https://prettier.io)로 같은 모양을 유지합니다(`.prettierrc.json`). 고친 뒤 `npm run format`을 한 번 실행하면 됩니다. 외부 라이브러리와 자동 생성 파일은 `.prettierignore`에 있어 건드리지 않습니다.

## 로컬에서 실행하기

Node.js 22 이상이 필요합니다.

```sh
npm ci
npm run build   # Resume와 연구일지 번들을 만듭니다. 처음 한 번은 꼭 실행해야 합니다.
npm run dev     # http://127.0.0.1:3000
```

로그인과 데이터가 필요한 기능을 쓰려면 [.env.example](.env.example)을 `.env.local`로 복사해 값을 채웁니다. 개발 서버에서는 Calendar가 로그인 없이 예시 일정으로 열리고, `private/work/`에 업무 자료 사본이 있으면 `/work/preview`로 연구일지를 미리 볼 수 있습니다.

| 명령 | 하는 일 |
| --- | --- |
| `npm run dev` | 개발 서버 실행 |
| `npm run build` | 배포 전 빌드와 점검 (Vercel도 이 명령을 씁니다) |
| `npm test` | 전체 테스트. `npm run build`를 먼저 해 두어야 합니다. |
| `npm run build:resume` | Resume만 다시 빌드 |
| `npm start` | 운영 모드로 로컬 서버 실행 |
| `npm run format` | 코드 모양을 Prettier 규칙에 맞춤 (`npm run format:check`는 확인만 함) |

## 배포

GitHub의 `main` 브랜치에 올라가면 Vercel이 `npm run build`를 실행하고 배포합니다. 라우팅과 함수에 포함할 파일은 [vercel.json](vercel.json)에 있습니다.

Vercel 환경 변수는 아래와 같습니다. service role 키는 웹사이트에 넣지 않습니다.

| 이름 | 용도 |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | 로그인, 데이터베이스, 파일 저장소 |
| `VAPID_SUBJECT` | (선택) 노사협의회 웹 푸시 연락 주소. 알림 키와 시트 비밀값은 대시보드 버튼이 만들어 Supabase에 둡니다. [docs/council-notifications.md](docs/council-notifications.md) |
| `COUNCIL_SHEET_URL` | (선택) 노사협의회 대시보드의 시트 원본 링크 |
| `PAPER_ENCRYPTION_KEY` | 설정에 저장하는 LLM API 키 암호화 (32바이트, base64). 바꾸면 저장된 키를 다시 입력해야 합니다. |
| `CALENDAR_ICS_WORK`, `CALENDAR_ICS_PAPER`, `CALENDAR_ICS_PERSONAL` | Outlook에서 게시한 캘린더 .ics 주소. 브라우저로는 보내지 않습니다. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | 구글 캘린더 연동용 OAuth 클라이언트. 아래 "구글 캘린더 연동"을 보세요. 연결 정보는 `PAPER_ENCRYPTION_KEY`로 암호화해 저장합니다. |

## Supabase

새 프로젝트라면 SQL Editor에서 [supabase/](supabase/)의 파일을 이 순서로 실행합니다.

1. `schema.sql`
2. `team-resources.sql`, `card-ledger.sql`
3. `paper.sql`, `paper-pdf-limit.sql`, `paper-library.sql`
4. `appearance.sql`, `travel.sql`, `markdown.sql`, `markdown-images.sql`
5. `selectstar-access.sql`
6. `calendar.sql`, `calendar-personal-tags.sql`, `calendar-google.sql`
7. `today.sql`, `council.sql` (둘 다 `calendar.sql`이 만드는 `is_site_owner()`를 씁니다)
8. `ledger.sql` (가계부. `calendar.sql` 다음에 실행합니다. 이것도 `is_site_owner()`를 씁니다)

회원가입은 없습니다. Supabase Authentication에서 계정을 직접 만들고 `workspace_members`에 등록해야 로그인할 수 있습니다.

| 역할 | 할 수 있는 일 |
| --- | --- |
| `editor` | Selectstar, Paper, Personal 데이터를 읽고 저장 |
| `reader` | 읽기만 가능 |
| `selectstar_reader` | 회사 계정. Selectstar 도구만 읽기 전용으로 사용 |
| `is_owner = true` | 사이트 주인. 마크다운 에디터, Calendar, 홈과 캘린더 설정 |

로그인 세션은 HttpOnly 쿠키로 관리하며, 3시간 동안 활동이 없으면 로그아웃됩니다.

## 자동으로 돌아가는 작업

| 작업 | 시점 | 내용 |
| --- | --- | --- |
| [Conference deadlines](.github/workflows/deadlines.yml) | 매주 목요일 오전 9시 (KST) | [ccf-deadlines](https://github.com/ccfddl/ccf-deadlines)와 [ai-deadlines](https://github.com/huggingface/ai-deadlines)에서 학회 마감을 다시 모아 `server/deadlines/deadlines.json`을 `main`에 올립니다. Actions 탭에서 바로 실행할 수도 있습니다. |
| [Travel and login checks](.github/workflows/travel.yml) | `main`에 올릴 때와 PR | 빌드와 주요 테스트, 여행 API 점검 |

학회 공식 페이지에서 직접 확인한 마감은 [server/deadlines/manual.json](server/deadlines/manual.json)에 적습니다. 이 값이 자동 수집 데이터보다 우선합니다. 다루는 학회는 ACL, EMNLP, NAACL, EACL, COLING, COLM, ICLR, ICML, NeurIPS, AAAI, IJCAI, CVPR, ICCV, ECCV, KDD, WSDM, WWW, PAKDD, ECML PKDD입니다.

팀 리소스는 Notion의 주간 업무 기록을 [scripts/team-resources-sync.mjs](scripts/team-resources-sync.mjs)로 SQL로 바꿔 Supabase에 반영합니다.

## 구글 캘린더 연동

Calendar의 Personal 일정은 구글 계정에 사이트가 만든 `kyohoon.app` 캘린더로 바로 복사됩니다. Paper는 설정에서 켜야 보냅니다. 저장, 수정, 삭제할 때마다 곧바로 보내고, Calendar를 열 때 10분에 한 번씩 빠진 것이 없는지 다시 맞춥니다. 설정에서 고른 구글 캘린더의 일정은 Personal에 읽기 전용으로 보입니다. 사이트가 보낸 일정에는 표시가 붙어 있어 다시 읽어 오지 않습니다. 모델 호출 없이 [server/calendar/google.mjs](server/calendar/google.mjs)가 Google Calendar API를 직접 부릅니다.

처음 한 번 해야 할 일입니다.

1. 일정을 받을 구글 계정으로 [Personal mode 설정 페이지](https://console.cloud.google.com/auth/overview/personal)를 열고, 애플리케이션 유형을 **웹 애플리케이션**으로, 승인된 리디렉션 URI를 `https://www.kyohoon.app/api/calendar/google/callback`으로 넣어 클라이언트를 만듭니다. Personal mode는 만든 계정 하나만 쓸 수 있는 대신 앱 검토가 없고 7일마다 연결이 끊기지 않습니다.
2. 같은 프로젝트에서 [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)를 사용 설정합니다.
3. Vercel 환경 변수에 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`을 넣고 다시 배포합니다.
4. Supabase SQL Editor에서 [supabase/calendar-google.sql](supabase/calendar-google.sql)을 실행합니다.
5. 설정 > 캘린더 > 구글 캘린더 연동에서 **구글 계정 연결**을 누르고, 동의 화면의 권한을 모두 허용합니다.

사이트가 요청하는 권한은 세 가지입니다. 사이트가 만든 캘린더와 그 일정만 관리하기(`calendar.app.created`), 캘린더 목록 보기, 일정 읽기. 다른 캘린더의 일정은 읽기만 합니다.

## 자주 고치는 곳

| 고칠 내용 | 파일 |
| --- | --- |
| 홈 화면 | [views/pages.mjs](views/pages.mjs), [public/home.js](public/home.js), [public/home.css](public/home.css) |
| 페이지 주소와 접근 권한 | [server/page-routes.mjs](server/page-routes.mjs), [server/policy.mjs](server/policy.mjs) |
| 로그인과 세션 | [server/auth.mjs](server/auth.mjs), [server/idle-session.mjs](server/idle-session.mjs) |
| Resume 내용 | [resume/src/experienceData.js](resume/src/experienceData.js), [PublicationsData.js](resume/src/PublicationsData.js), [projectsData.js](resume/src/projectsData.js) |
| Selectstar 공통 메뉴 | [views/work-shell.mjs](views/work-shell.mjs). 고친 뒤 `node scripts/sync-work-shell.mjs`로 정적 화면에도 반영합니다. |
| 연구일지 | [work/app/](work/app/) |
| 논문 리뷰와 리뷰탈 | [public/paper.js](public/paper.js), [server/paper/](server/paper/) |
| 논문 아카이브 | [public/paper-library.js](public/paper-library.js), [public/paper-library.css](public/paper-library.css), [server/paper/library.mjs](server/paper/library.mjs) |
| 캘린더 | [public/calendar/](public/calendar/), [server/calendar/](server/calendar/) |
| Today | [public/today/](public/today/), [server/today/](server/today/), [views/today.mjs](views/today.mjs) |
| 가계부 | [public/ledger/](public/ledger/), [server/ledger/](server/ledger/), [views/ledger.mjs](views/ledger.mjs), 스펙은 [docs/ledger/SPEC.md](docs/ledger/SPEC.md) |
| 설정 화면 | [views/settings.mjs](views/settings.mjs), [public/settings.js](public/settings.js) |
| 공통 스타일과 테마 | [public/kh-system.css](public/kh-system.css), [public/kh/](public/kh/), [public/theme.js](public/theme.js) |
