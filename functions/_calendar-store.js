/**
 * The committed calendar snapshots.
 *
 * The Release Calendar is the one view whose data is assembled from several
 * upstreams inside a single request. On the free plan that assembly is over the
 * CPU budget for a month window, so the archive pages and the feeds used to
 * answer 503 even though every other page was fine. The fix is not a smaller
 * timeout: it is to stop doing the assembly on a reader's request.
 *
 * `tools/build-calendar-snapshot.mjs` writes one JSON file per month under
 * `data/calendar/`, plus `upcoming.json` for the feed window and `index.json`
 * for the sitemap. This module reads those files through the asset binding.
 * They are ordinary static files, so a request costs a read and a render, not
 * a TVmaze schedule download.
 *
 * A missing or unreadable file is `null`, never an exception: the caller falls
 * back to the live calendar handler, which is slower but still correct. That
 * keeps a fresh clone (no snapshots yet) and the handler tests working.
 */

const ORIGIN = "https://contenttrackerdashboard.pages.dev";
const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map();

/** Tests use this so one case cannot see another case's snapshot. */
export function clearCalendarSnapshotCache() {
  cache.clear();
}

function cached(key, now) {
  const hit = cache.get(key);
  return hit && hit.expires > now.getTime() ? hit.value : null;
}

function remember(key, value, now) {
  cache.set(key, { value, expires: now.getTime() + CACHE_TTL_MS });
  return value;
}

async function readJson(env, pathname, now) {
  if (!env || !env.ASSETS || typeof env.ASSETS.fetch !== "function") return null;
  const key = `asset|${pathname}`;
  const hit = cached(key, now);
  if (hit !== null) return hit;
  try {
    const response = await env.ASSETS.fetch(new Request(new URL(pathname, ORIGIN), {
      method: "GET",
      headers: { Accept: "application/json" },
    }));
    if (response.status !== 200) return null;
    const value = await response.json();
    return remember(key, value, now);
  } catch (error) {
    return null;
  }
}

/** One month's compact releases, or null when that month has no snapshot. */
export async function readArchiveSnapshot(env, key, now = new Date()) {
  if (!/^\d{4}-\d{2}$/.test(String(key || ""))) return null;
  const data = await readJson(env, `/data/calendar/${key}.json`, now);
  if (!data || !Array.isArray(data.items)) return null;
  return data;
}

/** The next ~100 days of full feed items, or null when the snapshot is absent. */
export async function readUpcomingSnapshot(env, now = new Date()) {
  const data = await readJson(env, "/data/calendar/upcoming.json", now);
  if (!data || !Array.isArray(data.items) || !data.range) return null;
  return data;
}

/** The month counts the sitemap uses to leave thin months out. */
export async function readCalendarIndex(env, now = new Date()) {
  const data = await readJson(env, "/data/calendar/index.json", now);
  if (!data || !data.months || typeof data.months !== "object") return null;
  return data;
}
