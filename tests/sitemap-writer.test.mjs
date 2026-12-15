// Item 318: one writer for <lastmod>.
//
// The build tool (tools/build-meta.mjs) stamps the written pages from git. The
// router (functions/_sitemap.js) stamps a data view from the data. Neither may
// touch the other's element: two writers on one element is how a build stamp
// could strip or contradict the date the data itself gives.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ViewRoutes from "../view-routes.js";
import { renderSitemap as renderWithBuild } from "../tools/build-meta.mjs";
import { renderSitemap as renderAtRequest } from "../functions/_sitemap.js";
import { writeLastmod } from "../functions/_sitemap-stamp.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sitemap = await readFile(join(root, "sitemap.xml"), "utf8");
const SITE = "https://contenttrackerdashboard.pages.dev";

const dayOf = (xml, path) => {
  const block = new RegExp(`<loc>${SITE}${path.replace(/[/.]/g, "\\$&")}</loc>[^<]*<lastmod>([^<]+)</lastmod>`).exec(xml);
  return block ? block[1] : null;
};

/** The stamps the committed file already carries, so no git history is needed. */
const metaFromFile = xml => {
  const pages = {};
  for (const block of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = (block[1].match(/<loc>([^<]+)<\/loc>/) || [])[1];
    const day = (block[1].match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1];
    if (!loc || !day) continue;
    pages[new URL(loc).pathname.replace(/\/$/, "") || "/"] = `${day}T00:00:00.000Z`;
  }
  return { builtAt: "", pages };
};

test("the build tool leaves sitemap.xml exactly as it is", () => {
  const meta = metaFromFile(sitemap);
  const written = renderWithBuild(sitemap, meta);
  const blocks = xml => new Map([...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)]
    .map(match => [((match[1].match(/<loc>([^<]+)<\/loc>/) || [])[1] || ""), match[0]]));
  const before = blocks(sitemap);
  const after = blocks(written);
  assert.equal(before.size, after.size, "no URL is added or dropped");
  const runtimeStamped = new Set(ViewRoutes.runtimeStampedPaths());
  for (const [loc, block] of before) {
    const path = new URL(loc).pathname.replace(/\/$/, "") || "/";
    if (runtimeStamped.has(path)) assert.equal(after.get(loc), block, `${path} is untouched`);
  }
  assert.equal(written, sitemap, "with the file's own stamps, the writer changes nothing");
});

test("the build tool does not write a data view's stamp", () => {
  const meta = metaFromFile(sitemap);
  const stale = sitemap.replace(
    `<loc>${SITE}/perhour</loc><lastmod>${dayOf(sitemap, "/perhour")}</lastmod>`,
    `<loc>${SITE}/perhour</loc><lastmod>2001-01-01</lastmod>`,
  );
  assert.notEqual(stale, sitemap, "the fixture really changed a data view");
  assert.equal(dayOf(renderWithBuild(stale, meta), "/perhour"), "2001-01-01", "the build tool leaves the data view alone");
  for (const path of ViewRoutes.runtimeStampedPaths()) assert.ok(sitemap.includes(`<loc>${SITE}${path}</loc>`), `${path} is a sitemap page`);
});

test("both sitemap writers read the one runtime-stamped list and see an added entry", async () => {
  const build = await readFile(join(root, "tools/build-meta.mjs"), "utf8");
  const router = await readFile(join(root, "functions/_sitemap.js"), "utf8");
  assert.match(build, /ViewRoutes\.runtimeStampedPaths\(\)/, "the build tool reads the shared list");
  assert.match(router, /ViewRoutes\.runtimeStampedPaths\(\)/, "the router reads the shared list");
  assert.doesNotMatch(build, /RUNTIME_STAMPED/, "the build tool keeps no second list");
  assert.doesNotMatch(router, /DATA_VIEWS/, "the router keeps no second list");
  assert.ok(ViewRoutes.runtimeStampedPaths().includes("/status"), "the written status page is in the shared list");

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `  <url><loc>${SITE}/probe</loc><lastmod>2001-01-01</lastmod></url>`,
    "</urlset>",
  ].join("\n");
  const meta = { builtAt: "", pages: { "/probe": "2026-02-03T00:00:00.000Z" } };
  const stamps = { entries: "2026-12-02T09:15:00.000Z", suggestions: "", calendar: "" };
  const now = new Date("2026-12-15T12:00:00Z");
  assert.equal(dayOf(renderWithBuild(xml, meta), "/probe"), "2026-02-03", "before the entry, the build tool stamps the path");
  assert.equal(dayOf(renderAtRequest(xml, stamps, now, {}), "/probe"), "2001-01-01", "before the entry, the router leaves the path alone");

  const probe = {
    page: "probe", path: "/probe", kits: ["glide-select"], markdown: "/probe.md",
    snapshot: true, dataStamped: true, sources: null,
  };
  ViewRoutes.VIEWS.push(probe);
  try {
    assert.ok(ViewRoutes.runtimeStampedPaths().includes("/probe"), "adding a data-stamped view adds its path to the shared list");
    assert.equal(dayOf(renderWithBuild(xml, meta), "/probe"), "2001-01-01", "the build tool now leaves the added path alone");
    assert.equal(dayOf(renderAtRequest(xml, stamps, now, {}), "/probe"), null, "the router now owns the added path's date");
  } finally {
    ViewRoutes.VIEWS.pop();
  }
});

