// Item 319: one view list.
//
// view-routes.js holds every view, with the facts its consumers derive from it:
// the shell's widgets, the Functions' address tables, the snapshot list, the
// sitemap's data views and the build tool's page sources. These tests fail if a
// consumer grows its own list again, or if a static file drifts from the list.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ViewRoutes from "../view-routes.js";
import { HTML_ASSETS, MARKDOWN_ALIASES, MARKDOWN_PAGES, SITE_URL, VIEW_META } from "../functions/_documents.js";
import { SNAPSHOT_VIEWS } from "../functions/_snapshot.js";
import { PAGE_SOURCES } from "../tools/build-meta.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = name => readFile(join(root, name), "utf8");
const documents = await read("functions/_documents.js");

test("every view record carries the facts its consumers need", () => {
  for (const view of ViewRoutes.VIEWS) {
    assert.equal(ViewRoutes.pagePath(view.page), view.path, `${view.page} path`);
    assert.ok(Array.isArray(view.kits) && view.kits.length, `${view.page} kits`);
    assert.match(view.markdown, /^\/(index|[a-z]+)\.md$/, `${view.page} markdown`);
    assert.equal(typeof view.snapshot, "boolean", `${view.page} snapshot`);
    assert.equal(typeof view.dataStamped, "boolean", `${view.page} dataStamped`);
    assert.ok(view.sources === null || view.sources.length > 0, `${view.page} sources`);
  }
  assert.equal(ViewRoutes.VIEWS.length, ViewRoutes.PAGES.length);
  assert.deepEqual(ViewRoutes.kitsByPage().data, ViewRoutes.VIEWS.find(view => view.page === "data").kits);
});

test("the Functions' address tables are the list's, not a second copy", () => {
  for (const view of ViewRoutes.VIEWS) {
    assert.equal(HTML_ASSETS[view.path], "/index.html", `${view.path} is the shell`);
    assert.equal(MARKDOWN_ALIASES[view.markdown], view.path, `${view.markdown} is its twin`);
    assert.ok(MARKDOWN_PAGES[view.path], `${view.path} has its Markdown document`);
  }
  assert.equal(HTML_ASSETS["/about"], "/about.html", "the written pages stay literal");
  assert.match(documents, /ViewRoutes\.viewCanonicals\(\)/, "the canonical table is derived");
  assert.deepEqual(SNAPSHOT_VIEWS, ViewRoutes.snapshotViews(), "the snapshot list is derived");
  assert.deepEqual(
    Object.keys(VIEW_META).sort(),
    ViewRoutes.VIEWS.filter(view => view.page !== "readme").map(view => view.path).sort(),
    "every view has head metadata and nothing else does",
  );
});

test("the sitemap lists exactly the views the list says are pages", async () => {
  const xml = await read("sitemap.xml");
  const listed = new Set([...xml.matchAll(/<loc>https:\/\/contenttrackerdashboard\.pages\.dev(\/[^<]*)<\/loc>/g)].map(match => match[1].replace(/\/$/, "") || "/"));
  for (const path of Object.keys(ViewRoutes.pageSources())) {
    assert.ok(listed.has(path), `the sitemap lists ${path}`);
  }
  for (const path of Object.keys(PAGE_SOURCES)) {
    assert.ok(listed.has(path), `the build tool stamps ${path}, so the sitemap must list it`);
  }
  assert.equal(ViewRoutes.pageSources()["/admin"], undefined, "/admin is not a sitemap page");
  assert.deepEqual(PAGE_SOURCES["/perhour"], ["index.html", "app.js", "view-routes.js", "per-hour.js"]);
});

test("the prerendered homepage links every public view", async () => {
  const html = await read("index.html");
  for (const view of ViewRoutes.VIEWS) {
    if (view.path === "/" || view.path === "/admin") continue;
    assert.ok(html.includes(`href="${view.path}"`), `the static readme links ${view.path}`);
    assert.ok(html.includes(`data-page="${view.page}"`), `the nav tab names ${view.page}`);
  }
});

test("every view address the router answers is in the one list", async () => {
  assert.doesNotMatch(documents, /"\/perhour": "\/index\.html"/, "the shell table is derived, not written out");
  assert.doesNotMatch(documents, /"\/perhour": PERHOUR_MARKDOWN/, "the Markdown table is keyed from the list");
  const sitemap = await read("functions/_sitemap.js");
  assert.doesNotMatch(sitemap, /"\/perhour", "\/suggestions"/, "the sitemap's data views are derived");
  const snapshot = await read("functions/_snapshot.js");
  assert.match(snapshot, /export const SNAPSHOT_VIEWS = ViewRoutes\.snapshotViews\(\);/);
  assert.equal(SITE_URL, "https://contenttrackerdashboard.pages.dev");
});

test("the router's trailing-slash aliases and the state machine read the list too", async () => {
  const router = await read("functions/_router.js");
  assert.match(router, /ViewRoutes\.VIEWS/, "the router's view aliases come from the list");
  assert.doesNotMatch(
    router,
    /"\/(?:current|alltime|data|timeline|calendar|perhour|suggestions|submit|admin)\/"/,
    "no view alias is written out by hand",
  );
  const states = await read("app-states.js");
  assert.match(states, /routes\.PAGES/, "app-states.js reads the one view list");
  assert.doesNotMatch(states, /'readme', 'current'/, "app-states.js keeps no fallback copy of the view list");
});
