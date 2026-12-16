// A small per-visitor limit for password and code guesses: 8 tries in 10 minutes.
// Counts live in this instance's memory: each instance counts on its own, and Supabase's own
// sign-in API has separate limits. Two-step sign-in is what stops password guessing.
const TRIES = 8;
const WINDOW = 600_000;

/** On Vercel the socket is Vercel's own proxy. x-real-ip is set by Vercel and cannot be forged there. */
export function clientAddress(req, environment) {
  const forwarded = environment.VERCEL ? String(req.headers['x-real-ip'] || '').trim() : '';
  return forwarded || req.socket?.remoteAddress || 'unknown';
}

export function createLimiter() {
  const attempts = new Map();
  return function tooMany(key) {
    const now = Date.now();
    const recent = (attempts.get(key) || []).filter(t => now - t < WINDOW);
    if (recent.length >= TRIES) return true;
    recent.push(now);
    attempts.set(key, recent);
    if (attempts.size > 500) attempts.delete(attempts.keys().next().value);
    return false;
  };
}
