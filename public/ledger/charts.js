// Charts drawn as plain SVG strings: no library. Each chart has role="img" and a sentence in
// aria-label that says what it shows, and the numbers it draws are also on the page as text.
// Colours come from CSS classes (ledger.css) so light and dark themes both read.

/** 12300000 -> '1,230만', 150000000 -> '1.5억'. For axis ticks and chart labels only. */
export function compactWon(n) {
  const v = Math.abs(Number(n) || 0);
  const sign = n < 0 ? '−' : '';
  if (v >= 1e8) return sign + trim(v / 1e8) + '억';
  if (v >= 1e4) return sign + Math.round(v / 1e4).toLocaleString('ko-KR') + '만';
  return sign + Math.round(v).toLocaleString('ko-KR');
}
const trim = x =>
  x >= 10 ? Math.round(x).toLocaleString('ko-KR') : x.toFixed(1).replace(/\.0$/, '');

function niceTicks(min, max, count = 4) {
  if (min === max) {
    max = min + 1;
    min = Math.min(0, min);
  }
  const span = max - min;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => s >= raw) || raw;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Math.round(t));
  return ticks;
}

/**
 * series: [{key, label, points: [{x: label string, y: number}], dashed}]. All series share x labels.
 * Draws lines with a soft area under the first series.
 */
export function lineChart(
  esc,
  series,
  {height = 220, width = 640, ariaLabel = '', area = true} = {},
) {
  const pad = {l: 52, r: 12, t: 12, b: 26};
  const all = series.flatMap(s => s.points.map(p => p.y)).filter(Number.isFinite);
  if (!all.length) return '<p class="lg-muted">표시할 기록이 없습니다.</p>';
  const ticks = niceTicks(Math.min(0, ...all), Math.max(...all));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const n = Math.max(...series.map(s => s.points.length));
  const x = i => pad.l + (n <= 1 ? 0 : (i / (n - 1)) * (width - pad.l - pad.r));
  const y = v => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (height - pad.t - pad.b);
  const grid = ticks
    .map(
      t =>
        `<line class="lg-grid${t === 0 ? ' is-zero' : ''}" x1="${pad.l}" x2="${width - pad.r}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/><text class="lg-axis" x="${pad.l - 8}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end">${compactWon(t)}</text>`,
    )
    .join('');
  const labels = series[0].points;
  const every = Math.max(1, Math.ceil(labels.length / 6));
  const xLabels = labels
    .map((p, i) =>
      // Every few labels plus the last one, but never one crowding the last.
      i === labels.length - 1 || (i % every === 0 && labels.length - 1 - i >= every * 0.6)
        ? `<text class="lg-axis" x="${x(i).toFixed(1)}" y="${height - 6}" text-anchor="${i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'}">${esc(p.x)}</text>`
        : '',
    )
    .join('');
  const lines = series
    .map((s, si) => {
      const pts = s.points
        .map((p, i) => (Number.isFinite(p.y) ? [x(i), y(p.y)] : null))
        .filter(Boolean);
      if (!pts.length) return '';
      const d = pts
        .map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`)
        .join('');
      const fill =
        area && si === 0 && pts.length > 1
          ? `<path class="lg-area lg-series-${si}" d="${d}L${pts[pts.length - 1][0].toFixed(1)} ${y(Math.max(lo, 0)).toFixed(1)}L${pts[0][0].toFixed(1)} ${y(Math.max(lo, 0)).toFixed(1)}Z"/>`
          : '';
      const last = pts[pts.length - 1];
      return `${fill}<path class="lg-line lg-series-${si}${s.dashed ? ' is-dashed' : ''}" d="${d}"/><circle class="lg-dot lg-series-${si}" cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.5"/>`;
    })
    .join('');
  const legend =
    series.length > 1
      ? `<ul class="lg-legend">${series.map((s, si) => `<li><i class="lg-swatch lg-series-${si}${s.dashed ? ' is-dashed' : ''}"></i>${esc(s.label)}</li>`).join('')}</ul>`
      : '';
  return `<figure class="lg-chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(ariaLabel)}">${grid}${lines}${xLabels}</svg>${legend}</figure>`;
}

/** A ring for one ratio (savings rate, goal progress). */
export function ring(esc, ratio, {size = 112, label = '', center = ''} = {}) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const v = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
  const negative = Number.isFinite(ratio) && ratio < 0;
  // At 0 the round cap would still draw a dot, so the value arc is left out.
  const arc = v
    ? `<circle class="lg-ring-value" cx="50" cy="50" r="${r}" stroke-dasharray="${(v * c).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 50 50)"/>`
    : '';
  return `<svg class="lg-ring${negative ? ' is-negative' : ''}" viewBox="0 0 100 100" width="${size}" height="${size}" role="img" aria-label="${esc(label)}"><circle class="lg-ring-track" cx="50" cy="50" r="${r}"/>${arc}<text x="50" y="55" text-anchor="middle" class="lg-ring-text">${esc(center)}</text></svg>`;
}

