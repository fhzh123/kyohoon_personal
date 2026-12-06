// Work that may finish after the response is sent, such as refreshing a cached calendar feed.
// On Vercel the function is kept alive until the promise settles (the same request context that
// `waitUntil` from @vercel/functions reads). The local server simply keeps running it.
const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');

export function inBackground(promise) {
  const settled = Promise.resolve(promise).catch(() => {});
  try {
    globalThis[REQUEST_CONTEXT]?.get?.()?.waitUntil?.(settled);
  } catch {}
  return settled;
}
