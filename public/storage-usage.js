// Settings → 용량 (owner only). Loads /api/settings/storage the first time the tab opens and
// draws one card per source; a source that failed shows its error in its own card only.
(() => {
  'use strict';
  const {esc} = KH;
  const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

  /** 1536 → "1.5 KB". Binary units (1 KB = 1024 B), as Supabase and Vercel report them. */
  function formatBytes(bytes) {
    let value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return '0 B';
    let unit = 0;
    while (value >= 1024 && unit < UNITS.length - 1) {
      value /= 1024;
      unit++;
    }
    if (unit === 0) return Math.round(value) + ' B';
    return value.toFixed(value >= 100 ? 0 : 1) + ' ' + UNITS[unit];
  }
  /** Share of a limit, "0.4%"; never above 999%. */
  function percent(part, whole) {
    if (!whole) return '0%';
    const value = Math.min(999, (part / whole) * 100);
    return (value > 0 && value < 0.1 ? '<0.1' : value.toFixed(value >= 10 ? 0 : 1)) + '%';
  }
  const numberText = n => Math.round(Number(n) || 0).toLocaleString('ko-KR');
  /** Usage quantities keep up to 2 decimals: 0.004 GB-Hrs must not read as 0. */
  const decimalText = n => (Number(n) || 0).toLocaleString('ko-KR', {maximumFractionDigits: 2});
  const BYTE_UNITS = {B: 0, KB: 1, MB: 2, GB: 3, TB: 4, BYTE: 0, BYTES: 0};
  /** "GB"/"Bytes" quantities are shown through formatBytes, everything else as a plain number. */
  function quantityText(quantity, unit) {
    const power =
      BYTE_UNITS[
        String(unit || '')
          .trim()
          .toUpperCase()
      ];
    if (power !== undefined) return formatBytes(quantity * 1024 ** power);
    return (decimalText(quantity) + ' ' + (unit || '')).trim();
  }
  const bar = (part, whole, label) =>
    '<span class="storage-bar" role="img" aria-label="' +
    esc(label) +
    '"><i style="width:' +
    (whole > 0 ? Math.min(100, Math.max(part > 0 ? 1 : 0, (part / whole) * 100)) : 0).toFixed(1) +
    '%"></i></span>';
  const card = (title, body) =>
    '<section class="storage-card"><h3>' + esc(title) + '</h3>' + body + '</section>';
  const errorCard = (title, message) =>
    '<section class="storage-card is-error"><h3>' +
    esc(title) +
    '</h3><p class="storage-error">' +
    esc(message) +
    '</p></section>';
  const quota = (label, used, limit) =>
    '<div class="storage-quota"><span>' +
    esc(label) +
    '</span>' +
    bar(used, limit, label + ' 한도의 ' + percent(used, limit)) +
    '<b>' +
    percent(used, limit) +
    '</b><small>/ ' +
    formatBytes(limit) +
    '</small></div>';

  function databaseCard(db, bundle) {
    if (!db.ok) return errorCard('Supabase 데이터베이스', db.error);
    const largest = Math.max(1, ...db.groups.map(g => g.bytes));
    const rows = db.groups
      .map(g => {
        const resume =
          g.id === 'resume'
            ? '<small class="storage-note">DB를 쓰지 않는 정적 파일입니다' +
              (bundle.ok ? ' · 배포에 ' + formatBytes(bundle.resumeBytes) + ' 포함' : '') +
              '</small>'
            : '';
        const tables = g.tables.length
          ? '<details><summary>' +
            g.tables.length +
            '개 테이블</summary><table class="storage-table"><thead><tr><th>테이블</th><th>행(추정)</th><th>용량</th></tr></thead><tbody>' +
            g.tables
              .map(
                t =>
                  '<tr><td><code>' +
                  esc(t.name) +
                  '</code></td><td>' +
                  numberText(t.rows) +
                  '</td><td>' +
                  formatBytes(t.bytes) +
                  '</td></tr>',
              )
              .join('') +
            '</tbody></table></details>'
          : '';
        return (
          '<li class="storage-group" data-storage-group="' +
          esc(g.id) +
          '"><div class="storage-row"><span class="storage-name">' +
          esc(g.label) +
          '</span>' +
          bar(g.bytes, largest, g.label + ' ' + formatBytes(g.bytes)) +
          '<b>' +
          (g.id === 'resume' ? '—' : formatBytes(g.bytes)) +
          '</b></div>' +
          resume +
          tables +
          '</li>'
        );
      })
      .join('');
    return card(
      'Supabase 데이터베이스',
      '<p class="storage-total"><strong>' +
        formatBytes(db.databaseBytes) +
        '</strong> 전체 DB 크기</p>' +
        quota('Free', db.databaseBytes, db.limits.free.database) +
        quota('Pro', db.databaseBytes, db.limits.pro.database) +
        '<h4>기능별 테이블 용량</h4><ul class="storage-groups">' +
        rows +
        '</ul><p class="storage-note">테이블 크기는 인덱스와 TOAST를 포함합니다. 전체 DB 크기에는 시스템 테이블도 들어 있어 합계보다 큽니다.</p>',
    );
  }

  function bucketCard(db) {
    if (!db.ok) return errorCard('Supabase Storage', db.error);
    const largest = Math.max(1, ...db.buckets.map(b => b.bytes));
    const rows = db.buckets
      .map(
        b =>
          '<tr><td><code>' +
          esc(b.id) +
          '</code><small>' +
          esc(b.feature) +
          '</small></td><td>' +
          numberText(b.objects) +
          '</td><td>' +
          bar(b.bytes, largest, b.id + ' ' + formatBytes(b.bytes)) +
          '</td><td>' +
          formatBytes(b.bytes) +
          '</td></tr>',
      )
      .join('');
    return card(
      'Supabase Storage',
      '<p class="storage-total"><strong>' +
        formatBytes(db.storageBytes) +
        '</strong> 버킷 ' +
        db.buckets.length +
        '개 합계</p>' +
        quota('Free', db.storageBytes, db.limits.free.storage) +
        quota('Pro', db.storageBytes, db.limits.pro.storage) +
        (rows
          ? '<table class="storage-table storage-buckets"><thead><tr><th>버킷</th><th>파일</th><th></th><th>용량</th></tr></thead><tbody>' +
            rows +
            '</tbody></table>'
          : '<p class="storage-note">버킷이 없습니다.</p>'),
    );
  }

  function vercelCard(vercel, bundle, plan) {
    const parts = [];
    if (bundle.ok) {
      parts.push(
        '<p class="storage-total"><strong>' +
          formatBytes(bundle.totalBytes) +
          '</strong> 지금 실행 중인 배포가 담은 파일</p><ul class="storage-groups">' +
          bundle.folders
            .map(
              f =>
                '<li><div class="storage-row"><span class="storage-name"><code>' +
                esc(f.name) +
                '/</code></span>' +
                bar(f.bytes, bundle.totalBytes, f.name + ' ' + formatBytes(f.bytes)) +
                '<b>' +
                formatBytes(f.bytes) +
                '</b></div></li>',
            )
            .join('') +
          '</ul><p class="storage-note">vercel.json의 includeFiles 기준입니다(node_modules는 Chromium 바이너리만 포함). Resume(public/resume)는 ' +
          formatBytes(bundle.resumeBytes) +
          '입니다.</p>',
      );
    } else parts.push('<p class="storage-error">' + esc(bundle.error) + '</p>');
    if (!vercel.ok) parts.push('<p class="storage-error">' + esc(vercel.error) + '</p>');
    else if (!vercel.configured)
      parts.push(
        '<p class="storage-missing" data-vercel-missing><strong>VERCEL_TOKEN 미설정</strong> Vercel 환경 변수에 토큰을 넣으면 최근 배포와 이번 달 사용량도 보입니다.</p>',
      );
    else {
      const d = vercel.deployments;
      parts.push(
        '<h4>최근 배포</h4>' +
          (d.ok
            ? d.items.length
              ? '<table class="storage-table"><thead><tr><th>시각</th><th>대상</th><th>상태</th><th>커밋</th></tr></thead><tbody>' +
                d.items
                  .map(
                    x =>
                      '<tr><td>' +
                      (x.created ? esc(new Date(x.created).toLocaleString('ko-KR')) : '—') +
                      '</td><td>' +
                      esc(x.target) +
                      '</td><td>' +
                      esc(x.state) +
                      '</td><td>' +
                      esc(x.message || x.url || '') +
                      '</td></tr>',
                  )
                  .join('') +
                '</tbody></table>'
              : '<p class="storage-note">배포가 없습니다.</p>'
            : '<p class="storage-error">' + esc(d.error) + '</p>'),
      );
      const u = vercel.usage;
      parts.push(
        '<h4>이번 달 사용량</h4>' +
          (u.ok
            ? u.items.length
              ? '<table class="storage-table"><thead><tr><th>항목</th><th>사용량</th><th>청구액</th></tr></thead><tbody>' +
                u.items
                  .map(
                    x =>
                      '<tr><td>' +
                      esc(x.name) +
                      '</td><td>' +
                      esc(quantityText(x.quantity, x.unit)) +
                      '</td><td>' +
                      (x.cost < 0 ? '-$' : '$') +
                      Math.abs(x.cost).toFixed(2) +
                      '</td></tr>',
                  )
                  .join('') +
                '</tbody></table>'
              : '<p class="storage-note" data-vercel-no-charges>이번 달 청구 내역이 없습니다. 무료(Hobby) 플랜이면 정상입니다.</p>'
            : '<p class="storage-error">' + esc(u.error) + '</p>'),
      );
    }
    if (plan) parts.push(planLimits(plan));
    return card('Vercel', parts.join(''));
  }

  /** Vercel gives a Hobby team no usage numbers, so this lists the plan's monthly limits and links
   * to the dashboard's Usage page, where the actual share is shown. */
  function planLimits(plan) {
    const link = /^https:\/\/vercel\.com\//.test(plan.usageUrl || '')
      ? '<p class="storage-usage-link"><a href="' +
        esc(plan.usageUrl) +
        '" target="_blank" rel="noopener noreferrer">Vercel 사용량 페이지에서 한도 대비 사용량 보기 ↗</a></p>'
      : '';
    return (
      '<h4>' +
      esc(plan.plan) +
      ' 플랜 무료 한도</h4><table class="storage-table" data-vercel-limits><thead><tr><th>항목</th><th>한 달 포함량</th></tr></thead><tbody>' +
      (plan.limits || [])
        .map(x => '<tr><td>' + esc(x.name) + '</td><td>' + esc(x.limit) + '</td></tr>')
        .join('') +
      '</tbody></table><p class="storage-note">무료 플랜은 Vercel이 사용 수치를 API로 내주지 않아 여기서 %를 계산하지 못합니다. 한도를 넘으면 그 기능은 30일이 지나야 다시 쓸 수 있습니다.</p>' +
      link
    );
  }

  function render(data) {
    return (
      databaseCard(data.supabase, data.bundle) +
      bucketCard(data.supabase) +
      vercelCard(data.vercel, data.bundle, data.vercelPlan)
    );
  }

  const root = document.querySelector('[data-storage-usage]');
  if (root) {
    const status = document.querySelector('[data-storage-status]');
    const refresh = document.querySelector('[data-storage-refresh]');
    let loaded = false;
    async function load(force) {
      if (root.getAttribute('aria-busy') === 'true') return;
      root.setAttribute('aria-busy', 'true');
      refresh.disabled = true;
      status.textContent = '사용량을 불러오는 중입니다.';
      try {
        const data = await KH.fetchJson('/api/settings/storage' + (force ? '?refresh=1' : ''), {
          error: '사용량을 불러오지 못했습니다.',
        });
        root.innerHTML = render(data);
        loaded = true;
        status.textContent = new Date(data.checkedAt).toLocaleString('ko-KR') + ' 기준';
      } catch (e) {
        if (e.status === 401) window.SettingsAccess?.markExpired();
        status.textContent = e.message;
      } finally {
        root.setAttribute('aria-busy', 'false');
        refresh.disabled = false;
      }
    }
    const openIfShown = () => {
      if (!loaded && location.hash === '#storage') load(false);
    };
    refresh.addEventListener('click', () => load(true));
    window.addEventListener('hashchange', openIfShown);
    openIfShown();
  }
  window.StorageUsage = {formatBytes, percent, quantityText, render};
})();
