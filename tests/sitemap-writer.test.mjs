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

import { renderSitemap as renderWithBuild, RUNTIME_STAMPED } from "../tools/build-meta.mjs";
import { renderSitemap as renderAtRequest } from "../functions/_sitemap.js";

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
  for (const [loc, block] of before) {
    const path = new URL(loc).pathname.replace(/\/$/, "") || "/";
    if (RUNTIME_STAMPED.has(path)) assert.equal(after.get(loc), block, `${path} is untouched`);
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
  for (const path of RUNTIME_STAMPED) assert.ok(sitemap.includes(`<loc>${SITE}${path}</loc>`), `${path} is a sitemap page`);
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

test("no data timestamp means no element, not a guessed day", () => {
  const served = renderAtRequest(sitemap, { entries: "", suggestions: "", calendar: "" }, new Date("2026-12-06T12:00:00Z"), {});
  assert.equal(dayOf(served, "/perhour"), null, "the element is dropped when the date is unknown");
  assert.equal(dayOf(served, "/about"), dayOf(sitemap, "/about"));
});