test("a written page is still stamped by the build tool", () => {
  const about = dayOf(sitemap, "/about");
  const meta = { builtAt: "", pages: { "/about": "2001-01-01T00:00:00.000Z" } };
  const stale = sitemap.replace(`<loc>${SITE}/about</loc><lastmod>${about}</lastmod>`, `<loc>${SITE}/about</loc><lastmod>2001-01-01</lastmod>`);
  assert.equal(dayOf(renderWithBuild(stale, meta), "/about"), "2001-01-01", "the written page takes the writer's stamp");
  assert.notEqual(about, "2001-01-01", "the fixture started from the file's own date");
});

test("the router is the writer of a data view's stamp, and only that", () => {
  const stamps = {
    entries: "2026-12-02T09:15:00.000Z",
    suggestions: "2026-11-30T12:00:00.000Z",
    calendar: "2026-12-01T08:00:00.000Z",
  };
  const served = renderAtRequest(sitemap, stamps, new Date("2026-12-01T12:00:00Z"), null);
  assert.equal(dayOf(served, "/perhour"), "2026-12-02", "the data's date is written");
  assert.equal(dayOf(served, "/current"), "2026-12-02");
  assert.equal(dayOf(served, "/calendar"), "2026-12-01");
  assert.equal(dayOf(served, "/about"), dayOf(sitemap, "/about"), "a written page keeps its build stamp");
});

test("month archives keep their month date through the one writer", () => {
  const stamps = { entries: "2026-12-02T09:15:00.000Z", suggestions: "", calendar: "" };
  const served = renderAtRequest(sitemap, stamps, new Date("2026-12-15T12:00:00Z"), null);
  assert.equal(dayOf(served, "/calendar/2026-11"), "2026-11-01", "a normal month carries its month date");
  assert.ok(
    served.includes(`<url><loc>${SITE}/calendar/2026-11</loc><lastmod>2026-11-01</lastmod></url>`),
    "the archive entry keeps the existing one-line format",
  );
  assert.equal(dayOf(served, "/calendar/2027-01"), null, "a future month carries no lastmod");
});

test("no data timestamp means no element, not a guessed day", () => {
  const served = renderAtRequest(sitemap, { entries: "", suggestions: "", calendar: "" }, new Date("2026-12-06T12:00:00Z"), {});
  assert.equal(dayOf(served, "/perhour"), null, "the element is dropped when the date is unknown");
  assert.equal(dayOf(served, "/about"), dayOf(sitemap, "/about"));
});

test("both callers write through the one <lastmod> writer", async () => {
  const build = await readFile(join(root, "tools/build-meta.mjs"), "utf8");
  const router = await readFile(join(root, "functions/_sitemap.js"), "utf8");
  assert.match(build, /writeLastmod\(xml,/, "the build tool writes through the shared writer");
  assert.match(router, /writeLastmod\(xml,/, "the router writes through the shared writer");
  assert.match(router, /writeLastmod\(combined, pathname => archiveDays\.get\(pathname\) \|\| "keep"\)/, "archive days are written through the shared writer");
  assert.doesNotMatch(build, /replace\([^\n]*<lastmod>/, "the build tool keeps no element regex of its own");
  const routerCode = router.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.ok(!routerCode.includes("<lastmod>"), "the router contains no lastmod template of its own");
  assert.match(build, /from "\.\.\/functions\/_sitemap-stamp\.js"/, "the build tool imports the shared writer");
  assert.match(router, /from "\.\/_sitemap-stamp\.js"/, "the router imports the shared writer");
});

test("the shared writer keeps, writes and drops one element", () => {
  const xml = [
    "<urlset>",
    '  <url><loc>https://example.test/a</loc><lastmod>2026-01-01</lastmod></url>',
    '  <url><loc>https://example.test/b</loc>',
    "    <lastmod>2026-01-02</lastmod></url>",
    '  <url><loc>https://example.test/c</loc></url>',
    "</urlset>",
  ].join("\n");
  const written = writeLastmod(xml, path => (path === "/a" ? "keep" : path === "/b" ? "2026-02-03" : ""));
  assert.ok(written.includes('<loc>https://example.test/a</loc><lastmod>2026-01-01</lastmod>'), "keep leaves the element");
  assert.ok(written.includes('<lastmod>2026-02-03</lastmod>'), "a day replaces the element");
  assert.ok(written.includes('<loc>https://example.test/c</loc></url>'), "an unknown day drops the element");
  assert.ok(!written.includes("2026-01-02"), "the old day is gone");
  const added = writeLastmod('<urlset>\n  <url><loc>https://example.test/d</loc></url>\n</urlset>\n', path => (path === "/d" ? "2026-03-04" : "keep"));
  assert.ok(added.includes('<url><loc>https://example.test/d</loc><lastmod>2026-03-04</lastmod></url>'), "a new element stays on the URL line");
});
