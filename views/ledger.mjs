import {shell, privateHeader, footer} from './pages.mjs';
import {TAB_LABELS} from '../public/ledger/tabs.js';

// 가계부 (/personal/ledger). The server draws the frame: header, the tab bar, one empty panel, one
// dialog and a toast. public/ledger/ledger.js loads /api/ledger and draws the chosen tab; until
// then the panel shows a skeleton so the page keeps its shape.
const skeleton = `<div class="lg-skeleton" aria-hidden="true"><span></span><span></span><span></span></div>`;

export function ledgerPage(access) {
  const tabs = TAB_LABELS.map(
    ([id, label], i) =>
      `<button type="button" role="tab" id="lg-tab-${id}" class="lg-tab" data-tab="${id}" data-act="tab-select" aria-controls="lg-panel" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${label}</button>`,
  ).join('');
  return shell(
    '가계부',
    `
<link rel="stylesheet" href="/ledger/ledger.css">
<div class="lg-shell site-frame">${privateHeader('/personal', 'personal', access)}
<main id="main" class="lg-app" data-lg-app aria-busy="true" data-tab="overview">
  <header class="lg-head">
    <div class="lg-head-title">
      <img class="lg-mascot" src="/mascot/ledger-hero.webp" alt="" width="84" height="84" decoding="async" onerror="this.hidden=true">
      <div><p class="lg-eyebrow">Personal</p><h1>가계부</h1></div>
    </div>
  </header>
  <div class="lg-tabs-wrap"><div class="lg-tabs" role="tablist" aria-label="가계부 메뉴" data-lg-tabs>${tabs}</div></div>
  <p class="lg-notice" role="status" data-lg-notice hidden></p>
  <section id="lg-panel" class="lg-panel" role="tabpanel" aria-labelledby="lg-tab-overview" tabindex="-1" data-lg-panel>${skeleton}</section>
  <dialog class="lg-dialog" data-lg-dialog></dialog>
  <div class="lg-toast" role="status" aria-live="polite" data-lg-toast hidden></div>
</main>
${footer()}</div>
<script src="/vendor/markdown-it-14.3.3.min.js" defer></script>
<script src="/vendor/purify-3.4.17.min.js" defer></script>
<script type="module" src="/ledger/ledger.js"></script>`,
    'ledger',
  );
}
