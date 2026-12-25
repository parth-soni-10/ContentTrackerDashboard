// The indexing surface: feeds, conditional responses, structured data and the
// files a crawler reads. The router is driven directly with a stubbed asset
// layer and a stubbed calendar handler, so nothing here needs a network, a
// database or a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import router from "../functions/_router.js";
import calendarModule from "../netlify/functions/calendar.js";
import watchlistModule from "../netlify/functions/watchlist.js";
import { buildICS, escapeICSText } from "../functions/calendar-ics.js";
import { buildRSS, buildJSONFeed } from "../functions/calendar-feed.js";
import { HOME_MARKDOWN, SITE_URL, VIEW_META } from "../functions/_documents.js";
import { renderStatusMarkdown, renderStatusSections, statusFacts, statusJson } from "../functions/_status.js";
import { gateFailures, mergePathSessions, metricStatus, toRow, unmeasuredRows } from "../tools/cloudflare-analytics.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = name => readFile(join(root, name), "utf8");

const PAGES = {
  "/index.html": "index.html",
  "/about.html": "about.html",
  "/contact.html": "contact.html",
  "/privacy.html": "privacy.html",
  "/help.html": "help.html",
  "/press.html": "press.html",
  "/terms.html": "terms.html",
  "/status.html": "status.html",
  "/404.html": "404.html",
};

async function harness() {
  const files = {};
  for (const [pathname, name] of Object.entries(PAGES)) {
    files[pathname] = { body: await read(name), type: "text/html; charset=utf-8" };
  }
  files["/styles.css"] = { body: await read("styles.css"), type: "text/css; charset=utf-8" };
  files["/llms.txt"] = { body: await read("llms.txt"), type: "text/plain; charset=utf-8" };
  return {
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

const env = await harness();
const get = (path, headers = {}) =>
  router.fetch(new Request(SITE_URL + path, { headers }), env);

function percentDecode(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));
}

