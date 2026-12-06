/* Settings > 캘린더 > 구글 캘린더 연동. Connects the owner's Google account, picks which site calendars
   are copied into the "kyohoon.app" Google calendar and which Google calendars are read back into Personal.
   Saved on its own, apart from the colour and order settings above it. */
(() => {
  'use strict';
  const root = document.querySelector('[data-google-settings]');
  if (!root) return;
  const esc = value =>
    String(value ?? '').replace(
      /[&<>"']/g,
      c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
    );
  const RESULTS = {
    connected:
      '구글 캘린더를 연결했습니다. 사이트의 일정을 kyohoon.app 캘린더로 보내기 시작했습니다.',
    denied: '구글에서 연결을 허용하지 않았습니다.',
    expired: '연결 요청이 만료되었습니다. 다시 눌러 주세요.',
    failed: '구글 캘린더를 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
    scopes: '구글 동의 화면에서 모든 권한에 체크해야 연결할 수 있습니다. 다시 연결해 주세요.',
    unconfigured: '서버에 구글 연동 설정이 아직 없습니다.',
    nokey: '서버에 PAPER_ENCRYPTION_KEY가 없어 구글 연결 정보를 안전하게 저장할 수 없습니다.',
  };
  const params = new URLSearchParams(location.search);
  let notice = RESULTS[params.get('google')] || '';
  if (params.has('google')) {
    params.delete('google');
    history.replaceState(
      null,
      '',
      location.pathname + (params.size ? '?' + params : '') + location.hash,
    );
  }
  let state = null,
    busy = false,
    confirmDisconnect = false;
  const fTime = new Intl.DateTimeFormat('ko-KR', {
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  async function api(method, path = '', payload) {
    const response = await fetch('/api/calendar/google' + path, {
      method,
      credentials: 'same-origin',
      headers: {'Content-Type': 'application/json', accept: 'application/json'},
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || '구글 캘린더 연동을 처리하지 못했습니다.');
    return result;
  }
  const lastSync = s =>
    !s?.at
      ? '아직 맞춘 적이 없습니다.'
      : s.ok
        ? `${fTime.format(new Date(s.at))}에 맞췄습니다.`
        : `${fTime.format(new Date(s.at))}: ${s.message || '맞추지 못했습니다.'}`;

  function body() {
    const s = state;
    if (!s.configured)
      return `<p class="paper-subtle">서버에 구글 OAuth 클라이언트(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET)가 아직 없습니다. README의 "구글 캘린더 연동" 순서대로 넣으면 이 자리에 연결 버튼이 생깁니다.</p>`;
    if (!s.connected)
      return `${s.message ? `<p class="cal-google-warn">${esc(s.message)}</p>` : ''}${s.encryptionReady ? '' : '<p class="cal-google-warn">서버에 PAPER_ENCRYPTION_KEY가 없어 연결 정보를 저장할 수 없습니다.</p>'}
      <a class="paper-btn primary" href="/api/calendar/google/connect" data-google-connect>구글 계정 연결</a>`;
    const push = s.push || {personal: true, paper: false},
      imports = new Set(s.imports || []);
    const calendars = s.calendars || [];
    return `<p class="cal-google-account">연결된 계정 <b>${esc(s.account || '구글 계정')}</b></p>
      ${s.message ? `<p class="cal-google-warn">${esc(s.message)}</p>` : ''}
      <fieldset class="cal-set-dl-box"><legend>구글로 보내기: ${esc(s.calendarName)} 캘린더</legend>
        <div class="cal-set-dl-kinds">
          <label class="cal-set-check" data-cal="personal"><input type="checkbox" data-google-push="personal"${push.personal ? ' checked' : ''}><span><b>Personal</b></span></label>
          <label class="cal-set-check" data-cal="paper"><input type="checkbox" data-google-push="paper"${push.paper ? ' checked' : ''}><span><b>Paper</b></span></label>
        </div>
      </fieldset>
      <fieldset class="cal-set-dl-box"><legend>구글에서 읽어 오기: Personal에 읽기 전용으로 보입니다</legend>
        ${calendars.length ? `<div class="cal-set-dl-kinds">${calendars.map(c => `<label class="cal-set-check" data-cal="personal"><input type="checkbox" data-google-import="${esc(c.id)}"${imports.has(c.id) ? ' checked' : ''}><span><b>${esc(c.name)}</b>${c.primary ? '<small>기본 캘린더</small>' : ''}</span></label>`).join('')}</div>` : '<p class="paper-subtle">읽어 올 수 있는 구글 캘린더가 없습니다.</p>'}
      </fieldset>
      <div class="cal-set-actions">
        <button type="button" class="paper-btn primary" data-google-save disabled>저장</button>
        <button type="button" class="paper-btn" data-google-sync>지금 맞추기</button>
        <button type="button" class="paper-btn" data-google-disconnect>${confirmDisconnect ? '한 번 더 누르면 연결을 끊습니다' : '연결 끊기'}</button>
      </div>
      <p class="paper-subtle" data-google-last>${esc(lastSync(s.status))}</p>`;
  }
  function render() {
    root.innerHTML = `<h3 id="cal-google-title">구글 캘린더 연동</h3>
      <p class="paper-subtle">Personal 일정을 구글 계정의 <b>kyohoon.app</b> 캘린더로 보내고(Paper는 켜면 함께), 고른 구글 캘린더의 일정을 Personal에 함께 보여 줍니다. 구글 캘린더를 읽는 Timeblocks 같은 앱에서도 보입니다. 보낸 일정은 이 사이트에서 고쳐 주세요. 구글에서 고치면 다음 동기화 때 사이트 내용으로 돌아갑니다.</p>
      ${body()}
      <p class="paper-subtle" role="status" data-google-status>${esc(notice)}</p>`;
  }
  const status = text => {
    notice = text;
    const n = root.querySelector('[data-google-status]');
    if (n) n.textContent = text;
  };
  const draft = () => ({
    push: {
      personal: !!root.querySelector('[data-google-push="personal"]')?.checked,
      paper: !!root.querySelector('[data-google-push="paper"]')?.checked,
    },
    imports: [...root.querySelectorAll('[data-google-import]:checked')].map(
      x => x.dataset.googleImport,
    ),
  });
  const savedDraft = () => ({
    push: {personal: state.push?.personal !== false, paper: state.push?.paper === true},
    imports: (state.calendars || [])
      .map(c => c.id)
      .filter(id => (state.imports || []).includes(id)),
  });

  root.addEventListener('change', () => {
    const save = root.querySelector('[data-google-save]');
    if (!save) return;
    const changed = JSON.stringify(draft()) !== JSON.stringify(savedDraft());
    save.disabled = !changed || busy;
    status(changed ? '저장하지 않은 변경이 있습니다.' : '');
  });
  root.addEventListener('click', async event => {
    const t = event.target.closest('button');
    if (!t || busy) return;
    const run = async (label, work, done) => {
      busy = true;
      root.querySelectorAll('button').forEach(b => {
        b.disabled = true;
      });
      status(label);
      try {
        state = await work();
        confirmDisconnect = false;
        notice = done;
      } catch (error) {
        notice = error.message;
      } finally {
        busy = false;
        render();
      }
    };
    if (t.matches('[data-google-save]'))
      return run(
        '저장하고 구글과 맞추는 중입니다.',
        () => api('PUT', '', draft()),
        '저장했습니다.',
      );
    if (t.matches('[data-google-sync]'))
      return run(
        '구글 캘린더와 맞추는 중입니다.',
        () => api('POST', '/sync'),
        '구글 캘린더와 맞췄습니다.',
      );
    if (t.matches('[data-google-disconnect]')) {
      if (!confirmDisconnect) {
        confirmDisconnect = true;
        render();
        root.querySelector('[data-google-disconnect]')?.focus();
        return;
      }
      return run(
        '연결을 끊는 중입니다.',
        () => api('POST', '/disconnect'),
        '연결을 끊었습니다. 구글에 있는 kyohoon.app 캘린더는 남아 있으니 필요 없으면 구글 캘린더에서 지워 주세요.',
      );
    }
  });

  (async () => {
    try {
      state = await api('GET');
      render();
    } catch (error) {
      root.innerHTML = `<h3>구글 캘린더 연동</h3><p class="paper-subtle">${esc(error.message)}</p>`;
    } finally {
      root.setAttribute('aria-busy', 'false');
    }
  })();
})();
