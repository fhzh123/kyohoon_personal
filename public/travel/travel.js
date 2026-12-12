(async () => {
  const root = document.getElementById('travel-app'),
    $ = s => root.querySelector(s),
    $$ = s => [...root.querySelectorAll(s)],
    stage = $('[data-stage]'),
    canvas = $('[data-globe]'),
    ctx = canvas.getContext('2d');
  try {
    if (!window.d3 || !window.topojson) throw Error('지도 라이브러리를 불러오지 못했습니다.');
    const api = async (url, method = 'GET', body) => {
      const r = await fetch(url, {
        method,
        credentials: 'same-origin',
        headers: body ? {'Content-Type': 'application/json'} : {},
        ...(body ? {body: JSON.stringify(body)} : {}),
      });
      const value = await r.json().catch(() => ({error: '응답을 읽지 못했습니다.'}));
      if (!r.ok)
        throw Object.assign(Error(value.error || '요청을 처리하지 못했습니다.'), {
          status: r.status,
        });
      return value;
    };
    const loadTopology = async () => {
      const r = await fetch('/travel/world-regions.topo.bin');
      if (!r.ok) throw Error('지도를 불러오지 못했습니다.');
      return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
    };
    const [topology, bootstrap] = await Promise.all([loadTopology(), api('/api/travel/bootstrap')]);
    const object = Object.values(topology.objects)[0],
      regions = topojson.feature(topology, object).features,
      nationLines = topojson.mesh(topology, object, (a, b) => a.properties.c !== b.properties.c),
      regionLines = topojson.mesh(topology, object, (a, b) => a !== b),
      land = {type: 'FeatureCollection', features: regions};
    for (const f of regions) {
      if (!f.geometry) continue;
      const polygons =
        f.geometry.type === 'Polygon'
          ? [f.geometry.coordinates]
          : f.geometry.type === 'MultiPolygon'
            ? f.geometry.coordinates
            : [];
      for (const coordinates of polygons) {
        if (d3.geoArea({type: 'Polygon', coordinates}) > Math.PI * 2)
          coordinates.forEach(ring => ring.reverse());
      }
    }
    const byId = new Map(regions.map(f => [f.properties.i, f])),
      bounds = regions.map(f => ({f, b: d3.geoBounds(f)})),
      samplePhoto = null,
      countryNames = new Intl.DisplayNames(['ko'], {type: 'region'});
    const records = new Map(bootstrap.entries.map(e => [e.regionId, e]));
    // The owner's spending per region from the ledger (transactions tagged trip:<region id>).
    // The API answers only the owner; for anyone else, or without a ledger, nothing is shown.
    let tripSpend = {};
    if (bootstrap.authenticated)
      fetch('/api/ledger/trips', {credentials: 'same-origin'})
        .then(r => (r.ok ? r.json() : null))
        .then(value => {
          if (!value?.trips) return;
          tripSpend = value.trips;
          if (active && !editing) renderModal();
        })
        .catch(() => {});
    for (const [key, variable] of [
      ['conference', '--tg-conf'],
      ['tour', '--tg-tour'],
      ['date', '--tg-date'],
      ['unvisited', '--tg-land'],
    ])
      if (/^#[a-f0-9]{6}$/i.test(bootstrap.settings.config[key]))
        root.style.setProperty(variable, bootstrap.settings.config[key]);
    let role = bootstrap.role,
      active = null,
      editing = false,
      draft = null,
      photoIndex = 0,
      rotation = [-117, -28, 0],
      zoom = 1,
      width = 0,
      height = 0,
      projection,
      colors = {},
      hover = null,
      scheduled = 0,
      lastFocus = null,
      pinchDistance = 0,
      motion = 0;
    const pointers = new Map();
    let down = null,
      lastPoint = null,
      velocity = [0, 0],
      dragged = false;
    const country = f => {
      try {
        return countryNames.of(f.properties.c) || '기타 지역';
      } catch {
        return '기타 지역';
      }
    };
    function palette() {
      colors = Object.fromEntries(
        $$('[data-color]').map(n => [n.dataset.color, getComputedStyle(n).color]),
      );
    }
    function schedule() {
      if (scheduled) return;
      scheduled = requestAnimationFrame(() => {
        scheduled = 0;
        draw();
      });
    }
    // 색상 설정 창에서 저장하면 새로고침 없이 지구본에 바로 반영합니다.
    window.addEventListener('travel-colors', e => {
      for (const [key, variable] of [
        ['conference', '--tg-conf'],
        ['tour', '--tg-tour'],
        ['date', '--tg-date'],
        ['unvisited', '--tg-land'],
      ])
        if (/^#[a-f0-9]{6}$/i.test(e.detail?.[key] || ''))
          root.style.setProperty(variable, e.detail[key]);
      palette();
      schedule();
    });
    function fill(feature, color, alpha = 1) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      d3.geoPath(projection, ctx)(feature);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }
    function line(feature, color, width1) {
      ctx.beginPath();
      d3.geoPath(projection, ctx)(feature);
      ctx.strokeStyle = color;
      ctx.lineWidth = width1;
      ctx.stroke();
    }
    function draw() {
      if (!width || !height) return;
      ctx.clearRect(0, 0, width, height);
      projection = d3
        .geoOrthographic()
        .translate([width / 2, height / 2])
        .scale(Math.min(height * 0.45, width * 0.43) * zoom)
        .rotate(rotation)
        .clipAngle(90)
        .precision(0.35);
      fill({type: 'Sphere'}, colors.ocean);
      line(d3.geoGraticule10(), colors.line, 0.45);
      fill(land, colors.land);
      line(nationLines, colors.edge, 0.7);
      if (zoom > 2.2) line(regionLines, colors.edge, 0.45);
      for (const [id, entry] of records) {
        const f = byId.get(id);
        if (f) fill(f, colors[entry.purpose]);
      }
      if (hover) {
        fill(hover, colors.hover, 0.45);
        line(hover, colors.panel, 1.5);
      }
      if (zoom < 1.8) {
        const radius = projection.scale(),
          gradient = ctx.createRadialGradient(
            width / 2 - radius * 0.25,
            height / 2 - radius * 0.25,
            radius * 0.1,
            width / 2,
            height / 2,
            radius,
          );
        gradient.addColorStop(0, '#0000');
        gradient.addColorStop(0.7, '#0000');
        gradient.addColorStop(1, '#0005');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(width / 2, height / 2, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      const center = projection.invert([width / 2, height / 2]);
      for (const [id, entry] of records) {
        const f = byId.get(id);
        if (!f) continue;
        const coord = d3.geoCentroid(f);
        if (d3.geoDistance(center, coord) > Math.PI / 2) continue;
        const xy = projection(coord);
        ctx.beginPath();
        ctx.arc(...xy, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = colors[entry.purpose];
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = colors.panel;
        ctx.stroke();
        if (zoom > 2.5) {
          ctx.font = '12px system-ui';
          ctx.lineWidth = 3;
          ctx.strokeStyle = colors.ocean;
          ctx.strokeText(f.properties.n, xy[0] + 9, xy[1] + 4);
          ctx.fillStyle = colors.ink;
          ctx.fillText(f.properties.n, xy[0] + 9, xy[1] + 4);
        }
      }
    }
    function resize() {
      const box = canvas.getBoundingClientRect();
      width = box.width;
      height = box.height;
      const ratio = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      palette();
      schedule();
    }
    function findAt(x, y) {
      if (Math.hypot(x - width / 2, y - height / 2) > projection.scale()) return null;
      const coord = projection.invert([x, y]);
      if (!coord || coord.some(v => !Number.isFinite(v))) return null;
      const [lon, lat] = coord;
      return (
        bounds.find(
          ({f, b}) =>
            lat >= b[0][1] &&
            lat <= b[1][1] &&
            (b[0][0] <= b[1][0]
              ? lon >= b[0][0] && lon <= b[1][0]
              : lon >= b[0][0] || lon <= b[1][0]) &&
            d3.geoContains(f, coord),
        )?.f || null
      );
    }
    function updateRecords() {
      const holder = $('[data-records]');
      holder.replaceChildren();
      const label = document.createElement('span');
      label.textContent = '여행 기록 열기';
      holder.append(label);
      if (!records.size) {
        const empty = document.createElement('span');
        empty.className = 'tg-empty-records';
        empty.textContent = '아직 등록된 여행 기록이 없습니다.';
        holder.append(empty);
      }
      for (const [id, record] of records) {
        const f = byId.get(id);
        if (!f) continue;
        const button = document.createElement('button');
        button.type = 'button';
        const dot = document.createElement('i');
        dot.className = 'tg-dot';
        dot.style.background =
          record.purpose === 'tour'
            ? 'var(--tg-tour)'
            : record.purpose === 'date'
              ? 'var(--tg-date)'
              : 'var(--tg-conf)';
        dot.setAttribute('aria-hidden', 'true');
        button.append(dot, document.createTextNode(f.properties.n));
        button.addEventListener('click', () => {
          const coord = d3.geoCentroid(f);
          rotation = [-coord[0], -coord[1], 0];
          zoom = f.properties.c === 'JP' ? 25 : 3.5;
          schedule();
          open(f);
        });
        holder.append(button);
      }
    }
    function showPhoto() {
      const entry = editing ? draft : records.get(active.properties.i),
        photos = entry?.photos || [],
        img = $('[data-photo]');
      photoIndex = Math.min(Math.max(0, photoIndex), Math.max(0, photos.length - 1));
      img.hidden = !photos.length;
      $('[data-photo-empty]').hidden = !!photos.length;
      if (photos.length) {
        img.src = photos[photoIndex].url;
        img.alt = active.properties.n + ' 여행 사진';
      } else img.removeAttribute('src');
      $('[data-credit]').hidden = !(entry?.sample && photos[photoIndex] === samplePhoto);
      $('[data-photo-nav]').hidden = photos.length < 2;
      $('[data-photo-count]').textContent = photoIndex + 1 + ' / ' + photos.length;
      $('[data-photo-delete]').hidden = !(editing && photos.length);
    }
    function renderModal() {
      const entry = records.get(active.properties.i);
      $('#tg-place-name').textContent = active.properties.n;
      $('[data-country-label]').textContent = country(active) + ' / 여행 기록';
      $('[data-modal-state]').textContent = editing
        ? 'Editor / 기록 편집'
        : entry
          ? '여행 기록'
          : '아직 남기지 않은 여행';
      $('[data-reader]').hidden = editing;
      $('[data-editor]').hidden = !editing;
      $('[data-edit]').hidden = role !== 'editor';
      $('[data-edit]').textContent = entry ? '기록 편집' : '새 기록 남기기';
      $('[data-title]').textContent = entry?.title || '아직 방문 기록이 없습니다.';
      $('[data-description]').textContent =
        entry?.description ||
        (role === 'editor'
          ? '이 지역에 사진과 이야기를 남겨보세요.'
          : '이 지역의 사진과 이야기가 등록되면 여기에 표시됩니다.');
      const purpose = $('[data-purpose-display]');
      purpose.replaceChildren();
      if (entry) {
        const dot = document.createElement('i');
        dot.className = 'tg-dot';
        dot.style.background =
          entry.purpose === 'tour'
            ? 'var(--tg-tour)'
            : entry.purpose === 'date'
              ? 'var(--tg-date)'
              : 'var(--tg-conf)';
        purpose.append(
          dot,
          document.createTextNode(
            entry.purpose === 'tour' ? '관광' : entry.purpose === 'date' ? '데이트' : '학회',
          ),
        );
      }
      const spend = tripSpend[active.properties.i];
      if (spend) {
        const link = document.createElement('a');
        link.className = 'tg-spend';
        link.href = '/personal/ledger#transactions';
        link.textContent = `가계부 지출 ₩${Math.round(spend.amount).toLocaleString('ko-KR')} · ${spend.count}건`;
        purpose.append(link);
      }
      stage.classList.toggle('is-editing', editing);
      showPhoto();
    }
    function open(f) {
      if (photoBusy || saveBusy) return false;
      if (active && !close()) return false;
      cancelAnimationFrame(motion);
      active = f;
      editing = false;
      photoIndex = 0;
      lastFocus = document.activeElement;
      stage.classList.add('has-modal');
      $('[data-overlay]').hidden = false;
      renderModal();
      $('[data-close]').focus();
      return true;
    }
    function close() {
      if (!active) return true;
      if (photoBusy || saveBusy) return false;
      if (editing && dirty && !confirm('저장하지 않은 변경을 닫을까요?')) return false;
      dirty = false;
      $('[data-overlay]').hidden = true;
      stage.classList.remove('has-modal', 'is-editing');
      active = null;
      editing = false;
      draft = null;
      lastFocus?.focus?.();
      return true;
    }
    function edit() {
      if (role !== 'editor' || !active || photoBusy || saveBusy) return;
      dirty = false;
      draft = structuredClone(
        records.get(active.properties.i) || {
          title: '',
          description: '',
          purpose: 'tour',
          photos: [],
        },
      );
      editing = true;
      const form = $('[data-editor]');
      form.elements.title.value = draft.title;
      form.elements.description.value = draft.description;
      form.elements.purpose.value = draft.purpose;
      form.elements.photos.value = '';
      $('[data-error]').hidden = true;
      renderModal();
      form.elements.title.focus();
    }
    $('[data-close]').addEventListener('click', close);
    $('[data-overlay]').addEventListener('click', e => {
      if (e.target === $('[data-overlay]')) close();
    });
    $('[data-edit]').addEventListener('click', edit);
    $('[data-cancel]').addEventListener('click', () => {
      if (photoBusy || saveBusy) return;
      if (dirty && !confirm('저장하지 않은 변경을 취소할까요?')) return;
      editing = false;
      dirty = false;
      draft = null;
      renderModal();
    });
    root.addEventListener('keydown', e => {
      if (!active) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
      if (e.key === 'Tab') {
        const nodes = [
            ...$('[data-overlay]').querySelectorAll('button,input,textarea,select'),
          ].filter(n => !n.disabled && n.getClientRects().length),
          first = nodes[0],
          last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });
    let photoBusy = false,
      saveBusy = false,
      dirty = false;
    function setBusyState() {
      const busy = photoBusy || saveBusy;
      for (const node of [
        ...$('[data-editor]').elements,
        $('[data-close]'),
        $('[data-photo-delete]'),
        $('[data-region-select]'),
        ...$$('[data-preset]'),
      ])
        node.disabled = busy;
      root.setAttribute('aria-busy', String(busy));
    }
    const form = $('[data-editor]');
    form.addEventListener('input', () => {
      dirty = true;
    });
    form.addEventListener('change', async e => {
      if (e.target.name !== 'photos' || !editing || role !== 'editor' || photoBusy || saveBusy)
        return;
      const files = [...e.target.files],
        current = draft;
      if (!files.length) return;
      const save = form.querySelector('[type=submit]');
      try {
        if (
          files.length + draft.photos.length > 24 ||
          files.some(
            f => f.size > 8000000 || !['image/jpeg', 'image/png', 'image/webp'].includes(f.type),
          )
        )
          throw Error('JPG, PNG, WebP 사진을 총 24장까지, 장당 8 MB 이하로 선택해 주세요.');
        photoBusy = true;
        setBusyState();
        save.textContent = '사진 업로드 중';
        for (const file of files) {
          const ticket = await api('/api/travel/upload', 'POST', {
            type: file.type,
            size: file.size,
          });
          let result;
          if (ticket.local) {
            const base64 = await new Promise((resolve, reject) => {
              const r = new FileReader();
              r.onload = () => resolve(String(r.result).split(',')[1]);
              r.onerror = reject;
              r.readAsDataURL(file);
            });
            result = await api('/api/travel/file', 'POST', {type: file.type, base64});
          } else {
            const r = await fetch(ticket.uploadUrl, {
              method: 'PUT',
              credentials: 'omit',
              headers: {
                'Content-Type': file.type,
                'x-upsert': 'false',
                'cache-control': 'max-age=31536000',
              },
              body: file,
            });
            if (!r.ok) throw Error('사진 업로드에 실패했습니다. 다시 선택해 주세요.');
            result = await api('/api/travel/complete', 'POST', {path: ticket.path});
          }
          if (!editing || draft !== current) return;
          draft.photos.push(result.photo);
          photoIndex = draft.photos.length - 1;
          dirty = true;
          showPhoto();
        }
        $('[data-error]').hidden = true;
      } catch (error) {
        $('[data-error]').hidden = false;
        $('[data-error]').textContent = error.message || '사진을 읽지 못했습니다.';
      } finally {
        photoBusy = false;
        setBusyState();
        save.textContent = '저장';
        e.target.value = '';
      }
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (role !== 'editor' || !active || !editing || photoBusy || saveBusy) return;
      const title = form.elements.title.value.trim();
      if (!title) {
        form.elements.title.focus();
        return;
      }
      const save = form.querySelector('[type=submit]');
      try {
        saveBusy = true;
        setBusyState();
        save.textContent = '저장 중';
        const result = await api('/api/travel/entries/' + active.properties.i, 'PUT', {
          title,
          description: form.elements.description.value.trim(),
          purpose: form.elements.purpose.value,
          photos: draft.photos.map(p => p.path),
          expectedRevision: records.get(active.properties.i)?.revision || null,
        });
        records.set(active.properties.i, result.entry);
        editing = false;
        dirty = false;
        draft = null;
        renderModal();
        updateRecords();
        schedule();
        $('[data-status]').textContent = '여행 기록을 저장했습니다.';
      } catch (error) {
        $('[data-error]').hidden = false;
        $('[data-error]').textContent = error.message;
        if (error.status === 409)
          $('[data-error]').textContent +=
            ' 페이지를 새로고침한 후 최신 기록을 확인하고 다시 편집해 주세요.';
      } finally {
        saveBusy = false;
        setBusyState();
        save.textContent = '저장';
      }
    });
    window.addEventListener('beforeunload', e => {
      if ((editing && dirty) || photoBusy || saveBusy) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    $('[data-photo-delete]').addEventListener('click', () => {
      if (!editing || role !== 'editor' || !draft || photoBusy || saveBusy) return;
      draft.photos.splice(photoIndex, 1);
      dirty = true;
      showPhoto();
    });
    $('[data-photo-prev]').addEventListener('click', () => {
      const length = (editing ? draft : records.get(active.properties.i)).photos.length;
      photoIndex = (photoIndex + length - 1) % length;
      showPhoto();
    });
    $('[data-photo-next]').addEventListener('click', () => {
      const length = (editing ? draft : records.get(active.properties.i)).photos.length;
      photoIndex = (photoIndex + 1) % length;
      showPhoto();
    });
    const presets = {
      korea: {rotation: [-127.5, -36, 0], zoom: 12},
      japan: {rotation: [-138, -37, 0], zoom: 9},
      europe: {rotation: [-12, -48, 0], zoom: 4},
      china: {rotation: [-105, -35, 0], zoom: 3},
    };
    $$('[data-preset]').forEach(b =>
      b.addEventListener('click', () => {
        cancelAnimationFrame(motion);
        if (!close()) return;
        const p = presets[b.dataset.preset];
        rotation = [...p.rotation];
        zoom = p.zoom;
        hover = null;
        $('[data-hover]').textContent = '';
        schedule();
      }),
    );
    $$('[data-zoom]').forEach(b =>
      b.addEventListener('click', () => {
        zoom = Math.max(0.8, Math.min(70, zoom * (b.dataset.zoom === 'in' ? 1.4 : 1 / 1.4)));
        schedule();
      }),
    );
    canvas.addEventListener(
      'wheel',
      e => {
        e.preventDefault();
        cancelAnimationFrame(motion);
        zoom = Math.max(0.8, Math.min(70, zoom * Math.exp(-e.deltaY * 0.0013)));
        schedule();
      },
      {passive: false},
    );
    canvas.addEventListener('pointerdown', e => {
      cancelAnimationFrame(motion);
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      down = [e.clientX, e.clientY];
      lastPoint = down;
      dragged = false;
      velocity = [0, 0];
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      const box = canvas.getBoundingClientRect();
      if (!pointers.has(e.pointerId)) {
        const next = findAt(e.clientX - box.left, e.clientY - box.top);
        if (next !== hover) {
          hover = next;
          $('[data-hover]').textContent = next
            ? country(next) +
              ' / ' +
              next.properties.n +
              (records.has(next.properties.i) ? ' / 여행 기록 있음' : '')
            : '';
          schedule();
        }
        return;
      }
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size === 2) {
        const ps = [...pointers.values()],
          distance = Math.hypot(ps[0][0] - ps[1][0], ps[0][1] - ps[1][1]);
        if (pinchDistance) zoom = Math.max(0.8, Math.min(70, (zoom * distance) / pinchDistance));
        pinchDistance = distance;
        dragged = true;
      } else {
        const sensitivity = 85 / projection.scale();
        velocity = [
          (e.clientX - lastPoint[0]) * sensitivity,
          -(e.clientY - lastPoint[1]) * sensitivity,
        ];
        rotation[0] += velocity[0];
        rotation[1] = Math.max(-89, Math.min(89, rotation[1] + velocity[1]));
        if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) dragged = true;
        lastPoint = [e.clientX, e.clientY];
      }
      hover = null;
      schedule();
    });
    function release(e) {
      pointers.delete(e.pointerId);
      pinchDistance = 0;
      if (!pointers.size && !dragged) {
        const box = canvas.getBoundingClientRect(),
          f = findAt(e.clientX - box.left, e.clientY - box.top);
        if (f) open(f);
      }
      if (!pointers.size && dragged && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const drift = () => {
          velocity = velocity.map(v => v * 0.9);
          if (Math.hypot(...velocity) < 0.015) return;
          rotation[0] += velocity[0];
          rotation[1] = Math.max(-89, Math.min(89, rotation[1] + velocity[1]));
          schedule();
          motion = requestAnimationFrame(drift);
        };
        motion = requestAnimationFrame(drift);
      }
    }
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', e => {
      pointers.delete(e.pointerId);
      pinchDistance = 0;
    });
    canvas.addEventListener('pointerleave', () => {
      if (!pointers.size) {
        hover = null;
        $('[data-hover]').textContent = '';
        schedule();
      }
    });
    new ResizeObserver(resize).observe(canvas);
    new MutationObserver(() => {
      palette();
      schedule();
    }).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'style'],
    });
    const select = $('[data-region-select]');
    const groups = new Map();
    for (const f of [...regions]
      .filter(f => f.geometry && f.properties.n)
      .sort((a, b) =>
        (country(a) + a.properties.n).localeCompare(country(b) + b.properties.n, 'ko'),
      )) {
      const name = country(f);
      if (!groups.has(name)) {
        const group = document.createElement('optgroup');
        group.label = name;
        groups.set(name, group);
        select.append(group);
      }
      const option = document.createElement('option');
      option.value = f.properties.i;
      option.textContent = f.properties.n;
      groups.get(name).append(option);
    }
    select.addEventListener('change', () => {
      const f = byId.get(select.value);
      if (f) {
        if (!close()) {
          select.value = active?.properties.i || '';
          return;
        }
        const coord = d3.geoCentroid(f);
        rotation = [-coord[0], -coord[1], 0];
        zoom = 12;
        schedule();
        open(f);
      }
    });
    root.dataset.role = role;
    $('[data-loading]').hidden = true;
    updateRecords();
    resize();
  } catch (error) {
    $('[data-loading]').textContent = error.message || '지도를 불러오지 못했습니다.';
  }
})();
