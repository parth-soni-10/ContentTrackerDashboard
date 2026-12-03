// The view address contract. app.js renders the page, app-machines.js names it
// and build-meta.mjs stamps it; all three read view-routes.js. These are the
// cases where a path, an alias or a legacy fragment must resolve to one view.
import test from "node:test";
import assert from "node:assert/strict";

import ViewRoutes from "../view-routes.js";

test("every view has one path and resolves back from it", () => {
  for (const page of ViewRoutes.PAGES) {
    const path = ViewRoutes.pagePath(page);
    assert.equal(ViewRoutes.pageFromPath(path), page, `${page} round-trips through ${path}`);
  }
  assert.equal(ViewRoutes.pagePath("readme"), "/");
  assert.equal(ViewRoutes.pagePath("data"), "/data");
});

test("path aliases resolve to the same view", () => {
  assert.equal(ViewRoutes.pageFromPath("/"), "readme");
  assert.equal(ViewRoutes.pageFromPath("/index.html"), "readme");
  assert.equal(ViewRoutes.pageFromPath("/current/"), "current");
  assert.equal(ViewRoutes.pageFromPath("/data///"), "data");
});

test("an unknown path or fragment does not invent a view", () => {
  assert.equal(ViewRoutes.pageFromPath("/nope"), null);
  assert.equal(ViewRoutes.pageFromPath(""), "readme");
  assert.equal(ViewRoutes.hashPage("#nope"), null);
  assert.equal(ViewRoutes.hashPage("#app"), null);
});

test("legacy view fragments still name their view", () => {
  for (const page of ViewRoutes.PAGES) {
    assert.equal(ViewRoutes.hashPage(`#${page}`), page, `#${page} is a legacy alias`);
  }
  assert.equal(ViewRoutes.hashPage("#data?year=2026"), "data");
});

test("a legacy root fragment wins over the root path, but not over a real view path", () => {
  assert.equal(ViewRoutes.pageFor("/", "#data"), "data");
  assert.equal(ViewRoutes.pageFor("/", "#app"), "readme");
  assert.equal(ViewRoutes.pageFor("/current", "#data"), "current");
  assert.equal(ViewRoutes.pageFor("/current", ""), "current");
});