export const PALETTE = [
  '#2f6fdf',
  '#e07a2f',
  '#2f9e6f',
  '#c2417a',
  '#7a5cd6',
  '#b08a1c',
  '#1f9bb5',
  '#d14a3c',
  '#6b7a8f',
];

/** segments: [{label, value, color}]. Draws a donut with a legend listing value and share. */
export function donut(esc, segments, {ariaLabel = '', format = v => v, size = 168} = {}) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0);
  if (!total) return '<p class="lg-muted">표시할 값이 없습니다.</p>';
  const r = 40;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const arcs = segments
    .filter(s => s.value > 0)
    .map((s, i) => {
      const len = (s.value / total) * c;
      const arc = `<circle cx="50" cy="50" r="${r}" fill="none" stroke="${esc(s.color || PALETTE[i % PALETTE.length])}" stroke-width="16" stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 50 50)"/>`;
      offset += len;
      return arc;
    })
    .join('');
  const legend = segments
    .map(
      (s, i) =>
        `<li><i class="lg-swatch" style="background:${esc(s.color || PALETTE[i % PALETTE.length])}"></i><span>${esc(s.label)}</span><span class="lg-num">${format(s.value)}</span><span class="lg-num lg-muted">${((Math.max(0, s.value) / total) * 100).toFixed(1)}%</span></li>`,
    )
    .join('');
  return `<div class="lg-donut"><svg viewBox="0 0 100 100" width="${size}" height="${size}" role="img" aria-label="${esc(ariaLabel)}">${arcs}</svg><ul class="lg-donut-legend">${legend}</ul></div>`;
}

/**
 * Sankey: income sources on the left, a total in the middle, spending and savings on the right.
 * Columns are found by walking links, so any acyclic graph of up to three columns draws.
 * A node may carry `color` (a category colour) and `role` (source, total, expense, savings,
 * deficit); links take the colour of the side that is not the total. Every node keeps at least
 * one label line of room, so small categories never print on top of each other, and the drawing
 * grows taller when it needs to.
 */
