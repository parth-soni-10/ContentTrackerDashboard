// The Per Hour figures: episodes per hour and value per hour.
//
// The value score is the public 0-10 rating multiplied by the episode count;
// value per hour divides that score by runtime hours. The cases that must never
// become a number are named here: no runtime, zero runtime, no rating and a
// rating of 0. A 0 rating is the store's "unknown", not a title worth nothing.
// A 0 episode count is different: a film really has 0 episodes, and a row with
// no episodes counts as one unit, so a rated film scores its rating. Every
// absent input sorts last rather than reading as a figure.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import PerHour from "../per-hour.js";
import { renderView } from "../functions/_snapshot.js";

test("episodes per hour divides the episode count by runtime hours", () => {
  assert.equal(PerHour.episodesPerHour(10, 300), 2);
  assert.ok(Math.abs(PerHour.episodesPerHour(9, 567) - 0.9523809523809523) < 1e-12);
  assert.equal(PerHour.episodesPerHour(1, 60), 1);
  assert.equal(PerHour.episodesPerHour("22", "482"), 22 / (482 / 60));
});

test("a value score is the 0-10 rating times the episode count", () => {
  assert.equal(PerHour.valueScore(8.4, 10), 84);
  assert.equal(PerHour.valueScore(7, 3), 21);
  assert.equal(PerHour.valueScore("8.4", "22"), 184.8);
  assert.equal(PerHour.valueScore(10, 1), 10);
});

test("a long season of good episodes scores higher than one short good clip", () => {
  const season = PerHour.valueScore(8.4, 10);
  const clip = PerHour.valueScore(8.4, 1);
  assert.equal(season, 84);
  assert.equal(clip, 8.4);
  assert.ok(season > clip);
});

test("a rating is rounded once, so the shown rating reproduces the score", () => {
  assert.equal(PerHour.ratingOf(8.437), 8.4);
  assert.equal(PerHour.formatRating(8.437), "8.4");
  assert.equal(PerHour.valueScore(8.437, 10), 84);
  assert.equal(PerHour.formatScore(PerHour.valueScore(8.437, 10)), "84.0");
  assert.equal(PerHour.format(PerHour.valuePerHour(8.437, 10, 300)), "16.80");
});

test("a film counts as one episode, so a rated film scores its rating", () => {
  assert.equal(PerHour.valueScore(8.4, 0), 8.4);
  assert.equal(PerHour.valuePerHour(8.4, 0, 120), 4.2);
  assert.equal(PerHour.formatScore(PerHour.valueScore(8.4, 0)), "8.4");
  assert.equal(PerHour.format(PerHour.valuePerHour(8.4, 0, 120)), "4.20");
  const summary = PerHour.summarize([{ rating: 8.4, episodes: 0, screentime: 120 }]);
  assert.equal(summary.withValue, 1, "the film has a real value figure, not 0.00");
  assert.equal(summary.medianValue, 4.2);
  assert.equal(summary.withoutValue, 0);
});

test("value per hour divides the score by runtime hours", () => {
  assert.equal(PerHour.valuePerHour(8.4, 10, 300), 16.8);
  assert.equal(PerHour.valuePerHour(7, 3, 120), 10.5);
  assert.equal(PerHour.valuePerHour(8.4, 22, 27), 184.8 / 0.45);
});

test("a row with no rating has no value figure", () => {
  for (const rating of [undefined, null, "", "  ", "n/a", NaN, -1, 11, Infinity]) {
    assert.equal(PerHour.ratingOf(rating), null, `${String(rating)} is no rating`);
    assert.equal(PerHour.valueScore(rating, 10), null, `${String(rating)} cannot score`);
    assert.equal(PerHour.valuePerHour(rating, 10, 300), null, `${String(rating)} cannot rate`);
  }
});

