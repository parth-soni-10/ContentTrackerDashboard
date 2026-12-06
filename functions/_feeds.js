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

export const SITE_URL = "https://contenttrackerdashboard.pages.dev";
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

/** "Disney+" → "disney-plus", "Apple TV+" → "apple-tv-plus". */
export function platformSlug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\+/g, " plus ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = value => DAY.test(String(value || ""));

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

/** An IMDb title URL from a full URL or a bare id; null when there is neither. */
export function imdbUrlOf(value) {
  const raw = String(value || "").trim();
  if (/^https?:\/\/[^/\s]+\.imdb\.com\/title\/tt\d+/i.test(raw)) return raw;
  const id = raw.replace(/^tt/i, "");
  return /^\d{5,}$/.test(id) ? `https://www.imdb.com/title/tt${id}/` : null;
}

/**
 * Turn the calendar's films and episodes into one list of feed items.
 *
 * A feed item is a *release*, not a title: the same show appearing on two days
 * is two items, and the same film listed by three platforms is one item that
 * carries all three labels (the calendar already merged it; this only keeps
 * them). Dates outside the window, and rows with no usable date, are dropped -
 * a feed reader cannot place an undated item on a calendar.
 */
export function itemsFromCalendar(data, { platform = "" } = {}) {
  const wanted = platform ? platformSlug(platform) : "";
  const items = [];
  const seen = new Set();

  const push = item => {
    const key = `${item.kind}:${item.id}:${item.date}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };

  for (const film of (data && data.movies) || []) {
    if (!isDay(film.date)) continue;
    const platforms = (film.providers || []).filter(Boolean);
    if (wanted && !platforms.some(name => platformSlug(name) === wanted)) continue;
    const title = String(film.title || "").trim();
    if (!title) continue;
    push({
      kind: "film",
      id: `tmdb-movie-${film.tmdbId || platformSlug(title)}`,
      title,
      date: film.date,
      platforms,
      platform: platforms[0] || "Other",
      rating: Number(film.rating) || 0,
      genres: (film.genres || []).filter(Boolean).slice(0, 3),
      url: imdbUrlOf(film.imdb) || `${SITE_URL}/calendar`,
      description:
        `${title} releases ${film.date}` +
        (platforms.length ? ` on ${platforms.join(", ")}` : "") +
        (film.rating ? ` · rated ${film.rating}/10` : ""),
    });
  }

  for (const episode of (data && data.episodes) || []) {
    if (!isDay(episode.date)) continue;
    if (wanted && platformSlug(episode.platform) !== wanted) continue;
    const show = String(episode.title || "").trim();
    if (!show) continue;
    const code = episode.season && episode.number
      ? `S${episode.season}E${episode.number}`
      : String(episode.episode || "New episode");
    const label = episode.episode ? `${show} · ${episode.episode}` : `${show} · ${code}`;
    push({
      kind: "episode",
      id: `tvmaze-episode-${episode.id || platformSlug(show)}`,
      title: label,
      date: episode.date,
      platforms: episode.platform ? [episode.platform] : [],
      platform: episode.platform || "Other",
      rating: Number(episode.rating) || 0,
      genres: (episode.genres || []).filter(Boolean).slice(0, 3),
      url: imdbUrlOf(episode.imdb) || `${SITE_URL}/calendar`,
      description:
        `${show} ${code} airs ${episode.date}` +
        (episode.platform ? ` on ${episode.platform}` : "") +
        (episode.rating ? ` · rated ${episode.rating}/10` : ""),
    });
  }

  return items.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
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
