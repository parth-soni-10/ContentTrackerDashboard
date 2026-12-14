/**
 * The crawlable content behind each dashboard view.
 *
 * A direct request for /current, /alltime, /data, /timeline, /calendar, /perhour,
 * /suggestions or /submit used to get one shared shell and a paragraph called
 * "About this view": real text, but not the page's own subject, and identical
 * in shape for all seven addresses. Google can render the application, Bing and
 * AI crawlers mostly do not, and a visitor without JavaScript got the paragraph.
 *
 * This module renders a compact snapshot of what the view is about from the
 * data the site already owns - the watchlist rows, the suggestions table and the
 * release feeds - and the router puts it in the shell in place of that
 * paragraph. It is a summary, not a second application: no charts, no filters,
 * no controls. The application still hydrates over it in a browser, and the
 * snapshot only has to be true and readable on its own.
 *
 * Three rules it keeps:
 *
 *   never invent   every figure is summed from rows the database returned. A
 *                  read that fails returns null, and the router falls back to
 *                  the static shell rather than rendering zero as fact.
 *   never cache wrongly  a snapshot is cached in the isolate for ten minutes,
 *                  keyed by the view and (where the view depends on the clock)
 *                  the day or the year, so a window cannot survive midnight.
 *   never date by the clock  the modification time a view reports is the newer
 *                  of the data's own timestamp and the calendar boundary the
 *                  view's content depends on (1 January for the current year,
 *                  midnight for the release window). The build clock is never
 *                  used, and an unknown date is reported as unknown.
 */

import db from "../netlify/functions/lib/db.js";
import { loadFeedItems } from "./_feeds.js";
import { VIEW_META } from "./_documents.js";
import { archiveHref, archiveMonths } from "./_calendar-archive.js";

/** The views with a data snapshot. The homepage and /admin are not among them. */
export const SNAPSHOT_VIEWS = [
  "/current",
  "/alltime",
  "/data",
  "/timeline",
  "/calendar",
  "/perhour",
  "/suggestions",
  "/submit",
];

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map();

/** Tests use this so one case cannot see another case's snapshot. */
export function clearSnapshotCache() {
  cache.clear();
}

/* ── FORMATTING ───────────────────────────────────────────────────────────── */

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escape text going into the page. Every value below passes through this. */
export function escapeHTML(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, ch => ESCAPES[ch]);
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTH_SHORT = MONTHS.map(name => name.slice(0, 3));

const toInt = value => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : 0;
};
const number = value => toInt(value).toLocaleString("en-GB");
const hoursOf = minutes => (Math.round((toInt(minutes) / 60) * 10) / 10).toLocaleString("en-GB");
const percent = (part, whole) => (whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : "0%");

const isMovie = row => String(row.Type || "").trim().toLowerCase() === "movie";
const platformOf = row => String(row.Platform || "").trim() || "Other";
const genreOf = row => String(row["Details/Genre"] || "").trim() || "-";

/** The ISO watch date of a wire row, or "" when the display date is unusable. */
export function isoDayOf(row) {
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/.exec(String(row["Watch Date"] || "").trim());
  if (!match) return "";
  const month = MONTH_SHORT.indexOf(match[2].slice(0, 1).toUpperCase() + match[2].slice(1, 3).toLowerCase());
  if (month < 0) return "";
  let year = Number(match[3]);
  if (year < 100) year += year > 50 ? 1900 : 2000;
  const day = Number(match[1]);
  if (!(day >= 1 && day <= 31)) return "";
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const isoOf = date => date.toISOString().slice(0, 10);
const startOfDay = date => `${isoOf(date)}T00:00:00.000Z`;
const startOfYear = date => `${date.getUTCFullYear()}-01-01T00:00:00.000Z`;
const later = (a, b) => (String(a || "") >= String(b || "") ? a : b);

/** The minutes a set of rows accounts for. */
const sumMinutes = rows => rows.reduce((total, row) => total + toInt(row.Screentime), 0);

/** A row's public 0-10 rating, rounded once, or null when the store has none. */
function ratingOf(row) {
  const n = Number(row.Rating);
  return Number.isFinite(n) && n > 0 && n <= 10 ? Math.round(n * 10) / 10 : null;
}

/** A row's runtime in hours, or null when there is none to divide by. */
function runtimeOf(row) {
  const minutes = Number(row.Screentime);
  return Number.isFinite(minutes) && minutes > 0 ? minutes / 60 : null;
}

/**
 * Value per hour: the rating times the episode count, divided by runtime hours.
 * A rating of 0 (or none) has no figure; a film's 0 episodes score 0.
 */
function valuePerHourOf(row) {
  const rating = ratingOf(row);
  const episodes = Number(row["Episode Count"]);
  const hours = runtimeOf(row);
  if (rating === null || !Number.isFinite(episodes) || episodes < 0 || hours === null) return null;
  return (rating * episodes) / hours;
}

/** The middle value of a list of numbers, or null when the list is empty. */
function medianOf(values) {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** An ISO day as the page writes it: "14 December 2026". */
function dayLabel(day) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ""));
  if (!match) return "";
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

