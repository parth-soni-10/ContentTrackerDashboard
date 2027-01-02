// The crawlable surface: the server-rendered snapshots, the structured data a
// view carries, the freshness contract that keeps a 304 from hiding new data,
// the month archives and the deploy-time asset bundle.
//
// The router is driven directly with a stubbed asset layer and a stubbed D1
// binding, so nothing here needs a network, a real database or a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import router from "../functions/_router.js";
import calendarModule from "../netlify/functions/calendar.js";
import db from "../netlify/functions/lib/db.js";
import { clearCalendarSnapshotCache } from "../functions/_calendar-store.js";
import { clearSnapshotCache } from "../functions/_snapshot.js";
import { clearSitemapCache } from "../functions/_sitemap.js";
import {
  archiveMonthRemoved,
  archiveMonths,
  parseArchivePath,
  renderArchiveBody,
} from "../functions/_calendar-archive.js";
import { SITE_URL } from "../functions/_documents.js";
import { bundleAssets, minifyCss, minifyJs } from "../tools/bundle-assets.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = name => readFile(join(root, name), "utf8");

/* ── THE STORE, AS D1 WOULD ANSWER ───────────────────────────────────────── */

// The fixture years follow the clock: the Current Year view and the twelve-month
// Timeline are calendar-aware, so fixed 2026 dates made these pages empty on
// 1 January 2027. Arrival sits on New Year's Day so it is in both the current
// year and the last twelve months whenever the suite runs.
const YEAR = new Date().getUTCFullYear();
const YEAR_START = `${YEAR}-01-01T00:00:00.000Z`;
/** The /current stamp: the data date, or 1 January when that is later. */
const currentStamp = stamp => (String(stamp) >= YEAR_START ? String(stamp) : YEAR_START);

const ENTRIES = [
  { id: 1, name: "Arrival", season: "", type: "Movie", genre: "Science Fiction", platform: "Netflix", episodes: 0, screentime: 6960, watch_date: `${YEAR}-01-01` },
  { id: 2, name: "The Bear", season: "S2", type: "Series", genre: "Drama", platform: "Disney+", episodes: 10, screentime: 300, watch_date: `${YEAR}-01-02` },
  { id: 3, name: "Dune", season: "", type: "Movie", genre: "Science Fiction", platform: "Prime Video", episodes: 0, screentime: 9300, watch_date: `${YEAR - 1}-12-15` },
];

const SUGGESTIONS = [
  { id: 1, title: "Severance", type: "Series", genre: "Drama", platform: "Apple TV+", note: "private note", submitted_date: "2026-11-01" },
];

const STAMPS = { entries_at: "2026-12-02T09:15:00.000Z", suggestions_at: "2026-11-30T12:00:00.000Z" };
const CALENDAR_STAMP = "2026-12-01T08:00:00.000Z";

/** A D1 binding that answers the four reads this site makes, and nothing else. */
function fakeDatabase({
  entries = ENTRIES,
  suggestions = SUGGESTIONS,
  stamps = STAMPS,
  calendarStamp = CALENDAR_STAMP,
} = {}) {
  return {
    prepare(sql) {
      return {
        bind() {
          return {
            async all() {
              // The aggregate first: its SQL also names both tables.
              if (/MAX\(updated_at\) FROM wm_cache/.test(sql)) return { results: [{ at: calendarStamp }] };
              if (/FROM wm_cache/.test(sql)) return { results: [{ present: 1 }] };
              if (/MAX\(updated_at\) FROM entries/.test(sql)) return { results: [stamps] };
              if (/FROM suggestions/.test(sql)) return { results: suggestions };
              if (/FROM entries/.test(sql)) return { results: entries };
              return { results: [] };
            },
          };
        },
      };
    },
  };
}

const PAGES = {
  "/index.html": "index.html",
  "/about.html": "about.html",
  "/contact.html": "contact.html",
  "/privacy.html": "privacy.html",
  "/help.html": "help.html",
  "/press.html": "press.html",
  "/404.html": "404.html",
};

