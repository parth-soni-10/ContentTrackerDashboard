// The calendar shell's performance and touch contracts.
//
// These are source assertions rather than DOM tests because app.js is the
// browser bundle: the failures they pin were measured on the live page, and
// each one is a property of the markup/CSS the shell emits, not of a pure
// function. Keep them close to the comment that explains the measurement.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// The calendar is its own module now (views/calendar.js), loaded when the route
// or the Admin page's embedded calendar is painted. The assertions below are
// about that view's source, not about the shell.
const app = await readFile(new URL("../views/calendar.js", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

test("the calendar shell paints its month bar before the data lands", () => {
  // The bar used to be inserted by updateCalendar() after the fetch. On a phone
  // that moved #cal-main down 150px and scored 0.387 CLS, so the shell renders
  // the same markup (with the summary suppressed) from the first frame.
  assert.ok(
    app.includes("'<div id=\"cal-months\">' + calScopeBarHTML() +"),
    "calShellHTML pre-renders the scope bar",
  );
  assert.match(app, /calMonthBarHTML\(\{\}, true\)/, "the year scope pre-renders its month strip");
  assert.match(app, /calYearSummaryHTML\(\{\}, true\)/, "the next-year scope pre-renders its summary bar");
  assert.match(app, /function calMonthBarHTML\(days, shell\)/, "the month bar knows it is a shell");
  assert.match(app, /function calYearSummaryHTML\(days, shell\)/, "the year summary knows it is a shell");
  assert.equal(
    (app.match(/!shell && calState\.status === 'ready'/g) || []).length,
    2,
    "a shell never paints counts it does not have yet",
  );
});

test("the phone summary reserves the height its counts will take", () => {
  // Two lines measured 39.6px, but a long filter could ask for a third (53px)
  // and grow the tab block when the data landed: a 13px shift at 390px. The
  // summary is therefore a fixed 40px box in every state. The filter line takes
  // the ellipsis and the counts keep their own line, so a long filter cannot
  // hide the numbers behind the clamp; the title keeps the full line.
  assert.match(css, /#cal-summary \{[^}]*min-height: 40px;[^}]*max-height: 40px;[^}]*overflow: hidden;/);
  assert.match(css, /#cal-summary \.cal-sum-line \{[^}]*display: flex;[^}]*flex: 0 0 20px;/);
  assert.match(css, /#cal-summary \.cal-sum-context \{[^}]*text-overflow: ellipsis;/);
  assert.match(app, /cal-sum-line cal-sum-counts/, "the counts have their own line");
  assert.match(app, /summary\.title = summary\.textContent\.trim\(\)/, "the full line stays reachable in the title");
});

test("a month tab's accessible name contains the word it shows", () => {
  // WCAG 2.5.3 / axe label-content-name-mismatch: visible "Dec" must be a word
  // in the accessible name, so "December 2026" is not enough - "Dec 2026" is.
  assert.match(app, /aria-label="' \+ escapeHTML\(month\.short \+ ' ' \+ month\.year\)/);
  assert.ok(app.includes("escapeHTML(month.short) + '</button>'"), "the visible label stays the abbreviation");
});

test("the slow episode parts start first, in bounded requests", async () => {
  // Measured on the live site before this change: 28 calendar requests at four
  // in flight painted the grid in 5.0-5.5s (15.6s cold). The episode requests
  // took 1.5-4s each and were queued behind all 24 region film sweeps. Now the
  // slow parts start first, non-US regions are paired in union requests, and
  // backfill covers 14 days per request with six concurrent days per server call.
  const js = await readFile(new URL("../views/calendar.js", import.meta.url), "utf8");
  const api = await readFile(new URL("../netlify/functions/calendar.js", import.meta.url), "utf8");
  const start = js.indexOf("async function calFetchWindow");
  const body = js.slice(start, js.indexOf("const parts = new Array", start));
  const episodesAt = body.indexOf("include: 'episodes', backfill: 'none'");
  const moviesAt = body.indexOf("include: 'movies'");
  assert.ok(episodesAt > 0 && moviesAt > 0, "both halves are still requested");
  assert.ok(episodesAt < moviesAt, "the slow episode requests are queued before the region sweeps");
  assert.match(js, /const CAL_PART_BATCH = 16;/);
  assert.match(js, /const CAL_REGION_BATCH = 2;/);
  assert.match(js, /const CAL_BACKFILL_CHUNK = 14;/);
  assert.match(api, /const BACKFILL_CHUNK_DAYS = 14;/);
  assert.match(api, /const BACKFILL_BATCH = 6;/);
  assert.match(api, /const UNION_TMDB_CALL_BUDGET = 46;/);
  assert.match(api, /const CALENDAR_DATA_VERSION = 3;/);
  assert.match(api, /'CDN-Cache-Control': cacheable/, "the calendar response asks the edge to cache it");
  assert.doesNotMatch(api.slice(api.indexOf("function episodeRow"), api.indexOf("// THE DAYS THE BIG RESPONSE")), /url:/,
    "episodes no longer carry their unused TVmaze URL");
});

test("tablets use the agenda until the grid has room", () => {
  // At 768 the grid left a title column about 52px wide: 24 titles were clamped
  // and long words broke mid-word. The grid now starts above 900px; at and below
  // it the agenda is the view, so every title, meta line and action stays.
  const blocks = [...css.matchAll(/@media \(max-width: (\d+)px\) \{([\s\S]*?)\n\}/g)];
  const has = (width, rule) => blocks.some(block => Number(block[1]) === width && block[2].includes(rule));
  assert.ok(has(900, ".cal-grid { display: none; }"), "the grid is hidden at ≤900px");
  assert.ok(has(900, ".cal-agenda { display: block; }"), "the agenda is shown at ≤900px");
  assert.ok(has(900, ".cal-none { display: none; }"), "the desktop-only empty note is hidden with the grid");
  assert.equal(has(600, ".cal-grid { display: none; }"), false, "the switch is not still phone-only");
});

test("a long calendar title word wraps instead of being cut at a narrow tile", () => {
  // The desktop grid still gets narrow in the 901-1000px band; a title word
  // longer than its cell used to be cut at the cell edge with no ellipsis.
  // The 3-line clamp stays; a word longer than the cell now breaks inside itself.
  assert.match(css, /\.cal-item-title \{[^}]*overflow-wrap: anywhere;[^}]*\}/);
  assert.match(css, /\.cal-item-title \{[^}]*-webkit-line-clamp: 3;[^}]*\}/);
});

test("phone title links are a 24px tap target", () => {
  // Lighthouse measured 16.3px-tall links in the agenda and failed WCAG 2.5.8.
  // The poster already makes the row 44px tall, so the min box adds no layout.
  assert.match(
    css,
    /\.cal-item-title \{ font-size: var\(--type-caption\); -webkit-line-clamp: 3; min-height: 24px; min-width: 24px; \}/,
  );
});