export function sankey(
  esc,
  data,
  {ariaLabel = '', format = v => v, height = 340, width = 960, labels = true, drill = null} = {},
) {
  const nodes = data?.nodes || [];
  const links = (data?.links || []).filter(l => l.value > 0);
  if (!nodes.length || !links.length) return '<p class="lg-muted">이 기간에는 흐름이 없습니다.</p>';
  const isDrillable = id => Boolean(drill && /^(in|out):/.test(String(id || '')));
  const drillAttrs = (id, label) =>
    isDrillable(id)
      ? ` data-act="flow-drill" data-node="${esc(id)}" data-from="${esc(drill.from)}" data-to="${esc(drill.to)}" aria-label="${esc(label)} 거래 내역 보기"`
      : '';
  const col = new Map(nodes.map(n => [n.id, 0]));
  for (let pass = 0; pass < nodes.length; pass++)
    for (const l of links)
      if ((col.get(l.target) ?? 0) <= (col.get(l.source) ?? 0))
        col.set(l.target, (col.get(l.source) ?? 0) + 1);
  const columns = Math.max(...col.values()) + 1;
  const nodeW = 12;
  const gap = 8;
  const top = labels && columns > 2 ? 34 : 10; // room for the middle label above its node
  // Without labels (narrow screens) the names go in a list under the drawing instead.
  const leftRoom = labels ? 150 : 4;
  const rightRoom = labels ? 230 : 4;
  const slotH = labels ? 20 : 4;
  const value = id =>
    Math.max(
      links.filter(l => l.source === id).reduce((s, l) => s + l.value, 0),
      links.filter(l => l.target === id).reduce((s, l) => s + l.value, 0),
    );
  const byCol = Array.from({length: columns}, (_, c) =>
    nodes.filter(n => col.get(n.id) === c && value(n.id) > 0),
  );
  const maxTotal = Math.max(...byCol.map(ns => ns.reduce((s, n) => s + value(n.id), 0)));
  const maxCount = Math.max(...byCol.map(ns => ns.length));
  const scale = Math.max(0, height - top - 10 - gap * (maxCount - 1)) / (maxTotal || 1);
  const colHeight = ns =>
    ns.reduce((s, n) => s + Math.max(slotH, value(n.id) * scale), 0) +
    gap * Math.max(0, ns.length - 1);
  const drawH = Math.ceil(Math.max(height, top + 10 + Math.max(...byCol.map(colHeight))));
  const xOf = c =>
    columns === 1
      ? leftRoom
      : leftRoom + (c / (columns - 1)) * (width - leftRoom - rightRoom - nodeW);
  const pos = new Map();
  byCol.forEach((ns, c) => {
    // Each column sits in the middle of the drawing.
    let yy = top + (drawH - top - 10 - colHeight(ns)) / 2;
    for (const n of ns) {
      const h = Math.max(2, value(n.id) * scale);
      const room = Math.max(slotH, h);
      const y = yy + (room - h) / 2;
      pos.set(n.id, {x: xOf(c), y, h, outY: y, inY: y, c});
      yy += room + gap;
    }
  });
  const byId = new Map(nodes.map(n => [n.id, n]));
  const ROLE_COLOR = {
    savings: 'var(--lg-in)',
    source: 'var(--lg-in)',
    deficit: 'var(--lg-warn)',
    total: 'var(--k-ink)',
  };
  let auto = 0;
  const colorOf = new Map();
  for (const n of nodes)
    colorOf.set(
      n.id,
      n.color ||
        ROLE_COLOR[n.role] ||
        (n.role === 'expense' || !n.role ? PALETTE[auto++ % PALETTE.length] : 'var(--k-graphite)'),
    );
  const total = Math.max(...byCol.map(ns => ns.reduce((s, n) => s + value(n.id), 0)));
  const paths = links
    .map(l => {
      const s = pos.get(l.source);
      const t = pos.get(l.target);
      if (!s || !t) return '';
      const w = Math.max(1, l.value * scale);
      const x0 = s.x + nodeW;
      const x1 = t.x;
      const y0 = s.outY + w / 2;
      const y1 = t.inY + w / 2;
      s.outY += w;
      t.inY += w;
      const mx = (x0 + x1) / 2;
      const side = byId.get(l.target)?.role === 'total' ? l.source : l.target;
      const sideLabel = byId.get(side)?.label || '';
      const name = `${byId.get(l.source)?.label} → ${byId.get(l.target)?.label}: ${format(l.value)}`;
      const clickable = isDrillable(side);
      return `<path class="lg-sankey-link${clickable ? ' is-clickable' : ''}" style="--c:${esc(colorOf.get(side))}"${drillAttrs(side, sideLabel)} d="M${x0.toFixed(1)} ${y0.toFixed(1)}C${mx.toFixed(1)} ${y0.toFixed(1)} ${mx.toFixed(1)} ${y1.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}" stroke-width="${w.toFixed(1)}"><title>${esc(name)}</title></path>`;
    })
    .join('');
  const rects = [...pos]
    .map(([id, p]) => {
      const n = byId.get(id);
      const v = value(id);
      const clickable = isDrillable(id);
      const rect = `<rect class="lg-sankey-node" style="--c:${esc(colorOf.get(id))}" x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" width="${nodeW}" height="${p.h.toFixed(1)}" rx="2"/>`;
      if (!labels)
        return clickable
          ? `<g class="lg-sankey-item is-clickable" role="button" tabindex="0"${drillAttrs(id, n.label)}>${rect}</g>`
          : rect;
      const middle = columns > 2 && p.c > 0 && p.c < columns - 1;
      if (middle)
        return `${rect}<text class="lg-sankey-label is-total" x="${(p.x + nodeW / 2).toFixed(1)}" y="${(p.y - 10).toFixed(1)}" text-anchor="middle">${esc(n.label)} <tspan class="lg-muted">${esc(format(v))}</tspan></text>`;
      const right = p.c === columns - 1 && columns > 1;
      const tx = right ? p.x + nodeW + 8 : p.x - 8;
      const share = right && total > 0 ? ` · ${Math.round((v / total) * 100)}%` : '';
      const text = `<text class="lg-sankey-label" x="${tx.toFixed(1)}" y="${(p.y + p.h / 2 + 4).toFixed(1)}" text-anchor="${right ? 'start' : 'end'}">${esc(n.label)} <tspan class="lg-muted">${esc(format(v))}${share}</tspan></text>`;
      return clickable
        ? `<g class="lg-sankey-item is-clickable" role="button" tabindex="0"${drillAttrs(id, n.label)}>${rect}${text}</g>`
        : `${rect}${text}`;
    })
    .join('');
  const legend = labels
    ? ''
    : `<ul class="lg-donut-legend lg-sankey-legend">${[...pos]
        .filter(([, p]) => p.c === 0 || p.c === columns - 1)
        .sort((a, b) => a[1].c - b[1].c)
        .map(([id, p]) => {
          const v = value(id);
          const label = byId.get(id).label;
          const share = p.c === columns - 1 && total > 0 ? `${Math.round((v / total) * 100)}%` : '';
          const inner = `<i class="lg-swatch" style="background:${esc(colorOf.get(id))}"></i><span>${esc(label)}</span><span class="lg-num">${esc(format(v))}</span><span class="lg-num lg-muted">${share}</span>`;
          const cls = p.c === 0 && columns > 1 ? ' class="is-source"' : '';
          return isDrillable(id)
            ? `<li${cls}><button type="button" class="lg-sankey-legend-btn"${drillAttrs(id, label)}>${inner}</button></li>`
            : `<li${cls}>${inner}</li>`;
        })
        .join('')}</ul>`;
  return `<figure class="lg-chart lg-sankey"><svg viewBox="0 0 ${width} ${drawH}" role="img" aria-label="${esc(ariaLabel)}">${paths}${rects}</svg>${legend}</figure>`;
}