async function harness(database = fakeDatabase(), extra = {}) {
  const files = {};
  for (const [pathname, name] of Object.entries(PAGES)) {
    files[pathname] = { body: await read(name), type: "text/html; charset=utf-8" };
  }
  files["/sitemap.xml"] = { body: await read("sitemap.xml"), type: "application/xml" };
  Object.assign(files, extra);
  return {
    DB: database,
    ASSETS: {
      async fetch(request) {
        const { pathname } = new URL(request.url);
        const file = files[pathname];
        if (!file) {
          return new Response(files["/404.html"].body, {
            status: 404,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        return new Response(file.body, { status: 200, headers: { "Content-Type": file.type } });
      },
    },
  };
}

const get = (env, path, headers = {}) =>
  router.fetch(new Request(SITE_URL + path, { headers }), env);

const graphOf = html => {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  return JSON.parse(blocks[blocks.length - 1][1])["@graph"];
};

/* ── SERVER-RENDERED SNAPSHOTS ───────────────────────────────────────────── */

test("each view is served with its own data, not the shared paragraph", async () => {
  const env = await harness();
  clearSnapshotCache();
  const cases = [
    ["/current", "The year in numbers", "Arrival"],
    ["/alltime", "Year by year", "Science Fiction"],
    ["/data", "The twenty most recent titles", "The Bear"],
    ["/timeline", "The last twelve months", "Arrival"],
    ["/suggestions", "Genres in the pool", "Science Fiction"],
    ["/submit", "How it works", "Severance"],
  ];
  for (const [path, heading, value] of cases) {
    const response = await get(env, path, { Accept: "text/html" });
    assert.equal(response.status, 200, path);
    const html = await response.text();
    assert.ok(html.includes(heading), `${path} renders "${heading}"`);
    assert.ok(html.includes(value), `${path} mentions ${value}`);
    assert.doesNotMatch(html, /About this view/, `${path} is no longer the generic paragraph`);
    assert.ok(html.includes(`<link rel="canonical" href="${SITE_URL}${path}">`), `${path} stays canonical`);
  }
});

test("each route keeps one h1, one title, one description and its own canonical", async () => {
  const env = await harness();
  const original = calendarModule.handler;
  calendarModule.handler = async () => ({
    statusCode: 200,
    body: JSON.stringify({
      movies: [{ tmdbId: 1, title: "A December Film", date: "2026-12-15", providers: ["Netflix"], rating: 7.4, genres: ["Drama"] }],
      episodes: [],
    }),
  });
  clearSnapshotCache();
  try {
    for (const [path, heading] of [
      ["/calendar", "Release calendar"],
      ["/data", "All shows &amp; movies"],
    ]) {
      const html = await (await get(env, path, { Accept: "text/html" })).text();
      assert.equal([...html.matchAll(/<h1[\s>]/g)].length, 1, `${path} has exactly one h1`);
      assert.ok(html.includes(`<h1>${heading}</h1>`), `${path}'s h1 names its own view`);
      assert.equal((html.match(/<title>/g) || []).length, 1, `${path} has exactly one title`);
      assert.equal((html.match(/<meta name="description"/g) || []).length, 1, `${path} has exactly one description`);
      assert.ok(html.includes(`<link rel="canonical" href="${SITE_URL}${path}">`), `${path} is canonical`);
      assert.ok(html.includes('<meta name="description" content='), `${path} sends a description`);
    }
  } finally {
    calendarModule.handler = original;
  }
});

test("the snapshot reads rows and never publishes a suggestion note", async () => {
  const env = await harness();
  clearSnapshotCache();
  const html = await (await get(env, "/submit", { Accept: "text/html" })).text();
  assert.ok(html.includes("Severance"), "the suggested title is listed");
  assert.ok(!html.includes("private note"), "a note is not republished from the table");
});

test("a store that cannot be read falls back to the static shell, not to zeroes", async () => {
  const env = await harness({
    prepare() {
      throw new Error("D1 is unavailable");
    },
  });
  clearSnapshotCache();
  const response = await get(env, "/alltime", { Accept: "text/html" });
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /About this view/);
  assert.ok(!html.includes("Every logged watch"), "a failed read is not rendered as an empty history");
});

/* ── STRUCTURED DATA ─────────────────────────────────────────────────────── */

test("a view carries its own page and a Home > view breadcrumb", async () => {
  const env = await harness();
  clearSnapshotCache();
  const html = await (await get(env, "/current", { Accept: "text/html" })).text();
  const graph = graphOf(html);

  const breadcrumb = graph.find(node => node["@type"] === "BreadcrumbList");
  assert.ok(breadcrumb, "one breadcrumb");
  assert.equal(breadcrumb.itemListElement.length, 2, "Home + the view, not Home alone");
  assert.equal(breadcrumb.itemListElement[1].item, SITE_URL + "/current");
  assert.equal(breadcrumb.itemListElement[1].name, "Current year numbers");

  const page = graph.find(node => node["@type"] === "CollectionPage");
  assert.ok(page, "the view has a CollectionPage");
  assert.equal(page.url, SITE_URL + "/current");
  assert.equal(page["@id"], SITE_URL + "/current#webpage");
  assert.equal(page.isPartOf["@id"], SITE_URL + "/#website");
  assert.equal(page.breadcrumb["@id"], SITE_URL + "/current#breadcrumb");
  assert.equal(page.dateModified, currentStamp(STAMPS.entries_at).slice(0, 10), "the data's own date, not a fixed one");
  assert.equal(page.dateModified, STAMPS.entries_at.slice(0, 10) >= YEAR_START.slice(0, 10)
    ? STAMPS.entries_at.slice(0, 10) : YEAR_START.slice(0, 10), "the later of the data date and 1 January");

  // The site identity nodes survive; a crawler still learns what the site is.
  for (const type of ["Organization", "Person", "WebSite", "SoftwareApplication"]) {
    assert.ok(graph.some(node => node["@type"] === type), `${type} is still on the page`);
  }
});

test("no page carries a Dataset node, and /press states no redistribution licence", async () => {
  const env = await harness();
  clearSnapshotCache();
  // Dataset markup is for Google Dataset Search only, and this site has no data
  // download page: the JSON endpoints are not pages. A node here would describe
  // a page that does not exist, and its `license` pointed at /press, which says
  // the opposite of a licence grant.
  const archiveKey = (() => {
    const at = new Date(Date.UTC(YEAR, new Date().getUTCMonth() - 2, 1));
    return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}`;
  })();
  for (const path of ["/", "/data", `/calendar/${archiveKey}`]) {
    const html = await (await get(env, path, { Accept: "text/html" })).text();
    const datasets = graphOf(html).filter(node => node["@type"] === "Dataset");
    assert.equal(datasets.length, 0, `${path} carries no Dataset node`);
  }
  const press = await read("press.html");
  assert.match(press, /No redistribution licence is asserted for the watchlist data/);
  const pressMd = await (await get(env, "/press", { Accept: "text/markdown" })).text();
  assert.match(pressMd, /No redistribution licence is asserted for the watchlist data/);
  assert.match(press, /<h2 id="reuse">Reuse terms<\/h2>/, "/press#reuse is a real anchor");
});

/* ── FRESHNESS ───────────────────────────────────────────────────────────── */

test("a data view dates itself from its data, and its tag follows the data", async () => {
  const env = await harness();
  clearSnapshotCache();
  const first = await get(env, "/current", { Accept: "text/html" });
  assert.equal(first.headers.get("last-modified"), new Date(currentStamp(STAMPS.entries_at)).toUTCString());
  const etag = first.headers.get("etag");
  assert.match(etag, /^"[a-f0-9]{32}"$/);

  // A client revalidating with the header alone is answered 304 - the bytes are
  // the same bytes it already has.
  const conditional = await get(env, "/current", {
    Accept: "text/html",
    "If-Modified-Since": first.headers.get("last-modified"),
  });
  assert.equal(conditional.status, 304);

  // Once a row moves, the date, the body and the tag all move with it, so an
  // If-None-Match from before the write cannot return a stale 304.
  const movedStamp = `${YEAR}-01-03T07:00:00.000Z`;
  const moved = await harness(fakeDatabase({
    entries: [...ENTRIES, {
      id: 4, name: "Severance", season: "S1", type: "Series", genre: "Drama",
      platform: "Apple TV+", episodes: 9, screentime: 540, watch_date: `${YEAR}-01-03`,
    }],
    stamps: { ...STAMPS, entries_at: movedStamp },
  }));
  clearSnapshotCache();
  const after = await get(moved, "/current", { Accept: "text/html", "If-None-Match": etag });
  assert.equal(after.status, 200, "the old tag no longer matches");
  assert.notEqual(after.headers.get("etag"), etag);
  assert.equal(after.headers.get("last-modified"), new Date(movedStamp).toUTCString());
  assert.ok(currentStamp(movedStamp) > currentStamp(STAMPS.entries_at), "the write moves the date forward");
  assert.ok((await after.text()).includes("Severance"));
});

test("an admin add or edit is visible on /data before the snapshot cache expires", async () => {
  // The snapshot cache used to be keyed by view and day only. After /data had
  // been rendered once, an admin write kept answering from the ten-minute copy,
  // so the newly set title was missing from the page body. The data stamps are
  // now part of the cache key, so the next request renders the written title.
  let entries = ENTRIES.slice();
  let stamps = { ...STAMPS };
  const database = {
    prepare(sql) {
      return {
        bind() {
          return {
            async all() {
              if (/MAX\(updated_at\) FROM wm_cache/.test(sql)) return { results: [{ at: CALENDAR_STAMP }] };
              if (/FROM wm_cache/.test(sql)) return { results: [{ present: 1 }] };
              if (/MAX\(updated_at\) FROM entries/.test(sql)) return { results: [stamps] };
              if (/FROM suggestions/.test(sql)) return { results: SUGGESTIONS };
              if (/FROM entries/.test(sql)) return { results: entries };
              return { results: [] };
            },
          };
        },
      };
    },
  };
  const env = await harness(database);
  clearSnapshotCache();

  const before = await get(env, "/data", { Accept: "text/html" });
  const beforeHtml = await before.text();
  assert.ok(beforeHtml.includes("The Bear"), "the cached page starts with the earlier rows");
  assert.ok(!beforeHtml.includes("The Body"), "the new title is not there yet");

  entries = [...entries, {
    id: 4, name: "The Body", season: "1", type: "Series/Show", genre: "Mystery",
    platform: "Netflix", episodes: 8, screentime: 446, watch_date: "2026-12-11",
  }];
  stamps = { ...STAMPS, entries_at: "2026-12-18T23:37:31.949Z" };

  const after = await get(env, "/data", {
    Accept: "text/html",
    "If-None-Match": before.headers.get("etag"),
  });
  assert.equal(after.status, 200, "the write moved the body and its ETag");
  assert.notEqual(after.headers.get("etag"), before.headers.get("etag"));
  assert.equal(after.headers.get("last-modified"), "Fri, 18 Dec 2026 23:37:31 GMT");
  const html = await after.text();
  assert.ok(html.includes("The Body"), "the title set by the admin write is in /data immediately");
  assert.ok(html.includes("The twenty most recent titles"));
});

test("a view with no data date omits Last-Modified rather than inventing one", async () => {
  const env = await harness(fakeDatabase({
    stamps: { entries_at: "", suggestions_at: "" },
    calendarStamp: "",
  }));
  clearSnapshotCache();
  const response = await get(env, "/alltime", { Accept: "text/html" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("last-modified"), null);
  assert.match(response.headers.get("etag"), /^"[a-f0-9]{32}"$/, "the ETag still revalidates");
});

/* ── THE SITEMAP ─────────────────────────────────────────────────────────── */

test("the sitemap dates a data view from its data and lists the month archives", async () => {
  const env = await harness();
  clearSitemapCache();
  const response = await get(env, "/sitemap.xml");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/xml/);
  const xml = await response.text();

  const current = /<loc>https:\/\/contenttrackerdashboard\.pages\.dev\/current<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/.exec(xml);
  assert.ok(current, "/current carries a lastmod");
  assert.equal(current[1], currentStamp(STAMPS.entries_at).slice(0, 10), "the data's date, not the source commit");

  const about = /<loc>https:\/\/contenttrackerdashboard\.pages\.dev\/about<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/.exec(xml);
  assert.ok(about, "a written page keeps its source stamp");

  assert.ok(!xml.includes(`${SITE_URL}/feed.xml`), "a feed is not a sitemap page");

  const now = new Date();
  const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  assert.ok(xml.includes(`${SITE_URL}/calendar/${monthKey}`), `the current month ${monthKey} is listed`);
  const archives = [...xml.matchAll(/<loc>[^<]*\/calendar\/\d{4}-\d{2}<\/loc>/g)];
  assert.ok(archives.length >= 24, `${archives.length} archive URLs`);
  const beforeDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 24, 1));
  const beforeWindow = `${beforeDate.getUTCFullYear()}-${String(beforeDate.getUTCMonth() + 1).padStart(2, "0")}`;
  assert.ok(!xml.includes(`${SITE_URL}/calendar/${beforeWindow}`), `the month before the window ${beforeWindow} is not listed`);
  assert.match(xml, /<\/urlset>\s*$/, "the document still closes");
  // A stray tag name in a comment is legal XML but reads as an unclosed element
  // to anything counting tags, so the served markup - comments aside - has to
  // balance, and no comment may contain the double hyphen XML forbids.
  const markup = xml.replace(/<!--[\s\S]*?-->/g, "");
  assert.equal((markup.match(/<lastmod>/g) || []).length, (markup.match(/<\/lastmod>/g) || []).length,
    "every lastmod element is closed");
  assert.equal((markup.match(/<url>/g) || []).length, (markup.match(/<\/url>/g) || []).length,
    "every url element is closed");
  for (const comment of xml.matchAll(/<!--([\s\S]*?)-->/g)) {
    assert.doesNotMatch(comment[1], /--/, "an XML comment cannot contain a double hyphen");
  }

  // The same request with the tag revalidates to nothing.
  const cached = await get(env, "/sitemap.xml", { "If-None-Match": response.headers.get("etag") });
  assert.equal(cached.status, 304);
});

test("every month archive is dated by its month, not by the build", async () => {
  // The archive <lastmod> is the first day of the month the page covers. It used
  // to read the snapshot index's `generatedAt`, which is the build's clock: one
  // weekly run put the same 2026-12-06 stamp on all 25 archives. The fixture
  // below keeps that trap - every `generatedAt` is the build day, and none of
  // them may reach the sitemap.
  const now = new Date();
  const keyOf = date => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  const buildDay = now.toISOString();
  const oneBack = keyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const twoBack = keyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)));
  const thin = keyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, 1)));
  const months = {
    [oneBack]: { count: 10, generatedAt: buildDay },
    [twoBack]: { count: 12, generatedAt: buildDay },
    [thin]: { count: 0, generatedAt: buildDay },
  };
  const env = await harness(undefined, {
    "/data/calendar/index.json": {
      body: JSON.stringify({ generatedAt: buildDay, months }),
      type: "application/json",
    },
  });
  clearSitemapCache();
  clearCalendarSnapshotCache();
  const xml = await (await get(env, "/sitemap.xml")).text();

  const blocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(match => match[1]);
  const dateOf = path => {
    const block = blocks.find(b => b.includes(`<loc>${SITE_URL}${path}</loc>`));
    return block ? ((block.match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1] || "") : null;
  };
  assert.equal(dateOf(`/calendar/${oneBack}`), `${oneBack}-01`, "last month keeps its own date");
  assert.equal(dateOf(`/calendar/${twoBack}`), `${twoBack}-01`, "the month before keeps its own date");
  assert.equal(dateOf(`/calendar/${thin}`), null, "a thin month is not listed at all");
  assert.notEqual(dateOf(`/calendar/${oneBack}`), now.toISOString().slice(0, 10),
    "a past month is never stamped with the build day");

  for (const block of blocks) {
    const loc = (block.match(/<loc>([^<]+)<\/loc>/) || [])[1];
    assert.match(block, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/, `${loc} carries a lastmod`);
  }
});

test("the sitemap lists only substantive daily archive pages, with the month's date", async () => {
  const now = new Date();
  const keyOf = date => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  const listed = keyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const thin = keyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)));
  const ahead = keyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
  const buildDay = now.toISOString();
  const months = {
    [listed]: { count: 10, dailyCount: 4, generatedAt: buildDay },
    [thin]: { count: 12, dailyCount: 2, generatedAt: buildDay },
    [ahead]: { count: 10, dailyCount: 5, generatedAt: buildDay },
  };
  const env = await harness(undefined, {
    "/data/calendar/index.json": { body: JSON.stringify({ generatedAt: buildDay, months }), type: "application/json" },
  });
  clearSitemapCache();
  clearCalendarSnapshotCache();
  const xml = await (await get(env, "/sitemap.xml")).text();
  const blocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(match => match[1]);
  const blockFor = path => blocks.filter(block => block.includes(`<loc>${SITE_URL}${path}</loc>`));

  const daily = blockFor(`/calendar/${listed}/daily`);
  assert.equal(daily.length, 1, "a substantive daily page is listed once");
  assert.match(daily[0], new RegExp(`<lastmod>${listed}-01</lastmod>`), "the daily page carries the month's date");

  assert.equal(blockFor(`/calendar/${thin}/daily`).length, 0, "a thin daily page is not listed");
  assert.equal(blockFor(`/calendar/${thin}`).length, 1, "the thin month still lists its own page");

  const aheadDaily = blockFor(`/calendar/${ahead}/daily`);
  assert.equal(aheadDaily.length, 1, "a future daily page is listed");
  assert.doesNotMatch(aheadDaily[0], /<lastmod>/, "a future daily page has no lastmod yet");
});

test("a month archive carries one date and one canonical URL, and its sitemap entry agrees", async () => {
  // The three places a date can appear - the visible <time>, the JSON-LD and the
  // sitemap <lastmod> - are one value: the first day of the month the page
  // covers. A query string is a cache marker, never a second address.
  const now = new Date();
  const keyOf = date => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  const past = keyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)));
  const current = keyOf(now);
  const next = keyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
  const buildDay = now.toISOString();
  const index = { generatedAt: buildDay, months: {} };
  for (const key of [past, current, next]) index.months[key] = { count: 10, generatedAt: buildDay };
  const env = await harness(undefined, {
    "/data/calendar/index.json": { body: JSON.stringify(index), type: "application/json" },
  });
  clearSitemapCache();
  clearCalendarSnapshotCache();

  // Three films and a five-night show, dated inside whichever month is asked for.
  const original = calendarModule.handler;
  calendarModule.handler = async event => {
    const key = String(event.queryStringParameters.from).slice(0, 7);
    const day = n => `${key}-${String(n).padStart(2, "0")}`;
    return {
      statusCode: 200,
      body: JSON.stringify({
        movies: [
          { tmdbId: 1, title: `${key} film one`, date: day(4), providers: ["Netflix"], rating: 7.4, genres: ["Drama"] },
          { tmdbId: 2, title: `${key} film two`, date: day(11), providers: ["Prime Video"], rating: 6.1, genres: [] },
          { tmdbId: 3, title: `${key} film three`, date: day(20), providers: ["Disney+"], rating: 0, genres: [] },
        ],
        episodes: [1, 2, 3, 4, 5].map(n => ({
          id: `${key}-${n}`, title: `${key} nightly show`, date: day(n), platform: "CBS", episode: `Episode ${n}`,
        })),
      }),
    };
  };
  try {
    const xml = await (await get(env, "/sitemap.xml")).text();
    const blocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(match => match[1]);

    for (const key of [past, current, next]) {
      const html = await (await get(env, `/calendar/${key}`, { Accept: "text/html" })).text();
      const times = [...html.matchAll(/<time datetime="([^"]+)">([^<]+)<\/time>/g)];
      assert.equal(times.length, 1, `${key}: the page carries exactly one date`);
      assert.equal(times[0][1], `${key}-01`, `${key}: the date is the month's first day`);
      assert.match(times[0][2], /^[A-Z][a-z]+ \d{4}$/, `${key}: the reader sees the month, not a build day`);

      const canonical = (/<link rel="canonical" href="([^"]+)">/.exec(html) || [])[1];
      assert.equal(canonical, `${SITE_URL}/calendar/${key}`, `${key}: one canonical URL`);
      assert.ok(!canonical.includes("?"), `${key}: the canonical URL carries no query`);

      const page = graphOf(html).find(node => node["@type"] === "CollectionPage");
      assert.equal(page.dateModified, `${key}-01`, `${key}: the structured data carries the same date`);
      assert.equal(page.datePublished, undefined, `${key}: one date, not two`);

      const loc = `<loc>${SITE_URL}/calendar/${key}</loc>`;
      const entries = blocks.filter(block => block.includes(loc));
      assert.equal(entries.length, 1, `${key}: one sitemap entry, not a duplicate`);
      const lastmod = (/<lastmod>([^<]+)<\/lastmod>/.exec(entries[0]) || [])[1];
      if (key === next) {
        // A month that has not started cannot honestly date its sitemap entry:
        // its first day is still ahead. The page and the graph do carry it.
        assert.equal(lastmod, undefined, `${key}: a month ahead is listed without a lastmod`);
      } else {
        assert.equal(lastmod, `${key}-01`, `${key}: the sitemap carries the same date`);
      }
    }

    // The daily page is the same month, so it carries the same date and its own
    // single canonical URL.
    const daily = await (await get(env, `/calendar/${past}/daily`, { Accept: "text/html" })).text();
    const dailyTime = /<time datetime="([^"]+)">([^<]+)<\/time>/.exec(daily);
    assert.equal(dailyTime && dailyTime[1], `${past}-01`, "the daily page carries the same date");
    assert.equal([...daily.matchAll(/<time datetime=/g)].length, 1, "the daily page carries one date");
    const dailyGraph = graphOf(daily).find(node => node["@type"] === "CollectionPage");
    assert.equal(dailyGraph.url, `${SITE_URL}/calendar/${past}/daily`);
    assert.equal(dailyGraph.dateModified, `${past}-01`);

    // A query string is the cache marker, not another page.
    const query = await get(env, `/calendar/${past}?fresh=1`, { Accept: "text/html" });
    assert.equal(query.status, 200);
    assert.ok((await query.text()).includes(`<link rel="canonical" href="${SITE_URL}/calendar/${past}">`));
  } finally {
    calendarModule.handler = original;
    clearCalendarSnapshotCache();
  }
});

