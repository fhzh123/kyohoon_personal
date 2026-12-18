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

  const toolsList = document.querySelector('[data-desk-tools]');
  const optionsTpl = document.querySelector('[data-desk-options]');
  if (toolsList && optionsTpl) {
    const options = Array.from(optionsTpl.content.children);
    const optionById = new Map(options.map(tool => [tool.dataset.tool, tool]));
    const MAX_SHORTCUTS = 5;
    const shortcutsKey = 'kyohoon-home-shortcuts-' + toolsList.dataset.deskProfile;
    const defaultIds = Array.from(toolsList.children, tool => tool.dataset.tool);

    function showTools(ids) {
      const tools = ids.map(id => optionById.get(id)).filter(Boolean);
      if (tools.length > 0 && tools.length <= MAX_SHORTCUTS) {
        toolsList.replaceChildren(...tools.map(tool => tool.cloneNode(true)));
      }
    }

    function applySavedShortcuts() {
      try {
        const raw = localStorage.getItem(shortcutsKey);
        if (!raw) {
          showTools(defaultIds);
          return;
        }
        const saved = JSON.parse(raw);
        if (Array.isArray(saved)) showTools(saved);
      } catch {}
    }

    applySavedShortcuts();
    window.addEventListener('storage', event => {
      if (event.key === shortcutsKey || event.key === null) applySavedShortcuts();
    });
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

  // Greeting: the default mascot waves once on arrival, then settles back into the standing
  // image. The clip is 3 seconds, plays once, and its first and last frames are blended into
  // the standing image at the same size and position, so the swap is not visible.
  const wave = '/mascot/wave.webp?v=2';
  const waveMs = 3000;
  const motion = document.documentElement.dataset.homeMotion;
  const motionAllowed =
    motion === 'on' ||
    (motion !== 'off' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  if (motionAllowed && original === '/mascot/original.webp' && selectedPose === original) {
    const greet = async () => {
      const clip = new Image();
      clip.src = wave;
      try {
        await clip.decode();
      } catch {
        return;
      }
      if (requestedPose !== original || mascot.getAttribute('src') !== original) return;
      mascot.src = wave;
      setTimeout(() => {
        if (mascot.getAttribute('src') === wave) void showPose(requestedPose);
      }, waveMs + 150);
    };
    if (document.readyState === 'complete') void greet();
    else window.addEventListener('load', () => void greet(), {once: true});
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
})();
