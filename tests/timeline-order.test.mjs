// Timeline months and future dates.
//
// Months come from the parsed watch date and are sorted newest first, so a
// year boundary cannot reorder them. A future-dated row is kept, flagged
// outside the watched-month journal and left out of that journal's header.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import Shared from "../shared.js";

const TIMELINE = readFileSync(new URL("../views/timeline.js", import.meta.url), "utf8");
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function loadTimeline(rawData) {
  const app = { innerHTML: "" };
  const sandbox = {
    rawData,
    MONTHS,
    Shared,
    escapeHTML: value => String(value ?? "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic() { return "<svg></svg>"; },
    bindViewFilters() {},
    document: {
      getElementById(id) { return id === "app" ? app : null; },
      querySelectorAll() { return []; },
    },
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(TIMELINE, sandbox, { filename: "views/timeline.js" });
  return { sandbox, app };
}

const row = (name, watchDate, year, month) => ({
  name, watchDate, year, month, type: "Series", season: "1", genre: "Drama", screentime: 60,
});

test("timeline months are strictly newest first across a year boundary", () => {
  const { sandbox, app } = loadTimeline([
    row("January story", "2026-01-12", 2026, "January"),
    row("December story", "2025-12-20", 2025, "December"),
    row("November story", "2026-11-22", 2026, "November"),
    row("March story", "2025-03-04", 2025, "March"),
  ]);
  const model = sandbox.buildTimelineModel(sandbox.rawData, new Date(2026, 11, 19));
  assert.equal(
    Array.from(model.months, group => group.month + " " + group.year).join("|"),
    "November 2026|January 2026|December 2025|March 2025",
    "months sort by their parsed timestamp, not by text",
  );
  assert.equal(model.future.length, 0);

  sandbox.renderTimeline();
  const labels = [...app.innerHTML.matchAll(/data-tl-label="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(labels, ["November 2026", "January 2026", "December 2025", "March 2025"]);
  assert.ok(app.innerHTML.indexOf("November story") < app.innerHTML.indexOf("January story"));
  assert.ok(app.innerHTML.indexOf("January story") < app.innerHTML.indexOf("December story"));
});

test("timeline takes its month from the parsed watch date, not stale Month/Year fields", () => {
  const { sandbox } = loadTimeline([
    row("Misfiled date", "2026-11-22", 2027, "April"),
    row("Real April", "2027-04-28", 2026, "November"),
  ]);
  const model = sandbox.buildTimelineModel(sandbox.rawData, new Date(2026, 11, 19));
  assert.equal(Array.from(model.months, group => group.month + " " + group.year).join("|"), "November 2026");
  assert.equal(Array.from(model.future, entry => entry.month + " " + entry.year).join("|"), "April 2027");
});

test("future dates are flagged outside the watched journal and the header matches the list", () => {
  const { sandbox, app } = loadTimeline([
    row("Future show", "2027-04-28", 2027, "April"),
    row("Latest watched", "2026-11-22", 2026, "November"),
    row("Older watched", "2026-11-13", 2026, "November"),
  ]);
  const model = sandbox.buildTimelineModel(sandbox.rawData, new Date(2026, 11, 19));
  assert.equal(model.future.length, 1);
  assert.equal(model.future[0].row.name, "Future show");
  assert.equal(Array.from(model.months, group => group.month + " " + group.year).join("|"), "November 2026");

  sandbox.renderTimeline();
  const html = app.innerHTML;
  const futureAt = html.indexOf("tl-future");
  const headerAt = html.indexOf("data-tl-header");
  const firstMonthAt = html.indexOf('data-tl-label="November 2026"');
  assert.ok(futureAt >= 0, "the future-dated row is shown in a flagged block");
  assert.ok(html.includes("Future date"), "the block carries a visible Future date flag");
  assert.ok(html.includes("28 Apr 2027"), "the future date is printed with its year");
  assert.ok(futureAt < headerAt && headerAt < firstMonthAt, "future rows sit before the journal header");
  assert.equal(html.includes('data-tl-label="April 2027"'), false, "the future month is not a journal group");
  assert.ok(html.indexOf("Latest watched") < html.indexOf("Older watched"), "watched rows stay newest first");
});