function visibleText(html) {
  const body = html.replace(/<head[\s\S]*?<\/head>/gi, " ");
  const withoutCode = body.replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, " ");
  return percentDecode(withoutCode.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function headings(html) {
  return [...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map(match => ({
    level: Number(match[1]),
    text: percentDecode(match[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim(),
  }));
}

function jsonLd(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)]
    .flatMap(match => {
      const parsed = JSON.parse(match[1]);
      return parsed["@graph"] || [parsed];
    });
}

/* ── CONDITIONAL RESPONSES ───────────────────────────────────────────────── */

test("an HTML page carries a strong ETag and a Last-Modified date", async () => {
  const response = await get("/");
  assert.equal(response.status, 200);
  const etag = response.headers.get("etag") || "";
  assert.match(etag, /^"[a-f0-9]{32}"$/, `ETag is ${etag}`);
  const lastModified = response.headers.get("last-modified") || "";
  assert.ok(!Number.isNaN(Date.parse(lastModified)), `Last-Modified is ${lastModified}`);
});

test("If-None-Match gets a bodyless 304 with the same validators", async () => {
  const first = await get("/about");
  const etag = first.headers.get("etag");
  const lastModified = first.headers.get("last-modified");
  const second = await get("/about", { "If-None-Match": etag });
  assert.equal(second.status, 304);
  assert.equal(second.headers.get("etag"), etag);
  assert.equal(second.headers.get("last-modified"), lastModified);
  assert.equal(await second.text(), "");
});

test("If-Modified-Since is honoured when no ETag is sent", async () => {
  const first = await get("/help");
  const second = await get("/help", { "If-Modified-Since": first.headers.get("last-modified") });
  assert.equal(second.status, 304);
});

test("a HEAD request carries the same ETag as the GET it describes", async () => {
  const getResponse = await get("/");
  const headResponse = await router.fetch(
    new Request(SITE_URL + "/", { method: "HEAD", headers: { Accept: "text/html" } }),
    env,
  );
  assert.equal(headResponse.status, 200);
  assert.equal(headResponse.headers.get("etag"), getResponse.headers.get("etag"));
  assert.equal(await headResponse.text(), "");
});

test("Markdown has its own ETag, distinct from the HTML", async () => {
  const html = await get("/help", { Accept: "text/html" });
  const markdown = await get("/help", { Accept: "text/markdown" });
  assert.equal(markdown.status, 200);
  assert.match(markdown.headers.get("content-type"), /^text\/markdown/);
  assert.notEqual(markdown.headers.get("etag"), html.headers.get("etag"));
  const cached = await get("/help", { Accept: "text/markdown", "If-None-Match": markdown.headers.get("etag") });
  assert.equal(cached.status, 304);
});

test("the new pages exist in both representations", async () => {
  for (const path of ["/help", "/press", "/terms", "/status"]) {
    const html = await get(path, { Accept: "text/html" });
    assert.equal(html.status, 200, `${path} HTML`);
    assert.match(await html.text(), /<h1[^>]*>/);
    const markdown = await get(path + ".md");
    assert.equal(markdown.status, 200, `${path}.md`);
    assert.match(markdown.headers.get("content-type"), /^text\/markdown/);
    assert.match(markdown.headers.get("link"), /llms\.txt/);
  }
});

/* ── FEEDS, WITH A STUBBED CALENDAR ──────────────────────────────────────── */

const FILMS = [
  {
    tmdbId: 101,
    title: "A Film, With a Comma & an Ampersand",
    date: "2026-12-10",
    providers: ["Netflix", "Theater"],
    rating: 8.2,
    genres: ["Drama"],
  },
  {
    tmdbId: 102,
    title: "Prime Only",
    date: "2026-12-11",
    providers: ["Prime Video"],
    rating: 0,
    genres: [],
  },
];
const EPISODES = [
  {
    id: 9001,
    title: "A Show",
    episode: "The Long Episode Name",
    date: "2026-12-12",
    season: 2,
    number: 3,
    platform: "Netflix",
    rating: 7.5,
    genres: ["Comedy"],
    imdb: "https://www.imdb.com/title/tt1234567/",
  },
];

test("the release feeds route through the calendar handler", async () => {
  const original = calendarModule.handler;
  calendarModule.handler = async () => ({
    statusCode: 200,
    body: JSON.stringify({ movies: FILMS, episodes: EPISODES }),
  });
  try {
    const rss = await get("/feed.xml");
    assert.equal(rss.status, 200);
    assert.match(rss.headers.get("content-type"), /^application\/rss\+xml/);
    const xml = await rss.text();
    assert.match(xml, /<rss version="2.0"/);
    assert.match(xml, /A Film, With a Comma &amp; an Ampersand/);
    assert.equal((xml.match(/<item>/g) || []).length, 3);

    const json = await get("/calendar-feed.json");
    assert.equal(json.status, 200);
    const feed = JSON.parse(await json.text());
    assert.equal(feed.version, "https://jsonfeed.org/version/1.1");
    assert.equal(feed.items.length, 3);

    const ics = await get("/calendar.ics");
    assert.equal(ics.status, 200);
    assert.match(ics.headers.get("content-type"), /^text\/calendar/);
    assert.equal(((await ics.text()).match(/BEGIN:VEVENT/g) || []).length, 3);

    const netflix = await get("/calendar/netflix.ics");
    assert.equal(netflix.status, 200);
    const netflixBody = await netflix.text();
    assert.equal((netflixBody.match(/BEGIN:VEVENT/g) || []).length, 2);
    assert.ok(!netflixBody.includes("Prime Only"), "the platform feed filters by service");

    const offices = await get("/calendar/offices.ics");
    assert.equal(offices.status, 301, "the visa-era offices path stays a working URL");
    assert.equal(offices.headers.get("location"), "/calendar.ics");
  } finally {
    calendarModule.handler = original;
  }
});

test("a failing calendar answers 502 rather than an empty feed", async () => {
  const original = calendarModule.handler;
  calendarModule.handler = async () => ({ statusCode: 502, body: '{"error":"down"}' });
  try {
    const response = await get("/feed.xml");
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("cache-control"), "no-store");
  } finally {
    calendarModule.handler = original;
  }
});

/* ── iCALENDAR ───────────────────────────────────────────────────────────── */

test("the .ics document is CRLF, folded to 75 octets and escapes TEXT", () => {
  const items = [{
    kind: "film",
    id: "tmdb-movie-1",
    title: "A very long title, with a comma; a slash \\ and " + "x".repeat(120),
    date: "2026-12-10",
    platforms: ["Netflix"],
    genres: ["Drama"],
    url: "https://www.imdb.com/title/tt1234567/",
    description: "First line\nSecond line, with a comma",
  }];
  const ics = buildICS(items, { now: new Date("2026-12-02T10:00:00Z") });
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.ok(!/[^\r]\n/.test(ics), "no bare LF line endings");
  for (const line of ics.split("\r\n")) {
    assert.ok(new TextEncoder().encode(line).length <= 75, `line over 75 octets: ${line.slice(0, 40)}…`);
  }
  assert.match(ics, /DTSTART;VALUE=DATE:20261210/);
  assert.match(ics, /DTEND;VALUE=DATE:20261211/);
  assert.match(ics, /SUMMARY:A very long title\\, with a comma\\; a slash \\\\/);
  assert.match(ics, /First line\\nSecond line\\, with a comma/);
  assert.match(ics, /TRANSP:TRANSPARENT/);
});

test("an empty feed is still a valid calendar", () => {
  const ics = buildICS([], { now: new Date("2026-12-02T10:00:00Z") });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /\r\nEND:VCALENDAR\r\n$/);
  assert.ok(!ics.includes("BEGIN:VEVENT"));
});

