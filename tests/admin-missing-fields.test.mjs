// The Admin Missing fields card: scan every row, stage fills from TMDB, show
// reasons for gaps it cannot fill, and write only when Save changes is clicked.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const AdminWrite = require("../admin-write.js");
const ADMIN = readFileSync(new URL("../views/admin.js", import.meta.url), "utf8")
  .replace(/^import\s+['"][^'"]+['"];?\s*$/m, "");

function makeRow(row, name, type, fields = {}) {
  const full = {
    row, name, type, season: "", genre: "", platform: "", episodes: 0,
    screentime: 155, rating: 0, watchDate: "2026-01-01", year: 2026,
    ...fields,
  };
  full.stored = {
    name: full.name, season: full.season, type: full.type, genre: full.genre,
    platform: full.platform, episodes: full.episodes, screentime: full.screentime,
    watchDate: full.watchDate,
  };
  return full;
}

function makeElement(id = "") {
  return { id, textContent: "", innerHTML: "", disabled: false, dataset: {}, addEventListener() {} };
}

function loadMissingView(rows, { request, send, afterSaveRows } = {}) {
  const elements = new Map();
  for (const id of [
    "admin-missing-count", "admin-missing-scan", "admin-missing-autofill",
    "admin-missing-fill-all", "admin-missing-save", "admin-missing-results",
  ]) elements.set(id, makeElement(id));
  const requests = [];
  const saves = [];
  const sandbox = {
    rawData: rows,
    document: { getElementById(id) { return elements.get(id) || null; } },
    Shared: {
      async requestJSON(url) {
        requests.push(url);
        return request ? request(url) : { ok: false, data: {} };
      },
    },
    AdminWrite: {
      ...AdminWrite,
      async send(payload) {
        saves.push(payload);
        return send ? send(payload) : { ok: true, rowNumber: payload.row, duplicate: false };
      },
    },
    URLSearchParams,
    escapeHTML: value => String(value ?? ""),
    async loadData() {
      if (afterSaveRows) sandbox.rawData = typeof afterSaveRows === "function" ? afterSaveRows() : afterSaveRows;
      return true;
    },
    expireAdminSession() {},
    console,
    setTimeout,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(ADMIN, sandbox, { filename: "views/admin.js" });
  return { sandbox, elements, requests, saves };
}

const el = (view, id) => view.elements.get(id);

test("the scan lists each affected row, its missing fields and what cannot be filled", () => {
  const dune = makeRow(1, "Dune", "Movie", { year: 0, rating: 0 });
  const bear = makeRow(2, "The Bear", "Series", { season: "", genre: "Comedy", platform: "Hulu", episodes: 0, screentime: 0, rating: 8.1, year: 2022 });
  const heat = makeRow(3, "Heat", "Movie", { genre: "Crime", platform: "Netflix", rating: 7.8 });
  const view = loadMissingView([dune, bear, heat]);

  view.sandbox.scanMissingFieldCard();
  const count = el(view, "admin-missing-count").textContent;
  assert.match(count, /2 titles with missing fields/);
  assert.match(count, /2 can be tried with Autofill and save all · 1 can be filled with Fill/, "each count names the button it belongs to");
  assert.equal(el(view, "admin-missing-fill-all").disabled, false);
  assert.equal(el(view, "admin-missing-fill-all").textContent, "Fill all (1)");
  assert.equal(el(view, "admin-missing-save").disabled, true);

  const html = el(view, "admin-missing-results").innerHTML;
  assert.ok(html.includes("<strong>Dune</strong>"));
  assert.ok(html.includes("missing: genre, platform, year, rating"));
  assert.ok(html.includes("year: TMDB details do not include a release year"));
  assert.ok(html.includes("rating: use Autofill and save all, or Load all ratings on /data"));
  assert.ok(html.includes('href="/data"'));
  assert.ok(html.includes("Open /data → Load all ratings"));
  assert.ok(html.includes("aria-label=\"Season number for The Bear\""), "the series missing a season gets a manual season input");
  assert.ok(html.includes("aria-label=\"Runtime in minutes for The Bear\""), "the row missing runtime gets a manual runtime input");
  assert.ok(!html.includes("aria-label=\"Season number for Dune\""), "a movie is not asked for a season");
  assert.ok(!html.includes("aria-label=\"Runtime in minutes for Dune\""), "a row with screentime is not asked for runtime");
  assert.ok(html.includes("<strong>The Bear</strong>"));
  assert.ok(html.includes("missing: season, episodes, screentime"));
  assert.ok(html.includes("season: enter the season number yourself"));
  assert.ok(html.includes("episodes: add a season number first"));
  assert.ok(html.includes("screentime: add a season number first"));
  assert.ok(html.includes('class="admin-missing-edit"'), "each missing row gets an Edit button");
  assert.equal((html.match(/class="admin-missing-edit"/g) || []).length, 2, "every listed row has its own Edit button");
  assert.ok(html.includes('aria-label="Edit Dune"'), "the Edit button names the title it edits");
  assert.ok(html.includes('aria-label="Edit The Bear"'), "the Edit button names the title it edits");
  assert.ok(!html.includes("<strong>Heat</strong>"), "a complete row is not listed");
  assert.equal(view.requests.length, 0, "scanning does not call TMDB");
  assert.equal(view.saves.length, 0, "scanning does not write");
});

test("Fill stages a row from TMDB without saving, and Save changes writes the missing fields", async () => {
  const dune = makeRow(1, "Dune", "Movie", { year: 0, rating: 0 });
  const filled = { ...dune, genre: "Science Fiction", platform: "Netflix" };
  const view = loadMissingView([dune], {
    request: () => ({
      ok: true,
      data: { name: "Dune", type: "Movie", genre: "Science Fiction", platform: "Netflix", season: "", seasonOk: true, episodes: 0, screentime: 155 },
    }),
    afterSaveRows: [filled],
  });

  view.sandbox.scanMissingFieldCard();
  await view.sandbox.fillOneMissingField(1);
  assert.equal(view.requests.length, 1);
  assert.match(view.requests[0], /title=Dune/);
  assert.match(view.requests[0], /type=movie/);
  assert.equal(view.saves.length, 0, "Fill must not write before Save changes");
  assert.equal(el(view, "admin-missing-save").disabled, false);
  assert.equal(el(view, "admin-missing-save").textContent, "Save changes (1)");
  const staged = el(view, "admin-missing-results").innerHTML;
  assert.ok(staged.includes("Ready to save (not written yet): genre: Science Fiction · platform: Netflix"));
  assert.ok(staged.includes("rating: use Autofill and save all, or Load all ratings on /data"));

  await view.sandbox.saveMissingFieldChanges();
  assert.equal(view.saves.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(view.saves[0])), {
    action: "update", row: 1, name: "Dune", season: "", type: "Movie",
    genre: "Science Fiction", platform: "Netflix", episodes: 0, screentime: 155,
    watchDate: "2026-01-01",
  }, "Save writes only the missing fields and keeps the existing values");
  assert.match(el(view, "admin-missing-count").textContent, /Saved 1 row\./);
  assert.ok(el(view, "admin-missing-results").innerHTML.includes("missing: year, rating"));
});

