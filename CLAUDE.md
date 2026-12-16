# 이 저장소에서 작업할 때 지킬 규칙

## 메뉴는 숨기지 않습니다

로그인해야 쓸 수 있는 기능이라도 메뉴에서 빼지 않습니다. 상단 메뉴바(`views/navigation.mjs`의 `SITE_SPACES`, `SPACE_MENUS`), 각 공간 홈의 카드(`views/pages.mjs`의 `personalPage`, `workPage`, Paper 랜딩), 홈 바로가기(`HOME_TOOLS`)는 로그인 여부나 계정 등급과 상관없이 모두 보여 줍니다.

- 로그인하지 않은 방문자가 누르면 페이지가 `/login?next=<원래 주소>`로 보내고, 로그인하면 원래 페이지로 돌아옵니다. 새 페이지를 만들면 `server/policy.mjs`의 `safeLoginDestination` 허용 목록에 주소를 넣어야 돌아올 수 있습니다.
- 로그인했지만 열 권한이 없는 계정은 "이 페이지를 열 수 없어요" 화면(`accessDeniedPage`)을 봅니다.
- 주인만 여는 기능은 카드 설명 자리에 `Owner 전용`처럼 표시할 수는 있지만, 카드나 메뉴 항목 자체를 `access`에 따라 빼면 안 됩니다.
- 데이터 보호는 메뉴가 아니라 페이지 라우트(`server/page-routes.mjs` 등)와 API의 권한 검사로 합니다.
- 회사 계정(`selectstar_reader`)에도 상단 메뉴와 공간 홈의 카드는 모두 보입니다. 이 계정은 로그인하면 `/work`로 가고, Selectstar 도구(연구 로드맵, 팀 리소스, 데모, 품의 사용내역)를 읽기 전용으로 씁니다. API 관리는 이 계정이라도 허용 목록(`api_usage_viewers`)에 있어야 열립니다. 그 밖에는 Paper를 읽기 전용으로, 설정은 화면 탭만, Personal 홈과 여행의 흔적, 갤러리, 이력서는 누구나처럼 열 수 있습니다. Today, Calendar, 가계부, 마크다운 에디터, 노사협의회, 자동화 관리를 누르면 "이 페이지를 열 수 없어요" 화면을 봅니다.
- 예외는 홈 바로가기 하나입니다. 회사 계정의 홈에서는 `HOME_TOOLS` 가운데 `fullAccess`나 `owner`가 붙은 항목(Today, Calendar, 논문 리뷰탈, 마크다운 에디터, 노사협의회)과 이어쓰기 칸을 빼고 보여 줍니다.

`tests/space-navigation.test.mjs`가 이 규칙을 검사합니다. 메뉴나 카드를 새로 추가하면 로그인하지 않은 상태, 다른 회원, 주인 모두에게 같은 목록이 보이는지 테스트가 확인합니다.
