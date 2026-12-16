<div align="center">
  <img src="public/mascot/face.png" width="88" height="88" alt="마스코트">
  <h1>Kyohoon Jin</h1>
  <p>진교훈의 개인 홈페이지입니다. 이력서와 연구 데모를 공개하고, 회사 업무와 논문 작업, 일정과 할 일, 가계부 같은 개인 기록을 한곳에서 관리합니다.</p>
  <p><a href="https://www.kyohoon.app">www.kyohoon.app</a></p>
</div>

## 사이트 구성

상단 메뉴는 Today, Calendar, Selectstar, Paper, Personal 다섯 공간으로 되어 있고, 각 공간에 마우스를 올리면 그 안의 페이지 목록이 펼쳐집니다. 오른쪽 위에는 화면 모드 버튼과 프로필 메뉴(닉네임과 계정 등급, 설정, 로그아웃)가 있습니다.

| 공간 | 주소 | 들어 있는 것 |
| --- | --- | --- |
| Home | `/` | 오늘 날짜와 서울 날씨(오늘과 내일), 바로가기 최대 5개, 이어쓰기. 마스코트가 메뉴에 따라 모습을 바꾸고, 주인 계정에는 오늘이나 내일 Personal 약속을 날씨와 함께 말풍선으로 알려 줍니다. |
| Today | `/today` | 요일별 할 일(월요일부터 금요일), 오늘 할 일(끝내지 못한 일은 다음 날로 넘어감), 기한 있는 할 일, 자주 가는 링크, Outlook과 Personal 일정을 합친 하루 타임라인(앞뒤 날짜로 이동 가능), 별표한 학회의 2주 안 마감, 가계부에서 오늘과 내일 낼 청구서 |
| Calendar | `/calendar` | 일, 주, 월, 연 보기. Selectstar(Outlook), Paper, Personal 세 캘린더와 공휴일, 고정 기념일, AI 학회 마감, 가계부 청구서와 카드 결제일을 한 화면에 보여 줍니다. Personal은 세 가지 분류로 색을 나누고, 구글 캘린더와 양방향으로 연동합니다. |
| Selectstar | `/work` | 연구 로드맵(`/work/app/index.html`), 팀 리소스, 데모(Ontology, Document Parsing, AX K2), 품의 사용내역, 노사협의회 설문 대시보드, 자동화 관리 |
| Paper | `/paper` | 논문 아카이브, 논문 리뷰탈 준비, 논문 리뷰 준비, AI 컨퍼런스 데드라인. 한 페이지 안에서 `#library`, `#rebuttal`, `#review`, `#deadlines`로 화면을 바꿉니다. |
| Personal | `/personal` | 가계부(`/personal/ledger`), 여행의 흔적(`/personal/travel`), 마스코트 갤러리(`/personal/gallery`), 마크다운 에디터(`/personal/markdown`), 이력서(`/resume`) |
| 설정 | `/settings` | 화면(라이트와 다크, 아이폰 앱 아이콘), 홈 설정, 캘린더, 배경, LLM 설정, 용량 |

### 공간별로 조금 더

