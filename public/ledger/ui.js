// Small HTML pieces every ledger tab uses. Text always goes through esc (KH.esc in the browser).
// Money is shown with a sign and a word as well as a colour, so the meaning survives without colour.

export const KIND_LABELS = {
  cash: '현금·예금·CMA',
  investment: '투자',
  crypto: '가상자산',
  property: '부동산',
  vehicle: '차량',
  other_asset: '기타 자산',
  credit_card: '신용카드',
  loan: '대출',
  other_liability: '기타 부채',
};
export const ASSET_KINDS = ['cash', 'investment', 'crypto', 'property', 'vehicle', 'other_asset'];
export const LIABILITY_KINDS = ['credit_card', 'loan', 'other_liability'];
export const isLiability = kind => LIABILITY_KINDS.includes(kind);

export const TX_KINDS = {
  expense: '지출',
  income: '수입',
  transfer: '이체',
  trade: '매매',
  valuation: '잔액 조정',
};

const PATHS = {
  plus: 'M12 5v14M5 12h14',
  close: 'M18 6 6 18M6 6l12 12',
  left: 'm15 18-6-6 6-6',
  right: 'm9 18 6-6-6-6',
  edit: 'm14 7 3 3M5 16 16 5a2.1 2.1 0 0 1 3 3L8 19l-4 1z',
  trash: 'M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm9 16-4-4',
  filter: 'M4 5h16l-6 8v6l-4-2v-4z',
  upload: 'M12 16V4m-5 5 5-5 5 5M5 20h14',
  download: 'M12 4v12m-5-5 5 5 5-5M5 20h14',
  print: 'M7 9V4h10v5M7 17H5v-6h14v6h-2M7 14h10v6H7z',
  send: 'm4 12 16-8-6 16-2-7z',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  check: 'm5 12 5 5 9-10',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  skip: 'M5 5l8 7-8 7zM17 5v14',
  spark: 'M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5m7 7L18 18M6 18l2.5-2.5m7-7L18 6',
  split: 'M6 3v6a6 6 0 0 0 6 6h6M6 21v-6M15 12l3 3-3 3',
  archive: 'M4 5h16v4H4zM6 9v10h12V9M10 13h4',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  clip: 'M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48',
  clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  merge: 'M6 3v6a6 6 0 0 0 6 6h6M15 12l3 3-3 3M6 21v-3',
};
export const icon = (name, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;

export const option = (esc, value, label, selected) =>
  `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;

/**
 * Money cell. sign: 'in' (+, 수입), 'out' (−, 지출), 'auto' (by value), or none. 'in' and 'out'
 * name the direction of a positive amount; a negative one is shown the other way round, so net
 * spending below zero (refunds larger than spending) reads as money coming in, not going out.
 */
export function money(won, n, {sign = '', className = ''} = {}) {
  const value = Number(n) || 0;
  const flip = {in: 'out', out: 'in'};
  const dir =
    sign === 'auto'
      ? value < 0
        ? 'out'
        : value > 0
          ? 'in'
          : ''
      : value < 0 && flip[sign]
        ? flip[sign]
        : sign;
  const text = won(Math.abs(value));
  const prefix = dir === 'in' ? '+' : dir === 'out' ? '−' : value < 0 ? '−' : '';
  const cls = ['lg-num', dir ? 'is-' + dir : '', className].filter(Boolean).join(' ');
  return `<span class="${cls}">${prefix}${text}</span>`;
}

/** Core ratios are already percents (0~100, spec 8-14). */
export const pct = (value, digits = 1) =>
  value == null || !Number.isFinite(Number(value))
    ? '–'
    : Number(value).toFixed(digits).replace(/\.0+$/, '') + '%';

export function emptyState(esc, {image = '', title, body = '', action = ''}) {
  return `<div class="lg-empty">${image ? `<img src="/mascot/${esc(image)}" alt="" width="120" height="120" decoding="async" loading="lazy">` : ''}<p class="lg-empty-title">${esc(title)}</p>${body ? `<p class="lg-empty-body">${esc(body)}</p>` : ''}${action}</div>`;
}

// card() and stat() take HTML: their callers escape any user text (titles are fixed words or
// esc(...) output, values come from money()).
export const card = ({title, action = '', body, className = '', id = ''}) =>
  `<section class="lg-card ${className}"${id ? ` aria-labelledby="${id}"` : ''}><div class="lg-card-head"><h2${id ? ` id="${id}"` : ''}>${title}</h2>${action}</div>${body}</section>`;

export const stat = (label, value, note = '') =>
  `<div class="lg-stat"><span class="lg-stat-label">${label}</span><strong class="lg-stat-value">${value}</strong>${note ? `<span class="lg-stat-note">${note}</span>` : ''}</div>`;

// For helpers that have no esc of their own: attribute and text escaping.
export const escapeHtml = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
  );

/**
 * Progress bar with its numbers in words; status: ok | warn | over. The label is plain text
 * (it may hold a category name) and is escaped here.
 */
export const bar = (ratio, status = 'ok', label = '') => {
  const width = Math.max(0, Math.min(1, Number(ratio) || 0)) * 100;
  return `<span class="lg-bar is-${escapeHtml(status)}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round((Number(ratio) || 0) * 100)}"${label ? ` aria-label="${escapeHtml(label)}"` : ''}><span style="width:${width.toFixed(1)}%"></span></span>`;
};

/** Accounts and categories as <option>s, grouped. */
export function accountOptions(esc, book, selected, {kinds = null, includeArchived = false} = {}) {
  const groups = new Map();
  for (const a of [...(book.accounts || [])].sort((x, y) => (x.order || 0) - (y.order || 0))) {
    if (a.archived && !includeArchived && a.id !== selected) continue;
    if (kinds && !kinds.includes(a.kind)) continue;
    const label = KIND_LABELS[a.kind] || a.kind;
    if (!groups.has(label)) groups.set(label, []);
    groups
      .get(label)
      .push(option(esc, a.id, a.name + (a.archived ? ' (보관)' : ''), a.id === selected));
  }
  return [...groups]
    .map(([label, opts]) => `<optgroup label="${esc(label)}">${opts.join('')}</optgroup>`)
    .join('');
}

export function categoryOptions(esc, book, selected, {kind = null, parentsOnly = false} = {}) {
  const cats = book.categories || [];
  const out = [];
  for (const parent of cats.filter(c => !c.parentId && (!kind || c.kind === kind))) {
    out.push(option(esc, parent.id, parent.name, parent.id === selected));
    if (parentsOnly) continue;
    for (const child of cats.filter(c => c.parentId === parent.id))
      out.push(option(esc, child.id, '  └ ' + child.name, child.id === selected));
  }
  return out.join('');
}

export const uuid = () =>
  globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });

/** Very small markdown for AI answers: headings, lists, bold, paragraphs. Escapes first. */
export function miniMarkdown(esc, text) {
  const inline = s =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = [];
  let list = null;
  const flush = () => {
    if (list) out.push(`<${list.tag}>${list.items.join('')}</${list.tag}>`);
    list = null;
  };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trimEnd();
    let m;
    if ((m = /^(#{1,4})\s+(.*)$/.exec(line))) {
      flush();
      const level = Math.min(4, m[1].length + 2);
      out.push(`<h${level}>${inline(m[2])}</h${level}>`);
    } else if ((m = /^\s*[-*]\s+(.*)$/.exec(line)) || (m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) {
      const tag = /^\s*\d/.test(line) ? 'ol' : 'ul';
      if (!list || list.tag !== tag) {
        flush();
        list = {tag, items: []};
      }
      list.items.push(`<li>${inline(m[1])}</li>`);
    } else if (!line.trim()) {
      flush();
    } else {
      flush();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  flush();
  return out.join('');
}
