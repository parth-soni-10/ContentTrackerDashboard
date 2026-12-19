// Agent readiness: the two representations of each page, the 404 contract, and
// the files an agent or a crawler reads before it trusts a site.
//
// The router tests drive `functions/_router.js` directly with a stubbed
// `env.ASSETS`, because the behaviour being checked is the router's: which
// representation each Accept header selects, what the 404 body is, and that
// Vary: Accept rides on every answer that can differ. Nothing here needs a
// network, a database or a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  HOME_MARKDOWN,
  MARKDOWN_ALIASES,
  MARKDOWN_PAGES,
  SITE_URL,
  VIEW_META,
  markdownFor,
  negotiateRepresentation,
  notFoundMarkdown,
} from "../functions/_documents.js";
import router from "../functions/_router.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = name => readFile(join(root, name), "utf8");

// ── THE ROUTER, WITH A STUBBED ASSET LAYER ────────────────────────────────

/** The published files, as the asset layer would serve them. */
async function publishedAssets() {
  const pages = {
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
  const files = {};
  for (const [pathname, name] of Object.entries(pages)) {
    files[pathname] = { body: await read(name), type: "text/html; charset=utf-8" };
  }
  files["/styles.css"] = { body: await read("styles.css"), type: "text/css; charset=utf-8" };
  files["/llms.txt"] = { body: await read("llms.txt"), type: "text/plain; charset=utf-8" };
  return files;
}

/** The Pages bindings this router needs for a document request. */
function envWith(files) {
  return {
    ASSETS: {
      async fetch(request) {
        const { pathname } = new URL(request.url);
        const file = files[pathname];
        if (!file) {
          return new Response(await read("404.html"), {
            status: 404,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        return new Response(file.body, {
          status: 200,
          headers: { "Content-Type": file.type },
        });
      },
    },
  };
}

let assets;
let env;
test.before(async () => {
  assets = await publishedAssets();
  env = envWith(assets);
});

function request(pathname, accept) {
  const headers = {};
  if (accept !== undefined) headers.Accept = accept;
  return new Request(SITE_URL + pathname, { headers });
}

const fetchPath = (pathname, accept) => router.fetch(request(pathname, accept), env);

/** Case-insensitive header read; Headers.get already is, kept explicit. */
const header = (response, name) => response.headers.get(name) || "";

// ── NEGOTIATION ───────────────────────────────────────────────────────────

test("the Accept header decides the representation, with HTML as the default", () => {
  // The vectors published by acceptmarkdown.com's parsing guide.
  const vectors = [
    [null, "html"],
    ["text/markdown", "markdown"],
    ["text/markdown, text/html;q=0.8", "markdown"],
    ["text/html", "html"],
    ["text/markdown;q=0, text/html", "html"],
    ["text/markdown;q=0", "none"],
    ["*/*", "html"],
    [
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "html",
    ],
  ];
  for (const [accept, expected] of vectors) {
    assert.equal(negotiateRepresentation(accept), expected, `Accept: ${accept}`);
  }
});

test("a targeted q=0 is not overridden by a wildcard", () => {
  assert.equal(negotiateRepresentation("text/markdown;q=0, */*"), "html");
  assert.equal(negotiateRepresentation("text/html;q=0, */*"), "markdown");
});

test("the homepage is Markdown for an agent that asks for it", async () => {
  const response = await fetchPath("/", "text/markdown");
  assert.equal(response.status, 200);
  assert.match(header(response, "content-type"), /^text\/markdown;\s*charset=utf-8/i);
  assert.match(header(response, "vary"), /\baccept\b/i);
  const body = await response.text();
  assert.equal(body, HOME_MARKDOWN);
  assert.ok(body.length > 500, `the Markdown homepage is ${body.length} characters`);
  assert.match(body, /^# Content Tracker/);
  assert.ok(body.includes(SITE_URL + "/about"), "it links the About page");
});

test("the homepage is HTML for a browser, and still says it varies by Accept", async () => {
  const response = await fetchPath("/", "text/html");
  assert.equal(response.status, 200);
  assert.match(header(response, "content-type"), /^text\/html/);
  assert.match(header(response, "vary"), /\baccept\b/i);
  const body = await response.text();
  assert.match(body, /<h1[^>]*>/);
  assert.ok(body.length > 1000, "the raw document carries the static content");
});

test("no Accept header and */* both get the HTML default", async () => {
  for (const accept of [undefined, "*/*"]) {
    const response = await fetchPath("/", accept);
    assert.equal(response.status, 200);
    assert.match(header(response, "content-type"), /^text\/html/);
  }
});

test("an HTML page advertises its Markdown alternate and llms.txt", async () => {
  const response = await fetchPath("/about", "text/html");
  const link = header(response, "link");
  assert.match(link, /<\/about\.md>;\s*rel="alternate";\s*type="text\/markdown"/);
  assert.match(link, /<\/llms\.txt>;\s*rel="describedby"/);
});

test("existing Vary values are kept when Accept is added", async () => {
  const files = { ...assets, "/index.html": { ...assets["/index.html"], vary: "Origin" } };
  const envWithOrigin = {
    ASSETS: {
      async fetch(request) {
        const { pathname } = new URL(request.url);
        const file = files[pathname];
        if (!file) return new Response("missing", { status: 404 });
        const headers = { "Content-Type": file.type };
        if (file.vary) headers.Vary = file.vary;
        return new Response(file.body, { status: 200, headers });
      },
    },
  };
  const response = await router.fetch(request("/", "text/html"), envWithOrigin);
  assert.equal(header(response, "vary"), "Origin, Accept");
});

test("the Markdown addresses serve Markdown without negotiation", async () => {
  for (const [pathname, canonical] of Object.entries(MARKDOWN_ALIASES)) {
    for (const accept of [undefined, "text/html"]) {
      const response = await fetchPath(pathname, accept);
      assert.equal(response.status, 200, `${pathname} should exist`);
      assert.match(header(response, "content-type"), /^text\/markdown/, `${pathname} ${accept}`);
      assert.equal(header(response, "x-robots-tag"), "noindex", `${pathname} is not indexed as a duplicate`);
      assert.equal(await response.text(), markdownFor(canonical));
    }
  }
});

test("every written page negotiates both ways", async () => {
  for (const path of ["/about", "/contact", "/privacy", "/help", "/press", "/terms"]) {
    const html = await fetchPath(path, "text/html");
    assert.equal(html.status, 200, `${path} HTML`);
    assert.match(header(html, "content-type"), /^text\/html/);
    assert.match(header(html, "vary"), /\baccept\b/i);

    assert.equal(header(html, "x-robots-tag"), "", `${path} HTML stays indexable`);
    const markdown = await fetchPath(path, "text/markdown");
    assert.equal(markdown.status, 200, `${path} Markdown`);
    assert.match(header(markdown, "content-type"), /^text\/markdown/);
    assert.equal(header(markdown, "x-robots-tag"), "noindex", `${path} Markdown is not indexed`);
    assert.equal(await markdown.text(), MARKDOWN_PAGES[path]);
  }
});

test("every SPA view is a direct HTML address with its own head metadata", async () => {
  for (const [path, meta] of Object.entries(VIEW_META)) {
    if (path === "/admin") continue;
    const html = await fetchPath(path, "text/html");
    assert.equal(html.status, 200, `${path} HTML`);
    assert.match(header(html, "content-type"), /^text\/html/);
    assert.match(header(html, "vary"), /\baccept\b/i);
    const body = await html.text();
    assert.ok(body.includes(`<title>${meta.title}</title>`), `${path} has its own title`);
    assert.ok(body.includes(`<h1>${meta.heading.replace(/&/g, "&amp;")}</h1>`), `${path} has its own static body`);
    const page = path.slice(1);
    assert.ok(body.includes(`<a class="nav-tab active" href="${path}" data-page="${page}" aria-current="page">`), `${path} marks its nav tab active without JavaScript`);
    assert.ok(body.includes('<a class="nav-tab" href="/" data-page="readme">'), `${path} no longer marks Readme active`);
    assert.ok(body.includes(`<link rel="canonical" href="${SITE_URL}${path}">`), `${path} is canonical`);
    assert.ok(body.includes(`<meta property="og:url" content="${SITE_URL}${path}">`), `${path} has its own Open Graph URL`);
    assert.ok(body.includes(`<link rel="alternate" type="text/markdown" href="${path}.md"`), `${path} advertises its Markdown alternate`);
    assert.equal(header(html, "x-robots-tag"), "", `${path} HTML stays indexable`);

    const markdown = await fetchPath(path, "text/markdown");
    assert.equal(markdown.status, 200, `${path} Markdown`);
    assert.match(header(markdown, "content-type"), /^text\/markdown/);
    assert.equal(header(markdown, "x-robots-tag"), "noindex", `${path} Markdown is not indexed`);
    assert.equal(await markdown.text(), MARKDOWN_PAGES[path]);
  }
});

test("a view request drops the asset's stale length and encoding", async () => {
  const html = await read("index.html");
  const response = await router.fetch(request("/current", "text/html"), {
    ASSETS: {
      async fetch() {
        return new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": "1",
            "Content-Encoding": "gzip",
          },
        });
      },
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-length"), null, "the rewritten body sets the length");
  assert.equal(response.headers.get("content-encoding"), null, "the rewritten body is not gzipped");
  assert.match(await response.text(), /<title>Current Year - Content Tracker<\/title>/);
});

test("trailing slashes on a view redirect to its canonical path", async () => {
  for (const path of ["current", "alltime", "data", "timeline", "calendar", "suggestions", "submit"]) {
    const response = await fetchPath(`/${path}/`, "text/html");
    assert.equal(response.status, 301, `/${path}/ redirects`);
    assert.equal(header(response, "location"), `/${path}`, `/${path}/ has one address`);
  }
  const filtered = await fetchPath("/data/?year=2026", "text/html");
  assert.equal(filtered.status, 301);
  assert.equal(header(filtered, "location"), "/data?year=2026", "a redirect keeps the filter query");
});

test("old view redirects point at the real paths", async () => {
  for (const [from, to] of [
    ["/current-year", "/current"],
    ["/all-time", "/alltime"],
    ["/all-time/", "/alltime"],
    ["/watchlist", "/data"],
    ["/perhour", "/data"],
    ["/perhour/", "/data"],
  ]) {
    const response = await fetchPath(from, "text/html");
    assert.equal(response.status, 301, `${from} is a permanent redirect`);
    assert.equal(header(response, "location"), to, `${from} points at ${to}`);
    assert.equal(await response.text(), "", `${from} does not serve stale content`);
  }
  const filtered = await fetchPath("/perhour/?year=2026", "text/html");
  assert.equal(filtered.status, 301);
  assert.equal(header(filtered, "location"), "/data?year=2026", "the retired page keeps the query");
});

test("the shell links real paths, not hash views", async () => {
  const html = await read("index.html");
  for (const page of ["current", "alltime", "data", "timeline", "calendar", "suggestions", "submit"]) {
    assert.ok(html.includes(`href="/${page}" data-page="${page}"`), `the nav links /${page}`);
    assert.ok(!html.includes(`href="#${page}"`), `the nav does not link #${page}`);
  }
  assert.ok(!html.includes('href="/perhour"'), "the nav no longer links Per Hour");
  assert.ok(!html.includes('data-page="perhour"'), "the nav has no Per Hour tab");
  const app = await read("app.js");
  assert.ok(app.includes("history.pushState"), "navigation pushes a path");
  assert.ok(app.includes("window.addEventListener('popstate'"), "Back/Forward re-renders from the path");
});

test("a HEAD request gets the headers and no body", async () => {
  const response = await router.fetch(
    new Request(SITE_URL + "/", { method: "HEAD", headers: { Accept: "text/markdown" } }),
    env,
  );
  assert.equal(response.status, 200);
  assert.match(header(response, "content-type"), /^text\/markdown/);
  assert.equal(await response.text(), "");
});

test("a client that excludes both representations is told 406", async () => {
  const response = await fetchPath("/", "text/markdown;q=0");
  assert.equal(response.status, 406);
  assert.match(header(response, "vary"), /\baccept\b/i);
  assert.match(await response.text(), /Not acceptable/);
});

// ── 404 ───────────────────────────────────────────────────────────────────

test("an unknown path is a 404 in Markdown for an agent", async () => {
  const response = await fetchPath("/__ora-404-probe-3ew20eot", "text/markdown");
  assert.equal(response.status, 404, "the status stays 404, not a soft 200");
  assert.match(header(response, "content-type"), /^text\/markdown/);
  assert.match(header(response, "vary"), /\baccept\b/i);
  const body = await response.text();
  assert.ok(body.length >= 20, "the body explains the error");
  assert.match(body, /^# Page not found/);
  assert.ok(body.includes("__ora-404-probe-3ew20eot"), "it names the missing path");
  assert.ok(body.includes(SITE_URL + "/llms.txt"), "it links llms.txt");
  assert.ok(body.includes(SITE_URL + "/sitemap.xml"), "it links the sitemap");
  assert.ok(body.includes(SITE_URL + "/"), "it links the homepage");
});

test("an unknown path stays HTML for a browser, still with Vary: Accept", async () => {
  const response = await fetchPath("/nope");
  assert.equal(response.status, 404);
  assert.match(header(response, "content-type"), /^text\/html/);
  assert.match(header(response, "vary"), /\baccept\b/i);
});

test("an unknown .md address is a Markdown 404 even without an Accept header", async () => {
  const response = await fetchPath("/nope.md");
  assert.equal(response.status, 404);
  assert.match(header(response, "content-type"), /^text\/markdown/);
  assert.equal(header(response, "x-robots-tag"), "noindex");
});

test("the header policy also keeps Markdown alternates out of search", async () => {
  const headers = await read("_headers");
  assert.match(headers, /\/\*\.md\n  Cache-Control: no-cache, must-revalidate, max-age=0\n  X-Robots-Tag: noindex/);
});

test("the 404 body cannot be injected into by a crafted path", () => {
  const body = notFoundMarkdown("/x\n\n# Injected\u0000");
  assert.ok(!body.includes("\n# Injected"), "newlines are stripped from the path");
  assert.ok(body.includes("x# Injected"), "the path is still named");
});

// ── UNTOUCHED ASSETS ──────────────────────────────────────────────────────

test("a stylesheet is passed through untouched", async () => {
  const response = await fetchPath("/styles.css", "text/markdown");
  assert.equal(response.status, 200);
  assert.match(header(response, "content-type"), /^text\/css/);
  assert.equal(header(response, "vary"), "", "resources that do not vary are not tagged");
});

// Regression: reading an asset body before pass-through leaves a disturbed stream,
// which the runtime reports as a 500 - llms.txt, robots.txt and the IndexNow key
// all broke this way after a router rewrite. sitemap.xml is no longer a
// pass-through: the router generates it (see tests/crawlable.test.mjs), so it is
// covered there instead of here.
test("discovery assets are returned as the asset response, with their bodies unconsumed", async () => {
  const cases = [
    { path: "/llms.txt", file: "llms.txt", type: "text/plain; charset=utf-8" },
    { path: "/robots.txt", file: "robots.txt", type: "text/plain; charset=utf-8" },
    { path: "/5ba7cee4d0b7816bb7950443892c3b7d.txt", file: "5ba7cee4d0b7816bb7950443892c3b7d.txt", type: "text/plain; charset=utf-8" },
  ];
  for (const { path, file, type } of cases) {
    const body = await read(file);
    let upstream;
    const assetEnv = {
      ASSETS: {
        async fetch() {
          upstream = new Response(body, {
            status: 200,
            headers: { "Content-Type": type },
          });
          return upstream;
        },
      },
    };
    const response = await router.fetch(request(path, "text/markdown"), assetEnv);
    assert.equal(response, upstream, `${path} is returned, not rebuilt`);
    assert.equal(response.status, 200, `${path} keeps its 200`);
    assert.equal(header(response, "content-type"), type, `${path} keeps its content type`);
    assert.equal(header(response, "vary"), "", `${path} is not marked as negotiated`);
    assert.equal(response.bodyUsed, false, `${path} body is not read before pass-through`);
    assert.equal(await response.text(), body, `${path} body is byte-for-byte the asset`);
  }
});

// ── THE HTML THE CRAWLER READS ────────────────────────────────────────────

const entities = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "-",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
};

function decode(text) {
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => entities[name] ?? match);
}

function textOf(html) {
  return decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

/** The text a reader sees, with scripts, styles and the document head removed. */
function visibleText(html) {
  const body = html.replace(/<head[\s\S]*?<\/head>/gi, " ");
  const withoutCode = body.replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, " ");
  return textOf(withoutCode);
}

function headingsOf(html) {
  return [...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map(match => ({
    level: Number(match[1]),
    text: textOf(match[2]),
  }));
}

function jsonLdOf(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
  return blocks.map(block => JSON.parse(block[1]));
}

test("the homepage serves real content in raw HTML, under one H1", async () => {
  const html = await read("index.html");
  const main = html.match(/<main id="app"[\s\S]*?<\/main>/i);
  assert.ok(main, "there is a <main id=\"app\">");
  const content = visibleText(main[0]);
  assert.ok(content.length >= 500, `the raw homepage carries ${content.length} characters of text`);

  assert.ok(headingsOf(main[0]).length >= 4, "the static introduction has its own headings");
  const all = headingsOf(html);
  assert.equal(all.filter(h => h.level === 1).length, 1, "exactly one H1");
  assert.equal(all[0].level, 1, "the H1 comes first");
  assert.match(all[0].text, /Content Tracker/);
  for (let index = 1; index < all.length; index += 1) {
    assert.ok(
      all[index].level <= all[index - 1].level + 1,
      `heading ${all[index].level} follows ${all[index - 1].level}: ${all[index].text}`,
    );
  }
});

test("the homepage H1 reads as a sentence when its markup is stripped", async () => {
  const html = await read("index.html");
  const raw = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  assert.ok(raw, "there is an H1");
  const text = decode(raw[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
  assert.equal(text, "Content Tracker Every hour, kept honestly.");
  const readme = await read("views/readme.js");
  assert.ok(readme.includes(`<h1>${raw[1]}</h1>`), "the live hero keeps the same H1 markup as the static page");
});

test("the homepage carries Organization, WebSite, Person and SoftwareApplication JSON-LD", async () => {
  const html = await read("index.html");
  const blocks = jsonLdOf(html);
  assert.ok(blocks.length >= 1, "the homepage has JSON-LD");
  const graph = blocks.flatMap(block => block["@graph"] || [block]);
  const ofType = type => graph.filter(node => node["@type"] === type);

  const [organization] = ofType("Organization");
  assert.ok(organization, "Organization is present");
  assert.equal(organization.name, "Content Tracker");
  assert.equal(organization.url, SITE_URL + "/");
  assert.ok(organization.description, "Organization has a description");

  const points = [].concat(organization.contactPoint || []);
  assert.ok(points.length >= 1, "Organization has a contactPoint");
  assert.ok(points.some(point => point.email && point.contactType), "with an email and a contactType");
  assert.equal(organization.address["@type"], "PostalAddress");
  assert.equal(organization.address.addressCountry, "IE");

  assert.ok(ofType("WebSite").length, "WebSite is present");
  assert.ok(ofType("Person").length, "the author is present");
  const [application] = ofType("SoftwareApplication");
  assert.ok(application, "SoftwareApplication is present");
  assert.ok(application.offers && application.offers.price === "0");
  assert.ok(application.featureList.length >= 3);
});

test("the homepage advertises the Markdown alternate and llms.txt", async () => {
  const html = await read("index.html");
  assert.match(html, /<link rel="alternate" type="text\/markdown" href="\/index\.md"/);
  assert.match(html, /<link rel="describedby" href="\/llms\.txt"/);
});

test("the homepage paints from the static introduction, not from an overlay", async () => {
  const html = await read("index.html");
  assert.match(html, /<html lang="en" class="no-js">/);
  assert.match(await read("theme-init.js"), /classList\.remove\('no-js'\)/);
  // Nothing covers #app while the watchlist is read. An overlay used to hold
  // the largest paint until the data landed, which made a slow reply look like
  // a slow site; the shell is the first screen now.
  assert.doesNotMatch(html, /id="loading"/);
  assert.match(await read("doc-page.css"), /#app\s*\{\s*min-height/);
});

test("every written page has one H1 and at least 500 characters of content", async () => {
  for (const name of ["about.html", "contact.html", "privacy.html", "terms.html", "status.html", "404.html"]) {
    const html = await read(name);
    const headings = headingsOf(html);
    assert.equal(headings.filter(h => h.level === 1).length, 1, `${name}: one H1`);
    assert.equal(headings[0].level, 1, `${name}: the H1 comes first`);
    for (let index = 1; index < headings.length; index += 1) {
      assert.ok(
        headings[index].level <= headings[index - 1].level + 1,
        `${name}: heading ${headings[index].level} follows ${headings[index - 1].level}`,
      );
    }
    const content = visibleText(html);
    assert.ok(content.length >= 500, `${name}: ${content.length} characters of content`);
  }
});

test("the 404 page gives a reader a way back", async () => {
  const html = await read("404.html");
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /Page not found/);
  assert.match(html, /href="\/"/);
  assert.match(html, /href="\/llms\.txt"/);
  assert.match(html, /href="\/sitemap\.xml"/);
});

// ── llms.txt, SITEMAP, ROBOTS ─────────────────────────────────────────────

test("llms.txt follows the format and tells an agent when to use the site", async () => {
  const text = (await read("llms.txt")).replace(/\r\n/g, "\n");
  assert.match(text, /^# Content Tracker\n/);
  assert.match(text, /\n> .+\n/, "a blockquote summary follows the H1");
  assert.match(text, /^## When to use this$/m, "the when-to-use section is an H2");
  assert.match(text, /Do not use Content Tracker/, "it says where the site is the wrong tool");
  for (const path of ["/about", "/contact", "/privacy", "/index.md"]) {
    assert.ok(text.includes(SITE_URL + path), `it links ${path}`);
  }
  assert.ok(text.includes(SITE_URL + "/data/watchlist.json"), "it names the watchlist endpoint");
  assert.ok(text.includes(SITE_URL + "/data/calendar.json"), "it names the calendar endpoint");
  assert.ok(text.length > 1000);
});

test("robots.txt points at the sitemap", async () => {
  const text = await read("robots.txt");
  assert.match(text, /^User-agent: \*$/m);
  assert.match(text, /^Allow: \/$/m);
  assert.ok(text.includes(`Sitemap: ${SITE_URL}/sitemap.xml`));
});