test("Fill all only calls TMDB for tryable rows and never overwrites a value that already exists", async () => {
  const arrival = makeRow(1, "Arrival", "Movie", { genre: "Drama", platform: "", year: 2016, rating: 7.9, screentime: 116 });
  const dune = makeRow(2, "Dune", "Movie", { genre: "", platform: "", year: 2021, rating: 8.0, screentime: 155 });
  const bear = makeRow(3, "The Bear", "Series", { season: "", genre: "Comedy", platform: "Hulu", episodes: 0, screentime: 0, rating: 8.1, year: 2022 });
  const view = loadMissingView([arrival, dune, bear], {
    request: url => {
      if (url.includes("title=Arrival")) {
        return { ok: true, data: { name: "Arrival", type: "Movie", genre: "Science Fiction", platform: "Netflix", seasonOk: true, episodes: 0, screentime: 116 } };
      }
      return { ok: true, data: { name: "Dune", type: "Movie", genre: "Science Fiction", platform: "Prime Video", seasonOk: true, episodes: 0, screentime: 155 } };
    },
    afterSaveRows: [
      { ...arrival, platform: "Netflix" },
      { ...dune, genre: "Science Fiction", platform: "Prime Video" },
      bear,
    ],
  });

  view.sandbox.scanMissingFieldCard();
  await view.sandbox.fillAllMissingFields();
  assert.equal(view.requests.length, 2, "the series with no season number is skipped");
  assert.ok(view.requests.some(url => url.includes("title=Arrival")));
  assert.ok(view.requests.some(url => url.includes("title=Dune")));
  assert.ok(!view.requests.some(url => url.includes("The+Bear") || url.includes("The%20Bear")));
  assert.equal(view.saves.length, 0, "Fill all stages values and does not write");

  const staged = el(view, "admin-missing-results").innerHTML;
  assert.ok(staged.includes("Ready to save (not written yet): platform: Netflix"), "Arrival's existing genre is not staged");
  assert.ok(staged.includes("Ready to save (not written yet): genre: Science Fiction · platform: Prime Video"));

  await view.sandbox.saveMissingFieldChanges();
  assert.equal(view.saves.length, 2);
  const byRow = new Map(view.saves.map(payload => [payload.row, payload]));
  assert.equal(byRow.get(1).genre, "Drama", "the existing genre is kept");
  assert.equal(byRow.get(1).platform, "Netflix", "the missing platform is filled");
  assert.equal(byRow.get(2).genre, "Science Fiction");
  assert.equal(byRow.get(2).platform, "Prime Video");
  assert.equal(byRow.get(2).screentime, 155, "the existing screentime is kept");
});

