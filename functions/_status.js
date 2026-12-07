/**
 * `/status` - the one page whose subject is the data's own freshness.
 *
 * The dashboard shows figures; this page says how many rows produced them, what
 * period they cover and when the store was last written. It is the counterpart
 * of the trust pages: About says why the site exists, Privacy says what it
 * stores, and Status says whether the store is current.
 *
 * Three outputs share one set of facts - HTML for a reader, Markdown for an
 * agent, JSON for a monitor - so the three cannot disagree about a count. The
 * facts are computed from `db.listEntries()` and `db.readDataStamps()`; a read
 * that fails returns null and every representation says so instead of printing
 * zero as a fact (the rule `_snapshot.js` follows for the views).
 */

import db from "../netlify/functions/lib/db.js";
import { escapeHTML, isoDayOf } from "./_snapshot.js";

export const STATUS_PATH = "/status";
export const STATUS_MARKDOWN_PATH = "/status.md";
export const STATUS_JSON_PATH = "/status.json";

const number = value => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n).toLocaleString("en-GB") : "0";
};

const hoursOf = minutes => {
  const n = Number(minutes);
  return Number.isFinite(n) ? (Math.round((n / 60) * 10) / 10).toLocaleString("en-GB") : "0";
};

const dayOf = stamp => {
  const text = String(stamp || "");
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : "";
};

/**
 * The facts behind every representation. Pure: a test can pin it without a
 * database, a clock or a network.
 */
export function statusFacts(rows, stamps = {}, now = new Date()) {
  const entries = Array.isArray(rows) ? rows : [];
  let minutes = 0;
  let films = 0;
  let firstDay = "";
  let lastDay = "";
  const years = new Set();

  for (const row of entries) {
    minutes += Number(row.Screentime) || 0;
    if (String(row.Type || "").trim().toLowerCase() === "movie") films += 1;
    const day = isoDayOf(row);
    if (day) {
      if (!firstDay || day < firstDay) firstDay = day;
      if (!lastDay || day > lastDay) lastDay = day;
      years.add(Number(day.slice(0, 4)));
    } else {
      const year = Number(row.Year);
      if (Number.isInteger(year) && year > 1900) years.add(year);
    }
  }

  const sortedYears = [...years].filter(year => Number.isInteger(year)).sort((a, b) => a - b);
  const yearRange = sortedYears.length
    ? (sortedYears[0] === sortedYears[sortedYears.length - 1]
      ? String(sortedYears[0])
      : `${sortedYears[0]}-${sortedYears[sortedYears.length - 1]}`)
    : "";

  return {
    // Stable between changes: the store's own last write, not the request
    // clock. A per-request timestamp would make every response a new ETag and
    // defeat conditional reads on a page whose whole subject is freshness.
    generatedAt: String(stamps.entries || "") || `${now.toISOString().slice(0, 10)}T00:00:00.000Z`,
    checkedOn: now.toISOString().slice(0, 10),
    rows: entries.length,
    films,
    series: entries.length - films,
    minutes,
    hours: Math.round((minutes / 60) * 10) / 10,
    years: sortedYears,
    yearRange,
    firstDay,
    lastDay,
    watchlistUpdated: String(stamps.entries || ""),
    suggestionsUpdated: String(stamps.suggestions || ""),
    calendarUpdated: String(stamps.calendar || ""),
  };
}

/** Read the store and compute the facts, or null when it cannot be read. */
export async function loadStatus(now = new Date()) {
  if (!db.dbEnabled()) return null;
  let rows;
  try {
    rows = await db.listEntries();
  } catch (error) {
    console.error("Status could not read the watchlist:", (error && error.message) || error);
    return null;
  }
  let stamps = { entries: "", suggestions: "", calendar: "" };
  try {
    stamps = await db.readDataStamps();
  } catch (error) {
    // A missing timestamp is unknown, not "now".
  }
  return statusFacts(rows, stamps, now);
}

/** The label/value pairs every representation shares. */
function statusPairs(facts) {
  const when = stamp => dayOf(stamp) || "unknown";
  return [
    ["Titles", number(facts.rows)],
    ["Films / series", `${number(facts.films)} / ${number(facts.series)}`],
    ["Screentime", `${number(facts.minutes)} minutes (${hoursOf(facts.minutes)} hours)`],
    ["Years covered", facts.yearRange || "unknown"],
    ["Watch dates", facts.firstDay && facts.lastDay ? `${facts.firstDay} to ${facts.lastDay}` : "unknown"],
    ["Watchlist last updated", when(facts.watchlistUpdated)],
    ["Suggestions last updated", when(facts.suggestionsUpdated)],
    ["Release cache last updated", when(facts.calendarUpdated)],
  ];
}

