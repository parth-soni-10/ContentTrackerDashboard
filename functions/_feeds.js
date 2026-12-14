/**
 * The one loader behind every release feed this site publishes.
 *
 *   /feed.xml                RSS 2.0
 *   /calendar-feed.json      JSON Feed 1.1
 *   /calendar.ics            iCalendar (all platforms)
 *   /calendar/<platform>.ics iCalendar for one streaming service
 *
 * The feeds are a second representation of the Release Calendar, so they call
 * the same handler the page calls rather than asking the deployed site over
 * HTTP. That matters for three reasons:
 *
 *   1. No self-fetch. A Worker fetching its own origin spends a subrequest and
 *      a connection to reach code it already has loaded, and in local dev it
 *      would reach the *production* calendar rather than the local database.
 *   2. One normalisation. The film and episode shapes the calendar returns are
 *      this module's input, so the RSS, the JSON Feed and the .ics cannot drift
 *      apart item by item.
 *   3. Failures are visible. The calendar handler answers a status code, and a
 *      feed answers 502 to its reader instead of publishing an empty feed that
 *      looks like "nothing releases this month".
 *
 * `calendar.js` is CommonJS (`exports.handler`), so the default import is the
 * module object; esbuild's interop gives the same shape inside Pages.
 */

import calendarModule from "../netlify/functions/calendar.js";
import { readUpcomingSnapshot } from "./_calendar-store.js";

import { SITE_URL, imdbUrlOf, isDay, itemsFromCalendar, platformSlug } from "./_rules.js";

// The feed builder keeps its public names, but the rules behind them are in
// functions/_rules.js, where a build tool reaches them without this module and
// the calendar handler it imports.
export { SITE_URL, imdbUrlOf, itemsFromCalendar, platformSlug };

export const FEED_WINDOW_DAYS = 60;
export const FEED_TIME_ZONE = "UTC";
export const FEED_LANGUAGE = "en-GB";

/**
 * The streaming services a per-platform feed may be asked for. The list is the
 * watchlist's own platform vocabulary (plus the two spellings TMDB and TVmaze
 * use), already slugged, so an unknown path is a 404 rather than an empty
 * calendar that looks like a service with nothing releasing.
 */
export const PLATFORM_SLUGS = [
  "netflix",
  "prime-video",
  "disney-plus",
  "hbo-max",
  "hulu",
  "apple-tv-plus",
  "paramount-plus",
  "peacock",
  "jiohotstar",
  "sonyliv",
  "zee5",
  "cbs",
  "other",
];

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

/**
 * Ask the calendar handler for the next `days` days and return feed items.
 *
 * The window starts today on purpose: a feed of what has already released is a
 * history, and the page it mirrors is about what is coming. `region` is US
 * because the release feed's dates are US-first and the page's default is US;
 * an agent wanting another region reads the calendar JSON directly.
 */
export async function loadFeedItems(env, { days = FEED_WINDOW_DAYS, platform = "", now = new Date() } = {}) {
  const from = isoDay(now);
  const to = isoDay(addDays(now, days));

  // The committed snapshot covers the feed window without the live handler's
  // schedule download. It may be a few days old; a feed with a short tail is
  // better than a 502, so an item range that still starts inside the snapshot
  // is used even when its end has moved past the snapshot's own range.
  const snapshot = await readUpcomingSnapshot(env, now);
  if (snapshot && from <= snapshot.range.to) {
    const wanted = platform ? platformSlug(platform) : "";
    const items = snapshot.items
      .filter(item => item && isDay(item.date) && item.date >= from && item.date <= to)
      .filter(item => !wanted || (Array.isArray(item.platforms) &&
        item.platforms.some(name => platformSlug(name) === wanted)))
      .sort((a, b) => a.date.localeCompare(b.date) || String(a.title).localeCompare(String(b.title)));
    return {
      items,
      range: { from, to },
      warnings: [],
      snapshot: true,
      stale: to > snapshot.range.to,
    };
  }

  const result = await calendarModule.handler({
    httpMethod: "GET",
    headers: {},
    queryStringParameters: {
      from,
      to,
      region: "US",
      include: "movies,episodes",
    },
  });
  if (!result || result.statusCode !== 200) {
    const detail = result && result.body ? ` (${String(result.body).slice(0, 200)})` : "";
    throw new Error(`calendar answered ${result ? result.statusCode : "nothing"}${detail}`);
  }
  const data = JSON.parse(result.body || "{}");
  return { items: itemsFromCalendar(data, { platform }), range: { from, to }, warnings: data.warnings || [] };
}
