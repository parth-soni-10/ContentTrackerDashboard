/**
 * `/calendar/YYYY-MM` - one month of releases as a real, linkable page.
 *
 * The Release Calendar is the one view of this site with durable search intent:
 * "what releases on Netflix in March" is a question with a month in it. The
 * application only ever shows a rolling window, so those months had no address.
 * This module gives each one a canonical URL, a server-rendered list and a
 * breadcrumb, from the same calendar handler the feeds use.
 *
 * Deliberately narrow, because a programmatic archive is one bad loop away from
 * being a doorway farm:
 *
 *   - a month is only a page if it is inside the window below - `archiveMonths()`
 *     is the one definition (the current month, the 23 before it, one ahead);
 *     a month older than the window redirects to /calendar so an old link still
 *     lands somewhere real, and a future month outside it is a 404;
 *   - a month with fewer than MIN_RELEASES releases is served `noindex,follow`
 *     so a thin month cannot be indexed as content;
 *   - the page is a list of what is releasing, with links out - not a funnel.
 *
 * The calendar itself is best-effort: films come from TMDB discover, episodes
 * from TVmaze's schedule and streaming arrivals from the Watchmode feed, and
 * those sources answer a past window unevenly. A month whose sources fail is
 * not published as an empty month; the caller answers with a retryable error.
 */

import { readArchiveSnapshot } from "./_calendar-store.js";
import { itemsFromCalendar } from "./_rules.js";

/** A month needs at least this many releases to be worth indexing. */
export const MIN_RELEASES = 3;

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const ARCHIVE_PATH = /^\/calendar\/(\d{4})-(\d{2})(\/daily)?\/?$/;

const pad = value => String(value).padStart(2, "0");
const keyOf = (year, month) => `${year}-${pad(month)}`;
const lastDayOf = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** True for `2026-12`; false for `2026-13`, `26-12` and `2026-1`. */
function isMonthKey(key) {
  return /^\d{4}-\d{2}$/.test(String(key || "")) &&
    Number(String(key).slice(5, 7)) >= 1 &&
    Number(String(key).slice(5, 7)) <= 12;
}

/** The archive address of a month key. */
export function archiveHref(key) {
  return `/calendar/${key}`;
}

/**
 * The one date a month archive carries: the first day of the month it covers.
 *
 * It is derived from the month key, so the value is a property of the page and
 * not of the run that built it: two builds of the same month always agree, and a
 * rebuild cannot restamp a month whose releases did not change. The page shows it
 * in a `<time>` element, its CollectionPage carries it as `dateModified`, and the
 * sitemap uses it as the archive's `<lastmod>` - one value in three places.
 *
 * Deliberately not the snapshot's `generatedAt`: that records when the builder
 * last wrote the file, which is the build's clock. Reading it here is what put
 * the same 2026-12-06 stamp on all 25 archives, which tells a crawler that every
 * month changed at once. `generatedAt` stays as provenance on the file.
 */
export function archiveDate(key) {
  return isMonthKey(key) ? `${key}-01` : "";
}

/** The show an episode belongs to: TVmaze labels it "Show · Episode". */
const showOf = title => String(title || "").split(" · ")[0].trim().toLowerCase();

/**
 * The month's releases, without the daily strips.
 *
 * A soap, a nightly news bulletin or a game show airs on almost every day of
 * the month. Listing every episode gives the page a thousand near-identical
 * rows and buries the releases a reader plans around - which is why the live
 * calendar leaves them out of its "Episode releases" view by the same rule: a
 * show on more than a third of the window's days is a strip. Every episode
 * stays in the month snapshot, the JSON, the live calendar and the month's
 * daily page; this page's list omits them and links there.
 */
export const DAILY_SHARE = 1 / 3;
export function withoutDailyStrips(items) {
  const days = new Set(items.map(item => item.date)).size;
  if (days < 2) return { items, dailyItems: [], dailyShows: 0, dailyEpisodes: 0 };
  const seen = new Map();
  for (const item of items) {
    const show = showOf(item.title);
    if (!show) continue;
    if (!seen.has(show)) seen.set(show, new Set());
    seen.get(show).add(item.date);
  }
  const strips = new Set(
    [...seen].filter(([, dates]) => dates.size > days * DAILY_SHARE).map(([show]) => show),
  );
  const dailyItems = items.filter(item => strips.has(showOf(item.title)));
  const kept = items.filter(item => !strips.has(showOf(item.title)));
  return { items: kept, dailyItems, dailyShows: strips.size, dailyEpisodes: dailyItems.length };
}

