// Browser entry for /personal/ledger: the real calculation module, the AI answer renderer (markdown-it
// + DOMPurify with an allow-list, tab-ai.js), and KH (kh-util.js) for escaping and API calls. See app.js.
import * as core from './ledger-core.js';
import {mountLedger} from './app.js';
import {createAiRenderer} from './tab-ai.js';

const root = document.querySelector('[data-lg-app]');
if (root) {
  const renderMarkdown =
    window.markdownit && window.DOMPurify
      ? createAiRenderer(window.markdownit, window.DOMPurify, document)
      : null;
  mountLedger(root, {core, fetchJson: KH.fetchJson, esc: KH.esc, renderMarkdown});
}
