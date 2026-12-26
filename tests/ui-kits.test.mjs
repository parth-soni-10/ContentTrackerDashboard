/* The three components rebuilt from uispace in the site's own stack.
 *
 * DataPager (uispace Pagination) and Meter (uispace Meter) are plain UMD
 * objects, so their rules run here without a browser. Tooltip is event-driven
 * UI, so its behaviour is pinned at the source and in the browser pass in
 * layout-overflow.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import DataPager from "../pager.js";
import Meter from "../meter.js";

const read = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");

test("the page window keeps first, last and the current page, with no single-page gap", () => {
  assert.deepEqual(DataPager.pageWindow(1, 1), [1]);
  assert.deepEqual(DataPager.pageWindow(3, 5), [1, 2, 3, 4, 5], "a short list shows every page");
  assert.deepEqual(DataPager.pageWindow(1, 17), [1, 2, 3, 4, 5, "gap", 17]);
  assert.deepEqual(DataPager.pageWindow(5, 17), [1, "gap", 4, 5, 6, "gap", 17]);
  assert.deepEqual(DataPager.pageWindow(10, 17), [1, "gap", 9, 10, 11, "gap", 17]);
  assert.deepEqual(DataPager.pageWindow(17, 17), [1, "gap", 13, 14, 15, 16, 17]);
  assert.deepEqual(DataPager.pageWindow(99, 17), [1, "gap", 13, 14, 15, 16, 17], "out-of-range input clamps to the last page");
  for (const page of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]) {
    const items = DataPager.pageWindow(page, 17);
    assert.ok(items.includes(page), `page ${page} is in its own window`);
    assert.equal(items[0], 1, "the first page stays reachable");
    assert.equal(items[items.length - 1], 17, "the last page stays reachable");
    assert.ok(items.filter(item => item === "gap").length <= 2, "at most two ellipses");
    let prev = 0;
    let afterGap = false;
    for (const item of items) {
      if (item === "gap") { afterGap = true; continue; }
      assert.ok(item > prev, "numbers only increase");
      if (!afterGap) assert.equal(item - prev, 1, "consecutive pages stay contiguous outside an ellipse");
      else assert.ok(item - prev >= 3, "an ellipse hides at least one page, never zero or one");
      prev = item;
      afterGap = false;
    }
  }
});

test("the pager renders a labelled nav with the current page marked", () => {
  const html = DataPager.render({ page: 5, totalPages: 17 });
  assert.match(html, /<nav class="pager" aria-label="Pagination">/);
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1, "one current page");
  assert.match(html, /data-page-step="5" aria-label="Page 5" aria-current="page">5<\/button>/);
  assert.match(html, /data-page-step="prev" aria-label="Previous page">/);
  assert.match(html, /data-page-step="next" aria-label="Next page">/);
  assert.doesNotMatch(html, /disabled/, "mid-list both steps are enabled");

  const first = DataPager.render({ page: 1, totalPages: 17 });
  assert.match(first, /data-page-step="prev" aria-label="Previous page" disabled>/);
  assert.doesNotMatch(first, /data-page-step="next"[^>]*disabled/);
  const last = DataPager.render({ page: 17, totalPages: 17 });
  assert.match(last, /data-page-step="next" aria-label="Next page" disabled>/);
  assert.doesNotMatch(last, /data-page-step="prev"[^>]*disabled/);

  assert.equal(DataPager.render({ page: 1, totalPages: 1 }), "", "one page needs no pager");
  assert.equal((html.match(/aria-hidden="true">…/g) || []).length, 2, "ellipses are hidden from screen readers");
});

test("the meter reads a value in a range and clamps what it announces", () => {
  assert.equal(Meter.percent(400, 402), (400 / 402) * 100);
  assert.equal(Meter.percent(0, 0), 0, "an empty range is zero, not NaN");
  assert.equal(Meter.percent(900, 800), 100, "a value past the top fills the track");
  assert.equal(Meter.clamp(-5, 0, 10), 0);

  const attrs = new Map();
  const classes = new Set();
  const fill = { style: { props: {}, setProperty(k, v) { this.props[k] = v; } } };
  const host = {
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    classList: { toggle(name, on) { if (on) classes.add(name); else classes.delete(name); } },
    querySelector(sel) { return sel === ".meter-fill" ? fill : null; },
  };
  Meter.attach(host, { label: "Rating coverage", value: 400, max: 402, text: "Ratings 400 of 402 stored", state: "idle" });
  assert.equal(attrs.get("role"), "meter");
  assert.equal(attrs.get("aria-label"), "Rating coverage");
  assert.equal(attrs.get("aria-valuemin"), "0");
  assert.equal(attrs.get("aria-valuemax"), "402");
  assert.equal(attrs.get("aria-valuenow"), "400");
  assert.equal(attrs.get("aria-valuetext"), "Ratings 400 of 402 stored");
  assert.equal(fill.style.props["--w"], ((400 / 402) * 100).toFixed(2) + "%");
  assert.equal(classes.has("is-running"), false);

  Meter.attach(host, { value: 5, max: 10, text: "5 of 10", state: "running" });
  assert.equal(attrs.get("aria-valuenow"), "5");
  assert.equal(attrs.get("data-meter-state"), "running", "the live state is on the node");
  assert.equal(classes.has("is-running"), true);
  assert.equal(attrs.get("data-meter-value"), "5", "a later autoInit reads the live value");

  Meter.attach(host, { value: 900, max: 800 });
  assert.equal(attrs.get("aria-valuenow"), "800", "aria-valuenow stays inside the range");
  assert.equal(fill.style.props["--w"], "100.00%");
});

test("the views use the three components and keep their fallbacks", () => {
  const data = read("views/data.js");
  const app = read("app.js");
  const readme = read("views/readme.js");
  const tooltip = read("tooltip.js");
  const html = read("index.html");

  // Pagination: numbered pages come from DataPager, and the shell steps to them.
  assert.match(data, /window\.DataPager\.render\(\{ page: pageNum, totalPages: totalPages \}\)/);
  assert.match(data, /class="pag-btn"[^>]*data-page-step="prev"/, "the fallback keeps Prev / Next");
  assert.match(app, /else if \(\/\^\\d\+\$\/\.test\(step\)\) \{\s*dataPageNum = Number\(step\);/);

  // Tooltip: sortable headers and toolbar hints use data-tip, not title.
  assert.match(data, /data-tip[\s\S]*Sort by/);
  assert.doesNotMatch(data, /title="Sort by/, "the slow native title is gone from the sortable headers");
  assert.match(tooltip, /setAttribute\('role', 'tooltip'\)/);
  assert.match(tooltip, /setAttribute\('aria-describedby', TIP_ID\)/);
  assert.match(tooltip, /event\.key === 'Escape'/);
  assert.match(tooltip, /addEventListener\('focusin'/, "focus opens the hint");
  assert.match(tooltip, /if \(pointerDown\) return;/, "a pointer press does not open it over the control");
  assert.match(tooltip, /removeAttribute\('aria-describedby'\)/);
  assert.match(tooltip, /SHOW_DELAY = 140/, "the first hint still waits a moment");
  assert.match(tooltip, /shownOnce = true/);
  assert.match(tooltip, /if \(shownOnce\) \{ showTimer = 0; show\(el\); return; \}/, "later hints in the same session show at once");

  // Meter: the home goal bar and the Data rating coverage are real values.
  assert.match(readme, /class="goal-track meter"[^>]*data-meter/);
  assert.match(readme, /data-meter-value="\$\{Math\.round\(cyrST \/ 60\)\}"/);
  assert.match(app, /window\.Meter\.attach\(meter, \{/);
  assert.match(app, /state: ratingScan\.running \? 'running'/);
  assert.match(app, /window\.Meter\.autoInit\(document\.getElementById\('app'\)\)/);

  for (const css of ["pager.css", "tooltip.css", "meter.css"]) {
    assert.ok(html.includes(`href="${css}"`), `${css} is linked by the shell`);
  }
});