export function monthLabel(key) {
  if (!isMonthKey(key)) return "";
  return `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
}

/**
 * The months that have an archive address, newest first: the current month, the
 * twenty-three before it, and the next one.
 *
 * The list is a range rather than a record of what was rendered: an archive is
 * a URL shape, and whether a given month is substantive is decided per request
 * by the quality floor above, not by a table that can go stale.
 */
export function archiveMonths(now = new Date()) {
  const months = [];
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  for (let back = 0; back < 24; back += 1) {
    const date = new Date(Date.UTC(year, month - 1 - back, 1));
    const key = keyOf(date.getUTCFullYear(), date.getUTCMonth() + 1);
    months.push({ key, label: monthLabel(key), year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 });
  }
  const next = new Date(Date.UTC(year, month, 1));
  const nextKey = keyOf(next.getUTCFullYear(), next.getUTCMonth() + 1);
  months.unshift({ key: nextKey, label: monthLabel(nextKey), year: next.getUTCFullYear(), month: next.getUTCMonth() + 1 });
  return months;
}

/**
 * The month an archive-shaped path names, whether or not it is published.
 *
 * The shape check only: a valid calendar month in `/calendar/YYYY-MM` or
 * `/calendar/YYYY-MM/daily`. `null` means this is not an archive path at all.
 */
export function archivePathMonth(pathname) {
  const match = ARCHIVE_PATH.exec(pathname);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const daily = Boolean(match[3]);
  if (!(month >= 1 && month <= 12)) return null;
  if (year < 1000 || year > 9999) return null;
  const key = keyOf(year, month);
  return { key, year, month, label: monthLabel(key), daily };
}

/**
 * The month an archive path names, or null.
 *
 * `null` covers both "this is not an archive path" and "this month is outside
 * the published window": the caller answers the first with the normal document
 * path and the second with a redirect (older than the window) or a 404 (future
 * outside it). The window is the same one `archiveMonths()` lists, so a page
 * that answers 200 and a sitemap entry can never disagree about which months
 * exist: 23 months back through one month ahead.
 */
export function parseArchivePath(pathname, now = new Date()) {
  const month = archivePathMonth(pathname);
  if (!month) return null;
  const earliest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 23, 1));
  const latest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const at = new Date(Date.UTC(month.year, month.month - 1, 1));
  if (at < earliest || at > latest) return null;
  return month;
}

/**
 * True for an archive address whose month has aged out of the window.
 *
 * `/calendar/2024-12` answered 200 for the first time the clock left it behind,
 * with no snapshot and no sitemap entry, and then 404ed. Such a link keeps
 * working as a redirect to the live calendar; a month that never existed in the
 * future is not a removed page and stays a 404.
 */
export function archiveMonthRemoved(pathname, now = new Date()) {
  const month = archivePathMonth(pathname);
  if (!month) return false;
  const earliest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 23, 1));
  return new Date(Date.UTC(month.year, month.month - 1, 1)) < earliest;
}

/** The month's releases, newest source data first by date. Throws when a source fails. */
export async function loadArchive(month, env = null) {
  const from = `${month.key}-01`;
  const to = `${month.key}-${pad(lastDayOf(month.year, month.month))}`;

  // A committed snapshot is the fast, CPU-cheap path. It is also the one a
  // crawler gets: the live handler's month window is over the free plan's CPU
  // budget, which is what made these pages answer 503. A missing snapshot (a
  // fresh clone, a month the builder could not reach) falls through to the
  // handler rather than turning into a 404.
  const snapshot = await readArchiveSnapshot(env, month.key);
  if (snapshot) {
    const all = snapshot.items
      .map(item => ({
        title: String(item.title || ""),
        date: String(item.date || ""),
        platforms: Array.isArray(item.platforms) ? item.platforms.filter(Boolean) : [],
        rating: Number(item.rating) || 0,
        url: String(item.url || ""),
      }))
      .filter(item => item.title && item.date);
    const { items, dailyItems, dailyShows, dailyEpisodes } = withoutDailyStrips(all);
    return { items, dailyItems, range: { from, to }, warnings: [], snapshot: true, dailyShows, dailyEpisodes };
  }

  const { default: calendarModule } = await import("../netlify/functions/calendar.js");
  const result = await calendarModule.handler({
    httpMethod: "GET",
    headers: {},
    queryStringParameters: { from, to, region: "US", include: "movies,episodes" },
  });
  if (!result || result.statusCode !== 200) {
    throw new Error(`calendar answered ${result ? result.statusCode : "nothing"} for ${month.key}`);
  }
  const data = JSON.parse(result.body || "{}");
  const { items, dailyItems, dailyShows, dailyEpisodes } = withoutDailyStrips(itemsFromCalendar(data));
  return { items, dailyItems, range: { from, to }, warnings: data.warnings || [], dailyShows, dailyEpisodes };
}

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, ch => ESCAPES[ch]);

/** Whether a month may be indexed: enough releases to be worth a page. */
export function isSubstantive(items) {
  return Array.isArray(items) && items.length >= MIN_RELEASES;
}

/** The item list, grouped by day, as the page body. */
export function renderArchiveBody(month, items, now = new Date(), daily = {}, { dailyPage = false } = {}) {
  const byDay = new Map();
  for (const item of items) {
    const day = byDay.get(item.date) || [];
    day.push(item);
    byDay.set(item.date, day);
  }
  const blocks = [...byDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([day, releases]) => {
      const heading = new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
        weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
      });
      // A month can hold a thousand rows, so the markup is deliberately short:
      // <li> is closed implicitly by the next one, the title carries the weight
      // through CSS, and platform + rating share one <i>. "on Netflix · 7.4/10"
      // reads as the old "on Netflix rated 7.4/10" in fewer bytes.
      const rows = releases.map(item => {
        const platform = item.platforms.length ? `on ${esc(item.platforms.join(", "))}` : "";
        // "on Netflix · 7.4/10" carries the same meaning as the old
        // "on Netflix rated 7.4/10" in five fewer bytes per rated row.
        const rating = item.rating ? `${platform ? "· " : ""}${esc(item.rating)}/10` : "";
        const meta = [platform, rating].filter(Boolean).join(" ");
        return `<li>${esc(item.title)}${meta ? ` <i>${meta}</i>` : ""}`;
      }).join("");
      return `<h2>${esc(heading)}</h2>\n<ul>${rows}</ul>`;
    })
    .join("\n");

  const previous = new Date(Date.UTC(month.year, month.month - 2, 1));
  const next = new Date(Date.UTC(month.year, month.month, 1));
  const previousKey = keyOf(previous.getUTCFullYear(), previous.getUTCMonth() + 1);
  const nextKey = keyOf(next.getUTCFullYear(), next.getUTCMonth() + 1);
  // Only link to a neighbour the archive window actually serves: the newest
  // month's next month and the oldest month's previous month are 404s, so they
  // stay out of the page rather than shipping a dead link from a sitemap page.
  const neighbours = [
    parseArchivePath(archiveHref(previousKey), now) ? `<a href="${esc(archiveHref(previousKey))}">${esc(monthLabel(previousKey))}</a>` : "",
    `<a href="/calendar">Release Calendar</a>`,
    parseArchivePath(archiveHref(nextKey), now) ? `<a href="${esc(archiveHref(nextKey))}">${esc(monthLabel(nextKey))}</a>` : "",
  ].filter(Boolean).join(" · ");

  const dailyHref = `${archiveHref(month.key)}/daily`;
  const dailyNote = dailyPage
    ? `<p class="static-note"><a href="${esc(archiveHref(month.key))}">Back to the full ${esc(month.label)} archive</a> · ` +
      `<a href="/data/calendar.json">calendar data</a></p>`
    : daily && daily.dailyEpisodes
      ? `<p class="static-note">${esc(daily.dailyEpisodes)} episodes of ${esc(daily.dailyShows)} daily shows ` +
        `are not listed here - they air on most weekdays. They have their own page: ` +
        `<a href="${esc(dailyHref)}">daily strips in ${esc(month.label)}</a>, and they are in the ` +
        `<a href="/data/calendar.json">calendar data</a>.</p>`
      : "";
  const emptyBlock = dailyPage
    ? `<h2>No daily-strip episodes recorded</h2>\n<p>No show in this month airs on more than a third of its days.</p>`
    : `<h2>No releases recorded</h2>\n<p>The sources returned nothing for this month.</p>`;
  return [
    dailyPage
      ? `<p class="static-lede">${esc(month.label)}: <strong>${items.length}</strong> ` +
        `<span class="static-unit">daily-strip episodes</span> of ${esc(daily.dailyShows)} shows, day by day. ` +
        `These are the rows the main month archive leaves out.</p>`
      : `<p class="static-lede">${esc(month.label)}: <strong>${items.length}</strong> ` +
        `<span class="static-unit">releases</span> on the streaming services this watchlist follows, ` +
        `for the US release calendar.</p>`,
    dailyNote,
    `<p class="static-note">${neighbours}</p>`,
    blocks || emptyBlock,
    `<p class="static-note">${neighbours}</p>`,
    `<p>This month is a fixed archive: the dates do not change, so the page does not either. ` +
    `The <a href="/calendar">live calendar</a> shows the rolling window, and ` +
    `<a href="/calendar.ics">calendar.ics</a>, <a href="/feed.xml">RSS</a> and ` +
    `<a href="/calendar-feed.json">JSON Feed</a> carry the coming weeks.</p>`,
  ].join("\n");
}
