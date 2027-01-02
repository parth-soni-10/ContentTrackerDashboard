// Regression pins for the type/spacing dedup pass: component hooks resolve to
// the shared base tokens, the written-page base rules have one shared selector,
// and the repeated declarations stay removed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = name => readFile(new URL(name, root), "utf8");

test("component type and spacing hooks use the shared base tokens", async () => {
  const styles = await read("styles.css");
  const glide = await read("glide-select.css");
  const jelly = await read("jelly-radio.css");
  const rubber = await read("rubber-segment.css");
  const stepper = await read("stepper.css");

  assert.match(styles, /--type-23:\s*23px;/, "23px has one shared type token");
  assert.match(glide, /--gs-chip:\s*var\(--space-4\);/);
  assert.match(glide, /--gs-row:\s*var\(--space-30px\);/);
  assert.match(glide, /--gs-font:\s*var\(--type-caption\);/);
  assert.match(jelly, /--jr-gap:\s*var\(--space-1\);/);
  assert.match(jelly, /--jr-h:\s*var\(--space-36px\);/);
  assert.match(jelly, /--jr-font:\s*var\(--type-caption\);/);
  assert.match(jelly, /--jr-px:\s*var\(--space-2\);/);
  assert.match(rubber, /--rs-inset:\s*var\(--space-3px\);/);
  assert.match(rubber, /--rs-h:\s*var\(--space-36px\);/);
  assert.match(rubber, /--rs-font:\s*var\(--type-caption\);/);
  assert.match(rubber, /--rs-pad:\s*var\(--space-14px\);/);
  assert.match(rubber, /--rs-min:\s*var\(--control-h\);/);
  assert.match(stepper, /--stp-btn:\s*var\(--space-4\);/);
  assert.match(stepper, /--stp-btn:\s*var\(--space-40px\);/);
  assert.match(stepper, /--stp-font:\s*var\(--type-18\);/);
  assert.match(stepper, /--stp-font:\s*var\(--type-14\);/);
  assert.match(stepper, /--stp-font:\s*var\(--type-23\);/);

  for (const [name, css] of [["glide-select.css", glide], ["jelly-radio.css", jelly], ["rubber-segment.css", rubber], ["stepper.css", stepper]]) {
    assert.doesNotMatch(css, /font-size:\s*\d+(?:\.\d+)?px;/, `${name} has no raw font-size declarations`);
  }
});

test("written-page base rules share one selector per duplicate", async () => {
  const doc = await read("doc-page.css");
  const styles = await read("styles.css");

  assert.match(doc, /\.static-doc h2, \.doc-card h2 \{/);
  assert.match(doc, /\.static-doc h2 \{ margin: var\(--space-28px\) 0 var\(--space-10px\); \}/);
  assert.match(doc, /\.static-doc h2::before, \.doc-card h2::before \{/);
  assert.match(doc, /\.static-doc h3, \.doc-card h3 \{/);
  assert.match(doc, /\.static-doc p, \.static-doc li, \.doc-card p, \.doc-card li \{/);
  assert.match(doc, /\.static-doc p \+ p, \.doc-card p \+ p \{/);
  assert.match(doc, /\.static-doc ul, \.doc-card ul \{/);
  assert.match(doc, /\.static-doc ul \{ gap: var\(--space-6px\);/);
  assert.match(doc, /\.static-doc a, \.doc-card a \{/);
  assert.match(doc, /\.static-doc code, \.doc-card code \{/);
  assert.match(doc, /\.doc-card code \{ word-break: break-word; \}/);
  assert.equal((doc.match(/^\.doc-card h2 \{/m) || []).length, 0, "the old separate .doc-card h2 rule is gone");

  const hide = /\.doc-card h2::before, \.static-doc h2::before \{ display: none !important; \}/g;
  assert.equal(((styles + "\n" + doc).match(hide) || []).length, 1, "the hidden marker rule exists once");

  const tablePadding = doc.match(/\.press-table th, \.press-table td \{[^}]*padding: var\(--space-1\) var\(--space-10px\)/g) || [];
  assert.equal(tablePadding.length, 1, "the press table padding is declared once");
  assert.equal((doc.match(/\.press-table td:last-child, \.press-table th:last-child \{ text-align: right; \}/g) || []).length, 1);
});

test("repeated declarations in styles.css are removed", async () => {
  const css = await read("styles.css");
  assert.equal((css.match(/\.admin-edit-actions\s*\{/g) || []).length, 1);
  assert.equal((css.match(/\.rw-card \{[^}]*padding: 0;/g) || []).length, 1);
  assert.equal((css.match(/\.sf-field \{ margin-bottom: var\(--space-3\) !important; \}/g) || []).length, 1);
  assert.equal((css.match(/\.kpi-sub\s*\{[^}]*margin: 0 !important/g) || []).length, 1);
  assert.equal((css.match(/\.rs-sub\s*\{[^}]*margin: 0 !important/g) || []).length, 1);
  assert.equal((css.match(/\.goal-count\s*\{[^}]*font-family/g) || []).length, 1);
});