test("a row TMDB cannot fill shows the reason and nothing is staged", async () => {
  const noSeason = makeRow(1, "The Bear", "Series", { season: "", genre: "Comedy", platform: "Hulu", episodes: 0, screentime: 0, rating: 8.1, year: 2022 });
  const unlisted = makeRow(2, "Severance", "Series", { season: "2", genre: "Drama", platform: "Apple TV+", episodes: 0, screentime: 0, rating: 8.7, year: 2022 });
  const view = loadMissingView([noSeason, unlisted], {
    request: url => {
      assert.match(url, /title=Severance/);
      return { ok: true, data: { name: "Severance", type: "Series/Show", season: "2", seasonOk: false, episodes: 10, screentime: 500 } };
    },
  });

  view.sandbox.scanMissingFieldCard();
  assert.equal(el(view, "admin-missing-fill-all").disabled, false, "Severance has a season number, so a lookup can be tried");
  assert.equal(el(view, "admin-missing-fill-all").textContent, "Fill all (1)");

  await view.sandbox.fillOneMissingField(1);
  assert.equal(view.requests.length, 0, "a series with no season number is not looked up");
  assert.match(el(view, "admin-missing-results").innerHTML, /season: enter the season number yourself/);

  await view.sandbox.fillOneMissingField(2);
  assert.equal(view.requests.length, 1);
  const html = el(view, "admin-missing-results").innerHTML;
  assert.ok(html.includes("episodes: that season is not listed by TMDB yet"));
  assert.ok(html.includes("screentime: that season is not listed by TMDB yet"));
  assert.ok(!html.includes("Ready to save"), "no fallback episode count or runtime is staged");
  assert.equal(el(view, "admin-missing-save").disabled, true);
  assert.equal(view.saves.length, 0);
});

