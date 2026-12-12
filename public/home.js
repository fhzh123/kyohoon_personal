(() => {
  const date = document.querySelector('[data-desk-date]');
  const now = new Date();
  const today = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });
  date.dateTime = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul'}).format(now);
  date.textContent = today.format(now);

  const weatherLine = document.querySelector('[data-desk-weather]');
  const forecastBubble = document.querySelector('[data-desk-forecast]');
  const weatherSource = document.querySelector('[data-desk-weather-source]');
  const tomorrowLine = document.querySelector('[data-desk-weather-tomorrow]');
  let forecastDismissed = false;
  // A line about the owner's own appointment wins over the weather line once it arrives.
  let planShown = false;
  function dismissForecast() {
    forecastDismissed = true;
    forecastBubble.hidden = true;
  }

  const showWeather = (line, message, hasData = false) => {
    weatherLine.textContent = line;
    weatherLine.hidden = false;
    if (!forecastDismissed && !planShown) {
      forecastBubble.textContent = message;
      forecastBubble.hidden = false;
    }
    weatherSource.hidden = !hasData;
  };
  // Tomorrow sits right after today's line: "내일 흐림 -2°~5°".
  const showTomorrow = tomorrow => {
    if (!tomorrow?.condition) {
      tomorrowLine.hidden = true;
      return;
    }
    const {low, high} = tomorrow;
    const range =
      Number.isFinite(low) && Number.isFinite(high)
        ? ' ' + low + '°~' + high + '°'
        : Number.isFinite(high)
          ? ' 최고 ' + high + '°'
          : Number.isFinite(low)
            ? ' 최저 ' + low + '°'
            : '';
    tomorrowLine.textContent = '내일 ' + tomorrow.condition + range;
    tomorrowLine.hidden = false;
  };

  showWeather('서울 날씨 불러오는 중', '내일 날씨를 확인하고 있어요.');
  const weatherUrl = '/api/home-weather?date=' + encodeURIComponent(date.dateTime);
  // Protected Vercel previews require the same-origin cookie on the API request.
  fetch(weatherUrl, {credentials: 'same-origin', signal: AbortSignal.timeout?.(8000)})
    .then(response => (response.ok ? response.json() : null))
    .then(weather => {
      if (weather?.date !== date.dateTime) throw new Error('Weather unavailable');
      const line =
        weather.condition && Number.isFinite(weather.temperature)
          ? weather.city + ' · ' + weather.condition + ' ' + weather.temperature + '°'
          : '서울 현재 날씨를 확인할 수 없어요';
      showWeather(line, weather.message || '내일 날씨를 아직 못 가져왔어요.', true);
      showTomorrow(weather.tomorrow);
    })
    .catch(() => showWeather('서울 날씨를 불러오지 못했어요', '내일 예보를 아직 못 가져왔어요.'));

  // Only the owner's page asks; the answer is private and never cached.
  if (document.documentElement.hasAttribute('data-manage-home')) {
    fetch('/api/home-plan', {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout?.(10000),
    })
      .then(response => (response.ok ? response.json() : null))
      .then(plan => {
        if (plan?.date !== date.dateTime || typeof plan.message !== 'string' || !plan.message)
          return;
        planShown = true;
        // Phones get the short line, since the bubble sits over a small mascot there.
        const narrow = window.matchMedia?.('(max-width: 580px)');
        const showPlan = () => {
          if (forecastDismissed) return;
          forecastBubble.textContent =
            narrow?.matches && typeof plan.short === 'string' && plan.short
              ? plan.short
              : plan.message;
          forecastBubble.hidden = false;
        };
        showPlan();
        narrow?.addEventListener?.('change', showPlan);
      })
      .catch(() => {});
  }

  const edit = document.querySelector('[data-desk-edit]');
  const dialog = document.querySelector('[data-desk-dialog]');
  if (edit && dialog) {
    const list = document.querySelector('[data-desk-tools]');
    const options = Array.from(document.querySelector('[data-desk-options]').content.children);
    const optionById = new Map(options.map(tool => [tool.dataset.tool, tool]));
    const choices = Array.from(dialog.querySelectorAll('input[name="tool"]'));
    const titleById = new Map(
      choices.map(choice => [
        choice.value,
        choice.closest('label')?.querySelector('span')?.textContent || choice.value,
      ]),
    );
    const orderWrap = dialog.querySelector('[data-desk-order-wrap]');
    const orderList = dialog.querySelector('[data-desk-order]');
    const error = dialog.querySelector('.desk-dialog-error');
    const MAX_SHORTCUTS = 5;
    const shortcutsKey = 'kyohoon-home-shortcuts-' + list.dataset.deskProfile;
    let draftOrder = [];

    function showTools(ids) {
      const tools = ids.map(id => optionById.get(id)).filter(Boolean);
      if (tools.length > 0 && tools.length <= MAX_SHORTCUTS) {
        list.replaceChildren(...tools.map(tool => tool.cloneNode(true)));
      }
    }

    function renderOrder() {
      if (!orderWrap || !orderList) return;
      orderWrap.hidden = draftOrder.length === 0;
      orderList.replaceChildren(
        ...draftOrder.map((id, index) => {
          const item = document.createElement('li');
          item.className = 'desk-order-item';
          item.dataset.toolId = id;
          const rank = document.createElement('span');
          rank.className = 'desk-order-rank';
          rank.textContent = String(index + 1);
          const name = document.createElement('span');
          name.className = 'desk-order-name';
          name.textContent = titleById.get(id) || id;
          const actions = document.createElement('span');
          actions.className = 'desk-order-moves';
          const up = document.createElement('button');
          up.type = 'button';
          up.className = 'desk-order-move';
          up.dataset.move = 'up';
          up.setAttribute('aria-label', (titleById.get(id) || id) + ' 위로 이동');
          up.textContent = '↑';
          up.disabled = index === 0;
          const down = document.createElement('button');
          down.type = 'button';
          down.className = 'desk-order-move';
          down.dataset.move = 'down';
          down.setAttribute('aria-label', (titleById.get(id) || id) + ' 아래로 이동');
          down.textContent = '↓';
          down.disabled = index === draftOrder.length - 1;
          actions.append(up, down);
          item.append(rank, name, actions);
          return item;
        }),
      );
    }

    try {
      const saved = JSON.parse(localStorage.getItem(shortcutsKey));
      if (Array.isArray(saved)) showTools(saved);
    } catch {}

    if (typeof dialog.showModal === 'function') {
      edit.hidden = false;
      edit.addEventListener('click', () => {
        const visible = Array.from(list.children, tool => tool.dataset.tool);
        draftOrder = visible.filter(id => optionById.has(id));
        choices.forEach(choice => {
          choice.checked = draftOrder.includes(choice.value);
        });
        renderOrder();
        error.textContent = '';
        dialog.showModal();
      });
      dialog.addEventListener('change', event => {
        const input = event.target;
        if (input?.matches?.('input[name="tool"]')) {
          if (input.checked) {
            if (!draftOrder.includes(input.value)) draftOrder.push(input.value);
          } else {
            draftOrder = draftOrder.filter(id => id !== input.value);
          }
          renderOrder();
        }
        error.textContent = '';
      });
      orderList?.addEventListener('click', event => {
        const button = event.target.closest?.('.desk-order-move');
        if (!button) return;
        const item = button.closest('[data-tool-id]');
        const index = draftOrder.indexOf(item?.dataset.toolId);
        if (index < 0) return;
        const target = button.dataset.move === 'up' ? index - 1 : index + 1;
        if (target < 0 || target >= draftOrder.length) return;
        [draftOrder[index], draftOrder[target]] = [draftOrder[target], draftOrder[index]];
        renderOrder();
      });
      dialog.querySelector('form').addEventListener('submit', event => {
        if (event.submitter?.value === 'cancel') return;
        const selected = draftOrder.filter(id => optionById.has(id));
        event.preventDefault();
        if (selected.length < 1 || selected.length > MAX_SHORTCUTS) {
          error.textContent = '도구를 1개에서 ' + MAX_SHORTCUTS + '개까지 선택해 주세요.';
          return;
        }
        try {
          localStorage.setItem(shortcutsKey, JSON.stringify(selected));
        } catch {
          error.textContent = '이 브라우저에 바로가기를 저장할 수 없어요.';
          return;
        }
        showTools(selected);
        dialog.close();
      });
    }
  }

  const recent = document.querySelector('[data-desk-recent]');
  if (recent) {
    const link = recent.querySelector('a');
    const timeFormat = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
    let showedLocal = false;
    try {
      const raw = localStorage.getItem('kyohoon-last-feature');
      const last = raw ? JSON.parse(raw) : null;
      if (
        last &&
        typeof last.href === 'string' &&
        /^\/(?!\/)[^\s\\<>"]*$/.test(last.href) &&
        typeof last.title === 'string' &&
        last.title.trim()
      ) {
        const visited = new Date(last.visitedAt);
        const detail =
          typeof last.detail === 'string' && last.detail.trim() ? last.detail.trim() : '최근 방문';
        link.href = last.href;
        link.querySelector('strong').textContent = last.title.trim();
        link.querySelector('small').textContent = Number.isNaN(visited.valueOf())
          ? detail
          : detail + ' · ' + timeFormat.format(visited) + ' 방문';
        showedLocal = true;
      }
    } catch {}
    if (!showedLocal) {
      fetch('/api/paper/recent', {cache: 'no-store'})
        .then(response => (response.ok ? response.json() : null))
        .then(result => {
          const project = result?.project;
          if (
            !project ||
            !['review', 'rebuttal'].includes(project.type) ||
            !/^[0-9a-f-]{36}$/i.test(project.id) ||
            !project.title
          )
            return;
          const updated = new Date(project.updated_at);
          const label = project.type === 'review' ? '논문 리뷰' : '논문 리뷰탈';
          link.href = '/paper#' + project.type + '/' + project.id;
          link.querySelector('strong').textContent = project.title;
          link.querySelector('small').textContent = Number.isNaN(updated.valueOf())
            ? label
            : label + ' · ' + timeFormat.format(updated) + ' 저장';
        })
        .catch(() => {});
    }
  }

  const stage = document.querySelector('[data-home-stage]');
  const nav = document.querySelector('.home-spaces');
  const mascot = stage.querySelector('[data-default-pose]');
  const poke = stage.querySelector('[data-desk-poke]');
  const feedback = stage.querySelector('.desk-poke-feedback');
  const announcement = stage.querySelector('[data-desk-announce]');
  const changePose = stage.querySelector('[data-desk-pose]');
  const links = Array.from(nav.querySelectorAll('[data-pose]'));
  const original = mascot.getAttribute('src');
  const wardrobe = [original, ...links.map(link => link.dataset.pose)];
  const poseKey = 'kyohoon-home-mascot';
  const validPose = src =>
    typeof src === 'string' &&
    /^\/(?:mascot|gallery\/assets)\/[\w-]+\.(?:png|webp|jpg)$/i.test(src);
  const poseCache = new Map();
  let selectedPose = original;
  let requestedPose = original;
  let feedbackTimer;

  async function showPose(src) {
    requestedPose = src;
    if (mascot.getAttribute('src') === src) return;
    if (!poseCache.has(src)) {
      const image = new Image();
      image.src = src;
      poseCache.set(
        src,
        image.decode().then(
          () => true,
          () => {
            poseCache.delete(src);
            return false;
          },
        ),
      );
    }
    if ((await poseCache.get(src)) && requestedPose === src) mascot.src = src;
  }

  if (changePose) {
    try {
      const saved = localStorage.getItem(poseKey);
      if (validPose(saved)) selectedPose = saved;
    } catch {}
    void showPose(selectedPose);

    window.addEventListener('storage', event => {
      if (event.key !== poseKey && event.key !== null) return;
      const src = event.newValue;
      selectedPose = validPose(src) ? src : original;
      dismissForecast();
      void showPose(selectedPose);
    });

    changePose.hidden = false;
    changePose.addEventListener('click', () => {
      selectedPose = wardrobe[(wardrobe.indexOf(selectedPose) + 1) % wardrobe.length];
      try {
        if (selectedPose === original) localStorage.removeItem(poseKey);
        else localStorage.setItem(poseKey, selectedPose);
      } catch {}
      dismissForecast();
      void showPose(selectedPose);
    });
  }

  for (const link of links) {
    const previewPose = () => {
      dismissForecast();
      void showPose(link.dataset.pose);
    };
    link.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'touch') previewPose();
    });
    link.addEventListener('focus', previewPose);
  }
  nav.addEventListener(
    'pointerleave',
    () => void showPose(document.activeElement?.dataset.pose || selectedPose),
  );
  nav.addEventListener('focusout', event => {
    if (!nav.contains(event.relatedTarget)) void showPose(selectedPose);
  });

  poke.disabled = false;
  poke.addEventListener('click', event => {
    dismissForecast();
    const bounds = poke.getBoundingClientRect();
    const x = event.detail ? (event.clientX - bounds.left) / bounds.width : 0.76;
    const y = event.detail ? (event.clientY - bounds.top) / bounds.height : 0.3;
    poke.style.setProperty('--poke-x', Math.min(0.83, Math.max(0.17, x)) * 100 + '%');
    poke.style.setProperty('--poke-y', Math.max(0.24, y) * 100 + '%');
    clearTimeout(feedbackTimer);
    poke.classList.remove('is-poked');
    void poke.offsetWidth;
    poke.classList.add('is-poked');
    feedback.hidden = false;
    announcement.textContent = '콕!';
    feedbackTimer = setTimeout(() => {
      feedback.hidden = true;
      announcement.textContent = '';
      poke.classList.remove('is-poked');
    }, 700);
  });
})();