/* ── MONTH ARCHIVES ──────────────────────────────────────────────────────── */

const NOVEMBER_FILMS = [
  { tmdbId: 1, title: "A November Film", date: "2026-11-04", providers: ["Netflix"], rating: 7.4, genres: ["Drama"] },
  { tmdbId: 2, title: "Another November Film", date: "2026-11-11", providers: ["Prime Video"], rating: 6.1, genres: ["Comedy"] },
  { tmdbId: 3, title: "A Third November Film", date: "2026-11-20", providers: ["Disney+"], rating: 0, genres: [] },
];

test("a month archive is a real page with its own head and structured data", async () => {
  const env = await harness();
  const original = calendarModule.handler;
  calendarModule.handler = async () => ({
    statusCode: 200,
    body: JSON.stringify({ movies: NOVEMBER_FILMS, episodes: [] }),
  });
  try {
    const response = await get(env, "/calendar/2026-11", { Accept: "text/html" });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<h1><time datetime="2026-11-01">November 2026<\/time> releases<\/h1>/,
      "the month's own date is on the page, in the heading");
    assert.ok(html.includes("A November Film"));
    assert.ok(html.includes(`<link rel="canonical" href="${SITE_URL}/calendar/2026-11">`));
    assert.ok(html.includes(`<a class="nav-tab active" href="/calendar" data-page="calendar"`));
    assert.doesNotMatch(html, /<meta name="robots" content="noindex">/, "three releases is enough to index");
    assert.doesNotMatch(html, /rel="alternate" type="text\/markdown"/, "no Markdown twin is advertised");
    assert.match(html, /<html lang="en" class="no-js archive">/, "the shell is marked as a document");
    assert.match(html, /<script src="\/theme-init\.js"><\/script>/, "the theme init is the only script kept");
    assert.doesNotMatch(html, /<script src="[^"]*app\.js/, "the SPA does not boot over the archive");
    assert.doesNotMatch(html, /(?:src|href)="(?!\/|#|https?:|mailto:|tel:)[^"]+"/, "every asset URL is root-absolute");

    const graph = graphOf(html);
    const list = graph.find(node => node["@type"] === "ItemList");
    assert.ok(list, "the releases are an ItemList");
    assert.equal(list.numberOfItems, 3);
    assert.equal(list.itemListElement[0].name, "A November Film");
    const page = graph.find(node => node["@type"] === "CollectionPage");
    assert.equal(page.url, SITE_URL + "/calendar/2026-11");
    assert.equal(page.breadcrumb["@id"], SITE_URL + "/calendar/2026-11#breadcrumb");
    assert.equal(page.dateModified, "2026-11-01", "the structured data carries the month's date");
  } finally {
    calendarModule.handler = original;
  }
});

