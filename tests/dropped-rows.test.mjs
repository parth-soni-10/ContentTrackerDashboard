/* A row that cannot be shown is counted, not swallowed.
 *
 * mapRows() drops a row with no title or no year: nothing labels it and no year
 * holds it. That rule is unchanged. What is new is that the page says so - one
 * line in the shell with the count, and a console line that names each dropped
 * row - so a short list cannot read as a complete one.
 *
 * The functions are read out of app.js and run here with a stub document, which
 * is the same source the browser runs. layout-overflow.test.mjs then checks the
 * real page in Chrome.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

const start = app.indexOf("function noteDroppedRows(");
const end = app.indexOf("\nfunction mapRows(");
assert.ok(start > 0 && end > start, "app.js still defines the dropped-row note before mapRows");

/** The two functions, with the console and the document the test hands in. */
const load = (console, document) =>
  new Function("console", "document", app.slice(start, end) + "\nreturn { noteDroppedRows };")
    (console, document);

const harness = () => {
  const el = { hidden: true, textContent: "" };
  const warnings = [];
  return {
    el,
    warnings,
    run: load(
      { warn: (...args) => warnings.push(args) },
      { getElementById: id => (id === "dropped-note" ? el : null) },
    ).noteDroppedRows,
  };
};

const row = (id, name, year) => ({ row: id, name, year, stored: { name, watchDate: "1-Jan-26" } });

test("a row with no title or no year is counted and named, and the others are kept", () => {
  const { el, warnings, run } = harness();
  const kept = run([row(1, "Alpha", 2026), row(2, "", 2026), row(3, "Charlie", 0)]);
  assert.deepEqual(kept.map(r => r.row), [1], "the readable row is still the row that is kept");
  assert.equal(el.hidden, false, "the line is shown");
  assert.equal(
    el.textContent,
    "2 rows are not shown: they have no title or no year. The browser console names them.",
    "the line gives the count and the reason",
  );
  assert.equal(warnings.length, 1, "the drop is logged once");
  assert.match(String(warnings[0][0]), /Watchlist rows not shown \(no title or no year\): 2/,
    "the log gives the count");
  assert.deepEqual(warnings[0][1].map(r => r.row), [2, 3], "the log names each dropped row");
});

test("one dropped row is said in the singular", () => {
  const { el, run } = harness();
  run([row(1, "Alpha", 2026), row(2, "Bravo", 0)]);
  assert.equal(el.textContent, "1 row is not shown: it has no title or no year. The browser console names it.");
});

test("a complete list says nothing at all", () => {
  const { el, warnings, run } = harness();
  const kept = run([row(1, "Alpha", 2026), row(2, "Bravo", 2025)]);
  assert.equal(kept.length, 2, "both rows are kept");
  assert.equal(el.hidden, true, "the line stays hidden");
  assert.equal(el.textContent, "", "the line is empty");
  assert.equal(warnings.length, 0, "nothing is logged");
});

test("the shell carries the one line and app.js writes to it", () => {
  assert.match(html, /<p class="page-note" id="dropped-note" role="status" hidden><\/p>/,
    "index.html has the line, hidden until it is needed");
  assert.match(app, /getElementById\('dropped-note'\)/, "app.js binds that line");
});