- **연구 로드맵**은 연구 로드맵(빈 곳을 끌어서 옆으로 이동, 기간 머리글 고정), 담당자 리소스, 연간 조망, 연구 후보, L3 연구축, 연구 노트, 설정 화면으로 되어 있습니다. 데이터는 Supabase `workspaces` 표의 `research` 행 하나에 저장합니다.
- **팀 리소스**는 Notion의 주간 MM 기록을 옮겨 온 스냅샷을 보여 줍니다. 갱신 방법은 아래 "자동으로 돌아가는 작업"에 있습니다.
- **품의 사용내역**은 카드 사용내역 엑셀을 카드별, 달별로 올려 두면 품의번호로 사용액과 예산 잔액을 조회합니다. 원본 엑셀은 같은 카드의 같은 달 파일을 올리면 교체됩니다.
- **노사협의회**는 구글 폼 응답을 구글 시트의 Apps Script가 사이트로 보내 주면 모아서 보여 주고, 새 응답이 오면 등록한 기기에 웹 푸시 알림을 보냅니다. 자세한 설정은 [docs/council-notifications.md](docs/council-notifications.md)에 있습니다.
- **자동화 관리**는 Claude 예약 작업 목록과 회차별 실행 결과를 보여 줍니다. 사이트가 Claude에 직접 닿지는 않고, 동기화 예약 작업이 Supabase에 올려 둔 값을 읽습니다. 방식은 [docs/automation-sync.md](docs/automation-sync.md)에 있습니다.
- **논문 리뷰와 리뷰탈**은 논문 PDF와 메모, 받은 리뷰를 바탕으로 설정에서 고른 LLM(OpenAI, Anthropic, Gemini)이 리뷰나 리뷰탈 초안을 써 줍니다. API 키는 각자 설정에 넣고, 서버가 암호화해서 저장합니다.
- **논문 아카이브**는 주소를 넣으면 arXiv, DOI(Crossref), ACL Anthology, OpenReview의 공개 API로 서지 정보를 채우고, 대표 그림을 붙여 목록이나 격자로 모아 봅니다. 정렬과 필터가 있습니다.
- **AI 컨퍼런스 데드라인**은 ACL, EMNLP, NAACL, EACL, COLING, COLM, ICLR, ICML, NeurIPS, AAAI, IJCAI, CVPR, ICCV, ECCV, KDD, WSDM, WWW, PAKDD, ECML PKDD의 마감을 보여 줍니다. 별표한 학회는 Today에, 설정에서 고른 학회는 Calendar의 Paper에 나타납니다.
- **가계부**는 개요(순자산, 이번 달과 지난달, 최근 3개월의 돈의 흐름 Sankey), 달력, 거래, 자산, 예산, 청구서와 구독, 목표, 투자, 리포트, AI, 설정 탭으로 되어 있습니다. 거래에는 영수증(사진이나 PDF)을 붙일 수 있고, 투자 탭은 국내 주식과 미국 주식 시세, 원달러 환율을 Yahoo Finance에서 새로 받아 옵니다. AI 탭은 LLM 설정을 같이 쓰며, 거래 내용 대신 서버가 계산한 합계만 보냅니다. 화면과 데이터 구조는 [docs/ledger/SPEC.md](docs/ledger/SPEC.md)에 정리되어 있습니다.
- **여행의 흔적**은 지구본 위에 다녀온 지역을 표시하고, 지역마다 목적(학회, 관광, 데이트)과 글, 사진을 남깁니다. 주인 계정에는 가계부에서 `trip:<지역 id>` 태그를 단 지출 합계가 같이 보입니다.
- **마크다운 에디터**는 폴더로 문서를 정리하고, 원문과 미리보기를 나란히 보며, 이미지를 붙여넣고, 테마를 골라 PDF로 내보냅니다.
- **이력서**는 경력, 학력, 논문, 특허, 강의와 수상, 프로젝트, 연락처를 보여 주는 공개 페이지입니다.

## 계정과 권한

회원가입은 없습니다. Supabase Authentication에서 계정을 직접 만들고 `workspace_members`에 등록해야 로그인할 수 있습니다.

| 등급 | `workspace_members` 값 | 설명 |
| --- | --- | --- |
| Owner | `role = 'editor'`, `is_owner = true` | 사이트 주인. 모든 기능을 씁니다. |
| Editor | `role = 'editor'` | Paper 작업과 여행 기록을 쓰고, 설정의 모든 탭을 엽니다. |
| Reader | `role = 'reader'` | 대부분 읽기만 합니다. |
| Selectstar | `role = 'selectstar_reader'` | 회사 계정. Selectstar 도구를 읽기 전용으로 씁니다. 로그인하면 `/work`로 갑니다. |

| 기능 | 로그인 안 함 | Reader | Selectstar | Editor | Owner |
| --- | --- | --- | --- | --- | --- |
| Home, 이력서, Personal 홈, 여행의 흔적 보기, 갤러리, 연구 데모 | 열림 | 열림 | 열림 | 열림 | 열림 |
| 연구 로드맵, 팀 리소스 | | 읽기 | 읽기 | 읽기 | 읽고 쓰기 |
| 품의 사용내역 | | | 읽기 | 읽기 | 읽고 쓰기 |
| Paper | | 읽기 | 읽기 | 읽고 쓰기 | 읽고 쓰기 |
| 여행 기록 고치기 | | | | 가능 | 가능 |
| 설정의 화면 탭 | 가능 | 가능 | 가능 | 가능 | 가능 |
| 설정의 홈, 캘린더, 배경, LLM, 용량 탭 | | | | 가능 | 가능 |
| Today, Calendar, 가계부, 마크다운 에디터, 노사협의회, 자동화 관리 | | | | | 열림 |

