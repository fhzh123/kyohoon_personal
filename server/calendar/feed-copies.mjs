// The last Outlook events each feed gave, kept in Supabase (supabase/calendar-feed-cache.sql) so a
// new server instance can answer the page's first ask (`?fast=1`) with them instead of nothing.
// The instance's own memory copy (server/calendar/routes.mjs) still comes first; this is only for
// an instance that has not fetched a feed yet. The answer then says `refreshing`, so the page asks
// again and the next answer is fetched from Outlook as before.
//
// What is kept, and how (reviewed with the Security_Engineer):
// - only what the calendar draws: id, calendar, title, start, end, all-day. Never the place, notes,
//   attendees or meeting links, and never the feed address;
// - encrypted with PAPER_ENCRYPTION_KEY (AES-GCM, bound to the site and the feed), like the Google
//   connection's token; without the key nothing is kept;
// - with an HMAC of the feed address (its own key, derived from the encryption key), so a copy is used only while the address is the same one;
// - read and written with the owner's own token (owner-only RLS); a write only replaces an older
//   copy, and a failed read or write never fails the page.
import {createHmac, hkdfSync} from 'node:crypto';
import {encryptKey, decryptKey} from '../paper/core.mjs';

const MAX_CHARS = 4_000_000; // a copy larger than this is not kept (the table checks it as well)

export function feedCopies({authFetch, bearer, environment = {}}) {
  const key = Buffer.from(environment.PAPER_ENCRYPTION_KEY || '', 'base64');
  const enabled = key.length === 32 && Boolean(authFetch);
  // The address check uses its own key, derived from the encryption key (never the same bytes).
  const macKey = enabled
    ? Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), 'kyohoon calendar-feed source', 32))
    : null;
  const sourceMac = (cal, href) =>
    createHmac('sha256', macKey).update(`calendar-feed:${cal}:${href}`).digest('base64url');
  const purpose = cal => `calendar-feed:${cal}`;
  // One row per feed is shared by every owner account, so the copy is bound to the site, not a user.
  const SITE = 'site';
  let missingUntil = 0; // after the table turned out missing, stop asking for a while

  /** Saved events of these feeds for this visitor: Map cal -> {at, events}. Never throws. */
  async function read(access, feeds, now) {
    const found = new Map();
    if (!enabled || access.mode === 'local' || !feeds.length || now < missingUntil) return found;
    try {
      const ids = feeds.map(([cal]) => cal).join(',');
      const response = await authFetch(
        `/rest/v1/calendar_feed_cache?id=in.(${ids})&select=id,source,body,fetched_at`,
        {headers: bearer(access.token)},
      );
      if (!response.ok) {
        if (response.status === 404 || response.status === 400) missingUntil = now + 10 * 60e3;
        return found;
      }
      const rows = await response.json();
      for (const [cal, url] of feeds) {
        const row = Array.isArray(rows) ? rows.find(r => r.id === cal) : null;
        if (!row || row.source !== sourceMac(cal, url.href)) continue;
        try {
          const events = JSON.parse(decryptKey(row.body, SITE, purpose(cal), environment));
          if (Array.isArray(events)) found.set(cal, {at: Date.parse(row.fetched_at), events});
        } catch {
          // a copy that cannot be opened (another key, or damaged) is skipped
        }
      }
    } catch {
      // the saved copy is only a head start
    }
    return found;
  }

  /** Saves what a fresh fetch of `cal` gave. Never throws. */
  async function write(access, cal, url, at, events) {
    if (!enabled || access.mode === 'local' || Date.now() < missingUntil) return;
    try {
      const minimal = events.map(({id, title, start, end, allDay}) => ({
        id,
        cal,
        title,
        start,
        end,
        allDay,
      }));
      const body = encryptKey(JSON.stringify(minimal), SITE, purpose(cal), environment);
      delete body.last4; // encryptKey's hint for API keys; it would leak the last characters here
      if (body.data.length > MAX_CHARS) return;
      const response = await authFetch('/rest/v1/rpc/calendar_feed_cache_put', {
        method: 'POST',
        headers: {...bearer(access.token), 'Content-Type': 'application/json'},
        body: JSON.stringify({
          p_id: cal,
          p_source: sourceMac(cal, url.href),
          p_body: body,
          p_fetched_at: new Date(at).toISOString(),
        }),
      });
      if (response.status === 404 || response.status === 400) missingUntil = Date.now() + 10 * 60e3;
    } catch {
      // the next fetch tries again
    }
  }

  /** Is saving worth preparing now (a key, and the table not known to be missing)? */
  const writable = () => enabled && Date.now() >= missingUntil;

  return {enabled, writable, read, write};
}