test("a bundled shell keeps the hashed theme init and drops the hashed app", async () => {
  const shell = (await read("index.html"))
    .replace('src="theme-init.js"', 'src="theme-init.121128c718.js"')
    .replace('src="app.js?v=ledger"', 'src="app.abcdef1234.js"');
  const env = await harness(fakeDatabase(), {
    "/index.html": { body: shell, type: "text/html; charset=utf-8" },
  });
  const original = calendarModule.handler;
  calendarModule.handler = async () => ({
    statusCode: 200,
    body: JSON.stringify({ movies: NOVEMBER_FILMS, episodes: [] }),
  });
  try {
    const html = await (await get(env, "/calendar/2026-11", { Accept: "text/html" })).text();
    assert.match(html, /<script src="\/theme-init\.121128c718\.js"><\/script>/, "the hashed theme init is kept");
    assert.doesNotMatch(html, /app\.abcdef1234\.js/, "the hashed app bundle is removed");
    assert.match(html, /href="\/styles\.css/, "a relative asset is rooted");
  } finally {
    calendarModule.handler = original;
  }
});

test("a thin month is served, but not as indexable content", async () => {
  const env = await harness();
  const original = calendarModule.handler;
  calendarModule.handler = async () => ({
    statusCode: 200,
    body: JSON.stringify({ movies: [NOVEMBER_FILMS[0]], episodes: [] }),
  });
  try {
    const response = await get(env, "/calendar/2026-10", { Accept: "text/html" });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<meta name="robots" content="noindex">/);
  } finally {
    calendarModule.handler = original;
  }
});