test("TEXT escaping covers the RFC 5545 characters", () => {
  assert.equal(escapeICSText("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne");
  assert.equal(escapeICSText("plain"), "plain");
});

test("RSS escapes XML and JSON Feed reports the 1.1 version", () => {
  const items = [{
    kind: "film",
    id: "x",
    title: "A & B <tag>",
    date: "2026-12-10",
    platforms: ["Netflix"],
    genres: [],
    url: "https://www.imdb.com/title/tt1/",
    description: 'quote " and apostrophe \'',
  }];
  const rss = buildRSS(items);
  assert.match(rss, /A &amp; B &lt;tag&gt;/);
  assert.match(rss, /&quot;/);
  assert.equal(buildJSONFeed(items).version, "https://jsonfeed.org/version/1.1");
});

/* ── STRUCTURED DATA ─────────────────────────────────────────────────────── */

test("every trust page and the homepage carries a BreadcrumbList", async () => {
  const pages = {
    "/": "index.html",
    "/about": "about.html",
    "/contact": "contact.html",
    "/privacy": "privacy.html",
    "/help": "help.html",
    "/press": "press.html",
    "/terms": "terms.html",
    "/status": "status.html",
  };
  for (const [path, file] of Object.entries(pages)) {
    const html = await read(file);
    const breadcrumb = jsonLd(html).find(node => node["@type"] === "BreadcrumbList");
    assert.ok(breadcrumb, `${path} has a BreadcrumbList`);
    assert.ok(breadcrumb.itemListElement.length >= 1);
    assert.equal(breadcrumb.itemListElement[0].name, "Home");
    if (path !== "/") {
      assert.equal(breadcrumb.itemListElement.length, 2, `${path} has Home + itself`);
      assert.equal(breadcrumb.itemListElement[1].item, SITE_URL + path);
    }
  }
});

test("written pages resolve the WebSite and Organization nodes they reference", async () => {
  for (const file of ["about.html", "help.html", "press.html", "privacy.html", "terms.html", "status.html", "contact.html"]) {
    const graph = jsonLd(await read(file));
    const website = graph.find(node => node["@type"] === "WebSite");
    assert.ok(website, `${file} defines WebSite`);
    assert.equal(website["@id"], SITE_URL + "/#website");
    assert.equal(website.url, SITE_URL + "/");
    const organization = graph.find(node => node["@type"] === "Organization");
    assert.ok(organization, `${file} defines Organization`);
    assert.equal(website.publisher["@id"], organization["@id"]);
    for (const node of graph) {
      for (const key of ["isPartOf", "about", "publisher"]) {
        const ref = node[key];
        if (ref && ref["@id"]) {
          assert.ok(graph.some(entry => entry["@id"] === ref["@id"]), `${file}: ${key} resolves on the page`);
        }
      }
    }
  }
});

test("the Help page carries FAQPage whose questions match the visible headings", async () => {
  const html = await read("help.html");
  const faq = jsonLd(html).find(node => node["@type"] === "FAQPage");
  assert.ok(faq, "FAQPage is present");
  assert.ok(faq.mainEntity.length >= 8, `${faq.mainEntity.length} questions`);
  const visible = headings(html).map(heading => heading.text);
  for (const question of faq.mainEntity) {
    assert.equal(question["@type"], "Question");
    assert.ok(question.name.length > 10);
    assert.ok(question.acceptedAnswer.text.length > 60, question.name);
    assert.ok(visible.includes(question.name), `the answer is visible under "${question.name}"`);
  }
});

test("the Help, Press and Terms pages are real content under one H1", async () => {
  for (const file of ["help.html", "press.html", "terms.html"]) {
    const html = await read(file);
    const all = headings(html);
    assert.equal(all.filter(heading => heading.level === 1).length, 1, `${file}: one H1`);
    assert.ok(visibleText(html).length >= 1200, `${file}: enough content`);
  }
});

test("the Press page carries the figures, citation and licence it promises", async () => {
  const html = await read("press.html");
  const text = visibleText(html);
  for (const expected of ["395", "3,090+", "44.3%", "MIT licence", "Soni, Parth Shirish"]) {
    assert.ok(text.includes(expected), `the press page says ${expected}`);
  }
  assert.match(html, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 640 96"[^>]*role="img"[^>]*aria-labelledby="press-chart-title press-chart-desc"/, "the chart is an inline SVG with a title and description");
  assert.match(html, /fill="var\(--green\)"/, "the chart uses theme tokens");
  assert.match(html, /<table class="press-table">/, "the chart has a data-table fallback");
  assert.match(html, /href="\/press-chart\.svg" download/, "the chart is downloadable");
  const svg = await read("press-chart.svg");
  assert.match(svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, "the standalone chart is a complete SVG");
  assert.match(svg, /viewBox="0 0 640 96"/);
});

test("the Data page injects an ItemList for the rows it shows", async () => {
  // The Data view is its own module now; its JSON-LD lives with the table.
  const app = await read("views/data.js");
  assert.match(app, /function updateDataItemList\(/);
  assert.match(app, /'@type': 'ItemList'/);
  assert.match(app, /id = 'data-itemlist'/);
  assert.match(app, /updateDataItemList\(d\);/);
  assert.match(app, /itemListOrder: dataSort\.dir === 'asc'/,
    "the ItemList order follows the table sort direction");
  assert.doesNotMatch(app, /url: 'https:\/\/contenttrackerdashboard\.pages\.dev\/#data'/,
    "items do not repeat the table URL as their identity");
});

/* ── DISCOVERY FILES ─────────────────────────────────────────────────────── */

test("the sitemap lists only the real pages, not feeds or machine endpoints", async () => {
  const xml = await read("sitemap.xml");
  const urls = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(match => match[1]);
  assert.equal(urls.length, 15, "fifteen pages, nothing else");
  for (const block of urls) {
    const loc = (block.match(/<loc>([^<]+)<\/loc>/) || [])[1];
    assert.ok(loc, "every URL has a loc");
    assert.match(block, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/, `${loc} carries its page stamp`);
  }
  for (const path of [
    "/", "/about", "/help", "/press", "/contact", "/privacy", "/terms", "/status",
    "/current", "/alltime", "/data", "/timeline", "/calendar", "/suggestions", "/submit",
  ]) {
    assert.ok(xml.includes(`<loc>${SITE_URL}${path}</loc>`), `the sitemap lists ${path}`);
  }
  assert.ok(!xml.includes(`<loc>${SITE_URL}/perhour</loc>`), "the sitemap no longer lists Per Hour");
  for (const path of ["/feed.xml", "/calendar-feed.json", "/calendar.ics"]) {
    assert.ok(!xml.includes(`<loc>${SITE_URL}${path}</loc>`), `${path} is a feed, not a sitemap page`);
  }
  assert.ok(!/<loc>[^<]*#/.test(xml), "view paths, not fragments, are the sitemap URLs");
  assert.ok(!xml.includes("/.netlify/functions/"), "JSON API endpoints are not indexable pages");
  assert.ok(!xml.includes(`<loc>${SITE_URL}/llms.txt</loc>`), "llms.txt is not a page URL");
  assert.ok(!xml.includes(`<loc>${SITE_URL}/robots.txt</loc>`), "robots.txt is not a page URL");
});

test("the homepage Markdown advertises every prose twin", () => {
  for (const path of ["/index.md", "/about.md", "/contact.md", "/privacy.md", "/terms.md", "/help.md", "/press.md", "/status.md"]) {
    assert.ok(HOME_MARKDOWN.includes(path), `the homepage Markdown names ${path}`);
  }
});

test("llms.txt names the new pages and every feed", async () => {
  const text = await read("llms.txt");
  for (const path of ["/help", "/help.md", "/press", "/press.md", "/terms", "/terms.md", "/status", "/status.md", "/status.json", "/data/watchlist.json", "/data/calendar.json", "/feed.xml", "/calendar-feed.json", "/calendar.ics", "/calendar/netflix.ics"]) {
    assert.ok(text.includes(SITE_URL + path), `llms.txt names ${path}`);
  }
  assert.match(text, /ETag/);
  assert.match(text, /FAQPage/);
  assert.match(text, /the written pages, the eight dashboard views and the data status page/);
  assert.match(text, /\/calendar\/2026-12/, "llms.txt names the month-archive address shape");
  assert.match(text, /Feeds, JSON endpoints and per-service `\.ics` files are deliberately not sitemap items/);
  assert.ok(!text.includes("/perhour"), "llms.txt no longer lists Per Hour");
});

test("the shell's footer links every written page", async () => {
  const html = await read("index.html");
  for (const path of ["/about", "/help", "/press", "/status", "/terms", "/privacy", "/contact"]) {
    assert.ok(html.includes(`href="${path}"`), `the footer links ${path}`);
  }
});

test("every SPA view has a description long enough to be useful", () => {
  for (const [path, meta] of Object.entries(VIEW_META)) {
    if (path === "/admin") continue;
    assert.ok(meta.description.length >= 100, `${path} description is ${meta.description.length} characters`);
  }
});

test("the homepage and the header policy both preconnect to the image hosts", async () => {
  const html = await read("index.html");
  assert.match(html, /<link rel="preconnect" href="https:\/\/image\.tmdb\.org" crossorigin>/);
  assert.match(html, /<link rel="preconnect" href="https:\/\/static\.tvmaze\.com" crossorigin>/);
  const headers = await read("_headers");
  assert.match(headers, /Link: <https:\/\/image\.tmdb\.org>; rel=preconnect/);
  assert.match(headers, /<https:\/\/static\.tvmaze\.com>; rel=preconnect/);
});

test("the CSP allows the Web Analytics beacon and the privacy page discloses it", async () => {
  const headers = await read("_headers");
  assert.match(headers, /script-src 'self' https:\/\/static\.cloudflareinsights\.com;/);
  assert.match(headers, /connect-src 'self' https:\/\/cloudflareinsights\.com;/);
  const privacy = await read("privacy.html");
  assert.match(privacy, /Cloudflare Web Analytics/);
  assert.doesNotMatch(privacy, /no analytics/i);
  const documents = await read("functions/_documents.js");
  assert.match(documents, /Cloudflare Web Analytics/);
});

test("the Permissions-Policy header names no feature the browser rejects", async () => {
  const headers = await read("_headers");
  const line = /^  Permissions-Policy: (.+)$/m.exec(headers);
  assert.ok(line, "the policy is in _headers");
  // Chrome 161 logs "Unrecognized feature: 'bluetooth'" on every page when
  // bluetooth=() is present, which is a console error on an otherwise clean page.
  assert.doesNotMatch(line[1], /bluetooth=/, "bluetooth=() is not a recognised policy feature");
  for (const feature of ["camera", "microphone", "geolocation", "payment", "usb", "serial", "midi", "magnetometer", "gyroscope", "accelerometer"]) {
    assert.match(line[1], new RegExp(`(?:^|, )${feature}=\\(\\)`), `the policy still names ${feature}`);
  }
});

test("every written page has a title of 65 characters or fewer and a description of 160 or fewer", async () => {
  const files = ["index.html", "404.html", "about.html", "contact.html", "help.html", "press.html", "privacy.html", "status.html", "terms.html"];
  const decode = s => s.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  const titles = new Map(), descs = new Map();
  for (const file of files) {
    const html = await read(file);
    const title = decode(/<title>([^<]+)<\/title>/.exec(html)?.[1] || "");
    assert.ok(title.length > 0 && title.length <= 65, `${file} title is ${title.length} characters: ${title}`);
    const desc = decode(/<meta name="description" content="([^"]*)"/.exec(html)?.[1] || "");
    assert.ok(desc.length > 0 && desc.length <= 160, `${file} description is ${desc.length} characters`);
    assert.ok(!titles.has(title), `${file} repeats the title of ${titles.get(title)}`);
    assert.ok(!descs.has(desc), `${file} repeats the description of ${descs.get(desc)}`);
    titles.set(title, file); descs.set(desc, file);
  }
});

test("the router sends the preconnect hint with an HTML document", async () => {
  const response = await get("/about");
  const link = response.headers.get("link") || "";
  assert.match(link, /<https:\/\/image\.tmdb\.org>; rel=preconnect/);
  assert.match(link, /<https:\/\/static\.tvmaze\.com>; rel=preconnect/);
  assert.match(link, /rel="alternate"; type="text\/markdown"/);
});

/* ── STATUS AND THE CLEAN DATA ADDRESSES ─────────────────────────────────── */

const STATUS_ROWS = [
  { Name: "Film A", Type: "Movie", Screentime: "100", "Watch Date": "1-Jan-24", Year: "2024" },
  { Name: "Show B", Type: "Series/Show", Screentime: "200", "Watch Date": "5-Mar-26", Year: "2026" },
  { Name: "Undated", Type: "Movie", Screentime: "50", "Watch Date": "", Year: "" },
];

test("status facts are summed from the rows, never estimated", () => {
  const facts = statusFacts(
    STATUS_ROWS,
    { entries: "2026-12-03T10:00:00Z", suggestions: "", calendar: "2026-12-02T09:00:00Z" },
    new Date("2026-12-06T12:00:00Z"),
  );
  assert.equal(facts.rows, 3);
  assert.equal(facts.films, 2);
  assert.equal(facts.series, 1);
  assert.equal(facts.minutes, 350);
  assert.equal(facts.hours, 5.8);
  assert.deepEqual(facts.years, [2024, 2026]);
  assert.equal(facts.firstDay, "2024-01-01");
  assert.equal(facts.lastDay, "2026-03-05");
  assert.equal(facts.watchlistUpdated, "2026-12-03T10:00:00Z");
  assert.equal(facts.generatedAt, "2026-12-03T10:00:00Z");
});

test("status facts are stable between requests, so the ETag can match", () => {
  const stamps = { entries: "2026-12-03T10:00:00Z" };
  const morning = statusFacts(STATUS_ROWS, stamps, new Date("2026-12-06T08:00:00Z"));
  const evening = statusFacts(STATUS_ROWS, stamps, new Date("2026-12-06T20:00:00Z"));
  assert.equal(morning.generatedAt, evening.generatedAt);
  assert.deepEqual(statusJson(morning).watchlist, statusJson(evening).watchlist);
});

test("status renders the same facts as HTML, Markdown and JSON", () => {
  const facts = statusFacts(STATUS_ROWS, {}, new Date("2026-12-06T12:00:00Z"));
  const html = renderStatusSections(facts);
  assert.match(html, /Watchlist status/);
  assert.match(html, /350 minutes/);
  assert.match(html, /status\.json/);
  const markdown = renderStatusMarkdown(facts);
  assert.match(markdown, /^# Data status/);
  assert.match(markdown, /\| Titles \| 3 \|/);
  const json = statusJson(facts);
  assert.equal(json.ok, true);
  assert.equal(json.watchlist.rows, 3);
  assert.equal(json.watchlist.minutes, 350);
  assert.equal(json.endpoints.status, SITE_URL + "/status.json");
});

test("a failed status read says so instead of printing zero", () => {
  const html = renderStatusSections(null);
  assert.match(html, /Status unavailable/);
  assert.doesNotMatch(html, /<th scope="row">Titles<\/th>/);
  assert.equal(statusJson(null).ok, false);
});

test("the clean data addresses serve the same handler as the function route", async () => {
  const original = watchlistModule.handler;
  watchlistModule.handler = async () => ({
    statusCode: 200,
    headers: { "Content-Type": "application/json" },
    body: '[{"Name":"Alias"}]',
  });
  try {
    const response = await get("/data/watchlist.json");
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(await response.text()), [{ Name: "Alias" }]);
  } finally {
    watchlistModule.handler = original;
  }
});

test("a rebuilt page keeps the shell's security headers", async () => {
  const html = await read("status.html");
  const custom = {
    ASSETS: {
      async fetch(request) {
        const { pathname } = new URL(request.url);
        if (pathname === "/status.html") {
          return new Response(html, {
            status: 200,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Content-Security-Policy": "default-src 'none'",
            },
          });
        }
        return new Response("missing", { status: 404 });
      },
    },
  };
  const response = await router.fetch(
    new Request(SITE_URL + "/status", { headers: { Accept: "text/html" } }),
    custom,
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-security-policy"), "default-src 'none'");
  assert.match(response.headers.get("etag") || "", /^"[a-f0-9]{32}"$/);
});

test("the status addresses answer HTML, Markdown and JSON without a database", async () => {
  for (const [path, type] of [
    ["/status", /^text\/html/],
    ["/status.md", /^text\/markdown/],
    ["/status.json", /^application\/json/],
  ]) {
    const response = await get(path);
    assert.equal(response.status, path === "/status.json" ? 503 : 200, path);
    assert.match(response.headers.get("content-type"), type, path);
    if (path === "/status.md") assert.equal(response.headers.get("x-robots-tag"), "noindex", "Markdown alternate is not indexed");
    if (path === "/status") assert.equal(response.headers.get("x-robots-tag"), null, "HTML stays indexable");
  }
});

test("status negotiates Accept like a document", async () => {
  const md = await get("/status", { Accept: "text/markdown" });
  assert.equal(md.status, 200);
  assert.match(md.headers.get("content-type"), /^text\/markdown/);
  assert.match(md.headers.get("vary"), /\baccept\b/i);
  assert.match(await md.text(), /^# Data status/);
  assert.equal(md.headers.get("x-robots-tag"), "noindex", "negotiated Markdown is not indexed");
  const none = await get("/status", { Accept: "text/markdown;q=0" });
  assert.equal(none.status, 406);
  assert.match(none.headers.get("vary"), /\baccept\b/i);
  assert.match(await none.text(), /Not acceptable/);
});

/* ── THE FIELD GATE ──────────────────────────────────────────────────────── */

const good = {
  device: "desktop",
  sessions: 120,
  lcp_ms: 1000,
  lcp_p95_ms: 1400,
  inp_ms: 50,
  inp_p95_ms: 90,
  cls: 0.01,
  cls_p95: 0.02,
};

test("Cloudflare's microsecond quantiles become milliseconds", () => {
  const row = toRow({
    count: 2,
    dimensions: { deviceType: "desktop" },
    quantiles: {
      largestContentfulPaintP75: 2_500_000,
      largestContentfulPaintP95: 4_200_000,
      interactionToNextPaintP75: 180_000,
      interactionToNextPaintP95: 400_000,
      cumulativeLayoutShiftP75: 0.08,
      cumulativeLayoutShiftP95: 0.22,
      firstContentfulPaintP75: 1_200_000,
      timeToFirstByteP75: 600_000,
    },
  });
  assert.equal(row.lcp_ms, 2500);
  assert.equal(row.lcp_p95_ms, 4200);
  assert.equal(row.inp_ms, 180);
  assert.equal(row.cls, 0.08);
  assert.equal(row.pageviews, 2);
  assert.equal(row.sessions, 0, "sessions are attached from the pageload dataset");
});

test("readiness reports a row under 50 sessions as unmeasured, not as a failure", () => {
  const thin = { ...good, pageviews: 500, sessions: 1 };
  assert.deepEqual(gateFailures([thin], [{ ...good, path: "/" }]), []);
  const notes = unmeasuredRows([thin], [{ ...good, path: "/", sessions: 120 }]);
  assert.equal(notes.length, 1, "one note per unmeasured row");
  assert.equal(notes[0].status, "insufficient");
  assert.equal(notes[0].sessions, 1);
  assert.equal(notes[0].pageviews, 500);
});

test("enforcement treats a row under 50 sessions as a failure", () => {
  const thin = { ...good, sessions: 49 };
  const failures = gateFailures(
    [thin],
    [{ ...good, path: "/", sessions: 120 }],
    { mode: "enforce" },
  );
  assert.equal(failures.length, 3, "three metrics at p75");
  assert.ok(failures.every(failure => failure.status === "insufficient"));
});

test("the field gate passes only rows that are Good at p75", () => {
  assert.deepEqual(gateFailures([good], [{ ...good, path: "/" }]), []);
  assert.equal(metricStatus("lcp_ms", 1000, 120), "good");
  assert.equal(metricStatus("lcp_ms", 3000, 120), "needs-improvement");
  assert.equal(metricStatus("lcp_ms", 5000, 120), "poor");
});

test("a measured metric outside the Good band fails in either mode", () => {
  for (const mode of ["readiness", "enforce"]) {
    const failures = gateFailures([{ ...good, lcp_ms: 5000 }], [{ ...good, path: "/" }], { mode });
    assert.equal(failures.length, 1, mode);
    assert.equal(failures[0].percentile, "p75");
    assert.equal(failures[0].metric, "lcp_ms");
    assert.equal(failures[0].status, "poor");
  }
  const soft = gateFailures([{ ...good, inp_ms: 300 }], [{ ...good, path: "/" }]);
  assert.equal(soft[0].status, "needs-improvement", "needs-improvement is outside Good, so it fails");
});

test("no field data fails enforcement and is only reported in readiness", () => {
  assert.deepEqual(gateFailures([], []), []);
  assert.equal(gateFailures([], [], { mode: "enforce" }).length, 1);
  const notes = unmeasuredRows([], []);
  assert.equal(notes.length, 2, "device and path are both unmeasured");
});

test("missing path coverage is reported, and fails only under enforcement", () => {
  assert.deepEqual(gateFailures([good], []), []);
  const enforced = gateFailures([good], [], { mode: "enforce" });
  assert.equal(enforced.length, 1);
  assert.equal(enforced[0].scope, "path");
  assert.equal(enforced[0].status, "insufficient");
});

test("a path with sessions but no vitals sample is unmeasured, not a pass", () => {
  const merged = mergePathSessions([], [
    { device: "desktop", path: "/help", sessions: 80, pageviews: 120 },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].sessions, 80);
  assert.deepEqual(gateFailures([good], merged), [], "readiness reports it instead of failing");
  const notes = unmeasuredRows([good], merged);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].path, "/help");
  assert.equal(notes[0].status, "unknown");
  assert.equal(gateFailures([good], merged, { mode: "enforce" }).length, 3);
});

test("every device x path row above the session minimum is gated", () => {
  const failures = gateFailures([good], [
    { ...good, path: "/", sessions: 80 },
    { ...good, path: "/help", sessions: 120, device: "mobile", lcp_ms: 5200 },
  ]);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].path, "/help");
  assert.equal(failures[0].device, "mobile");
});

test("an unknown gate mode is refused rather than guessed", () => {
  assert.throws(() => gateFailures([good], [{ ...good, path: "/" }], { mode: "yolo" }), /Unknown gate mode/);
});
