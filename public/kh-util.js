// Small helpers shared by the page scripts, loaded once on every page before them.
//   KH.esc(value)            text that is safe to put inside HTML
//   KH.fetchJson(url, opts)  JSON request to this site's API; throws Error(message) with .status
window.KH = (() => {
  'use strict';
  const HTML_ESCAPES = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => HTML_ESCAPES[c]);

  /**
   * method: 'GET' by default. body: sent as JSON when given.
   * error: the message to show when the server gives none.
   * keepalive: let the request finish even if the page is closing (small bodies only).
   */
  async function fetchJson(
    url,
    {method = 'GET', body, error = '요청을 처리하지 못했습니다.', keepalive = false} = {},
  ) {
    const response = await fetch(url, {
      method,
      credentials: 'same-origin',
      keepalive,
      headers: {accept: 'application/json', ...(body ? {'Content-Type': 'application/json'} : {})},
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      throw Object.assign(new Error(result.error || error), {status: response.status});
    return result;
  }

  return {esc, fetchJson};
})();