test("a committed month snapshot answers without the live calendar", async () => {
  const snapshot = await read("data/calendar/2026-11.json");
  const env = await harness(fakeDatabase(), {
    "/data/calendar/2026-11.json": { body: snapshot, type: "application/json" },
  });
  clearCalendarSnapshotCache();
  const original = calendarModule.handler;
  calendarModule.handler = async () => {
    throw new Error("the live calendar must not be called when a snapshot exists");
  };
  try {
    const response = await get(env, "/calendar/2026-11", { Accept: "text/html" });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes("Barbie in the Nutcracker"), "a snapshot release is rendered");
    assert.ok(html.includes("Sunday, 1 November 2026"), "the snapshot's own date groups the list");
    assert.ok(html.includes("Netflix"), "the snapshot keeps the platform");
  } finally {
    calendarModule.handler = original;
    clearCalendarSnapshotCache();
  }
});

test("a failing source is a retryable error, not an empty month", async () => {
  const env = await harness();
  const original = calendarModule.handler;
  calendarModule.handler = async () => ({ statusCode: 502, body: '{"error":"down"}' });
  try {
    const response = await get(env, "/calendar/2026-09", { Accept: "text/html" });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("retry-after"), "900");
    assert.match(await response.text(), /could not be read/);
  } finally {
    calendarModule.handler = original;
  }
});