설정의 홈 탭(홈 제목, 시작 애니메이션, 바로가기, 홈 마스코트)과 화면 탭은 이 브라우저에만 저장됩니다. 캘린더 설정과 용량 탭의 Supabase 숫자는 데이터베이스 규칙상 주인 계정에서만 읽히므로, Editor는 탭을 열 수 있어도 값이 비어 있을 수 있습니다.

메뉴와 각 공간의 카드는 로그인 여부나 등급과 상관없이 누구에게나 모두 보입니다. 로그인하지 않은 방문자가 로그인이 필요한 곳을 누르면 `/login?next=<원래 주소>`로 갔다가 로그인 뒤 원래 페이지로 돌아오고, 권한이 없는 계정은 "이 페이지를 열 수 없어요" 화면을 봅니다. 데이터 보호는 메뉴가 아니라 각 페이지 라우트와 API의 권한 검사가 맡습니다. 자세한 규칙은 [CLAUDE.md](CLAUDE.md)에 있습니다.

로그인 세션은 HttpOnly 쿠키로 관리하고, 3시간 동안 활동이 없으면 로그아웃됩니다.

## 폴더 구조

```
api/          Vercel 함수 진입점 (server/app.mjs를 그대로 씁니다)
server/       요청 처리
  app.mjs       입구. 요청 방식과 출처를 확인한 뒤 아래 묶음에 차례로 넘기고, 남은 요청은 public/ 파일로 답합니다.
  http.mjs      응답 보내기, 요청 본문과 쿠키 읽기, 파일 내보내기
  auth.mjs      로그인, 로그아웃, 세션 갱신 (3시간 자동 로그아웃은 idle-session.mjs)
  policy.mjs    등급별 접근 규칙과 로그인 뒤 돌아갈 수 있는 주소 목록
  page-routes.mjs  서버가 만드는 페이지(Home, Resume, Calendar, Today, Personal, 가계부, 갤러리, 여행, 마크다운, Selectstar)와 홈 화면 API
  home-weather.mjs, home-plan.mjs  홈 날씨(Open-Meteo)와 마스코트 말풍선
  research-journal.mjs  연구 로드맵 페이지, 저장, 첨부파일
  appearance-routes.mjs, travel-routes.mjs, llm-settings.mjs, storage-usage.mjs  배경, 여행, LLM 설정, 용량
  assets.mjs    스크립트와 스타일 주소에 파일 내용의 해시를 붙임
  calendar/     캘린더 API, Outlook .ics 해석, 구글 캘린더 연동, 학회 마감과 기념일 일정
  today/        Today API (할 일, 요일 체크, 링크, 학회 별표, 일정)
  ledger/       가계부 API, 영수증, 시세, AI 요약, 다른 페이지와의 연결
  deadlines/    AI 학회 마감 데이터 (deadlines.json은 매주 자동 갱신, manual.json은 직접 확인한 값)
  markdown/     마크다운 문서 API, 이미지, PDF 내보내기
  paper/        논문 리뷰와 리뷰탈 API, LLM 호출(providers.mjs), 논문 아카이브(library.mjs)
  work/         Selectstar 도구 (데모, 팀 리소스, 품의 사용내역, 노사협의회와 웹 푸시, 자동화 관리)
views/        서버에서 HTML을 만드는 템플릿
public/       브라우저가 받는 스크립트, 스타일, 이미지, 폰트
  kh-util.js    모든 페이지가 먼저 불러오는 공통 도우미 (KH.esc, KH.fetchJson)
  kh-datepicker.js  사이트 공통 날짜 선택 달력
  kh/           화면별 스타일 (공통 토큰은 kh-system.css, kh-site.css)
  calendar/, today/, ledger/, travel/, gallery/, council/  화면별 스크립트와 스타일
  mascot/       마스코트 이미지
work/         로그인해야 열리는 Selectstar 화면
  app/          연구 로드맵
  expenses/     품의 사용내역
  demos/        연구 데모 (Ontology, Document Parsing, AX K2)
resume/       Resume 소스 (React와 Tailwind CSS). 빌드하면 public/resume/에 만들어집니다.
supabase/     테이블과 접근 정책 SQL
scripts/      빌드, 데이터 동기화, 점검 스크립트
docs/         가계부 스펙, 노사협의회 알림, 자동화 동기화, 마스코트 말풍선 규칙
tests/        자동 테스트 (node --test)
types/        연구 로드맵 데이터 타입 정의
```

