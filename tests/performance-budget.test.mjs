// Performance guards from the speed pass on the calendar, episode pages and
// crawl flow. These are source-level pins next to the real browser profile and
// Lighthouse measurements in the PR/report; lighthouserc.cjs carries the lab
// budgets.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";

const read = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const bytes = name => statSync(new URL("../" + name, import.meta.url)).size;

test("the webfont fallback is size-adjusted so a slow 4G first paint does not shift", () => {
  const css = read("styles.css");
  assert.match(css, /--serif: "Newsreader", "Newsreader Fallback", serif;/);
  assert.match(css, /--sans: "Newsreader", "Newsreader Fallback", serif;/);
  assert.match(css, /@font-face \{[\s\S]*?font-family: "Newsreader Fallback";[\s\S]*?size-adjust: 104\.5%;/);
});

test("the webfont pair is split into a small preloaded base and an on-demand extended face", () => {
  const css = read("styles.css");
  // Base covers ASCII + NBSP + the site's own symbols; extended covers the rest
  // of the old Latin set via a disjoint unicode-range, so no glyph is dropped.
  const baseRange = "unicode-range: U+0020-007E, U+00A0, U+00B7, U+00D7, U+2013-2014, U+201C-201D, U+2026, U+20AC, U+2212;";
  assert.equal((css.match(new RegExp(baseRange.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length, 2,
    "both families declare the base unicode-range");
  assert.match(css, /src: url\("\/fonts\/newsreader-latin\.woff2\?v=4"\)[\s\S]*?U\+0020-007E/);
  assert.match(css, /src: url\("\/fonts\/newsreader-latin-ext\.woff2\?v=4"\)[\s\S]*?U\+00A1-00AC/);
  assert.match(css, /src: url\("\/fonts\/bricolage-grotesque-latin\.woff2\?v=4"\)[\s\S]*?U\+0020-007E/);
  assert.match(css, /src: url\("\/fonts\/bricolage-grotesque-latin-ext\.woff2\?v=4"\)[\s\S]*?U\+00A1-00A3/);
  const html = read("index.html");
  assert.match(html, /rel="preload" href="\/fonts\/newsreader-latin\.woff2\?v=4"/);
  assert.match(html, /rel="preload" href="\/fonts\/bricolage-grotesque-latin\.woff2\?v=4"/);
  assert.doesNotMatch(html, /rel="preload"[^>]*-ext\.woff2/, "the extended face is fetched only when a page needs it");
  assert.doesNotMatch(read("404.html"), /\?v=3/, "static pages share the cache-busting font version");
  assert.doesNotMatch(read("about.html"), /\?v=3/);
  assert.doesNotMatch(read("help.html"), /\?v=3/);
  const baseBytes = bytes("fonts/newsreader-latin.woff2") + bytes("fonts/bricolage-grotesque-latin.woff2");
  const extBytes = bytes("fonts/newsreader-latin-ext.woff2") + bytes("fonts/bricolage-grotesque-latin-ext.woff2");
  assert.ok(baseBytes <= 95000, `the preloaded base pair is at most 95 KB (measured ${baseBytes} B)`);
  assert.ok(extBytes >= 50000 && extBytes <= 56000, "the extended pair still carries the remaining Latin glyphs");
  assert.ok(baseBytes + extBytes <= 150000, "splitting does not duplicate font bytes beyond the old 149,504 B pair");
});

test("the view module is preloaded from the server's head, not after app.js runs", () => {
  const router = read("functions/_router.js");
  assert.match(router, /modulePreload: page \? "\/" \+ ViewRoutes\.viewModule\(page\) : ""/);
  assert.match(router, /rel="modulepreload" href="\$\{modulePreload\}"/);
  assert.match(router, /rendered = rendered\.replace\("<\/head>",/);
});

test("the lab budgets stay at or below the measured mobile numbers", () => {
  const require = createRequire(import.meta.url);
  const config = require("../lighthouserc.cjs");
  const assertMap = config.ci.assert.assertions;
  assert.ok(assertMap["largest-contentful-paint"][1].maxNumericValue <= 3000,
    "mobile LCP ceiling matches the 2.3-2.8 s live measurements");
  assert.ok(assertMap["cumulative-layout-shift"][1].maxNumericValue <= 0.05,
    "mobile CLS ceiling is tightened from 0.1");
  assert.ok(assertMap["total-blocking-time"][1].maxNumericValue <= 150,
    "mobile TBT ceiling is tightened from 200 ms");
  assert.ok(assertMap["categories:performance"][1].minScore >= 0.9,
    "a mobile performance score below 90 now fails the check");
  assert.ok(assertMap["resource-summary:script:size"][1].maxNumericValue <= 90000,
    "the /calendar script transfer cap catches an unminified deploy");
  assert.ok(assertMap["total-byte-weight"][1].maxNumericValue <= 370000,
    "the total transfer cap is tightened to the 356,568 B largest after run");
  assert.ok(assertMap["resource-summary:font:size"][1].maxNumericValue <= 132000,
    "the font transfer cap holds the split fonts to the 128,775 B largest after run");
  assert.ok(assertMap["resource-summary:stylesheet:size"][1].maxNumericValue <= 39000,
    "the stylesheet transfer cap holds core + one kit to the 37,314 B largest after run");
});

test("the calendar response carries edge cache headers", () => {
  const api = read("netlify/functions/calendar.js");
  assert.match(api, /'CDN-Cache-Control': cacheable/);
});

test("the calendar data request starts at boot and is shared with the shell", () => {
  // Measured live: the 13 calendar requests began at 1123 ms, after the
  // watchlist, the goal and the calendar's widget scripts. Boot now starts the
  // module's warm request first; the shell joins that same in-flight request.
  const app = read("app.js");
  const calendar = read("views/calendar.js");
  const boot = app.slice(app.indexOf("async function bootData()"), app.indexOf("async function loadData("));
  assert.match(boot, /if \(bootPage === 'calendar'\) \{/);
  assert.match(boot, /loadView\('calendar'\)\.then\(\(\) => \{ if \(window\.calWarm\) window\.calWarm\(\); \}\)/);
  assert.ok(boot.indexOf("calWarm") < boot.indexOf("readDataSnapshot()"),
    "the calendar request starts before the watchlist snapshot branch");
  assert.match(calendar, /const calInflight = new Map\(\);/);
  assert.match(calendar, /const entry = hard \? await calLoadEntry\(win, mode\) : await calWarmFor\(win\);/);
  assert.match(calendar, /calendarAction, calWarm\n\}\);/);
});

test("the feed-only film lookups run in parallel, not one at a time", () => {
  // The live US January 2027 response reported 20 films added by the feed and
  // 10 records resolved: 10 sequential TMDB record calls sat inside the slowest
  // calendar part. They are independent, so they run WM_DETAIL_BATCH at a time.
  const api = read("netlify/functions/calendar.js");
  assert.match(api, /const WM_DETAIL_BATCH = 5;/);
  const body = api.slice(api.indexOf("const pending = [];"), api.indexOf("report.pending = pending.length"));
  assert.match(body, /await mapLimit\(batch, WM_DETAIL_BATCH,/);
  assert.doesNotMatch(body, /for \(const arrival of pending\)/);
});

test("the calendar agenda and thumbnails are measured-light", () => {
  const css = read("styles.css");
  const calendar = read("views/calendar.js");
  assert.match(css, /\.cal-agenda-day \{[^}]*content-visibility: auto;[^}]*contain-intrinsic-size: auto 140px;/);
  assert.match(calendar, /function calPosterUrl\(url\)/);
  assert.match(calendar, /raw\.replace\('\/t\/p\/w185\/', '\/t\/p\/w92\/'\)/);
  assert.match(calendar, /raw\.replace\('\/medium_portrait\/', '\/small_portrait\/'\)/);
});