test("a rating of 0 is unknown, not a value of zero", () => {
  assert.equal(PerHour.ratingOf(0), null);
  assert.equal(PerHour.valueScore(0, 10), null);
  assert.equal(PerHour.valuePerHour(0, 10, 300), null);
  const summary = PerHour.summarize([{ rating: 0, episodes: 10, screentime: 300 }]);
  assert.equal(summary.withValue, 0, "a 0 rating is not a value figure");
  assert.equal(summary.medianValue, null, "and never enters the median as a zero");
  assert.equal(summary.withoutValue, 1);
  assert.equal(summary.ranked, 1, "episodes per hour is still computable");
  assert.deepEqual(
    PerHour.rank([{ name: "unknown", rating: 0, episodes: 10, screentime: 300 },
      { name: "known", rating: 8.4, episodes: 10, screentime: 300 }], "desc").map(row => row.name),
    ["known", "unknown"],
    "a rating of 0 sorts with the other absent figures"
  );
});

test("an item with no runtime has no figure", () => {
  for (const minutes of [undefined, null, "", "  ", "n/a", NaN]) {
    assert.equal(PerHour.episodesPerHour(8, minutes), null, `${String(minutes)} is no runtime`);
    assert.equal(PerHour.hours(minutes), null, `${String(minutes)} is no runtime`);
    assert.equal(PerHour.valuePerHour(8.4, 10, minutes), null, `${String(minutes)} cannot rate`);
  }
});

test("an item with zero runtime has no figure and never Infinity", () => {
  assert.equal(PerHour.hours(0), null);
  assert.equal(PerHour.episodesPerHour(1, 0), null);
  assert.equal(PerHour.episodesPerHour(22, 0), null);
  assert.equal(PerHour.valuePerHour(8.4, 22, 0), null);
  assert.ok(!Number.isFinite(PerHour.episodesPerHour(1, 0)), "a zero runtime must not divide");
});

test("a negative or unusable runtime is treated as missing", () => {
  assert.equal(PerHour.episodesPerHour(8, -120), null);
  assert.equal(PerHour.episodesPerHour(8, "abc"), null);
  assert.equal(PerHour.episodesPerHour(8, Infinity), null);
  assert.equal(PerHour.valuePerHour(8.4, 8, -120), null);
});

test("an unknown episode count has no figure; zero episodes counts as one", () => {
  assert.equal(PerHour.episodesPerHour(0, 120), null);
  assert.equal(PerHour.episodesPerHour(undefined, 120), null);
  assert.equal(PerHour.episodesPerHour(-3, 120), null);
  assert.equal(PerHour.valueScore(8.4, undefined), null, "a missing count has no value score");
  assert.equal(PerHour.valueScore(8.4, -3), null, "a negative count is refused");
  assert.equal(PerHour.valueScore(8.4, 0), 8.4, "a film's 0 episodes is one unit of watch");
  assert.equal(PerHour.valuePerHour(8.4, 0, 120), 4.2);
});

test("hours converts minutes and rejects zero", () => {
  assert.equal(PerHour.hours(60), 1);
  assert.equal(PerHour.hours(90), 1.5);
  assert.equal(PerHour.hours(567), 9.45);
  assert.equal(PerHour.hours(0), null);
});

test("rank by episodes sorts both ways and keeps rows without a figure last", () => {
  const rows = [
    { name: "no runtime", episodes: 4, screentime: 0 },
    { name: "low", episodes: 2, screentime: 120 },
    { name: "film", episodes: 0, screentime: 120 },
    { name: "high", episodes: 9, screentime: 180 }
  ];
  assert.deepEqual(
    PerHour.rank(rows, "desc", "episodes").map(row => row.name),
    ["high", "low", "no runtime", "film"],
    "descending: 3.00, 1.00, then the two that have no figure"
  );
  assert.deepEqual(
    PerHour.rank(rows, "asc", "episodes").map(row => row.name),
    ["low", "high", "no runtime", "film"],
    "ascending: 1.00, 3.00, and the absent figures still last"
  );
  assert.deepEqual(rows.map(row => row.name), ["no runtime", "low", "film", "high"], "the input keeps its order");
});

