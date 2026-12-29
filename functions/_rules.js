/**
 * The rules more than one file needs, in one place.
 *
 * Two callers used to reach through a presenter to get one rule:
 *
 *   functions/_sitemap.js imported `stampFor` from functions/_snapshot.js, the
 *   snapshot presenter, only to date a data view;
 *
 *   tools/build-calendar-snapshot.mjs imported functions/_feeds.js, the feed
 *   presenter, only to turn a calendar response into the rows it publishes.
 *
 * Both rules live here now, with no presenter, no feed builder and no calendar
 * handler beside them. A build tool that needs one function cannot pull the web
 * handler in with it, and a reader of either rule finds it once.
 *
 * Neither rule is presentation: `stampFor` answers "when did this view's data
 * change", and `itemsFromCalendar` answers "which releases does this calendar
 * response contain". Both are pure.
 */

export const SITE_URL = "https://contenttrackerdashboard.pages.dev";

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

/** A real calendar day, not a date-time and not an empty string. */
export const isDay = value => DAY.test(String(value || ""));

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
 * One row of a committed month archive (`data/calendar/YYYY-MM.json`).
 *
 * The snapshot is a deliberate projection of the full feed item - only the
 * fields a month page and its builder share: title, date, platforms, rating and
 * the outbound URL. Writer (tools/build-calendar-snapshot.mjs), reader
 * (functions/_calendar-archive.js) and the snapshot test all derive from this
 * one function, so the stored shape cannot drift between them. The full feed
 * item shape stays decoupled in `itemsFromCalendar()`; this is the narrowing.
 */
export function archiveSnapshotItem(item) {
  return {
    title: String((item && item.title) || ""),
    date: String((item && item.date) || ""),
    platforms: Array.isArray(item && item.platforms) ? item.platforms.filter(Boolean) : [],
    rating: Number(item && item.rating) || 0,
    url: String((item && item.url) || ""),
  };
}

const isoOf = date => date.toISOString().slice(0, 10);
const startOfDay = date => `${isoOf(date)}T00:00:00.000Z`;
const startOfYear = date => `${date.getUTCFullYear()}-01-01T00:00:00.000Z`;
const later = (a, b) => (String(a || "") >= String(b || "") ? a : b);

/**
 * The modification time a view's content depends on, as an ISO string or "".
 *
 * A clock the view depends on counts: /current depends on 1 January and the
 * release window on the start of the day, so a data timestamp older than the
 * boundary is not the moment the page last changed. An unknown date stays "".
 */
export function stampFor(canonical, stamps, now = new Date()) {
  switch (canonical) {
    case "/current": return later(stamps.entries, startOfYear(now));
    case "/alltime":
    case "/data":
    case "/timeline": return stamps.entries || "";
    case "/calendar": return later(stamps.calendar, startOfDay(now));
    case "/suggestions":
    case "/submit": return later(stamps.suggestions, startOfYear(now));
    case "/status": return stamps.entries || "";
    default: return "";
  }
}