test("a movie TMDB has no runtime for says title, not season", async () => {
  const row = makeRow(1, "Black Doves", "Movie", { genre: "Drama", platform: "Netflix", year: 2024, rating: 10, screentime: 0 });
  const view = loadMissingView([row], {
    request: () => ({
      ok: true,
      data: { name: "Black Doves", type: "Movie", genre: "Drama", platform: "Netflix", seasonOk: true, episodes: 0, screentime: 0 },
    }),
  });

  view.sandbox.scanMissingFieldCard();
  await view.sandbox.fillOneMissingField(1);
  const html = el(view, "admin-missing-results").innerHTML;
  assert.ok(html.includes("screentime: TMDB has no runtime for this title"));
  assert.ok(!html.includes("runtime for this season"));
  assert.equal(el(view, "admin-missing-save").disabled, true);
  assert.equal(view.saves.length, 0);
});

test("TMDB giving no platform is not guessed", async () => {
  const row = makeRow(1, "Dune", "Movie", { genre: "Science Fiction", platform: "", year: 2021, rating: 8.0 });
  const view = loadMissingView([row], {
    request: () => ({
      ok: true,
      data: { name: "Dune", type: "Movie", genre: "Science Fiction", platform: "Unknown platform", seasonOk: true, episodes: 0, screentime: 155 },
    }),
  });

  view.sandbox.scanMissingFieldCard();
  await view.sandbox.fillOneMissingField(1);
  const html = el(view, "admin-missing-results").innerHTML;
  assert.ok(html.includes("platform: TMDB has no platform for this title"));
  assert.ok(html.includes("Not filled - platform: TMDB has no platform for this title"));
  assert.ok(!html.includes("Ready to save"), "no guessed platform is staged");
  assert.equal(el(view, "admin-missing-save").disabled, true);
  assert.equal(view.saves.length, 0);
});

test("Save changes writes only the fillable row when other tryable rows have no honest answer", async () => {
  const blackDoves = makeRow(404, "Black Doves", "Movie", {
    genre: "Drama", platform: "Netflix", year: 2024, rating: 10, screentime: 0, watchDate: "2024-12-05",
  });
  const altruists = makeRow(403, "The Altruists", "Series", {
    season: "1", genre: "Crime", platform: "", episodes: 8, screentime: 452, rating: 6.2, year: 2026, watchDate: "2026-11-22",
  });
  const offCampus = makeRow(402, "Off Campus", "Series", {
    season: "2", genre: "Drama", platform: "Amazon Prime Video", episodes: 1, screentime: 0, rating: 7.8, year: 2027, watchDate: "2027-04-28",
  });
  const view = loadMissingView([blackDoves, altruists, offCampus], {
    request: url => {
      if (url.includes("title=Black+Doves")) {
        return { ok: true, data: { name: "Black Doves", type: "Movie", genre: "Drama", platform: "Netflix", seasonOk: true, episodes: 0, screentime: 0 } };
      }
      if (url.includes("title=Off+Campus")) {
        return { ok: true, data: { name: "Off Campus", type: "Series/Show", season: "2", seasonOk: true, genre: "Drama", platform: "Amazon Prime Video", episodes: 1, screentime: 0 } };
      }
      return { ok: true, data: { name: "The Altruists", type: "Series/Show", season: "1", seasonOk: true, genre: "Crime", platform: "Netflix", episodes: 8, screentime: 452 } };
    },
    afterSaveRows: [{ ...blackDoves }, { ...altruists, platform: "Netflix" }, { ...offCampus }],
  });

  view.sandbox.scanMissingFieldCard();
  assert.match(el(view, "admin-missing-count").textContent, /3 titles with missing fields · 3 can be tried with Autofill and save all · 3 can be filled with Fill/);
  await view.sandbox.fillAllMissingFields();
  assert.equal(view.requests.length, 3, "all three tryable rows are looked up");
  assert.equal(view.saves.length, 0, "filling still stages and does not write");
  assert.equal(el(view, "admin-missing-save").textContent, "Save changes (1)");
  const staged = el(view, "admin-missing-results").innerHTML;
  assert.ok(staged.includes("Ready to save (not written yet): platform: Netflix"));
  assert.ok(staged.includes("screentime: TMDB has no runtime for this title"));
  assert.ok(staged.includes("screentime: TMDB has no runtime for this season"));

  await view.sandbox.saveMissingFieldChanges();
  assert.equal(view.saves.length, 1, "only the row with a TMDB answer is written");
  assert.deepEqual(JSON.parse(JSON.stringify(view.saves[0])), {
    action: "update", row: 403, name: "The Altruists", season: "1", type: "Series",
    genre: "Crime", platform: "Netflix", episodes: 8, screentime: 452,
    watchDate: "2026-11-22",
  });
  const count = el(view, "admin-missing-count").textContent;
  assert.match(count, /✓ Saved 1 row\./);
  assert.match(count, /2 titles with missing fields · 2 can be tried with Autofill and save all · 2 can be filled with Fill/);
  const html = el(view, "admin-missing-results").innerHTML;
  assert.ok(!html.includes("<strong>The Altruists</strong>"), "the saved row leaves the missing list");
  assert.ok(html.includes("<strong>Black Doves</strong>"));
  assert.ok(html.includes("<strong>Off Campus</strong>"));
});