test("rank by value puts the best value per hour first and absent values last", () => {
  const rows = [
    { name: "no rating", rating: 0, episodes: 10, screentime: 300 },
    { name: "low", rating: 6, episodes: 1, screentime: 120 },
    { name: "film", rating: 8.4, episodes: 0, screentime: 300 },
    { name: "high", rating: 8.4, episodes: 10, screentime: 300 },
    { name: "no runtime", rating: 8.4, episodes: 10, screentime: 0 }
  ];
  assert.deepEqual(
    PerHour.rank(rows, "desc").map(row => row.name),
    ["high", "low", "film", "no rating", "no runtime"],
    "the film scores its rating (1.68 an hour); the unknown rating and the missing runtime are not figures"
  );
  assert.deepEqual(
    PerHour.rank(rows, "asc").map(row => row.name),
    ["film", "low", "high", "no rating", "no runtime"],
    "the film's 1.68 an hour is the smallest figure; unknown values stay last"
  );
});

test("the median ignores rows without a figure", () => {
  assert.equal(PerHour.median([2, 1, 3]), 2);
  assert.equal(PerHour.median([1, 2, 3, 4]), 2.5);
  assert.equal(PerHour.median([]), null);
  assert.equal(PerHour.median([null, undefined, NaN]), null);
});

test("the summary counts the ranked rows, the valued rows and the hours", () => {
  const summary = PerHour.summarize([
    { rating: 8.4, episodes: 10, screentime: 300 }, // 5 hours, 84 score, 16.80 value/hr
    { rating: 6, episodes: 6, screentime: 120 },    // 2 hours, 36 score, 18.00 value/hr
    { rating: 0, episodes: 0, screentime: 120 },    // no rating, no episodes: no value
    { rating: 7.5, episodes: 2, screentime: 120 }   // 2 hours, 15 score, 7.50 value/hr
  ]);
  assert.equal(summary.total, 4);
  assert.equal(summary.ranked, 3);
  assert.equal(summary.hours, 11);
  assert.equal(summary.median, 2);
  assert.equal(summary.withValue, 3);
  assert.equal(summary.withoutValue, 1);
  assert.equal(summary.medianValue, 16.8);
});

test("the display keeps two decimals for rates and one for a score", () => {
  assert.equal(PerHour.format(2), "2.00");
  assert.equal(PerHour.format(0.9523809523809523), "0.95");
  assert.equal(PerHour.format(12.34), "12.34");
  assert.equal(PerHour.format(123.6), "123.60");
  assert.equal(PerHour.format(1234.5), "1,234.50");
  assert.equal(PerHour.format(null), "—");
  assert.equal(PerHour.format(undefined), "—");
  assert.equal(PerHour.format(NaN), "—");
  assert.equal(PerHour.formatScore(84), "84.0");
  assert.equal(PerHour.formatScore(184.8), "184.8");
  assert.equal(PerHour.formatScore(0), "0.0");
  assert.equal(PerHour.formatScore(null), "—");
  assert.equal(PerHour.formatRating(8.4), "8.4");
  assert.equal(PerHour.formatRating(8), "8.0");
  assert.equal(PerHour.formatRating(0), "—");
  assert.equal(PerHour.formatRating(null), "—");
  assert.equal(PerHour.formatHours(PerHour.hours(27)), "0.45 hrs");
  assert.equal(PerHour.formatHours(PerHour.hours(567)), "9.45 hrs");
  assert.equal(PerHour.formatHours(null), "—");
});

test("the 22-episode 27-minute row reproduces its figures from the shown data", () => {
  const perHour = PerHour.episodesPerHour(22, 27);
  assert.ok(Math.abs(perHour - 48.8888888889) < 1e-9);
  assert.equal(PerHour.format(perHour), "48.89");
  assert.equal(PerHour.formatHours(PerHour.hours(27)), "0.45 hrs");
  assert.equal(PerHour.format(22 / 0.45), "48.89");
  assert.equal(PerHour.valueScore(8.4, 22), 184.8);
  assert.equal(PerHour.formatScore(PerHour.valueScore(8.4, 22)), "184.8");
  assert.equal(PerHour.format(PerHour.valuePerHour(8.4, 22, 27)), "410.67");
});

