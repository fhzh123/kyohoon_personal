// Browser entry for /personal/ledger: the real calculation module, the site's sanitised markdown
// renderer for AI answers, and KH (kh-util.js) for escaping and API calls. See app.js.
import * as core from './ledger-core.js';
import {mountLedger} from './app.js';
import {createRenderer} from '../markdown-editor.js';

const root = document.querySelector('[data-lg-app]');
if (root) {
  const renderMarkdown =
    window.markdownit && window.DOMPurify
      ? createRenderer(window.markdownit, window.DOMPurify, document)
      : null;
  mountLedger(root, {core, fetchJson: KH.fetchJson, esc: KH.esc, renderMarkdown});
}