test("the archive window is one list for pages and the sitemap", () => {
  // The handle accepted one month more than archiveMonths() listed, so
  // /calendar/2024-12 answered 200 while the sitemap started at 2025-01. Pin
  // the two to the same set on dates either side of a year boundary.
  for (const iso of ["2026-12-26T12:00:00Z", "2027-01-01T00:00:00Z", "2026-03-01T12:00:00Z", "2028-02-29T12:00:00Z"]) {
    const now = new Date(iso);
    const listed = archiveMonths(now).map(month => month.key).sort();
    const served = listed.filter(key => parseArchivePath(`/calendar/${key}`, now));
    assert.deepEqual(served, listed, `${iso}: every listed month is served and no other`);
    assert.equal(listed.length, 25, "24 months back through next month");
    const year = now.getUTCFullYear(), month = now.getUTCMonth() + 1;
    const pad = value => String(value).padStart(2, "0");
    const key = date => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;
    const before = key(new Date(Date.UTC(year, month - 25, 1)));
    const ahead = key(new Date(Date.UTC(year, month + 1, 1)));
    assert.equal(parseArchivePath(`/calendar/${before}`, now), null, `${iso}: the month before the window is not a page`);
    assert.equal(archiveMonthRemoved(`/calendar/${before}`, now), true, `${iso}: it is a removed month, so it redirects`);
    assert.equal(parseArchivePath(`/calendar/${ahead}`, now), null, `${iso}: the month after the window stays a 404`);
    assert.equal(archiveMonthRemoved(`/calendar/${ahead}`, now), false);
  }
  // The measured case: December 2026 is the last month of the window, so
  // 2024-12 is the one that aged out.
  const now = new Date("2026-12-26T12:00:00Z");
  assert.equal(parseArchivePath("/calendar/2024-12", now), null);
  assert.equal(archiveMonthRemoved("/calendar/2024-12", now), true);
  assert.equal(parseArchivePath("/calendar/2024-12/daily", now), null);
  assert.equal(archiveMonthRemoved("/calendar/2024-12/daily", now), true);
});

test("the sitemap lists every window month the snapshots serve, even before the index catches up", async () => {
  // On 1 January 2027 the index (built 6 December 2026) ended at 2027-01 while
  // /calendar/2027-02 already answered 200 from its snapshot: the new month
  // ahead was a feed-only month when the builder wrote the manifest. The page
  // served real releases, the sitemap left it out. Pin the two to one set for
  // the whole window, with the ahead month's index entry missing on purpose.
  const now = new Date();
  const pad = value => String(value).padStart(2, "0");
  const keyOf = date => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;
  const window = archiveMonths(now).map(month => month.key).sort();
  const ahead = keyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
  const removed = keyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 24, 1)));
  const films = key => [1, 2, 3].map(n => ({
    title: `${key} film ${n}`,
    date: `${key}-${pad(n + 2)}`,
    platforms: ["Netflix"],
    rating: 7.1,
    url: SITE_URL + "/calendar",
  }));
  const snapshot = (key, extra = []) => JSON.stringify({
    key, label: key, generatedAt: now.toISOString(), count: films(key).length + extra.length, items: [...films(key), ...extra],
  });
  // A nightly show in the ahead month is a daily strip: its own page is served
  // and must be listed with the month's date omitted, like the month entry.
  const strip = Array.from({ length: 10 }, (_, n) => ({
    title: `Nightly Show · Episode ${n + 1}`,
    date: `${ahead}-${pad(n + 1)}`,
    platforms: ["CBS"],
    rating: 0,
    url: SITE_URL + "/calendar",
  }));
  const index = { generatedAt: now.toISOString(), months: {} };
  for (const key of window) {
    if (key !== ahead) index.months[key] = { label: key, count: 3, dailyCount: 0 };
  }
  const extra = {
    "/data/calendar/index.json": { body: JSON.stringify(index), type: "application/json" },
  };
  for (const key of [...window, removed]) {
    extra[`/data/calendar/${key}.json`] = {
      body: snapshot(key, key === ahead ? strip : []),
      type: "application/json",
    };
  }
  const env = await harness(fakeDatabase(), extra);
  clearSitemapCache();
  clearCalendarSnapshotCache();
  const original = calendarModule.handler;
  calendarModule.handler = async () => {
    throw new Error("every window month is served from its snapshot");
  };
  try {
    const xml = await (await get(env, "/sitemap.xml")).text();
    const blocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(match => match[1]);
    const listed = [...xml.matchAll(/<loc>[^<]*\/calendar\/(\d{4}-\d{2})<\/loc>/g)].map(match => match[1]).sort();
    assert.deepEqual(listed, window, "one calendar month entry per served month, and no other");

    const aheadBlock = blocks.find(block => block.includes(`<loc>${SITE_URL}/calendar/${ahead}</loc>`));
    assert.ok(aheadBlock, `${ahead}: the ahead month is listed though the index omits it`);
    assert.doesNotMatch(aheadBlock, /<lastmod>/, "a month ahead is listed without a date");
    const aheadDaily = blocks.filter(block => block.includes(`<loc>${SITE_URL}/calendar/${ahead}/daily</loc>`));
    assert.equal(aheadDaily.length, 1, "the ahead month's substantive daily page is listed once");
    assert.doesNotMatch(aheadDaily[0], /<lastmod>/, "the future daily page carries no date yet");
    assert.ok(!xml.includes(`${SITE_URL}/calendar/${removed}`), "a month before the window stays out of the sitemap");

    for (const key of window) {
      const page = await get(env, `/calendar/${key}`, { Accept: "text/html" });
      assert.equal(page.status, 200, `${key}: the calendar serves the month the sitemap lists`);
      assert.match(await page.text(), new RegExp(`<link rel="canonical" href="${SITE_URL}/calendar/${key}">`));
    }
    const old = await get(env, `/calendar/${removed}`, { Accept: "text/html" });
    assert.equal(old.status, 301, `${removed}: the month before the window redirects`);
    assert.equal(old.headers.get("location"), "/calendar");
  } finally {
    calendarModule.handler = original;
    clearCalendarSnapshotCache();
    clearSitemapCache();
  }
});