/** An ISO timestamp as a short UTC label for a reader, or "unknown". */
function displayMoment(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value || ""));
  return match ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]} UTC` : "unknown";
}

/** The live block injected into `/status` between its two markers. */
export function renderStatusSections(facts) {
  if (!facts) {
    return '<div class="doc-card">' +
      '<h2>Status unavailable</h2>' +
      '<p>The watchlist could not be read when this page was requested, so it cannot state a row count or a last-updated date. ' +
      'The dashboard reports the same failure rather than showing zero, and the JSON endpoint answers 503.</p>' +
      '<p><a href="/">Open the dashboard</a> · <a href="/llms.txt">llms.txt</a> · <a href="/sitemap.xml">Sitemap</a></p>' +
      '</div>';
  }

  const rows = statusPairs(facts)
    .map(([label, value]) => `<tr><th scope="row">${escapeHTML(label)}</th><td>${escapeHTML(value)}</td></tr>`)
    .join("");

  return '<div class="doc-card">' +
    '<h2>Watchlist status</h2>' +
    '<p class="doc-lead">Read from the store when this page was requested. These are counts, not estimates.</p>' +
    `<table class="press-table status-table"><tbody>${rows}</tbody></table>` +
    `<p class="doc-meta">As of ${escapeHTML(displayMoment(facts.generatedAt))}. The JSON below carries the exact store timestamps and the day this page was checked.</p>` +
    '</div>' +
    '<div class="doc-card">' +
    '<h2>Machine-readable</h2>' +
    '<ul>' +
    '<li><a href="/status.json">/status.json</a> - these facts as JSON, for a monitor or a script.</li>' +
    '<li><a href="/data/watchlist.json">/data/watchlist.json</a> - every title as a JSON array.</li>' +
    '<li><a href="/data/calendar.json">/data/calendar.json</a> - the release window as JSON.</li>' +
    '<li><a href="/feed.xml">/feed.xml</a>, <a href="/calendar-feed.json">/calendar-feed.json</a> and <a href="/calendar.ics">/calendar.ics</a> - the same releases as RSS, JSON Feed and iCalendar.</li>' +
    '</ul>' +
    '<p>Every public read needs no key or account. Responses carry a strong <code>ETag</code>; send <code>If-None-Match</code> back for a bodyless 304.</p>' +
    '</div>';
}

/** The Markdown twin of the same facts. */
export function renderStatusMarkdown(facts) {
  if (!facts) {
    return `# Data status - Content Tracker

The watchlist could not be read when this page was requested, so it cannot state a row count or a last-updated date. The dashboard reports the same failure rather than showing zero, and \`/status.json\` answers 503.

Read the machine-readable sources directly:

- [Watchlist JSON](https://contenttrackerdashboard.pages.dev/data/watchlist.json)
- [Calendar JSON](https://contenttrackerdashboard.pages.dev/data/calendar.json)
- [Status JSON](https://contenttrackerdashboard.pages.dev/status.json)
- [llms.txt](https://contenttrackerdashboard.pages.dev/llms.txt)
`;
  }

  const pairs = statusPairs(facts)
    .map(([label, value]) => `| ${label} | ${value} |`)
    .join("\n");

  return `# Data status - Content Tracker

As of ${displayMoment(facts.generatedAt)}. Counts are read from the store, not estimated.

| Fact | Value |
| --- | --- |
${pairs}

## Machine-readable

- [status.json](https://contenttrackerdashboard.pages.dev/status.json) - these facts as JSON.
- [watchlist.json](https://contenttrackerdashboard.pages.dev/data/watchlist.json) - every title as a JSON array.
- [calendar.json](https://contenttrackerdashboard.pages.dev/data/calendar.json) - the release window as JSON.
- [feed.xml](https://contenttrackerdashboard.pages.dev/feed.xml), [calendar-feed.json](https://contenttrackerdashboard.pages.dev/calendar-feed.json) and [calendar.ics](https://contenttrackerdashboard.pages.dev/calendar.ics) - the same releases as RSS, JSON Feed and iCalendar.

Every public read needs no key or account. Responses carry a strong \`ETag\`; send \`If-None-Match\` back for a bodyless 304.

## What this page is for

The dashboard shows the figures; this page says how many rows produced them, what period those rows cover, and when the store was last written. It is the place to check before quoting a total, because a total without its date is a claim about nothing in particular.

A row missing from the watchlist means it was not watched or not logged - not that the title does not exist. The [Help page](https://contenttrackerdashboard.pages.dev/help) explains how hours are calculated and why a title can be absent.
`;
}

/** The JSON contract: stable keys, explicit null/unknowns. */
export function statusJson(facts) {
  if (!facts) {
    return {
      ok: false,
      error: "watchlist unavailable",
      generatedAt: new Date().toISOString(),
    };
  }
  return {
    ok: true,
    generatedAt: facts.generatedAt,
    checkedOn: facts.checkedOn || null,
    watchlist: {
      rows: facts.rows,
      films: facts.films,
      series: facts.series,
      minutes: facts.minutes,
      hours: facts.hours,
      years: facts.years,
      firstWatchDate: facts.firstDay || null,
      lastWatchDate: facts.lastDay || null,
      updatedAt: facts.watchlistUpdated || null,
    },
    suggestions: {
      updatedAt: facts.suggestionsUpdated || null,
    },
    calendar: {
      cacheUpdatedAt: facts.calendarUpdated || null,
    },
    endpoints: {
      watchlist: "https://contenttrackerdashboard.pages.dev/data/watchlist.json",
      calendar: "https://contenttrackerdashboard.pages.dev/data/calendar.json",
      status: "https://contenttrackerdashboard.pages.dev/status.json",
      rss: "https://contenttrackerdashboard.pages.dev/feed.xml",
      jsonFeed: "https://contenttrackerdashboard.pages.dev/calendar-feed.json",
      ics: "https://contenttrackerdashboard.pages.dev/calendar.ics",
    },
    interpretation: "One row is one film or one season of a series. Screentime is minutes. A future-dated row is a planned watch. A missing title means it was not watched or not logged, not that it does not exist.",
  };
}

