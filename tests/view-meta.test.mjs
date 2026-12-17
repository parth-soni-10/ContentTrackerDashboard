// Item 317: a view's title and description have one source.
//
// view-meta.js holds them; the server (functions/_documents.js) and the shell
// (app.js) both read it. This compares the head a visitor receives from the
// router against that one source, for every view, and fails if app.js grows a
// second copy again.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ViewMeta from "../view-meta.js";
import ViewRoutes from "../view-routes.js";
import { VIEW_META, SITE_URL } from "../functions/_documents.js";
import router from "../functions/_router.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = name => readFile(join(root, name), "utf8");

const env = {
  ASSETS: {
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const name = pathname === "/index.html" || pathname === "/" ? "index.html" : "404.html";
      const status = name === "index.html" ? 200 : 404;
      return new Response(await read(name), { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
    },
  },
};

const decode = text => text
  .replace(/&amp;/g, "&")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"')
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));

const headOf = html => ({
  title: decode((/<title>([\s\S]*?)<\/title>/.exec(html) || [])[1] || ""),
  description: decode((/<meta name="description" content="([^"]*)"/.exec(html) || [])[1] || ""),
});

test("the one source lists every view and the homepage, and nothing else", () => {
  const expected = new Set(["/", ...ViewRoutes.PAGES.map(page => ViewRoutes.pagePath(page))]);
  assert.deepEqual(Object.keys(ViewMeta.VIEW_META).sort(), [...expected].sort());
  for (const path of expected) {
    assert.equal(typeof ViewMeta.forPath(path).title, "string", `${path} has a title`);
    assert.equal(typeof ViewMeta.forPath(path).description, "string", `${path} has a description`);
  }
  assert.equal(ViewMeta.forPath("/nope").title, ViewMeta.VIEW_META["/"].title, "an unknown path is the homepage, not a crash");
});

test("the head the server sends is the one in view-meta.js, for every view", async () => {
  for (const page of ViewRoutes.PAGES) {
    const path = ViewRoutes.pagePath(page);
    const response = await router.fetch(new Request(SITE_URL + path, { headers: { Accept: "text/html" } }), env);
    assert.equal(response.status, 200, path);
    const head = headOf(await response.text());
    const source = ViewMeta.forPath(path);
    assert.equal(head.title, source.title, `${path} title`);
    assert.equal(head.description, source.description, `${path} description`);
    if (VIEW_META[path]) {
      assert.equal(VIEW_META[path].title, source.title, `${path} VIEW_META title`);
      assert.equal(VIEW_META[path].description, source.description, `${path} VIEW_META description`);
    }
  }
});

test("the server and the shell read that one file, and neither keeps a copy", async () => {
  const documents = await read("functions/_documents.js");
  assert.match(documents, /import ViewMeta from "\.\.\/view-meta\.js"/, "_documents.js imports the one source");
  assert.match(documents, /ViewMeta\.forPath\(path\)/, "_documents.js builds VIEW_META from it");

  const app = await read("app.js");
  assert.match(app, /const ViewMeta = window\.ViewMeta;/, "app.js reads the browser copy");
  assert.match(app, /ViewMeta\.forPath\(ViewRoutes\.pagePath\(page\)\)/, "app.js builds PAGE_META from it");
  // The values that used to be a second, drifted copy in app.js.
  for (const drifted of [
    "with year-over-year viewing trends",
    "with episodes per hour beside it and rows without a rating shown as unknown",
    "A random title from the watchlist, filterable by genre and type.",
    "The full watchlist as a searchable, sortable table with filters and CSV export.",
  ]) {
    assert.ok(!app.includes(drifted), `app.js no longer holds the copy: ${drifted}`);
  }

  const html = await read("index.html");
  assert.match(html, /<script src="view-meta\.js\?v=view-meta" defer><\/script>/, "the shell loads the file");
});

test("every public view description fits a search snippet", () => {
  for (const [path, meta] of Object.entries(ViewMeta.VIEW_META)) {
    if (path === "/admin") continue;
    assert.ok(
      meta.description.length >= 70 && meta.description.length <= 160,
      `${path} description is ${meta.description.length} characters`,
    );
  }
});

test("the static home head and the server copy stay in step with the one source", async () => {
  const html = await read("index.html");
  const head = headOf(html);
  const home = ViewMeta.forPath("/");
  assert.equal(head.title, home.title, "index.html title is the one source's home title");
  assert.equal(head.description, home.description, "index.html description is the one source's home description");
  const ogDescription = decode((/<meta property="og:description" content="([^"]*)"/.exec(html) || [])[1] || "");
  const twitterDescription = decode((/<meta name="twitter:description" content="([^"]*)"/.exec(html) || [])[1] || "");
  assert.equal(ogDescription, home.description, "index.html og:description is the one source's home description");
  assert.equal(twitterDescription, home.description, "index.html twitter:description is the one source's home description");

  const documents = await read("functions/_documents.js");
  const copy = /const VIEW_COPY = \{([\s\S]*?)\n\};/.exec(documents);
  assert.ok(copy, "the server keeps only the heading and detail copy");
  assert.doesNotMatch(copy[1], /\b(title|description):/, "the server copy holds no title or description");
});
