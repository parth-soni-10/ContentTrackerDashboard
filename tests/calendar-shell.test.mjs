// The calendar shell's performance and touch contracts.
//
// These are source assertions rather than DOM tests because app.js is the
// browser bundle: the failures they pin were measured on the live page, and
// each one is a property of the markup/CSS the shell emits, not of a pure
// function. Keep them close to the comment that explains the measurement.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

test("the calendar shell paints its month bar before the data lands", () => {
  // The bar used to be inserted by updateCalendar() after the fetch. On a phone
  // that moved #cal-main down 150px and scored 0.387 CLS, so the shell renders
  // the same markup (with the summary suppressed) from the first frame.
  assert.ok(
    app.includes("'<div id=\"cal-months\">' + calScopeBarHTML() +"),
    "calShellHTML pre-renders the scope bar",
  );
  assert.match(app, /calMonthBarHTML\(\{\}, true\)/, "the year scope pre-renders its month strip");
  assert.match(app, /calYearSummaryHTML\(\{\}, true\)/, "the next-year scope pre-renders its summary bar");
  assert.match(app, /function calMonthBarHTML\(days, shell\)/, "the month bar knows it is a shell");
  assert.match(app, /function calYearSummaryHTML\(days, shell\)/, "the year summary knows it is a shell");
  assert.equal(
    (app.match(/!shell && calState\.status === 'ready'/g) || []).length,
    2,
    "a shell never paints counts it does not have yet",
  );
});

test("the phone summary reserves the height its counts will take", () => {
  // Two lines at 12px/1.55 measured 39.6px; the empty placeholder holds 40px so
  // the calendar below does not move when the counts replace it.
  assert.match(css, /#cal-summary:empty \{ min-height: 40px; \}/);
});

test("a month tab's accessible name contains the word it shows", () => {
  // WCAG 2.5.3 / axe label-content-name-mismatch: visible "Dec" must be a word
  // in the accessible name, so "December 2026" is not enough - "Dec 2026" is.
  assert.match(app, /aria-label="' \+ escapeHTML\(month\.short \+ ' ' \+ month\.year\)/);
  assert.ok(app.includes("escapeHTML(month.short) + '</button>'"), "the visible label stays the abbreviation");
});

test("phone title links are a 24px tap target", () => {
  // Lighthouse measured 16.3px-tall links in the agenda and failed WCAG 2.5.8.
  // The poster already makes the row 44px tall, so the min box adds no layout.
  assert.match(
    css,
    /\.cal-item-title \{ font-size: 13px; -webkit-line-clamp: 3; min-height: 24px; min-width: 24px; \}/,
  );
});
