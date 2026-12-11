// The Per Hour figure: episodes ÷ runtime hours. The two cases that must never
// become a number are the ones the page has to name instead: no runtime and
// zero runtime. A missing episode count (every film) is the same kind of
// absence, and both sort last rather than reading as the smallest figure.
import test from "node:test";
import assert from "node:assert/strict";

import PerHour from "../per-hour.js";

test("episodes per hour divides the episode count by runtime hours", () => {
  assert.equal(PerHour.episodesPerHour(10, 300), 2);
  assert.ok(Math.abs(PerHour.episodesPerHour(9, 567) - 0.9523809523809523) < 1e-12);
  assert.equal(PerHour.episodesPerHour(1, 60), 1);
  assert.equal(PerHour.episodesPerHour("22", "482"), 22 / (482 / 60));
});

test("an item with no runtime has no figure", () => {
  for (const minutes of [undefined, null, "", "  ", "n/a", NaN]) {
    assert.equal(PerHour.episodesPerHour(8, minutes), null, `${String(minutes)} is no runtime`);
    assert.equal(PerHour.hours(minutes), null, `${String(minutes)} is no runtime`);
  }
});

test("an item with zero runtime has no figure and never Infinity", () => {
  assert.equal(PerHour.hours(0), null);
  assert.equal(PerHour.episodesPerHour(1, 0), null);
  assert.equal(PerHour.episodesPerHour(22, 0), null);
  assert.ok(!Number.isFinite(PerHour.episodesPerHour(1, 0)), "a zero runtime must not divide");
});

test("a negative or unusable runtime is treated as missing", () => {
  assert.equal(PerHour.episodesPerHour(8, -120), null);
  assert.equal(PerHour.episodesPerHour(8, "abc"), null);
  assert.equal(PerHour.episodesPerHour(8, Infinity), null);
});

test("an item with no episode count has no figure, because a film is not episodes", () => {
  assert.equal(PerHour.episodesPerHour(0, 120), null);
  assert.equal(PerHour.episodesPerHour(undefined, 120), null);
  assert.equal(PerHour.episodesPerHour(-3, 120), null);
});

test("hours converts minutes and rejects zero", () => {
  assert.equal(PerHour.hours(60), 1);
  assert.equal(PerHour.hours(90), 1.5);
  assert.equal(PerHour.hours(567), 9.45);
  assert.equal(PerHour.hours(0), null);
});

test("rank sorts both ways and keeps rows without a figure last", () => {
  const rows = [
    { name: "no runtime", episodes: 4, screentime: 0 },
    { name: "low", episodes: 2, screentime: 120 },
    { name: "film", episodes: 0, screentime: 120 },
    { name: "high", episodes: 9, screentime: 180 }
  ];
  assert.deepEqual(
    PerHour.rank(rows, "desc").map(row => row.name),
    ["high", "low", "no runtime", "film"],
    "descending: 3.00, 1.00, then the two that have no figure"
  );
  assert.deepEqual(
    PerHour.rank(rows, "asc").map(row => row.name),
    ["low", "high", "no runtime", "film"],
    "ascending: 1.00, 3.00, and the absent figures still last"
  );
  assert.deepEqual(rows.map(row => row.name), ["no runtime", "low", "film", "high"], "the input keeps its order");
});

test("the median ignores rows without a figure", () => {
  assert.equal(PerHour.median([2, 1, 3]), 2);
  assert.equal(PerHour.median([1, 2, 3, 4]), 2.5);
  assert.equal(PerHour.median([]), null);
  assert.equal(PerHour.median([null, undefined, NaN]), null);
});

test("the summary counts the ranked rows and the hours behind the list", () => {
  const summary = PerHour.summarize([
    { episodes: 10, screentime: 300 },   // 5 hours, 2.00
    { episodes: 6, screentime: 120 },    // 2 hours, 3.00
    { episodes: 0, screentime: 120 },    // a film: 2 hours, no figure
    { episodes: 2, screentime: 120 }     // 2 hours, 1.00
  ]);
  assert.equal(summary.total, 4);
  assert.equal(summary.ranked, 3);
  assert.equal(summary.hours, 11);
  assert.equal(summary.median, 2);
  assert.equal(summary.median, PerHour.median([2, 1, 3]));
});

test("the display keeps two decimals, so the row's own numbers reproduce the figure", () => {
  assert.equal(PerHour.format(2), "2.00");
  assert.equal(PerHour.format(0.9523809523809523), "0.95");
  assert.equal(PerHour.format(12.34), "12.34");
  assert.equal(PerHour.format(123.6), "123.60");
  assert.equal(PerHour.format(1234.5), "1,234.50");
  assert.equal(PerHour.format(null), "—");
  assert.equal(PerHour.format(undefined), "—");
  assert.equal(PerHour.format(NaN), "—");
  assert.equal(PerHour.formatHours(PerHour.hours(27)), "0.45 hrs");
  assert.equal(PerHour.formatHours(PerHour.hours(567)), "9.45 hrs");
  assert.equal(PerHour.formatHours(null), "—");
});

test("the 22-episode 27-minute row reproduces its 48.89 figure from the shown hours", () => {
  const perHour = PerHour.episodesPerHour(22, 27);
  assert.ok(Math.abs(perHour - 48.8888888889) < 1e-9);
  assert.equal(PerHour.format(perHour), "48.89");
  assert.equal(PerHour.formatHours(PerHour.hours(27)), "0.45 hrs");
  assert.equal(PerHour.format(22 / 0.45), "48.89");
});