test("the page, the server snapshot, the Markdown and llms.txt say what a film counts as", async () => {
  const [view, snapshot, docs, llms] = await Promise.all([
    readFile(new URL("../views/perhour.js", import.meta.url), "utf8"),
    readFile(new URL("../functions/_snapshot.js", import.meta.url), "utf8"),
    readFile(new URL("../functions/_documents.js", import.meta.url), "utf8"),
    readFile(new URL("../llms.txt", import.meta.url), "utf8"),
  ]);
  assert.match(view, /a film counts as 1/i, "the page's formula states the film rule");
  assert.match(view, /a film has no episodes, so it counts as one/i, "the page says it in words");
  assert.match(snapshot, /counts as one/i, "the server snapshot's own copy states the rule");
  assert.doesNotMatch(snapshot, /value score is 0/i, "the snapshot no longer says a rated film scores 0");
  assert.match(docs, /a film counts as one/i, "the Markdown description states the same rule");
  assert.match(docs, /a film counts as 1/i, "the Markdown formula states the same rule");
  assert.match(llms, /a film counting as one/i, "llms.txt's page list gives the rule");
  assert.match(llms, /a film counts as one/i, "llms.txt's figure notes give the rule");
  assert.doesNotMatch(llms, /value score is 0/i, "no copy still says a rated film scores 0");
});

/** The six cells of a title's row in the server snapshot's ranked table. */
const tableCellsOf = (html, title) => {
  const row = new RegExp(`<tr>(?:(?!</tr>)[\\s\\S])*?${title}(?:(?!</tr>)[\\s\\S])*?</tr>`).exec(html);
  assert.ok(row, `${title} is in the snapshot's ranked table`);
  const cells = [...row[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(match => match[1]);
  assert.equal(cells.length, 6, `${title} has the table's six columns`);
  return cells;
};

test("one film and one series get the same value per hour from the server and the browser", () => {
  // A rated film with 0 episodes and a rated 10-episode season. The server
  // snapshot and per-hour.js are the two sides that used to disagree on the
  // film, so both rows are read back from the rendered table and compared with
  // the rule the browser runs.
  const film = {
    Name: "Film One", Type: "Movie", "Details/Genre": "Drama", Platform: "Netflix",
    "Episode Count": 0, Screentime: 132, "Watch Date": "2-Mar-26", Rating: 6.9,
  };
  const series = {
    Name: "Series One", Type: "Series", "Details/Genre": "Drama", Platform: "Netflix",
    "Episode Count": 10, Screentime: 300, "Watch Date": "3-Mar-26", Rating: 8.4,
  };
  const rows = [film, series];
  const html = renderView("/perhour", { rows, now: new Date("2026-05-01T00:00:00.000Z") });

  for (const row of rows) {
    const browser = PerHour.format(PerHour.valuePerHour(row.Rating, row["Episode Count"], row.Screentime));
    const server = tableCellsOf(html, row.Name).at(-1);
    assert.equal(server, browser, `${row.Name} reads the same on both sides`);
  }
  assert.equal(tableCellsOf(html, "Film One").at(-1), "3.14", "the film keeps its rating: 6.9 on 2.2 hours");
  assert.equal(tableCellsOf(html, "Series One").at(-1), "16.80", "the series keeps its rule: 8.4 x 10 on 5 hours");

  // The paragraph's median comes from the same figures as the table.
  const summary = PerHour.summarize(rows.map(row => ({
    rating: row.Rating, episodes: row["Episode Count"], screentime: row.Screentime,
  })));
  assert.equal(summary.withoutValue, 0, "both rows have a figure");
  assert.equal(summary.withValue, 2, "the film counts as a figure, not a zero");
  assert.ok(html.includes(`a median of <strong>${PerHour.format(summary.medianValue)}</strong>`),
    "the paragraph's median matches the browser's median");
});