test("a series season can be typed on the row and saved at once", async () => {
  const bear = makeRow(10, "The Bear", "Series", {
    season: "", genre: "Drama", platform: "Hulu", episodes: 10, screentime: 300, rating: 8.1, year: 2022,
  });
  const filled = { ...bear, season: "2", stored: { ...bear.stored, season: "2" } };
  const view = loadMissingView([bear], { afterSaveRows: [filled] });

  view.sandbox.scanMissingFieldCard();
  const before = el(view, "admin-missing-results").innerHTML;
  assert.ok(before.includes('data-field="season"'));
  assert.ok(before.includes("Save season"));
  assert.match(el(view, "admin-missing-count").textContent, /1 title with missing fields/);

  await view.sandbox.saveMissingFieldManual(10, "season", "Season 2");
  assert.equal(view.saves.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(view.saves[0])), {
    action: "update", row: 10, name: "The Bear", season: "2", type: "Series",
    genre: "Drama", platform: "Hulu", episodes: 10, screentime: 300,
    watchDate: "2026-01-01",
  }, "only the season changes; the stored row keeps every other value");
  const count = el(view, "admin-missing-count").textContent;
  assert.match(count, /✓ Saved season 2 for The Bear\./);
  assert.match(count, /No missing fields/);
  assert.equal(el(view, "admin-missing-results").innerHTML, "");
});

test("a runtime can be typed on the row and saved at once", async () => {
  const doves = makeRow(404, "Black Doves", "Movie", {
    genre: "Drama", platform: "Netflix", year: 2024, rating: 10, screentime: 0, watchDate: "2024-12-05",
  });
  const saved = {
    ...doves, screentime: 92,
    stored: { ...doves.stored, screentime: "92" },
  };
  const view = loadMissingView([doves], { afterSaveRows: [saved] });

  view.sandbox.scanMissingFieldCard();
  assert.ok(el(view, "admin-missing-results").innerHTML.includes("Runtime in minutes for Black Doves"));
  await view.sandbox.saveMissingFieldManual(404, "screentime", "92");
  assert.equal(view.saves.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(view.saves[0])), {
    action: "update", row: 404, name: "Black Doves", season: "", type: "Movie",
    genre: "Drama", platform: "Netflix", episodes: 0, screentime: 92,
    watchDate: "2024-12-05",
  });
  const count = el(view, "admin-missing-count").textContent;
  assert.match(count, /✓ Saved runtime 92 mins for Black Doves\./);
  assert.match(count, /No missing fields/);
});

