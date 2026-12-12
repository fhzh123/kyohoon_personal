import {
  shell,
  privateHeader,
  publicHeader,
  footer,
  escapeHtml,
  DEFAULT_HOME_TITLE,
  HOME_TOOLS,
  MAX_HOME_SHORTCUTS,
} from './pages.mjs';
import {homeMascotOptions} from './gallery.mjs';

const descriptions = {
  home: '홈 화면의 시작 애니메이션과 제목, 마스코트를 바꾸려면 로그인해 주세요.',
  calendar: '캘린더 순서와 색, 분류, 학회 마감을 설정하려면 로그인해 주세요.',
  background: '배경 이미지를 바꾸고 움직임 속도를 조절하려면 로그인해 주세요.',
  llm: 'API 키와 모델 설정은 로그인 후 이용할 수 있습니다.',
  storage: 'Supabase와 Vercel 용량과 사용량은 로그인한 사이트 주인만 볼 수 있습니다.',
};
function loginGate(tab) {
  return `<div class="settings-access"><img src="/mascot/login-required.webp" width="220" height="220" alt="자물쇠를 들고 로그인 필요 상태를 안내하는 마스코트" loading="lazy"><div><h2>로그인 후 이용할 수 있습니다</h2><p data-access-description>${descriptions[tab]}</p><a class="paper-btn primary" data-access-login href="/login?next=${encodeURIComponent('/settings#' + tab)}">로그인</a></div></div>`;
}
function ownerOnlyView(label) {
  return `<div class="settings-access settings-owner-only"><div><h2>편집 권한이 필요합니다</h2><p>${label}은 Editor 이상 계정에서만 볼 수 있습니다.</p></div></div>`;
}
function ownerOnly(label) {
  return `<div class="settings-access settings-owner-only"><div><h2>편집 권한이 필요합니다</h2><p>${label} 설정은 Editor 이상 계정에서만 사용할 수 있습니다.</p></div></div>`;
}
const mascotGroups = {
  basic: '인사와 기본',
  daily: '여행과 일상',
  work: '일하는 모습',
  poses: '방향과 포즈',
};
function shortcutsSettings() {
  const defaultIds = HOME_TOOLS.slice(0, MAX_HOME_SHORTCUTS)
    .map(tool => tool.id)
    .join(',');
  return `<section class="paper-setting-section home-shortcuts-settings" aria-labelledby="home-shortcuts-heading" data-home-shortcuts-settings data-default-shortcuts="${escapeHtml(defaultIds)}" data-max-shortcuts="${MAX_HOME_SHORTCUTS}">
      <div class="settings-section-title"><h2 id="home-shortcuts-heading">바로가기</h2><p>홈 화면에 표시할 도구를 최대 ${MAX_HOME_SHORTCUTS}개 고르고 순서를 정합니다.</p></div>
      <div class="home-shortcuts-order-wrap" data-shortcuts-order-wrap hidden>
        <p class="home-shortcuts-order-label">표시 순서</p>
        <ol class="home-shortcuts-order" data-shortcuts-order aria-label="선택한 바로가기 순서"></ol>
      </div>
      <fieldset class="home-shortcuts-grid" aria-label="도구 선택">${HOME_TOOLS.map(
        tool =>
          `<label class="home-shortcut-choice"><input type="checkbox" name="shortcut-tool" value="${escapeHtml(tool.id)}"><span>${escapeHtml(tool.title)}</span><small>${escapeHtml(tool.detail)}</small></label>`,
      ).join('')}</fieldset>
      <div class="paper-actions"><button class="paper-btn primary" type="button" data-shortcuts-save>바로가기 저장</button><button class="paper-btn" type="button" data-shortcuts-reset>기본값으로</button></div>
      <p class="paper-subtle" role="status" data-shortcuts-status></p>
    </section>`;
}
function mascotSettings() {
  const groups = Object.entries(mascotGroups)
    .map(([group, label]) => {
      const options = homeMascotOptions.filter(item => item.group === group);
      return options.length
        ? `<optgroup label="${label}">${options.map(item => `<option value="${escapeHtml(item.src)}">${escapeHtml(item.title)}</option>`).join('')}</optgroup>`
        : '';
    })
    .join('');
  return `<section class="mascot-settings" aria-labelledby="home-mascot-title" data-mascot-settings>
    <div class="settings-section-title"><h2 id="home-mascot-title">홈 마스코트</h2><p>이 브라우저에서 홈을 열 때 보일 모습을 고르세요.</p></div>
    <div class="mascot-settings-picker">
      <img class="mascot-settings-preview" src="/mascot/original.webp" width="120" height="120" alt="기본 마스코트" data-mascot-preview>
      <div class="mascot-settings-fields">
        <label class="paper-field" for="home-mascot">마스코트 모습</label>
        <select id="home-mascot"><option value="">기본 모습</option>${groups}</select>
        <div class="mascot-settings-actions"><button type="button" class="paper-btn" data-mascot-reset>기본으로 돌리기</button><a href="/personal/gallery">갤러리 둘러보기</a></div>
      </div>
    </div>
    <p class="paper-subtle mascot-settings-status" role="status" data-mascot-status></p>
  </section>`;
}
export function settingsPage({
  authenticated = false,
  manageHome = false,
  storageUsage = false,
  selectstarOnly = false,
  access = null,
} = {}) {
  const loading = label => `<p class="paper-subtle">${label} 설정을 불러오는 중입니다.</p>`;
  const content = (tab, label) => (authenticated ? loading(label) : loginGate(tab));
  const loginHref = tab => `/login?next=${encodeURIComponent('/settings#' + tab)}`;
  // Says plainly whether this browser is signed in, so an expired session is never a guess.
  const loginState = authenticated
    ? '<p class="settings-login-state" data-login-state="in"><span class="settings-login-dot" aria-hidden="true"></span><span data-login-state-text>로그인되어 있습니다</span></p>'
    : `<p class="settings-login-state" data-login-state="out"><span class="settings-login-dot" aria-hidden="true"></span><span data-login-state-text>로그인하지 않았습니다</span><a href="${loginHref('background')}" data-login-state-link>로그인</a></p>`;
  return shell(
    '설정',
    `<link rel="stylesheet" href="/paper.css"><link rel="stylesheet" href="/settings.css"><link rel="stylesheet" href="/home-mascot-settings.css"><link rel="stylesheet" href="/personal.css">${manageHome ? '<link rel="stylesheet" href="/calendar/calendar-settings.css">' : ''}<div class="paper-shell site-frame">
  ${authenticated ? privateHeader('/', '', access || (selectstarOnly ? {role: 'selectstar_reader'} : {isOwner: manageHome})) : publicHeader()}
  <main id="main" class="settings-main paper-main"><a class="paper-back" id="settings-return" href="/">← 돌아가기</a>
  <div class="settings-heading"><p class="paper-eyebrow">PREFERENCES</p><h1>설정</h1><p>화면 모드는 이 브라우저에 맞춰 누구나 고를 수 있고, 나머지는 로그인한 뒤 바꿀 수 있습니다.</p>${loginState}</div>
  <div class="settings-layout"><nav class="settings-nav" aria-label="설정 항목">
    <a href="#appearance" data-settings-tab="appearance">화면<span>Display</span></a>
    <a href="#home" data-settings-tab="home">홈 설정<span>Home</span></a><a href="#calendar" data-settings-tab="calendar">캘린더<span>Calendar</span></a>
    <a href="#background" data-settings-tab="background">배경<span>Background</span></a>
    <a href="#llm" data-settings-tab="llm">LLM 설정<span>Models</span></a><a href="#storage" data-settings-tab="storage">용량<span>Usage</span></a>
  </nav><div class="settings-content">
    <section id="appearance" class="settings-panel"><div class="settings-section-title"><h2>화면 모드</h2><p>이 브라우저에서 사용할 화면을 선택하세요.</p></div>
    <div class="appearance-options">${[
      ['light', '라이트', '밝고 선명하게'],
      ['dark', '다크', '차분한 어둠 속에서'],
      ['system', '시스템', '기기 설정에 맞춰서'],
    ]
      .map(
        ([v, n, d]) =>
          `<button type="button" class="appearance-option" data-theme-value="${v}" aria-pressed="false"><span class="appearance-sample sample-${v}" aria-hidden="true"><i></i><b></b><b></b></span><strong>${n}</strong><small>${d}</small></button>`,
      )
      .join('')}</div>
    <p class="paper-subtle" id="appearance-status" role="status"></p>
    <section class="paper-setting-section app-icon-settings" aria-labelledby="app-icon-heading">
      <div class="settings-section-title"><h2 id="app-icon-heading">앱 아이콘</h2><p>아이폰 홈 화면에 추가할 때 보일 아이콘을 이 기기에서 고릅니다.</p></div>
      <div class="app-icon-options">${[
        ['default', '내 버전', '기본 마스코트', '/apple-touch-icon.png'],
        ['ddyonning', '아내 버전', '뚀닝 마스코트', '/apple-touch-icon-ddyonning.png'],
      ]
        .map(
          ([v, n, d, src]) =>
            `<button type="button" class="appearance-option app-icon-option" data-app-icon-value="${v}" aria-pressed="false"><img class="app-icon-sample" src="${src}" width="72" height="72" alt="" aria-hidden="true"><strong>${n}</strong><small>${d}</small></button>`,
        )
        .join('')}</div>
      <p class="paper-subtle" id="app-icon-status" role="status"></p>
    </section></section>
    <section id="home" class="settings-panel" hidden>${
      manageHome
        ? `
    <div class="settings-section-title"><h2>시작 애니메이션</h2><p>홈 화면이 처음 나타날 때의 움직임을 설정합니다.</p></div>
    <label class="paper-field" for="home-motion">재생 방식</label><select id="home-motion" data-home-motion-select><option value="system">기기 설정 따르기</option><option value="on">켜기</option><option value="off">끄기</option></select>
    <p class="paper-subtle" id="home-motion-status" role="status"></p>
    <section class="paper-setting-section" aria-labelledby="home-title-settings-heading">
      <div class="settings-section-title"><h2 id="home-title-settings-heading">홈 제목</h2></div>
      <form data-default-home-title="${DEFAULT_HOME_TITLE}">
        <label class="paper-field"><span>표시할 문구</span><input name="home-title" type="text" value="${DEFAULT_HOME_TITLE}" placeholder="${DEFAULT_HOME_TITLE}" autocomplete="off"></label>
        <div class="paper-actions"><button class="paper-btn primary" type="submit">제목 저장</button><button class="paper-btn" type="button" data-home-title-reset>기본값으로</button></div>
        <p class="paper-subtle" role="status" data-home-title-status></p>
      </form>
    </section>
    ${shortcutsSettings()}
    ${mascotSettings()}`
        : authenticated
          ? ownerOnly('홈')
          : loginGate('home')
    }</section>
    <section id="calendar" class="settings-panel" hidden>${
      manageHome
        ? `
    <div class="settings-section-title"><h2>캘린더</h2><p>Calendar에서 캘린더가 놓이는 순서와 색, 월간 보기 정렬, Personal 분류, Paper에 넣을 학회 마감, 구글 캘린더 연동을 정합니다.<br>위에 있는 캘린더가 같은 시각의 일정과 종일 일정에서 먼저 보입니다.</p></div>
    <div class="cal-settings" data-calendar-settings aria-busy="true"><p class="paper-subtle">캘린더 설정을 불러오는 중입니다.</p></div>
    <section class="cal-settings cal-google" data-google-settings aria-labelledby="cal-google-title" aria-busy="true"><h3 id="cal-google-title">구글 캘린더 연동</h3><p class="paper-subtle">구글 캘린더 연동 상태를 불러오는 중입니다.</p></section>
    `
        : authenticated
          ? ownerOnly('캘린더')
          : loginGate('calendar')
    }</section>
    <section id="background" class="settings-panel" hidden>${
      manageHome
        ? `<div id="background-controls" class="background-settings" data-authenticated="${authenticated}">${content('background', '배경')}</div>`
        : authenticated
          ? ownerOnly('배경')
          : `<div id="background-controls" class="background-settings" data-authenticated="false">${loginGate('background')}</div>`
    }</section>
    <section id="llm" class="settings-panel" hidden>${
      manageHome
        ? `<div id="llm-app" data-authenticated="${authenticated}" aria-busy="${authenticated}">${content('llm', '모델')}</div>`
        : authenticated
          ? ownerOnly('LLM')
          : `<div id="llm-app" data-authenticated="false" aria-busy="false">${loginGate('llm')}</div>`
    }</section>
    <section id="storage" class="settings-panel" hidden>${
      storageUsage
        ? `<div class="settings-section-title storage-head"><div><h2>용량과 사용량</h2><p>Supabase와 Vercel에 쌓인 양입니다. 열 때 한 번 불러오고, 10분 동안은 저장해 둔 값을 보여 줍니다.</p></div><button type="button" class="paper-btn" data-storage-refresh>새로고침</button></div>
    <p class="paper-subtle" role="status" data-storage-status></p>
    <div class="storage-cards" data-storage-usage aria-busy="false"></div>`
        : authenticated
          ? ownerOnlyView('용량과 사용량')
          : loginGate('storage')
    }</section>
  </div></div></main>${footer()}</div>
  <template id="settings-login-template">${loginGate('llm')}</template>
  <div id="settings-status" class="paper-toast" role="status" aria-live="polite" hidden></div>
  ${manageHome ? '<script src="/home-title.js" defer></script><script src="/calendar/calendar-palette.js" defer></script><script src="/calendar/calendar-settings.js" defer></script><script src="/calendar/google-settings.js" defer></script>' : ''}<script src="/settings.js" defer></script>${storageUsage ? '<script src="/storage-usage.js" defer></script>' : ''}<script src="/appearance-settings.js" defer></script>`,
    'settings',
    {manageHome},
  );
}