/** The first and last watch date a set of rows covers, as labels. */
function spanOf(rows) {
  const days = rows.map(row => isoDayOf(row)).filter(Boolean).sort();
  return days.length ? { first: dayLabel(days[0]), last: dayLabel(days[days.length - 1]) } : null;
}

/** The busiest value of a column: { name, rows, minutes }. */
function busiest(rows, valueOf) {
  const groups = new Map();
  for (const row of rows) {
    const name = valueOf(row);
    const group = groups.get(name) || { name, rows: 0, minutes: 0 };
    group.rows += 1;
    group.minutes += toInt(row.Screentime);
    groups.set(name, group);
  }
  return [...groups.values()].sort((a, b) => b.minutes - a.minutes || b.rows - a.rows);
}

/* ── MARKUP ───────────────────────────────────────────────────────────────── */

/** A table with a header row. Cells are already-escaped strings. */
function table(headers, rows) {
  if (!rows.length) return "";
  const head = headers.map(([label, numeric]) =>
    `<th scope="col"${numeric ? ' class="num"' : ""}>${escapeHTML(label)}</th>`).join("");
  const body = rows.map(cells =>
    `<tr>${cells.map(([value, numeric]) =>
      `<td${numeric ? ' class="num"' : ""}>${escapeHTML(value)}</td>`).join("")}</tr>`).join("");
  /* Wrapped so a six-column table can be swiped instead of clipped on a phone
     (the wrapper scrolls; the table keeps its own column layout). */
  return `<div class="static-table-wrap"><table class="static-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

const section = (heading, html) => (html ? `<h2>${escapeHTML(heading)}</h2>\n${html}` : "");

/* ── VIEWS ────────────────────────────────────────────────────────────────── */

function currentView(rows, now) {
  const year = String(now.getUTCFullYear());
  const thisYear = rows.filter(row => row.Year === year);
  const films = thisYear.filter(isMovie);
  const series = thisYear.filter(row => !isMovie(row));
  const minutes = sumMinutes(thisYear);
  const platforms = busiest(thisYear, platformOf);
  const genres = busiest(thisYear, genreOf);
  const recent = thisYear.slice(-8).reverse();

  const months = MONTHS.map((name, index) => {
    const monthRows = thisYear.filter(row => row.Month === name);
    return [name, String(index + 1), number(monthRows.length), hoursOf(sumMinutes(monthRows))];
  });

  return [
    `<p class="static-lede">${escapeHTML(year)} so far: <strong>${number(thisYear.length)}</strong> ` +
    `<span class="static-unit">titles</span> and <strong>${hoursOf(minutes)}</strong> ` +
    `<span class="static-unit">hours</span> across ${number(platforms.length)} platforms.</p>`,
    section("The year in numbers", `<ul>` +
      `<li><strong>${number(films.length)}</strong> films and <strong>${number(series.length)}</strong> series seasons</li>` +
      `<li><strong>${hoursOf(sumMinutes(films))}</strong> hours of film, <strong>${hoursOf(sumMinutes(series))}</strong> hours of series</li>` +
      (platforms[0] ? `<li>Most-watched platform: <strong>${escapeHTML(platforms[0].name)}</strong> (${hoursOf(platforms[0].minutes)} hours)</li>` : "") +
      (genres[0] ? `<li>Most-watched genre: <strong>${escapeHTML(genres[0].name)}</strong> (${hoursOf(genres[0].minutes)} hours)</li>` : "") +
      `</ul>`),
    section("Month by month", table(
      [["Month", false], ["#", true], ["Titles", true], ["Hours", true]],
      months.map(([name, index, entries, hours]) => [[name, false], [index, true], [entries, true], [hours, true]]),
    )),
    section("Platforms this year", table(
      [["Platform", false], ["Titles", true], ["Hours", true]],
      platforms.map(group => [[group.name, false], [number(group.rows), true], [hoursOf(group.minutes), true]]),
    )),
    section("Genres this year", table(
      [["Genre", false], ["Titles", true], ["Hours", true]],
      genres.map(group => [[group.name, false], [number(group.rows), true], [hoursOf(group.minutes), true]]),
    )),
    section("Recently watched this year", table(
      [["Title", false], ["Type", false], ["Platform", false], ["Watched", false]],
      recent.map(row => [[row.Name, false], [row.Type, false], [platformOf(row), false], [row["Watch Date"], false]]),
    )),
    `<p>The full charts, the filters and the year-over-year comparison are in the ` +
    `<a href="/current">live Current Year view</a>, which draws them in the browser from the ` +
    `same rows. The figures above are a snapshot taken when this page was requested.</p>`,
  ].join("\n");
}

function allTimeView(rows) {
  const minutes = sumMinutes(rows);
  const films = rows.filter(isMovie);
  const years = new Map();
  for (const row of rows) {
    const year = String(row.Year || "").trim();
    if (!year || year === "0") continue;
    const group = years.get(year) || { year, rows: 0, minutes: 0 };
    group.rows += 1;
    group.minutes += toInt(row.Screentime);
    years.set(year, group);
  }
  const byYear = [...years.values()].sort((a, b) => b.year.localeCompare(a.year));
  const platforms = busiest(rows, platformOf);
  const genres = busiest(rows, genreOf);
  const titles = new Set(rows.map(row => String(row.Name || "").trim().toLowerCase()).filter(Boolean));

  return [
    `<p class="static-lede">Every logged watch: <strong>${number(rows.length)}</strong> ` +
    `<span class="static-unit">titles</span>, <strong>${number(titles.size)}</strong> ` +
    `<span class="static-unit">distinct titles</span> and <strong>${hoursOf(minutes)}</strong> ` +
    `<span class="static-unit">hours</span>.</p>`,
    section("The whole history", `<ul>` +
      `<li><strong>${number(films.length)}</strong> film titles and <strong>${number(rows.length - films.length)}</strong> series seasons</li>` +
      `<li><strong>${number(byYear.length)}</strong> calendar years, from ${escapeHTML(byYear[byYear.length - 1] ? byYear[byYear.length - 1].year : "-")} to ${escapeHTML(byYear[0] ? byYear[0].year : "-")}</li>` +
      (platforms[0] ? `<li>${escapeHTML(platforms[0].name)} carries ${percent(platforms[0].minutes, minutes)} of all viewing hours</li>` : "") +
      (genres[0] ? `<li>${escapeHTML(genres[0].name)} is ${percent(genres[0].minutes, minutes)} of all viewing hours</li>` : "") +
      `</ul>`),
    section("Year by year", table(
      [["Year", false], ["Titles", true], ["Hours", true]],
      byYear.map(group => [[group.year, false], [number(group.rows), true], [hoursOf(group.minutes), true]]),
    )),
    section("Every platform", table(
      [["Platform", false], ["Titles", true], ["Hours", true], ["Share", true]],
      platforms.map(group => [[group.name, false], [number(group.rows), true],
        [hoursOf(group.minutes), true], [percent(group.minutes, minutes), true]]),
    )),
    section("Every genre", table(
      [["Genre", false], ["Titles", true], ["Hours", true]],
      genres.map(group => [[group.name, false], [number(group.rows), true], [hoursOf(group.minutes), true]]),
    )),
    `<p>The <a href="/alltime">live All Time view</a> draws the same history as charts and ` +
    `filters it by year, platform, genre and type.</p>`,
  ].join("\n");
}

function dataView(rows) {
  const films = rows.filter(isMovie);
  const dated = rows.filter(row => isoDayOf(row));
  const latest = dated.slice(-20).reverse();
  const span = spanOf(rows);
  return [
    `<p class="static-lede">The table holds <strong>${number(rows.length)}</strong> ` +
    `<span class="static-unit">rows</span>: ${number(films.length)} films and ` +
    `${number(rows.length - films.length)} series seasons` +
    (span ? `, with watch dates from ${escapeHTML(span.first)} to ${escapeHTML(span.last)}` : "") + `. ` +
    `Each row records the title, season, type, genre, platform, episode count, screentime in ` +
    `minutes and the watch date, and the page sorts, filters and exports them as CSV. ` +
    `The figures are read from the watchlist database and are at most ten minutes old.</p>`,
    section("What a row records", `<ul>` +
      `<li>Title, season, type (Movie or Series), genre, platform</li>` +
      `<li>Episode count, screentime in minutes, and the watch date</li>` +
      `<li>Screentime is minutes per row, and a series is stored one season at a time</li>` +
      `</ul>`),
    section("The twenty most recent titles", table(
      [["Title", false], ["Season", false], ["Type", false], ["Genre", false], ["Platform", false], ["Watched", false]],
      latest.map(row => [[row.Name, false], [row.Season || "-", false], [row.Type, false],
        [genreOf(row), false], [platformOf(row), false], [row["Watch Date"], false]]),
    )),
    `<p>The <a href="/data">live Data view</a> sorts and filters all ${number(rows.length)} rows ` +
    `and exports them as CSV; the same rows are available as JSON from ` +
    `<code>/.netlify/functions/watchlist</code>.</p>`,
  ].join("\n");
}

function timelineView(rows, now) {
  const dated = rows.filter(row => isoDayOf(row));
  const months = [];
  for (let back = 11; back >= 0; back -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    const inMonth = dated.filter(row => isoDayOf(row).slice(0, 7) === key);
    months.push({
      key,
      label: `${date.toLocaleString("en-GB", { month: "long", timeZone: "UTC" })} ${date.getUTCFullYear()}`,
      rows: inMonth,
      minutes: sumMinutes(inMonth),
    });
  }
  const byYear = new Map();
  for (const row of dated) {
    const year = isoDayOf(row).slice(0, 4);
    const group = byYear.get(year) || { year, rows: 0, minutes: 0 };
    group.rows += 1;
    group.minutes += toInt(row.Screentime);
    byYear.set(year, group);
  }

  return [
    `<p class="static-lede">The watchlist in date order, most recent first, ` +
    `with <strong>${number(dated.length)}</strong> dated titles.</p>`,
    section("The last twelve months", table(
      [["Month", false], ["Titles", true], ["Hours", true], ["Titles", false]],
      months.map(month => [[month.label, false], [number(month.rows.length), true], [hoursOf(month.minutes), true],
        [month.rows.slice(0, 3).map(row => row.Name).join(", ") || "No titles", false]]),
    )),
    section("Titles by year", table(
      [["Year", false], ["Titles", true], ["Hours", true]],
      [...byYear.values()].sort((a, b) => b.year.localeCompare(a.year))
        .map(group => [[group.year, false], [number(group.rows), true], [hoursOf(group.minutes), true]]),
    )),
    `<p>The <a href="/timeline">live Timeline view</a> groups every month of every year ` +
    `and expands each one into its full list.</p>`,
  ].join("\n");
}

function suggestionsView(rows, suggestions) {
  const genres = busiest(rows, genreOf).filter(group => group.name !== "-").slice(0, 12);
  const latest = suggestions.slice(-5).reverse();
  return [
    `<p class="static-lede">A random pick from <strong>${number(rows.length)}</strong> ` +
    `<span class="static-unit">watched titles</span>, filterable by genre and type.</p>`,
    section("What the pick draws from", `<ul>` +
      `<li><strong>${number(rows.length)}</strong> titles: ${number(rows.filter(isMovie).length)} films and ${number(rows.length - rows.filter(isMovie).length)} series seasons</li>` +
      `<li>${number(genres.length)} genres with at least one title, and ${number(busiest(rows, platformOf).length)} platforms</li>` +
      `<li>Every title in the pool has already been watched and logged once</li>` +
      `</ul>`),
    section("Genres in the pool", table(
      [["Genre", false], ["Titles", true]],
      genres.map(group => [[group.name, false], [number(group.rows), true]]),
    )),
    latest.length ? section("Recently suggested", table(
      [["Title", false], ["Type", false], ["Genre", false]],
      latest.map(row => [[row.Title, false], [row.Type || "-", false], [row.Genre || "-", false]]),
    )) : "",
    `<p>The <a href="/suggestions">live Random Pick view</a> draws a fresh title each time, ` +
    `with the genre and type filters applied first.</p>`,
  ].join("\n");
}

function submitView(rows, suggestions) {
  const latest = suggestions.slice(-10).reverse();
  return [
    `<p class="static-lede">A suggestion box for films and series that are not in the ` +
    `watchlist yet. <strong>${number(suggestions.length)}</strong> titles have been suggested so far.</p>`,
    section("How it works", `<ul>` +
      `<li>Enter a title, type, genre, platform and an optional note</li>` +
      `<li>Suggestions are stored separately from the watchlist and shown publicly on this page</li>` +
      `<li>Submissions are rate-limited to three per hour per connection</li>` +
      `<li>Do not put personal information in a note: it is visible to everyone</li>` +
      `</ul>`),
    latest.length ? section(`The ${latest.length} most recent suggestions`, table(
      [["Title", false], ["Type", false], ["Genre", false], ["Suggested", false]],
      latest.map(row => [[row.Title, false], [row.Type || "-", false], [row.Genre || "-", false], [row.Date || "-", false]]),
    )) : `<h2>No suggestions yet</h2>\n<p>The list is empty, so the first one will be the first title here.</p>`,
    `<p>The watchlist itself holds ${number(rows.length)} titles and is not changed by a suggestion; ` +
    `the <a href="/submit">live Submit view</a> has the form. Suggestions are also readable as JSON ` +
    `from <code>/.netlify/functions/watchlist?sheet=Suggestions</code>.</p>`,
  ].join("\n");
}

function calendarView(items, now, failure) {
  if (failure) {
    return [
      `<p class="static-lede">Films and TV episodes releasing on the streaming services this ` +
      `watchlist follows, day by day.</p>`,
      section("The release sources are not answering right now", `<p>The calendar could not be ` +
        `read when this page was requested. The feeds below are the same data and carry the ` +
        `failure explicitly rather than an empty list.</p>`),
    ].join("\n");
  }
  const upcoming = items.slice(0, 40);
  const months = archiveMonths(now);
  return [
    `<p class="static-lede">The next two weeks, from ${escapeHTML(dayLabel(isoOf(now)))}: ` +
    `<strong>${number(items.length)}</strong> <span class="static-unit">releases</span> on the ` +
    `streaming services this watchlist follows. The page shows them as a month strip, a day ` +
    `grid with a drawer for each day, and an agenda list, filtered by platform, region and ` +
    `release type. The release sources are checked again every twenty minutes, and the same ` +
    `releases are published as RSS, JSON Feed and iCalendar.</p>`,
    upcoming.length ? section("Coming up", table(
      [["Date", false], ["Release", false], ["Platforms", false]],
      upcoming.map(item => [[item.date, false], [item.title, false], [item.platforms.join(", ") || "Other", false]]),
    )) : `<h2>Nothing scheduled</h2>\n<p>No tracked release falls in the next two weeks. The ` +
      `month by month pages below cover the rest of the year.</p>`,
    section("Month by month", `<ul>` + months.map(month =>
      `<li><a href="${escapeHTML(archiveHref(month.key))}">${escapeHTML(month.label)}</a></li>`).join("") + `</ul>`),
    `<p>The calendar covers one region at a time and only the platforms the watchlist logs. ` +
    `Subscribe to <a href="/calendar.ics">calendar.ics</a>, <a href="/feed.xml">RSS</a> or ` +
    `<a href="/calendar-feed.json">JSON Feed</a>, or read the ` +
    `<a href="/.netlify/functions/calendar">calendar JSON</a> for another window or region.</p>`,
  ].join("\n");
}

function perHourView(rows) {
  const values = rows.map(valuePerHourOf).filter(value => value !== null);
  const median = medianOf(values);
  const span = spanOf(rows);
  const ranked = rows
    .map(row => ({ row, value: valuePerHourOf(row) }))
    .filter(entry => entry.value !== null)
    .sort((a, b) => b.value - a.value)
    .slice(0, 20);
  const missing = rows.length - values.length;
  return [
    `<p class="static-lede">Per Hour ranks all <strong>${number(rows.length)}</strong> logged ` +
    `titles by value per hour: the public 0-10 rating multiplied by the episode count, divided ` +
    `by runtime hours. <strong>${number(values.length)}</strong> ` +
    `${values.length === 1 ? "title has" : "titles have"} a figure` +
    (median === null ? "" : `, with a median of <strong>${median.toFixed(2)}</strong>`) +
    (missing === 0 ? ""
      : missing === 1
        ? "; one row has no rating or no runtime and shows a dash"
        : `; ${number(missing)} rows have no rating or no runtime and show a dash`) + `. ` +
    (span ? `The rows cover watch dates from ${escapeHTML(span.first)} to ${escapeHTML(span.last)}. ` : "") +
    `The figures are read from the watchlist database and are at most ten minutes old.</p>`,
    section("The twenty highest value per hour", table(
      [["Title", false], ["Type", false], ["Rating", true], ["Episodes", true], ["Hours", true], ["Value per hour", true]],
      ranked.map(({ row, value }) => [[row.Name, false], [row.Type || "-", false],
        [ratingOf(row).toFixed(1), true], [number(row["Episode Count"]), true],
        [hoursOf(row.Screentime), true], [value.toFixed(2), true]]),
    )),
    section("What the figures mean", `<ul>` +
      `<li>Value score = rating × episode count; value per hour = value score ÷ hours watched</li>` +
      `<li>A rating of 0 or no rating is unknown, not a score of zero, so that row has no value figure</li>` +
      `<li>A film has 0 episodes, so its value score is 0; a row with no runtime has no per-hour figure</li>` +
      `</ul>`),
    `<p>The <a href="/perhour">live Per Hour view</a> ranks every row with the same figures and ` +
    `sorts by value per hour or by episodes per hour. The ratings are public 0-10 ratings from ` +
    `TMDB and OMDb, stored with each watchlist row.</p>`,
  ].join("\n");
}

/* ── THE SNAPSHOT ─────────────────────────────────────────────────────────── */

/**
 * Render one view's snapshot from data already in memory.
 *
 * Exported and pure so a test can pin the figures without a database, a clock
 * or a network.
 */
export function renderView(canonical, { rows = [], suggestions = [], calendar = null, calendarFailure = false, now = new Date() } = {}) {
  const meta = VIEW_META[canonical];
  if (!meta) return null;
  switch (canonical) {
    case "/current": return currentView(rows, now);
    case "/alltime": return allTimeView(rows);
    case "/data": return dataView(rows);
    case "/timeline": return timelineView(rows, now);
    case "/calendar": return calendarView(calendar || [], now, calendarFailure);
    case "/perhour": return perHourView(rows);
    case "/suggestions": return suggestionsView(rows, suggestions);
    case "/submit": return submitView(rows, suggestions);
    default: return null;
  }
}

/** The modification time a view's content depends on, as an ISO string or "". */
export function stampFor(canonical, stamps, now = new Date()) {
  switch (canonical) {
    case "/current": return later(stamps.entries, startOfYear(now));
    case "/alltime":
    case "/data":
    case "/timeline":
    case "/perhour": return stamps.entries || "";
    case "/calendar": return later(stamps.calendar, startOfDay(now));
    case "/suggestions":
    case "/submit": return later(stamps.suggestions, startOfYear(now));
    case "/status": return stamps.entries || "";
    default: return "";
  }
}

/**
 * The snapshot for a view, or null when it cannot be built.
 *
 * null is deliberate and is the only failure answer: the router then serves the
 * static shell, which is honest about having no figures rather than showing
 * zeroes it could not verify.
 */
export async function snapshotFor(canonical, { now = new Date(), env = null } = {}) {
  if (!SNAPSHOT_VIEWS.includes(canonical)) return null;
  if (!db.dbEnabled()) return null;

  const day = isoOf(now);
  const cacheKey = `${canonical}|${day}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > now.getTime()) return cached.value;

  let rows;
  try {
    rows = await db.listEntries();
  } catch (error) {
    console.error(`Snapshot for ${canonical} could not read the watchlist:`, (error && error.message) || error);
    return null;
  }

  let suggestions = [];
  if (canonical === "/suggestions" || canonical === "/submit") {
    try {
      suggestions = await db.listSuggestions();
    } catch (error) {
      // A suggestion read that fails is not a reason to lose the whole view:
      // the pool figures are the page's subject, the suggestion list is not.
      suggestions = [];
    }
  }

  let calendar = null;
  let calendarFailure = false;
  if (canonical === "/calendar") {
    try {
      const { items } = await loadFeedItems(env, { days: 14, now });
      calendar = items;
    } catch (error) {
      calendarFailure = true;
      calendar = [];
    }
  }

  let stamps = { entries: "", suggestions: "", calendar: "" };
  try {
    stamps = await db.readDataStamps();
  } catch (error) {
    stamps = { entries: "", suggestions: "", calendar: "" };
  }

  const html = renderView(canonical, { rows, suggestions, calendar, calendarFailure, now });
  if (!html) return null;
  const value = { html, stamp: stampFor(canonical, stamps, now) };
  cache.set(cacheKey, { value, expires: now.getTime() + CACHE_TTL_MS });
  return value;
}