test("an archive month older than the window redirects to the calendar", async () => {
  const env = await harness();
  const now = new Date();
  const pad = value => String(value).padStart(2, "0");
  const removed = `${new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 24, 1)).getUTCFullYear()}-${pad(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 24, 1)).getUTCMonth() + 1)}`;
  for (const path of [`/calendar/${removed}`, `/calendar/${removed}/daily`, `/calendar/${removed}/`, `/calendar/${removed}/daily/`]) {
    const response = await get(env, path, { Accept: "text/html" });
    assert.equal(response.status, 301, `${path} keeps an old link working`);
    assert.equal(response.headers.get("location"), "/calendar", `${path} redirects in one hop`);
  }
  const future = `${new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 1)).getUTCFullYear()}-${pad(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 1)).getUTCMonth() + 1)}`;
  const futureResponse = await get(env, `/calendar/${future}`, { Accept: "text/html" });
  assert.equal(futureResponse.status, 404, "a future month outside the window is not generated on demand");
});

test("month archive links stay inside the published window", () => {
  const now = new Date("2026-12-25T12:00:00Z");
  const month = key => {
    const [year, m] = key.split("-").map(Number);
    return { key, year, month: m, label: `${key}` };
  };
  const body = key => renderArchiveBody(month(key), [
    { title: "A Film", date: `${key}-02`, platforms: ["Netflix"], rating: 0, url: "" },
  ], now);
  const newest = body("2027-01");
  assert.ok(newest.includes('href="/calendar/2026-12"'), "the newest month links back to the one before it");
  assert.ok(!newest.includes("/calendar/2027-02"), "the newest month does not link to the 404 month after it");
  const oldest = body("2025-01");
  assert.ok(oldest.includes('href="/calendar/2025-02"'), "the oldest month links on to the one after it");
  assert.ok(!oldest.includes("/calendar/2024-12"), "the oldest month does not link to the month before the window");
  const middle = body("2026-12");
  assert.ok(middle.includes('href="/calendar/2026-11"') && middle.includes('href="/calendar/2027-01"'), "a month inside the window links both ways");
});

test("a trailing slash on a month redirects to the month", async () => {
  const env = await harness();
  const response = await get(env, "/calendar/2026-11/", { Accept: "text/html" });
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("location"), "/calendar/2026-11");
});

/* ── THE DEPLOY-TIME BUNDLE ──────────────────────────────────────────────── */