test("manual season and runtime refuse empty, invalid and duplicate values without writing", async () => {
  const bear = makeRow(10, "The Bear", "Series", {
    season: "", genre: "Drama", platform: "Hulu", episodes: 10, screentime: 300, rating: 8.1, year: 2022,
  });
  const doves = makeRow(404, "Black Doves", "Movie", {
    genre: "Drama", platform: "Netflix", year: 2024, rating: 10, screentime: 0, watchDate: "2024-12-05",
  });
  const duplicate = makeRow(500, "Off Campus", "Series", {
    season: "2", genre: "Drama", platform: "Amazon Prime Video", episodes: 1, screentime: 100, rating: 7.8, year: 2027, watchDate: "2027-04-28",
  });
  const offCampus = makeRow(402, "Off Campus", "Series", {
    season: "2", genre: "Drama", platform: "Amazon Prime Video", episodes: 1, screentime: 0, rating: 7.8, year: 2027, watchDate: "2027-04-28",
  });
  const view = loadMissingView([bear, doves, offCampus, duplicate]);
  view.sandbox.scanMissingFieldCard();

  for (const bad of ["", "0", "Season 100", "abc"]) {
    await view.sandbox.saveMissingFieldManual(10, "season", bad);
  }
  for (const bad of ["", "0", "1.5", "100001", "abc"]) {
    await view.sandbox.saveMissingFieldManual(404, "screentime", bad);
  }
  await view.sandbox.saveMissingFieldManual(402, "screentime", "100");
  assert.equal(view.saves.length, 0, "no invalid or duplicate value reaches the admin service");
  const html = el(view, "admin-missing-results").innerHTML;
  assert.ok(html.includes("Enter a season number from 1 to 99."));
  assert.ok(html.includes("Enter runtime in whole minutes, from 1 to 100000."));
  assert.ok(html.includes("That runtime would duplicate row #500. Nothing was saved."));
});

test("Autofill and save all fills a real TMDB season and rating and saves without Save changes", async () => {
  const fool = makeRow(303, "Fool Me Once", "Series", {
    season: "", genre: "Drama", platform: "Netflix", episodes: 8, screentime: 392, rating: 6.8, year: 2024,
  });
  const squid = makeRow(263, "Squid Games 2", "Series", {
    season: "2", genre: "Drama", platform: "Netflix", episodes: 7, screentime: 420, rating: 0, year: 2024,
  });
  const view = loadMissingView([fool, squid], {
    request: url => {
      if (url.includes("light=1")) return { ok: true, status: 200, data: { rating: 8.0, saved: true } };
      return {
        ok: true,
        status: 200,
        data: {
          name: "Fool Me Once", type: "Series/Show", genre: "Drama", platform: "Netflix",
          seasons: [{ number: 1, episodes: 8, airDate: "2024-01-01" }], resolvedSeason: 1,
          season: "1", seasonOk: true, episodes: 8, screentime: 392,
        },
      };
    },
    afterSaveRows: () => [
      { ...fool, season: "1", stored: { ...fool.stored, season: "1" } },
      { ...squid, rating: 8.0 },
    ],
  });

  view.sandbox.scanMissingFieldCard();
  assert.equal(el(view, "admin-missing-autofill").disabled, false);
  assert.equal(el(view, "admin-missing-autofill").textContent, "Autofill and save all (2)");

  await view.sandbox.autofillAndSaveMissingFields();
  const detail = view.requests.find(url => !url.includes("light=1"));
  assert.ok(detail, "the show is looked up for its season list");
  assert.match(detail, /type=tv/);
  assert.match(detail, /matchEpisodes=8/);
  assert.match(detail, /matchScreentime=392/);
  assert.match(detail, /watched=2026-01-01/, "the watch date travels so a season that had not aired is ruled out");
  assert.ok(!/season=/.test(detail), "a row with no season asks TMDB to match one");
  assert.ok(view.requests.some(url => url.includes("light=1") && url.includes("row=263") && url.includes("v=2")), "the rating uses the row-aware light lookup under the new cache key");
  assert.equal(view.saves.length, 1, "the season row is written straight away");
  assert.deepEqual(JSON.parse(JSON.stringify(view.saves[0])), {
    action: "update", row: 303, name: "Fool Me Once", season: "1", type: "Series",
    genre: "Drama", platform: "Netflix", episodes: 8, screentime: 392, watchDate: "2026-01-01",
  });
  assert.equal(el(view, "admin-missing-save").disabled, true, "Save changes is not needed after the run");
  const count = el(view, "admin-missing-count").textContent;
  assert.match(count, /Filled and saved 2 fields on 2 rows\./);
  assert.match(count, /No missing fields left\./);
  assert.equal(el(view, "admin-missing-results").innerHTML, "");
});