로컬 서버와 Vercel 함수는 같은 핸들러(`server/app.mjs`)를 씁니다. 로그인이 필요한 화면과 API는 모두 각 묶음에서 권한을 확인한 뒤에 파일이나 데이터를 내보냅니다. 브라우저에 그대로 공개되는 폴더는 `public/` 하나뿐입니다.

### 코드를 읽고 고칠 때 알아 둘 것

- **요청이 지나가는 길.** `server/app.mjs`의 `routes` 목록이 순서대로 "내 요청인가?"를 묻습니다. 새 API는 기능 폴더(`server/calendar/` 등)에 `xxxRoutes()`를 만들고 이 목록에 한 줄 넣으면 됩니다. 각 묶음은 처리했으면 `true`, 아니면 `false`를 돌려줍니다. PATCH와 DELETE는 `allowsPatchAndDelete`에 적힌 주소에서만 받습니다.
- **새 페이지.** HTML은 `views/`에서 만들고, 주소는 `server/page-routes.mjs`의 `pages` 표에 한 줄 넣습니다. 로그인 뒤 그 페이지로 돌아오려면 `server/policy.mjs`의 `safeLoginDestination` 허용 목록에도 주소를 넣어야 합니다. 메뉴에 넣을 때는 `views/navigation.mjs`의 `SPACE_MENUS`와 공간 홈의 카드(`views/pages.mjs`)를 같이 고칩니다.
- **스크립트와 스타일 주소에 버전을 적지 않습니다.** `<script src="/home.js">`처럼 적으면 서버가 HTML을 보낼 때 `/home.js?v=3f2a9c1b7e04`처럼 파일 내용의 해시를 붙입니다. 파일이 바뀌면 주소도 바뀌므로 브라우저는 일주일 동안 파일을 다시 받지 않다가도 바뀐 파일은 바로 받습니다. 스크립트 안에서 다른 파일을 부르는 곳(`theme.js`가 부르는 `background.js`, `background.js`가 부르는 `background.css`)만 손으로 적은 날짜 버전을 씁니다.
- **브라우저 스크립트의 공통 도우미.** HTML에 글자를 넣을 때는 `KH.esc(text)`, 사이트 API를 부를 때는 `KH.fetchJson(url, {method, body, error})`를 씁니다. 실패하면 서버가 준 메시지(없으면 `error`)와 `status`를 가진 오류를 던집니다.
- **Supabase가 없을 때.** 개발 서버에서 Supabase를 설정하지 않으면 각 기능이 `private/` 아래 JSON 파일(`private/ledger/state.json`, `private/today/state.json` 등)에 저장합니다. `private/`는 저장소에 올라가지 않습니다.
- **코드 모양.** 모든 코드는 [Prettier](https://prettier.io)로 같은 모양을 유지합니다(`.prettierrc.json`). 고친 뒤 `npm run format`을 한 번 실행하면 됩니다. 외부 라이브러리, 자동 생성 파일, Markdown, JSON, SQL, HTML은 `.prettierignore`에 있어 건드리지 않습니다.

## 로컬에서 실행하기

Node.js 22 이상이 필요합니다.

```sh
npm ci
npm run build   # Resume와 연구 로드맵 번들을 만듭니다. 처음 한 번은 꼭 실행해야 합니다.
npm run dev     # http://127.0.0.1:3000
```

로그인과 데이터가 필요한 기능을 쓰려면 [.env.example](.env.example)을 `.env.local`로 복사해 값을 채웁니다. 개발 서버에서는 Calendar가 로그인 없이 예시 일정으로 열립니다. `private/work/`에 업무 자료 사본이 있으면 `/work/preview`를 열어 로그인 없이 주인 권한으로 사이트를 둘러볼 수 있습니다.

| 명령 | 하는 일 |
| --- | --- |
| `npm run dev` | 개발 서버 실행 |
| `npm run build` | 배포 전 빌드와 점검. Resume 빌드, 타입 검사, 연구 로드맵 번들, 문법과 필수 파일 점검을 합니다. Vercel도 이 명령을 씁니다. |
| `npm test` | 전체 테스트. `npm run build`를 먼저 해 두어야 합니다. |
| `npm run typecheck` | 타입 검사만 실행 |
| `npm run build:resume` | Resume만 다시 빌드 |
| `npm start` | 운영 모드로 로컬 서버 실행 |
| `npm run format` | 코드 모양을 Prettier 규칙에 맞춤 (`npm run format:check`는 확인만 함) |
| `npm run import:work`, `npm run upload:work` | 연구 로드맵 자료를 처음 한 번 가져와 Supabase에 올림. service role 키를 쓰므로 내 컴퓨터에서만 실행합니다. |

## 배포

GitHub의 `main` 브랜치에 올라가면 Vercel이 `npm run build`를 실행하고 배포합니다. 함수는 도쿄 리전(`hnd1`)에서 돌고, 라우팅과 캐시 규칙, 함수에 포함할 파일은 [vercel.json](vercel.json)에 있습니다. 마크다운 PDF 내보내기는 Vercel에서 `@sparticuz/chromium`으로, 내 컴퓨터에서는 설치된 Chrome이나 Edge로 돌아갑니다.

Vercel 환경 변수는 아래와 같습니다. 웹사이트는 service role 키를 쓰지 않습니다.

| 이름 | 용도 |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | 로그인, 데이터베이스, 파일 저장소 |
| `PAPER_ENCRYPTION_KEY` | 설정에 저장하는 LLM API 키와 구글 캘린더 연결 정보를 암호화하는 키 (32바이트, base64). 바꾸면 저장된 키를 다시 입력하고 구글 계정을 다시 연결해야 합니다. |
| `CALENDAR_ICS_WORK`, `CALENDAR_ICS_PAPER`, `CALENDAR_ICS_PERSONAL` | Outlook에서 게시한 캘린더 .ics 주소. 브라우저로는 보내지 않습니다. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | 구글 캘린더 연동용 OAuth 클라이언트. 아래 "구글 캘린더 연동"을 보세요. |
| `GOOGLE_REDIRECT_URI` | (선택) 구글 로그인 뒤 돌아올 주소. 비워 두면 `https://<지금 주소>/api/calendar/google/callback`을 씁니다. |
| `VAPID_SUBJECT` | (선택) 노사협의회 웹 푸시 연락 주소. 알림 키와 시트 비밀값은 대시보드의 "연결 스크립트 만들기" 버튼이 만들어 Supabase에 둡니다. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | (선택) 둘 다 있으면 버튼이 만든 알림 키 대신 이 값을 씁니다. |
| `COUNCIL_SHEET_URL` | (선택) 노사협의회 대시보드에 보일 응답 시트 링크 |
| `VERCEL_TOKEN` | (선택) 설정의 용량 탭에서 최근 배포와 이번 달 사용량을 읽는 Vercel API 토큰. 없으면 Hobby 요금제 한도와 Vercel Usage 페이지 링크만 보입니다. `VERCEL_TEAM_ID`, `VERCEL_TEAM_SLUG`, `VERCEL_PROJECT_ID`로 대상 팀과 프로젝트를 바꿀 수 있습니다. |

`.env.example`에는 이 밖에 개발용 값(`LOCAL_WORK_PREVIEW`, `PORT`, `CHROME_PATH`, `COUNCIL_WEBHOOK_SECRET`)과 연구 로드맵 가져오기용 값(`WORK_SOURCE_DIR`, `SUPABASE_SERVICE_ROLE_KEY`)이 있습니다. 가져오기용 값은 Vercel에 넣지 않습니다.

## 외부 서비스

| 서비스 | 쓰는 곳 |
| --- | --- |
| Supabase | 로그인, 모든 데이터, 파일 저장소(배경, 여행 사진, 논문 PDF와 그림, 마크다운 이미지, 가계부 영수증, 연구 로드맵 첨부) |
| Vercel | 호스팅. 용량 탭이 REST API로 사용량을 읽습니다. |
| Open-Meteo | 홈의 서울 날씨와 마스코트의 비 예보 |
| Outlook 게시 캘린더(.ics) | Calendar와 Today의 Selectstar 일정 |
| Google Calendar API | Personal과 Paper 일정 양방향 연동 |
| OpenAI, Anthropic, Gemini | 논문 리뷰와 리뷰탈, 가계부 AI. 각 계정이 설정에 넣은 API 키로 부릅니다. |
| Yahoo Finance | 가계부 투자 탭의 시세와 원달러 환율 |
| arXiv, Crossref, ACL Anthology, OpenReview | 논문 아카이브의 서지 정보 자동 채우기 |
| 구글 시트 Apps Script | 노사협의회 설문 응답을 `/api/council/webhook`으로 보냄 |
| Notion | 팀 리소스의 원본. 사이트가 직접 부르지 않고 예약 작업이 옮겨 줍니다. |

## Supabase

새 프로젝트라면 SQL Editor에서 [supabase/](supabase/)의 파일을 이 순서로 실행합니다.

1. `schema.sql`
2. `team-resources.sql`, `card-ledger.sql`
3. `paper.sql`, `paper-pdf-limit.sql`, `paper-library.sql`
4. `appearance.sql`, `travel.sql`, `markdown.sql`, `markdown-images.sql`
5. `selectstar-access.sql` (`workspace_members.is_owner`를 추가합니다)
6. `calendar.sql`, `calendar-personal-tags.sql`, `calendar-google.sql` (`calendar.sql`이 `is_site_owner()` 함수를 만듭니다)
7. `today.sql`, `council.sql`
8. `ledger.sql`, `ledger-receipts.sql`
9. `automations.sql`, `storage-usage.sql`
10. `security-hardening.sql` (DB 규칙을 화면 권한과 맞춥니다)

Calendar, Today, 노사협의회, 가계부, 자동화 관리, 용량 표와 함수는 `is_site_owner()`나 `is_owner`로 주인 계정만 읽고 쓰게 되어 있습니다. `today.sql`, `ledger.sql`, `calendar-personal-tags.sql`, `calendar-google.sql`은 실행하기 전에도 사이트가 열리고, 해당 화면이 아직 준비되지 않았다고 알려 줍니다.

## 자동으로 돌아가는 작업

| 작업 | 시점 | 내용 |
| --- | --- | --- |
| [Conference deadlines](.github/workflows/deadlines.yml) | 매주 목요일 오전 9시 (KST) | [ccf-deadlines](https://github.com/ccfddl/ccf-deadlines)와 [ai-deadlines](https://github.com/huggingface/ai-deadlines)에서 학회 마감을 다시 모아 `server/deadlines/deadlines.json`을 `main`에 올립니다. Actions 탭에서 바로 실행할 수도 있습니다. |
| [Travel and login checks](.github/workflows/travel.yml) | `main`에 올릴 때와 관련 파일을 고친 PR | 빌드, 콜드 스타트, 연구 로드맵 계산, 메뉴와 설정 권한, 캘린더, 데드라인 테스트와 여행 API 점검 |
| 팀 리소스 갱신 (Claude 예약 작업) | 매주 | Notion의 주간 MM 기록을 읽어 [scripts/team-resources-sync.mjs](scripts/team-resources-sync.mjs)로 SQL을 만들고 Supabase의 스냅샷을 바꿉니다. |
| 자동화 목록 동기화 (Claude 예약 작업) | 매일 | [docs/automation-sync.md](docs/automation-sync.md)를 읽고 예약 작업 목록과 실행 결과를 Supabase에 올립니다. 자동화 관리 화면이 이 값을 보여 줍니다. |

학회 공식 페이지에서 직접 확인한 마감은 [server/deadlines/manual.json](server/deadlines/manual.json)에 적습니다. 이 값이 자동 수집 데이터보다 우선합니다.

## 구글 캘린더 연동

Calendar의 Personal 일정은 구글 계정에 사이트가 만든 `kyohoon.app` 캘린더로 바로 복사됩니다. Paper는 설정에서 켜야 보냅니다. 저장, 수정, 삭제할 때마다 곧바로 보내고, Calendar를 열 때 10분에 한 번씩 빠진 것이 없는지 다시 맞춥니다. 설정에서 고른 구글 캘린더의 일정은 Personal에 읽기 전용으로 보입니다. 사이트가 보낸 일정에는 표시가 붙어 있어 다시 읽어 오지 않습니다. 모델 호출 없이 [server/calendar/google.mjs](server/calendar/google.mjs)가 Google Calendar API를 직접 부릅니다.

처음 한 번 해야 할 일입니다.

1. 일정을 받을 구글 계정으로 [Personal mode 설정 페이지](https://console.cloud.google.com/auth/overview/personal)를 열고, 애플리케이션 유형을 **웹 애플리케이션**으로, 승인된 리디렉션 URI를 `https://www.kyohoon.app/api/calendar/google/callback`으로 넣어 클라이언트를 만듭니다. Personal mode는 만든 계정 하나만 쓸 수 있는 대신 앱 검토가 없고 7일마다 연결이 끊기지 않습니다.
2. 같은 프로젝트에서 [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)를 사용 설정합니다.
3. Vercel 환경 변수에 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`을 넣고 다시 배포합니다.
4. Supabase SQL Editor에서 [supabase/calendar-google.sql](supabase/calendar-google.sql)을 실행합니다.
5. 설정 > 캘린더 > 구글 캘린더 연동에서 **구글 계정 연결**을 누르고, 동의 화면의 권한을 모두 허용합니다.

사이트가 요청하는 권한은 세 가지입니다. 사이트가 만든 캘린더와 그 일정만 관리하기(`calendar.app.created`), 캘린더 목록 보기, 일정 읽기입니다. 다른 캘린더의 일정은 읽기만 합니다.

## 자주 고치는 곳

| 고칠 내용 | 파일 |
| --- | --- |
| 홈 화면과 바로가기 | [views/pages.mjs](views/pages.mjs) (`HOME_TOOLS`), [public/home.js](public/home.js), [public/home.css](public/home.css) |
| 상단 메뉴 | [views/navigation.mjs](views/navigation.mjs) (`SITE_SPACES`, `SPACE_MENUS`) |
| 페이지 주소와 접근 권한 | [server/page-routes.mjs](server/page-routes.mjs), [server/policy.mjs](server/policy.mjs) |
| 로그인과 세션 | [server/auth.mjs](server/auth.mjs), [server/idle-session.mjs](server/idle-session.mjs) |
| 프로필 메뉴 | [views/profile-menu.mjs](views/profile-menu.mjs), [public/profile-menu.js](public/profile-menu.js) |
| 마스코트 말풍선 | [server/home-plan.mjs](server/home-plan.mjs), 규칙은 [docs/mascot-speech-bubble.md](docs/mascot-speech-bubble.md) |
| Resume 내용 | [resume/src/experienceData.js](resume/src/experienceData.js), [PublicationsData.js](resume/src/PublicationsData.js), [projectsData.js](resume/src/projectsData.js) |
| Selectstar 공통 메뉴 | [views/work-shell.mjs](views/work-shell.mjs). 고친 뒤 `node scripts/sync-work-shell.mjs`로 정적 화면에도 반영합니다. |
| 연구 로드맵 | [work/app/](work/app/), [server/research-journal.mjs](server/research-journal.mjs) |
| 품의 사용내역 | [work/expenses/](work/expenses/), [server/work/expenses.mjs](server/work/expenses.mjs) |
| 노사협의회, 자동화 관리 | [server/work/council.mjs](server/work/council.mjs), [server/work/automations.mjs](server/work/automations.mjs), [views/automations.mjs](views/automations.mjs) |
| 논문 리뷰와 리뷰탈 | [public/paper.js](public/paper.js), [server/paper/](server/paper/) |
| 논문 아카이브 | [public/paper-library.js](public/paper-library.js), [public/paper-library.css](public/paper-library.css), [server/paper/library.mjs](server/paper/library.mjs) |
| 캘린더 | [public/calendar/](public/calendar/), [server/calendar/](server/calendar/), 고정 기념일은 [server/calendar/anniversaries.mjs](server/calendar/anniversaries.mjs) |
| Today | [public/today/](public/today/), [server/today/](server/today/), [views/today.mjs](views/today.mjs) |
| 가계부 | [public/ledger/](public/ledger/), [server/ledger/](server/ledger/), [views/ledger.mjs](views/ledger.mjs), 스펙은 [docs/ledger/SPEC.md](docs/ledger/SPEC.md) |
| 여행의 흔적 | [public/travel/](public/travel/), [server/travel-routes.mjs](server/travel-routes.mjs), [views/travel.mjs](views/travel.mjs) |
| 마크다운 에디터 | [public/markdown-editor.js](public/markdown-editor.js), [server/markdown/](server/markdown/) |
| 설정 화면 | [views/settings.mjs](views/settings.mjs), [public/settings.js](public/settings.js) |
| 날짜 선택 달력 | [public/kh-datepicker.js](public/kh-datepicker.js), [public/kh-datepicker.css](public/kh-datepicker.css) |
| 공통 스타일과 테마 | [public/kh-system.css](public/kh-system.css), [public/kh/](public/kh/), [public/theme.js](public/theme.js) |
