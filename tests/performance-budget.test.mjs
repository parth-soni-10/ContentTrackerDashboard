// Performance guards from the speed pass on the calendar, episode pages and
// crawl flow. These are source-level pins next to the real browser profile and
// Lighthouse measurements in the PR/report; lighthouserc.cjs carries the lab
// budgets.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const read = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");

test("the webfont fallback is size-adjusted so a slow 4G first paint does not shift", () => {
  const css = read("styles.css");
  assert.match(css, /--serif: "Newsreader", "Newsreader Fallback", serif;/);
  assert.match(css, /--sans: "Newsreader", "Newsreader Fallback", serif;/);
  assert.match(css, /@font-face \{[\s\S]*?font-family: "Newsreader Fallback";[\s\S]*?size-adjust: 104\.5%;/);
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
  assert.ok(assertMap["largest-contentful-paint"][1].maxNumericValue <= 3500,
    "mobile LCP ceiling is tightened from the 6000 ms placeholder");
  assert.ok(assertMap["cumulative-layout-shift"][1].maxNumericValue <= 0.1,
    "mobile CLS ceiling is the good threshold");
  assert.ok(assertMap["total-blocking-time"][1].maxNumericValue <= 200);
});

test("the calendar response carries edge cache headers", () => {
  const api = read("netlify/functions/calendar.js");
  assert.match(api, /'CDN-Cache-Control': cacheable/);
});

test("the calendar agenda and thumbnails are measured-light", () => {
  const css = read("styles.css");
  const calendar = read("views/calendar.js");
  assert.match(css, /\.cal-agenda-day \{[^}]*content-visibility: auto;[^}]*contain-intrinsic-size: auto 140px;/);
  assert.match(calendar, /function calPosterUrl\(url\)/);
  assert.match(calendar, /raw\.replace\('\/t\/p\/w185\/', '\/t\/p\/w92\/'\)/);
  assert.match(calendar, /raw\.replace\('\/medium_portrait\/', '\/small_portrait\/'\)/);
});
