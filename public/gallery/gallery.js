(() => {
  'use strict';
  const DATA = JSON.parse(document.querySelector('#gallery-data').textContent),
    assets = DATA.assets,
    items = DATA.items,
    frames = DATA.frames,
    dirs = DATA.directions,
    $ = s => document.querySelector(s),
    esc = s =>
      String(s ?? '').replace(
        /[&<>"']/g,
        c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
      );
  const labels = {
      all: '전체',
      work: '일하는 모습',
      daily: '여행과 일상',
      basic: '인사와 기본',
      poses: '방향과 포즈',
      motion: '움직임',
    },
    grounds = {
      work: '#eaf0f9',
      daily: '#eef3ec',
      basic: '#f2efeb',
      poses: '#edf1f7',
      motion: '#eaf2f3',
    };
  const icons = {
    heart:
      '<svg viewBox="0 0 24 24"><path d="M20.7 5.8a5.5 5.5 0 0 0-7.8 0L12 6.9l-.9-1.1a5.5 5.5 0 0 0-7.8 7.8L12 22l8.7-8.4a5.5 5.5 0 0 0 0-7.8Z"/></svg>',
    download: '<svg viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>',
  };
  let selected = items[0],
    view = 'all',
    group = 'all',
    query = '',
    limit = 13,
    dir = 'down',
    frame = 0,
    playing = false,
    timer = null,
    bg = 'soft',
    toastTimer;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const KEY = 'kyohoon-gallery-favorites-v1';
  let favorites = new Set();
  try {
    favorites = new Set(
      JSON.parse(localStorage.getItem(KEY) || '[]').filter(id => items.some(i => i.id === id)),
    );
  } catch {}
  const asset = id => assets[id],
    // Pages show a light WebP copy; downloads and the enlarged view keep the original file.
    shown = id =>
      /\.png$/.test(assets[id].src) ? '/gallery/view/' + id + '.webp' : assets[id].src,
    size = n => (n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : (n / 1024).toFixed(0) + ' KB');
  function toast(text) {
    $('#toast').textContent = text;
    $('#toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($('#toast').hidden = true), 2600);
  }
  function filtered() {
    return items.filter(
      i =>
        (view !== 'favorites' || favorites.has(i.id)) &&
        (group === 'all' || i.group === group) &&
        (!query ||
          (i.title + ' ' + labels[i.group] + ' ' + asset(i.download).name)
            .toLowerCase()
            .includes(query.toLowerCase())),
    );
  }
  function choose(id, scroll = false) {
    const item = items.find(i => i.id === id);
    if (!item) return;
    pause();
    selected = item;
    if (item.direction) dir = item.direction;
    if (item.kind === 'animation') {
      view = 'walk';
      group = 'motion';
    } else if (view === 'rotate' || view === 'walk') {
      view = 'all';
    }
    frame = 0;
    renderSelection();
    renderGrid();
    if (scroll)
      $('#stage').scrollIntoView({behavior: reduced ? 'auto' : 'smooth', block: 'center'});
  }
  function renderedImage() {
    if (view === 'rotate') return frames[dir].idle;
    if (view === 'walk') return frames[dir].walk[frame];
    return selected.image;
  }
  function activeDownload() {
    if (view === 'rotate') return frames[dir].idle;
    if (view === 'walk') return frames[dir].walk[frame];
    return selected.download;
  }
  function renderSelection() {
    const current = asset(activeDownload()),
      id = renderedImage(),
      image = asset(id);
    $('#stage-image').src = shown(id);
    $('#stage-image').alt =
      view === 'rotate'
        ? frames[dir].label + ' 방향 마스코트'
        : view === 'walk'
          ? frames[dir].label + ' 방향 걷기 ' + (frame + 1)
          : selected.title;
    $('#stage-image').classList.toggle(
      'is-sheet',
      selected.id === 'site-walk' && view !== 'walk' && view !== 'rotate',
    );
    $('#selected-title').textContent =
      view === 'rotate'
        ? frames[dir].label + ' 보기'
        : view === 'walk'
          ? frames[dir].label + ' / 걷기'
          : selected.title;
    $('#selection-index').textContent =
      view === 'rotate'
        ? '8방향 / ' + String(dirs.indexOf(dir) + 1).padStart(2, '0')
        : view === 'walk'
          ? '걷기 프레임 / ' + String(frame + 1).padStart(2, '0') + ' · 04'
          : String(items.indexOf(selected) + 1).padStart(2, '0') + ' / ' + items.length;
    $('#selected-tags').innerHTML =
      '<span class="tag">' +
      esc(view === 'rotate' ? '8방향' : view === 'walk' ? '걷는 모습' : labels[selected.group]) +
      '</span><span class="tag">' +
      (view === 'walk' || view === 'rotate'
        ? 'PNG / 512px'
        : selected.kind === 'animation'
          ? '움직이는 WebP'
          : current.mime === 'image/png'
            ? 'PNG'
            : 'WebP') +
      '</span>';
    $('#file-format').textContent = current.mime.split('/')[1].toUpperCase();
    $('#file-dimensions').textContent = current.width
      ? current.width + ' × ' + current.height
      : '원본 크기';
    $('#file-size').textContent = size(current.bytes);
    $('#download-current').innerHTML =
      icons.download + (view === 'walk' ? '현재 프레임 받기' : '원본 이미지 받기');
    const favoriteId =
      view === 'rotate'
        ? frames[dir].idle
        : view === 'walk'
          ? frames[dir].walk[frame]
          : selected.id;
    $('#favorite-current').innerHTML = icons.heart;
    $('#favorite-current').setAttribute('aria-pressed', String(favorites.has(favoriteId)));
    $('#favorite-current').setAttribute(
      'aria-label',
      favorites.has(favoriteId) ? '이 이미지 좋아요 해제' : '이 이미지 좋아요',
    );
    $('#stage-mode-label').textContent =
      view === 'rotate' ? '8 DIRECTIONS' : view === 'walk' ? 'FRAME BY FRAME' : 'SELECTED IMAGE';
    $('#stage-hint').textContent =
      view === 'rotate'
        ? '좌우로 끌거나 화살표로 돌려보세요.'
        : view === 'walk'
          ? playing
            ? '4개의 프레임을 이어 재생하고 있어요.'
            : '한 장씩 확인하거나 걷기를 재생하세요.'
          : '마음에 드는 모습을 골라 크게 보세요.';
    $('#motion-panel').hidden = !['rotate', 'walk'].includes(view);
    $('#play-motion').hidden = view !== 'walk';
    $('#step-frame').hidden = view !== 'walk';
    $('#motion-speed').closest('label').hidden = view !== 'walk';
    $('#play-motion').textContent = playing ? '일시정지' : '걷기 재생';
    $('#direction-label').textContent = frames[dir].label + ' / 방향 고르기';
    $('#direction-controls').innerHTML = dirs
      .map(
        (d, i) =>
          '<button type="button" data-direction="' +
          d +
          '" title="' +
          frames[d].label +
          '" aria-label="' +
          frames[d].label +
          ' 방향" aria-pressed="' +
          (d === dir) +
          '">' +
          ['↓', '↙', '←', '↖', '↑', '↗', '→', '↘'][i] +
          '</button>',
      )
      .join('');
    $('#related-images').innerHTML = items
      .filter(i => i.id !== selected.id && i.group === selected.group)
      .slice(0, 3)
      .map(
        i =>
          '<button type="button" data-related="' +
          i.id +
          '" aria-label="' +
          esc(i.title) +
          ' 보기"><img src="' +
          shown(i.image) +
          '" alt="" loading="lazy"></button>',
      )
      .join('');
    document
      .querySelectorAll('[data-view]')
      .forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
    $('#favorite-count').textContent = favorites.size;
    $('#download-favorites').disabled = !favorites.size;
  }
  function renderGrid() {
    const list = filtered();
    $('#filtered-count').textContent = list.length + '개';
    $('#collection-title').firstChild.textContent =
      view === 'favorites' ? '좋아하는 모습 ' : '모든 모습 ';
    $('#collection-filters').innerHTML = Object.entries(labels)
      .map(([key, label]) => {
        const count = items.filter(
          i => (key === 'all' || i.group === key) && (view !== 'favorites' || favorites.has(i.id)),
        ).length;
        return (
          '<button type="button" data-group="' +
          key +
          '" aria-pressed="' +
          (group === key) +
          '">' +
          label +
          '<small>' +
          count +
          '</small></button>'
        );
      })
      .join('');
    $('#gallery-grid').innerHTML = list.length
      ? list
          .slice(0, limit)
          .map(
            (i, index) =>
              '<article class="art-card ' +
              (index === 0 && group !== 'poses' ? 'featured ' : '') +
              (selected.id === i.id ? 'is-selected' : '') +
              '" data-card="' +
              i.id +
              '"><button type="button" class="favorite-small" data-favorite="' +
              i.id +
              '" aria-label="' +
              esc(i.title) +
              ' 좋아요" aria-pressed="' +
              favorites.has(i.id) +
              '">' +
              icons.heart +
              '</button><button type="button" class="card-open" data-open="' +
              i.id +
              '" aria-label="' +
              esc(i.title) +
              ' 크게 보기"><span class="card-image" style="--art-ground:' +
              grounds[i.group] +
              '"><img src="' +
              shown(i.image) +
              '" alt="' +
              esc(i.title) +
              '" loading="lazy" width="512" height="512"></span><span class="card-copy"><strong>' +
              esc(i.title) +
              '</strong><small>' +
              labels[i.group] +
              ' / ' +
              asset(i.download).mime.split('/')[1].toUpperCase() +
              '</small></span></button><button type="button" class="mini-download" data-download="' +
              i.download +
              '" aria-label="' +
              esc(i.title) +
              ' 내려받기" title="원본 받기">' +
              icons.download +
              '</button></article>',
          )
          .join('')
      : '<div class="empty">' +
        (view === 'favorites'
          ? '하트를 눌러 좋아하는 모습을 모아보세요.'
          : '이 조건의 이미지가 없어요. 다른 분류나 검색어로 찾아보세요.') +
        '</div>';
    $('#load-more').hidden = list.length <= limit;
    $('#load-more').textContent =
      '이미지 더 보기 (' + Math.min(limit, list.length) + ' / ' + list.length + ')';
  }
  function toggleFavorite(id) {
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);
    try {
      localStorage.setItem(KEY, JSON.stringify([...favorites]));
    } catch {
      toast('브라우저 저장을 사용할 수 없어 이 화면에서만 보관됩니다.');
    }
    renderSelection();
    renderGrid();
  }
  const byteCache = new Map();
  async function bytesOf(id) {
    if (!byteCache.has(id))
      byteCache.set(
        id,
        fetch(asset(id).src)
          .then(async response => {
            if (!response.ok) throw new Error('Image download failed');
            const bytes = new Uint8Array(await response.arrayBuffer());
            if (bytes.length !== asset(id).bytes) throw new Error('Incomplete image download');
            return bytes;
          })
          .catch(error => {
            byteCache.delete(id);
            throw error;
          }),
      );
    return byteCache.get(id);
  }
  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  async function download(id) {
    try {
      const a = asset(id);
      saveBlob(new Blob([await bytesOf(id)], {type: a.mime}), a.name);
      toast('원본 이미지 다운로드를 시작했습니다.');
    } catch {
      toast('이미지를 내려받지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  }
  function pause() {
    playing = false;
    clearInterval(timer);
    timer = null;
    if ($('#play-motion')) $('#play-motion').textContent = '걷기 재생';
  }
  function play() {
    if (playing) {
      pause();
      renderSelection();
      return;
    }
    playing = true;
    timer = setInterval(
      () => {
        frame = (frame + 1) % 4;
        renderSelection();
      },
      1000 / Number($('#motion-speed').value),
    );
    renderSelection();
  }
  function setDirection(value) {
    if (!dirs.includes(value)) return;
    dir = value;
    frame = 0;
    renderSelection();
  }
  function moveSelection(delta) {
    if (view === 'rotate' || view === 'walk') {
      setDirection(dirs[(dirs.indexOf(dir) + delta + 8) % 8]);
      return;
    }
    const list = filtered(),
      index = list.findIndex(i => i.id === selected.id);
    if (list.length) choose(list[(Math.max(0, index) + delta + list.length) % list.length].id);
  }
  function openDialog() {
    pause();
    renderSelection();
    const a = asset(activeDownload());
    $('#dialog-title').textContent = $('#selected-title').textContent;
    $('#dialog-image').src = asset(renderedImage()).src;
    $('#dialog-image').alt = $('#selected-title').textContent;
    $('#dialog-filename').textContent = a.name + ' / ' + size(a.bytes);
    $('#image-dialog').showModal();
  }
  const table = Uint32Array.from({length: 256}, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  function crc32(bytes) {
    let c = 0xffffffff;
    for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function zip(entries) {
    const parts = [],
      central = [];
    let offset = 0,
      centralSize = 0;
    for (const entry of entries) {
      const name = new TextEncoder().encode(entry.name),
        bytes = entry.bytes,
        crc = crc32(bytes),
        local = new Uint8Array(30 + name.length),
        v = new DataView(local.buffer);
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, 20, true);
      v.setUint16(6, 0x800, true);
      v.setUint32(14, crc, true);
      v.setUint32(18, bytes.length, true);
      v.setUint32(22, bytes.length, true);
      v.setUint16(26, name.length, true);
      local.set(name, 30);
      parts.push(local, bytes);
      const cd = new Uint8Array(46 + name.length),
        cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x800, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, bytes.length, true);
      cv.setUint32(24, bytes.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint32(42, offset, true);
      cd.set(name, 46);
      central.push(cd);
      centralSize += cd.length;
      offset += local.length + bytes.length;
    }
    const end = new Uint8Array(22),
      ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end], {type: 'application/zip'});
  }
  $('#total-count').textContent = items.length;
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const d = button.dataset;
    if (d.view) {
      pause();
      view = d.view;
      group = view === 'rotate' ? 'poses' : view === 'walk' ? 'motion' : 'all';
      limit = 13;
      frame = 0;
      renderSelection();
      renderGrid();
    } else if (d.group) {
      group = d.group;
      limit = 13;
      renderGrid();
    } else if (d.open) {
      choose(d.open, true);
    } else if (d.related) {
      choose(d.related);
    } else if (d.favorite) {
      toggleFavorite(d.favorite);
    } else if (d.download) {
      download(d.download);
    } else if (d.direction) {
      setDirection(d.direction);
    } else if (d.bg) {
      bg = d.bg;
      $('#stage').dataset.background = bg;
      document
        .querySelectorAll('[data-bg]')
        .forEach(b => b.setAttribute('aria-pressed', String(b.dataset.bg === bg)));
    }
  });
  $('#favorite-current').onclick = () =>
    toggleFavorite(
      view === 'rotate'
        ? frames[dir].idle
        : view === 'walk'
          ? frames[dir].walk[frame]
          : selected.id,
    );
  $('#download-current').onclick = () => download(activeDownload());
  $('#previous-image').onclick = () => moveSelection(-1);
  $('#next-image').onclick = () => moveSelection(1);
  $('#zoom-image').onclick = openDialog;
  $('#dialog-close').onclick = () => $('#image-dialog').close();
  $('#dialog-download').onclick = () => download(activeDownload());
  $('#image-dialog').onclick = event => {
    if (event.target === $('#image-dialog')) {
      const r = event.target.getBoundingClientRect();
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      )
        event.target.close();
    }
  };
  $('#search-images').oninput = event => {
    query = event.target.value;
    limit = 13;
    renderGrid();
  };
  $('#load-more').onclick = () => {
    limit += 16;
    renderGrid();
  };
  $('#play-motion').onclick = play;
  $('#step-frame').onclick = () => {
    pause();
    frame = (frame + 1) % 4;
    renderSelection();
  };
  $('#motion-speed').onchange = () => {
    if (playing) {
      pause();
      play();
    }
  };
  $('#download-motion').onclick = () => download(frames[dir].animation);
  $('#download-sheet').onclick = () => download(DATA.sheet);
  $('#download-favorites').onclick = async () => {
    const ids = [...favorites].map(id => items.find(i => i.id === id)).filter(Boolean);
    if (!ids.length) return;
    const button = $('#download-favorites');
    button.disabled = true;
    button.textContent = '이미지 준비 중…';
    try {
      const entries = await Promise.all(
        ids.map(async (item, i) => ({
          name: String(i + 1).padStart(2, '0') + '-' + asset(item.download).name,
          bytes: await bytesOf(item.download),
        })),
      );
      saveBlob(zip(entries), 'mascot-favorites.zip');
      toast(ids.length + '개의 원본을 ZIP으로 내려받습니다.');
    } catch {
      toast('이미지를 모으지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      button.disabled = !favorites.size;
      button.textContent = '좋아요 모아 받기';
    }
  };
  $('#stage').onkeydown = event => {
    if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      moveSelection(event.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  let dragStart = null;
  $('#stage').onpointerdown = e => {
    if (!['rotate', 'walk'].includes(view)) return;
    dragStart = {x: e.clientX, y: e.clientY, index: dirs.indexOf(dir)};
  };
  $('#stage').onpointermove = e => {
    if (!dragStart) return;
    const dx = e.clientX - dragStart.x,
      dy = e.clientY - dragStart.y;
    if (Math.abs(dx) < 24 || Math.abs(dy) > Math.abs(dx)) return;
    const n = Math.round(dx / 55);
    setDirection(dirs[(((dragStart.index - n) % 8) + 8) % 8]);
  };
  for (const name of ['pointerup', 'pointercancel', 'pointerleave'])
    $('#stage').addEventListener(name, () => (dragStart = null));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pause();
      renderSelection();
    }
  });
  window.addEventListener('pagehide', pause);
  window.MascotGallery = {
    getState: () => ({
      view,
      group,
      selected: selected.id,
      direction: dir,
      frame,
      playing,
      favorites: [...favorites],
    }),
    zip,
    bytesOf,
    assetCount: items.length,
  };
  renderSelection();
  renderGrid();
})();
