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
 *   - a month is only a page if it is inside the window below (two years back,
 *     one month ahead); anything else is a 404, not an empty page;
 *   - a month with fewer than MIN_RELEASES releases is served `noindex,follow`
 *     so a thin month cannot be indexed as content;
 *   - the page is a list of what is releasing, with links out - not a funnel.
 *
 * The calendar itself is best-effort: films come from TMDB discover, episodes
 * from TVmaze's schedule and streaming arrivals from the Watchmode feed, and
 * those sources answer a past window unevenly. A month whose sources fail is
 * not published as an empty month; the caller answers with a retryable error.
 */

import calendarModule from "../netlify/functions/calendar.js";
import { readArchiveSnapshot } from "./_calendar-store.js";
import { itemsFromCalendar } from "./_feeds.js";

/** A month needs at least this many releases to be worth indexing. */
export const MIN_RELEASES = 3;

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const ARCHIVE_PATH = /^\/calendar\/(\d{4})-(\d{2})\/?$/;

const pad = value => String(value).padStart(2, "0");
const keyOf = (year, month) => `${year}-${pad(month)}`;
const lastDayOf = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const isoOf = date => date.toISOString().slice(0, 10);

/** True for `2026-12`; false for `2026-13`, `26-12` and `2026-1`. */
export function isMonthKey(key) {
  return /^\d{4}-\d{2}$/.test(String(key || "")) &&
    Number(String(key).slice(5, 7)) >= 1 &&
    Number(String(key).slice(5, 7)) <= 12;
}

/** The archive address of a month key. */
export function archiveHref(key) {
  return `/calendar/${key}`;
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
 * The month an archive path names, or null.
 *
 * `null` covers both "this is not an archive path" and "this month is outside
 * the published window": the caller answers the first with the normal document
 * path and the second with a 404.
 */
export function parseArchivePath(pathname, now = new Date()) {
  const match = ARCHIVE_PATH.exec(pathname);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!(month >= 1 && month <= 12)) return null;
  const key = keyOf(year, month);
  if (year < 1000 || year > 9999) return null;
  const earliest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 24, 1));
  const latest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const at = new Date(Date.UTC(year, month - 1, 1));
  if (at < earliest || at > latest) return null;
  return { key, year, month, label: monthLabel(key) };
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
    return {
      items: snapshot.items
        .map(item => ({
          title: String(item.title || ""),
          date: String(item.date || ""),
          platforms: Array.isArray(item.platforms) ? item.platforms.filter(Boolean) : [],
          rating: Number(item.rating) || 0,
          url: String(item.url || ""),
        }))
        .filter(item => item.title && item.date),
      range: { from, to },
      warnings: [],
      snapshot: true,
    };
  }

  const result = await calendarModule.handler({
    httpMethod: "GET",
    headers: {},
    queryStringParameters: { from, to, region: "US", include: "movies,episodes" },
  });
  if (!result || result.statusCode !== 200) {
    throw new Error(`calendar answered ${result ? result.statusCode : "nothing"} for ${month.key}`);
  }
  const data = JSON.parse(result.body || "{}");
  return { items: itemsFromCalendar(data), range: { from, to }, warnings: data.warnings || [] };
}

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, ch => ESCAPES[ch]);

/** Whether a month may be indexed: enough releases to be worth a page. */
export function isSubstantive(items) {
  return Array.isArray(items) && items.length >= MIN_RELEASES;
}

/** The item list, grouped by day, as the page body. */
export function renderArchiveBody(month, items, now = new Date()) {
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
      const rows = releases.map(item => `<li><strong>${esc(item.title)}</strong>` +
        (item.platforms.length ? ` <span class="static-unit">on ${esc(item.platforms.join(", "))}</span>` : "") +
        (item.rating ? ` <span class="static-unit">rated ${esc(item.rating)}/10</span>` : "") +
        `</li>`).join("");
      return `<h2>${esc(heading)}</h2>\n<ul>${rows}</ul>`;
    })
    .join("\n");

  const previous = new Date(Date.UTC(month.year, month.month - 2, 1));
  const next = new Date(Date.UTC(month.year, month.month, 1));
  const previousKey = keyOf(previous.getUTCFullYear(), previous.getUTCMonth() + 1);
  const nextKey = keyOf(next.getUTCFullYear(), next.getUTCMonth() + 1);
  const neighbours = [
    `<a href="${esc(archiveHref(previousKey))}">${esc(monthLabel(previousKey))}</a>`,
    `<a href="/calendar">Release Calendar</a>`,
    `<a href="${esc(archiveHref(nextKey))}">${esc(monthLabel(nextKey))}</a>`,
  ].join(" · ");

  return [
    `<p class="static-lede">${esc(month.label)}: <strong>${items.length}</strong> ` +
    `<span class="static-unit">releases</span> on the streaming services this watchlist follows, ` +
    `for the US release calendar.</p>`,
    blocks || `<h2>No releases recorded</h2>\n<p>The sources returned nothing for this month.</p>`,
    `<p class="static-note">${neighbours}</p>`,
    `<p>This month is a fixed archive: the dates do not change, so the page does not either. ` +
    `The <a href="/calendar">live calendar</a> shows the rolling window, and ` +
    `<a href="/calendar.ics">calendar.ics</a>, <a href="/feed.xml">RSS</a> and ` +
    `<a href="/calendar-feed.json">JSON Feed</a> carry the coming weeks.</p>`,
  ].join("\n");
}