test("the staged page loads a shared core stylesheet, one route kit stylesheet, and content-addressed scripts", async () => {
  const temp = mkdtempSync(join(tmpdir(), "ct-bundle-"));
  try {
    const excluded = /(^|[\\/])(\.git|\.pages-dist|\.wrangler|\.freebuff|node_modules|tests|functions|netlify|tools|migrations|perf|audit|brag-output|hairline)([\\/]|$)/;
    cpSync(root, temp, {
      recursive: true,
      filter: source => !excluded.test(source.replace(root, "")),
    });

    const before = readFileSync(join(temp, "index.html"), "utf8");
    assert.ok((before.match(/rel="stylesheet"/g) || []).length > 1, "the source page has many stylesheets");

    const result = bundleAssets(temp);
    const html = readFileSync(join(temp, "index.html"), "utf8");

    assert.equal((html.match(/rel="stylesheet"/g) || []).length, 2, "one core stylesheet and one route kit stylesheet");
    assert.match(result.css, /^bundle\.[a-f0-9]{10}\.css$/);
    assert.ok(html.includes(`id="core-css" href="${result.css}"`), "the page links the core bundle");
    assert.ok(existsSync(join(temp, result.css)), "the core bundle exists");
    assert.ok(html.indexOf('id="route-css"') < html.indexOf('id="core-css"'), "the kit sheet loads before the core sheet, preserving the cascade");
    const mapMatch = html.match(/<script type="application\/json" id="route-css-map">([\s\S]*?)<\/script>/);
    assert.ok(mapMatch, "the page carries the view-to-kit-stylesheet map");
    const cssMap = JSON.parse(mapMatch[1]);
    for (const view of ["readme", "current", "alltime", "data", "timeline", "calendar", "suggestions", "submit", "admin", "all"]) {
      assert.match(cssMap[view], /^kits\.[a-f0-9]{10}\.css$/, `${view} has a hashed kit stylesheet`);
      assert.ok(existsSync(join(temp, cssMap[view])), `${view}'s kit stylesheet exists`);
    }
    assert.equal(cssMap.calendar, result.cssByPage.calendar);
    assert.ok(html.includes(`id="route-css" data-route-css="readme" href="${cssMap.readme}"`), "the static page links the readme kit sheet");
    assert.notEqual(cssMap.calendar, cssMap.submit, "calendar and submit do not share a kit bundle");

    const bundle = readFileSync(join(temp, result.css), "utf8");
    assert.ok(bundle.includes(".doc-foot"), "a rule from doc-page.css survived in the core");
    assert.ok(bundle.includes(".nav-tab"), "a rule from styles.css survived in the core");
    assert.ok(bundle.includes(".ct-date"), "date-picker stays in the core where its cascade sat");
    assert.ok(!bundle.includes(".ac-axis"), "chart kit CSS is not in the core bundle");
    assert.ok(!bundle.includes("/*"), "comments are stripped");
    assert.ok(!bundle.includes("\n"), "the bundle is one minified line, no unminified whitespace");
    assert.ok(
      statSync(join(temp, result.css)).size < statSync(join(temp, "styles.css")).size,
      "the minified core bundle is smaller than the single readable stylesheet",
    );
    for (const dead of [".taste-map-note", ".cards-label", ".df-divider", ".recap-kicker", ".recap-year", ".ins-cta", ".ru-kicker", ".sugg-moods-foot", ".sugg-step-n", ".doc-foot-sep"]) {
      assert.ok(!bundle.includes(dead), `${dead} was unused and is purged from the bundle`);
    }
    assert.ok(
      statSync(join(temp, result.css)).size < statSync(join(temp, "styles.css")).size * 20,
      "the bundle is a stylesheet, not an accident",
    );
    const calendarKit = readFileSync(join(temp, cssMap.calendar), "utf8");
    assert.ok(calendarKit.includes(".rubber-segment"), "calendar's kit CSS carries its segment widget");
    assert.ok(calendarKit.includes(".jelly-radio"), "calendar's kit CSS carries its radio widget");
    assert.ok(!calendarKit.includes(".ac-axis"), "calendar's kit CSS does not carry the chart widget");
    const submitKit = readFileSync(join(temp, cssMap.submit), "utf8");
    assert.ok(submitKit.includes(".glide-select"), "submit's kit CSS carries the select widget");
    assert.ok(!submitKit.includes(".rubber-segment"), "submit's kit CSS does not carry calendar's widgets");
    assert.ok(submitKit.length < calendarKit.length, "submit's single-widget kit is smaller than calendar's");

    const scripts = [...html.matchAll(/<script src="([^"]+)"[^>]*><\/script>/g)].map(match => match[1]);
    assert.ok(scripts.length > 5, `${scripts.length} scripts`);
    for (const src of scripts) {
      assert.match(src, /^[a-z-]+\.[a-f0-9]{10}\.js$/, `${src} is content-addressed`);
      assert.ok(existsSync(join(temp, src)), `${src} was written`);
    }
    assert.ok(!html.includes('src="app.js"'), "the unbundled name is gone");
    const appScript = scripts.find(src => src.startsWith("app."));
    const appCode = readFileSync(join(temp, appScript), "utf8");
    assert.ok(!appCode.includes("// ── CONFIG"), "a script's header comment is stripped from the deploy");
    assert.ok(appCode.length < readFileSync(join(root, "app.js"), "utf8").length * 0.75,
      "the staged script is much smaller than its readable source");
    const viewCode = readFileSync(join(temp, "views/calendar.js"), "utf8");
    assert.ok(viewCode.length < readFileSync(join(root, "views/calendar.js"), "utf8").length * 0.75,
      "the dynamically imported view module is minified in the staged copy");
    const kitCode = readFileSync(join(temp, "glide-select.js"), "utf8");
    assert.ok(kitCode.length < readFileSync(join(root, "glide-select.js"), "utf8").length * 0.9,
      "the widget kit shipped by name is minified in the staged copy");
    const stateCode = readFileSync(join(temp, "state-machine.js"), "utf8");
    assert.ok(stateCode.length < readFileSync(join(root, "state-machine.js"), "utf8").length * 0.8,
      "the state-machine/app-states pair loaded at idle is minified in the staged copy");

    const headers = readFileSync(join(temp, "_headers"), "utf8");
    // Pages merges matching rules, so a blanket block would give the bundle two
    // Cache-Control values. Exactly one rule per asset is the contract.
    assert.doesNotMatch(headers, /^\/\*\.css$/m, "the blanket css rule is removed from the staged copy");
    assert.doesNotMatch(headers, /^\/\*\.js$/m, "the blanket js rule is removed from the staged copy");
    assert.match(headers, /^\/doc-page\.css$/m, "a fixed-name asset keeps a rule of its own");
    assert.match(headers, new RegExp(`/${result.css.replace(/\./g, "\\.")}\\s*\\n\\s*Cache-Control: public, max-age=31536000, immutable`));
    for (const kitFile of new Set(Object.values(cssMap))) {
      assert.match(headers, new RegExp(`/${kitFile.replace(/\./g, "\\.")}\\s*\\n\\s*Cache-Control: public, max-age=31536000, immutable`), `${kitFile} is content-addressed`);
    }

    // The router points a direct view load at that view's kit CSS and an archive
    // at the core bundle only. The raw source tree has neither link, so this
    // runs against the staged index just built.
    const env = await harness(fakeDatabase(), {"/index.html": { body: html, type: "text/html; charset=utf-8" }});
    clearSnapshotCache();
    const submitHtml = await (await get(env, "/submit", { Accept: "text/html" })).text();
    assert.ok(submitHtml.includes(`id="route-css" data-route-css="submit" href="${cssMap.submit}"`), "a direct /submit load links submit's kit CSS");
    assert.ok(submitHtml.includes(`id="core-css" href="${result.css}"`), "a direct view load still links the core CSS");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("the CSS minifier keeps strings and calc spaces and drops dead whitespace", () => {
  const minified = minifyCss(`
    /* comment */
    .a :hover > .b { color: red ; width: calc(100% - 16px); }
    .c::before { content: "a  b, ; }"; font-family: "Bricolage Grotesque", sans-serif; }
    @media (max-width: 600px) { .d { margin: 0 !important; } }
  `);
  assert.equal(
    minified,
    `.a :hover>.b{color:red;width:calc(100% - 16px)}.c::before{content:"a  b, ; }";font-family:"Bricolage Grotesque",sans-serif}@media (max-width:600px){.d{margin:0 !important}}`,
  );
  assert.ok(minified.includes(".a :hover"), "descendant pseudo-class space survives");
  assert.ok(minified.includes("calc(100% - 16px)"), "calc spaces survive");
  assert.ok(minified.includes('"a  b, ; }"'), "string contents survive");
  assert.ok(!minified.includes("/*"), "comments go");
});

test("the JS minifier leaves strings, templates and regexes byte for byte", () => {
  const source = [
    "/* head */",
    "function keep(url, x) {",
    "  const a = \"http://x/*y*/\"; // tail",
    "  const b = /\\/\\/not-comment/i;",
    "  const c = `  two  spaces",
    "    ${ x + 1 }`;",
    "  return url + a + b.source + c; // end",
    "}",
  ].join("\n");
  const out = minifyJs(source);
  const run = code => new Function(code + "; return keep;")()("u", 2);
  assert.equal(run(out), run(source), "the minified function returns the same value");
  assert.ok(!out.includes("/* head */") && !out.includes("// tail") && !out.includes("// end"), "comments go");
  assert.ok(out.includes('\"http://x/*y*/\"'), "a comment marker inside a string survives");
  assert.ok(out.includes("/\\/\\/not-comment/i"), "a regex containing // survives");
  assert.ok(out.includes("  two  spaces\n    "), "template literal whitespace survives");
  assert.ok(!out.includes("\n  const"), "code indentation is dropped");
  assert.ok(out.length < source.length, "the output is smaller");
});

test("the source tree is left alone by the bundler", async () => {
  const html = await read("index.html");
  assert.ok(html.includes('href="styles.css?v=ledger"'), "the repository keeps its readable links");
  assert.ok(html.includes('src="app.js?v=ledger"'));
  assert.ok(!html.includes("bundle."), "no bundle reference is committed");
  assert.ok(!html.includes('src="vendor/chart.umd.js"'), "Chart.js is no longer in the shell");
  assert.match(await read("app.js"), /function ensureChartJS\(\)/, "app.js loads it on demand");
});