test("Autofill and save all leaves a show it cannot match to one season manual, with a plain reason", async () => {
  const bear = makeRow(1, "The Bear", "Series", {
    season: "", genre: "Comedy", platform: "Hulu", episodes: 8, screentime: 240, rating: 8.1, year: 2022,
  });
  const mystery = makeRow(2, "Mystery Show", "Series", {
    season: "", genre: "Drama", platform: "Netflix", episodes: 0, screentime: 0, rating: 7, year: 2026,
  });
  const view = loadMissingView([bear, mystery], {
    request: url => {
      if (url.includes("title=The+Bear") || url.includes("title=The%20Bear")) {
        return {
          ok: true,
          status: 200,
          data: {
            type: "Series/Show", seasons: [{ number: 1, episodes: 8 }, { number: 2, episodes: 8 }],
            resolvedSeason: null, seasonOk: false, episodes: 0, screentime: 0,
          },
        };
      }
      return {
        ok: true,
        status: 200,
        data: {
          type: "Series/Show", seasons: [{ number: 1, episodes: 6 }],
          resolvedSeason: null, seasonOk: false, episodes: 0, screentime: 0,
        },
      };
    },
  });

  view.sandbox.scanMissingFieldCard();
  await view.sandbox.autofillAndSaveMissingFields();
  assert.equal(view.saves.length, 0);
  const html = el(view, "admin-missing-results").innerHTML;
  assert.ok(html.includes("season: TMDB has more than one season that fits this row - enter the season number yourself"));
  assert.ok(html.includes("season: add the episode count first so TMDB can match one season"));
  assert.ok(html.includes('aria-label="Season number for The Bear"'), "the manual season input stays");
  assert.ok(html.includes("episodes: a TMDB season number must be found first"));
  assert.ok(html.includes("screentime: a TMDB season number must be found first"));
  const count = el(view, "admin-missing-count").textContent;
  assert.match(count, /Filled and saved 0 fields\./);
  assert.match(count, /2 titles still have missing fields/);
});

test("Autofill and save all writes only real TMDB values and keeps the manual runtime input when TMDB has none", async () => {
  const doves = makeRow(404, "Black Doves", "Movie", {
    genre: "Drama", platform: "Netflix", year: 2024, rating: 0, screentime: 0, watchDate: "2024-12-05",
  });
  const view = loadMissingView([doves], {
    request: url => {
      if (url.includes("light=1")) return { ok: true, status: 200, data: { rating: null, saved: false } };
      return {
        ok: true,
        status: 200,
        data: { type: "Movie", genre: "Drama", platform: "Netflix", seasonOk: true, episodes: 0, screentime: 0 },
      };
    },
  });

  view.sandbox.scanMissingFieldCard();
  await view.sandbox.autofillAndSaveMissingFields();
  assert.equal(view.saves.length, 0, "no runtime and no rating means nothing to save");
  const html = el(view, "admin-missing-results").innerHTML;
  assert.ok(html.includes("screentime: TMDB has no runtime for this title"));
  assert.ok(html.includes("rating: TMDB has no rating for this title"));
  assert.ok(html.includes('aria-label="Runtime in minutes for Black Doves"'), "the manual runtime input stays");
  const count = el(view, "admin-missing-count").textContent;
  assert.match(count, /Filled and saved 0 fields\./);
  assert.match(count, /1 title still has missing fields/);
});

