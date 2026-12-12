(() => {
  const target = document.querySelector('[data-default-home-title]');
  if (!target) return;

  const key = 'kyohoon-home-title';
  const defaultTitle = target.dataset.defaultHomeTitle;
  const normalize = value => value?.trim() || defaultTitle;
  let title = defaultTitle;
  try {
    title = normalize(localStorage.getItem(key));
  } catch {}

  if (target.matches('h1')) {
    const text = target.querySelector('[data-home-title-text]');
    const period = target.querySelector('[data-home-title-period]');
    const render = value => {
      const hasPeriod = value.endsWith('.');
      text.textContent = hasPeriod ? value.slice(0, -1) : value;
      period.hidden = !hasPeriod;
    };
    render(title);
    addEventListener('storage', event => {
      if (event.key === key || event.key === null) render(normalize(event.newValue));
    });
    return;
  }

  const input = target.elements.namedItem('home-title');
  const reset = target.querySelector('[data-home-title-reset]');
  const status = target.querySelector('[data-home-title-status]');
  input.value = title;

  function save(value) {
    const next = normalize(value);
    try {
      if (next === defaultTitle) localStorage.removeItem(key);
      else localStorage.setItem(key, next);
    } catch {
      status.textContent = '이 브라우저에 제목을 저장할 수 없어요.';
      return;
    }
    input.value = next;
    status.textContent =
      next === defaultTitle ? '기본 제목을 적용했어요.' : '홈 제목을 저장했어요.';
  }

  input.addEventListener('input', () => {
    status.textContent = '';
  });
  target.addEventListener('submit', event => {
    event.preventDefault();
    save(input.value);
  });
  reset.addEventListener('click', () => save(defaultTitle));
})();

(() => {
  const root = document.querySelector('[data-home-shortcuts-settings]');
  if (!root) return;

  const key = 'kyohoon-home-shortcuts-full';
  const maxShortcuts = Number(root.dataset.maxShortcuts) || 5;
  const defaultIds = (root.dataset.defaultShortcuts || '').split(',').filter(Boolean);
  const choices = Array.from(root.querySelectorAll('input[name="shortcut-tool"]'));
  const validIds = new Set(choices.map(c => c.value));
  const titleById = new Map(
    choices.map(c => [c.value, c.closest('label')?.querySelector('span')?.textContent || c.value]),
  );
  const orderWrap = root.querySelector('[data-shortcuts-order-wrap]');
  const orderList = root.querySelector('[data-shortcuts-order]');
  const saveBtn = root.querySelector('[data-shortcuts-save]');
  const resetBtn = root.querySelector('[data-shortcuts-reset]');
  const status = root.querySelector('[data-shortcuts-status]');
  let draftOrder = [];

  function loadSaved() {
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(saved)) {
        const filtered = saved.filter(id => validIds.has(id)).slice(0, maxShortcuts);
        if (filtered.length) return filtered;
      }
    } catch {}
    return [...defaultIds];
  }

  function renderOrder() {
    orderWrap.hidden = draftOrder.length === 0;
    orderList.replaceChildren(
      ...draftOrder.map((id, index) => {
        const item = document.createElement('li');
        item.className = 'home-shortcuts-order-item';
        item.dataset.toolId = id;
        const rank = document.createElement('span');
        rank.className = 'home-shortcuts-order-rank';
        rank.textContent = String(index + 1);
        const name = document.createElement('span');
        name.className = 'home-shortcuts-order-name';
        name.textContent = titleById.get(id) || id;
        const actions = document.createElement('span');
        actions.className = 'home-shortcuts-order-moves';
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'home-shortcuts-move';
        up.dataset.move = 'up';
        up.setAttribute('aria-label', (titleById.get(id) || id) + ' 위로 이동');
        up.textContent = '↑';
        up.disabled = index === 0;
        const down = document.createElement('button');
        down.type = 'button';
        down.className = 'home-shortcuts-move';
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

  function syncChoices() {
    choices.forEach(c => {
      c.checked = draftOrder.includes(c.value);
    });
    renderOrder();
  }

  draftOrder = loadSaved();
  syncChoices();

  root.addEventListener('change', event => {
    const input = event.target;
    if (!input?.matches?.('input[name="shortcut-tool"]')) return;
    if (input.checked) {
      if (!draftOrder.includes(input.value)) draftOrder.push(input.value);
    } else {
      draftOrder = draftOrder.filter(id => id !== input.value);
    }
    renderOrder();
    status.textContent = '';
  });

  orderList.addEventListener('click', event => {
    const button = event.target.closest?.('.home-shortcuts-move');
    if (!button) return;
    const item = button.closest('[data-tool-id]');
    const index = draftOrder.indexOf(item?.dataset.toolId);
    if (index < 0) return;
    const target = button.dataset.move === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= draftOrder.length) return;
    [draftOrder[index], draftOrder[target]] = [draftOrder[target], draftOrder[index]];
    renderOrder();
    status.textContent = '';
  });

  saveBtn.addEventListener('click', () => {
    const selected = draftOrder.filter(id => validIds.has(id));
    if (selected.length < 1 || selected.length > maxShortcuts) {
      status.textContent = '도구를 1개에서 ' + maxShortcuts + '개까지 선택해 주세요.';
      return;
    }
    try {
      localStorage.setItem(key, JSON.stringify(selected));
    } catch {
      status.textContent = '이 브라우저에 바로가기를 저장할 수 없어요.';
      return;
    }
    status.textContent = '홈 바로가기를 저장했어요.';
  });

  resetBtn.addEventListener('click', () => {
    draftOrder = [...defaultIds];
    try {
      localStorage.removeItem(key);
    } catch {}
    syncChoices();
    status.textContent = '기본 바로가기로 돌렸어요.';
  });
})();
