import {MAX_PDF_BYTES} from '../server/paper/core.mjs';
import {shell, privateHeader, footer, spaceStatus} from './pages.mjs';
import {canManageHomeSettings} from '../server/policy.mjs';
export function paperPage(access = null) {
  return shell(
    'Paper',
    `<link rel="stylesheet" href="/space-hub.css?v=20261118-1"><link rel="stylesheet" href="/paper.css?v=20261204-1"><link rel="stylesheet" href="/paper-deadlines.css?v=20261130-1"><link rel="stylesheet" href="/paper-library.css?v=20261204-1"><template id="paper-space-status">${spaceStatus(access)}</template><div class="paper-shell site-frame">${privateHeader('/paper', 'paper', access)}<main id="main" class="paper-main"><div id="paper-app" data-max-pdf-bytes="${MAX_PDF_BYTES}"${canManageHomeSettings(access) ? ' data-deadline-stars' : ''} aria-busy="true"><div class="paper-loading" role="status">논문 작업을 불러오는 중입니다.</div></div></main>${footer()}</div><div id="paper-status" class="paper-toast" role="status" aria-live="polite" hidden></div><dialog id="paper-dialog" class="paper-dialog" aria-labelledby="paper-dialog-title"></dialog><script src="/paper-deadlines.js?v=20261130-1" defer></script><script src="/paper-library.js?v=20261203-1" defer></script><script src="/paper.js?v=20261204-1" defer></script>`,
    'paper',
  )
    .replace('data-type="service"', 'data-type="software"')
    .replace('name="page-type" content="service"', 'name="page-type" content="software"')
    .replace('name="site-kind" content="other"', 'name="site-kind" content="software"');
}