test("Autofill and save all does not count a rating the store did not confirm", async () => {
  const silo = makeRow(255, "Silo", "Series", {
    season: "1", genre: "Drama", platform: "Apple TV+", episodes: 10, screentime: 500, rating: 0, year: 2024,
  });
  const view = loadMissingView([silo], {
    request: url => {
      if (url.includes("light=1")) return { ok: true, status: 200, data: { rating: 8.1, saved: false } };
      return { ok: true, status: 200, data: {} };
    },
    afterSaveRows: () => [silo],
  });

  view.sandbox.scanMissingFieldCard();
  await view.sandbox.autofillAndSaveMissingFields();
  assert.equal(view.saves.length, 0);
  const count = el(view, "admin-missing-count").textContent;
  assert.match(count, /Filled and saved 0 fields\./, "a rating that was not stored is not counted as saved");
  assert.match(count, /1 title still has missing fields/);
  const html = el(view, "admin-missing-results").innerHTML;
  assert.ok(html.includes("rating: TMDB found a rating, but the store did not save it - try again"), "the row says plainly that the rating was not saved");
  assert.ok(!html.includes("Not filled here - rating"), "it is not left looking as if Autofill never ran");
});

test("Autofill and save all stops on a TMDB rate limit and reports what is left", async () => {
  const silo = makeRow(255, "Silo", "Series", {
    season: "", genre: "Drama", platform: "Apple TV+", episodes: 10, screentime: 500, rating: 8.1, year: 2024,
  });
  const shrinking = makeRow(254, "Shrinking", "Series", {
    season: "", genre: "Comedy", platform: "Apple TV+", episodes: 10, screentime: 340, rating: 8.2, year: 2024,
  });
  const view = loadMissingView([silo, shrinking], {
    request: () => ({ ok: false, status: 429, data: {} }),
  });

  view.sandbox.scanMissingFieldCard();
  await view.sandbox.autofillAndSaveMissingFields();
  assert.equal(view.requests.length, 1, "a 429 stops the remaining lookups");
  assert.equal(view.saves.length, 0);
  const count = el(view, "admin-missing-count").textContent;
  assert.match(count, /Filled and saved 0 fields\./);
  assert.match(count, /TMDB lookup limit reached - try again later/);
  assert.match(count, /2 titles still have missing fields/);
  assert.ok(el(view, "admin-missing-results").innerHTML.includes("season: TMDB lookup limit reached - try again later"));
});

test("Autofill and save all reports a duplicate refusal and leaves the row listed", async () => {
  const bear = makeRow(1, "The Bear", "Series", {
    season: "", genre: "Comedy", platform: "Hulu", episodes: 8, screentime: 240, rating: 8.1, year: 2022,
  });
  const view = loadMissingView([bear], {
    request: () => ({
      ok: true,
      status: 200,
      data: {
        type: "Series/Show", seasons: [{ number: 1, episodes: 8 }], resolvedSeason: 1,
        season: "1", seasonOk: true, episodes: 8, screentime: 240,
      },
    }),
    send: () => ({ ok: true, duplicate: true, rowNumber: 99 }),
  });

  view.sandbox.scanMissingFieldCard();
  await view.sandbox.autofillAndSaveMissingFields();
  assert.equal(view.saves.length, 1);
  const count = el(view, "admin-missing-count").textContent;
  assert.match(count, /Filled and saved 0 fields\./);
  assert.match(count, /1 row not saved - The Bear: that change would duplicate row #99\./);
  assert.ok(el(view, "admin-missing-results").innerHTML.includes("season: that change would duplicate row #99"));
});
