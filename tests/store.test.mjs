// The D1 store and the reads/writes that sit on it: the cleanup scan, the
// duplicate rule on an edit, and the yearly goal.
//
// These run against a real in-memory SQLite (node:sqlite) built from the
// committed migration, so the SQL under test is the SQL that runs in D1 - a
// hand-written fake would only ever agree with itself. node:sqlite arrived in
// Node 22.5; package.json and the workflows run Node 24, so this suite runs
// there. On an older Node it skips rather than fail on a missing module.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const db = require("../netlify/functions/lib/db.js");
const watchlist = require("../netlify/functions/watchlist.js");
const search = require("../netlify/functions/tmdb-search.js");

let sqlite = null;
try {
  sqlite = require("node:sqlite");
} catch {
  sqlite = null;
}
const NO_SQLITE = sqlite ? false : "node:sqlite needs Node 22.5 or newer";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA = readFileSync(join(root, "migrations", "0001_init.sql"), "utf8");
const RATING_MIGRATION = readFileSync(join(root, "migrations", "0003_entry_ratings.sql"), "utf8");

/** The D1 binding, backed by a real in-memory SQLite built from the migration. */
function realD1() {
  const file = new sqlite.DatabaseSync(":memory:");
  file.exec(SCHEMA);
  const statements = [];
  const binding = {
    prepare(sql) {
      statements.push(sql.replace(/\s+/g, " ").trim());
      return {
        bind(...params) {
          return {
            async all() {
              return { results: file.prepare(sql).all(...params) };
            },
            async run() {
              const info = file.prepare(sql).run(...params);
              return {
                meta: {
                  changes: Number(info.changes) || 0,
                  last_row_id: Number(info.lastInsertRowid) || 0,
                },
              };
            },
          };
        },
      };
    },
  };
  return { binding, file, statements };
}

/** Runs a body with the store bound, then unbinds it. */
async function withStore(run) {
  const store = realD1();
  db.setDatabase(store.binding);
  try {
    await run(store);
  } finally {
    db.setDatabase(null);
  }
}

const isoRow = (store, id) => store.file.prepare("SELECT * FROM entries WHERE id = ?").get(id);

// ── THE CLEANUP SCAN ──────────────────────────────────────────────────────

test("the cleanup scan finds every row the page cannot show", { skip: NO_SQLITE }, async () => {
  await withStore(async () => {
    // The measured row: no watch date, but a real screentime. `mapRows` drops it
    // (year 0), so it is in no list, chart or search - and the old predicate
    // (`watch_date IS NULL AND screentime <= 0`) skipped it, which let the card
    // answer "the database is clean" without having looked at it.
    await db.createEntry({ name: "down cemetry", type: "Movie", screentime: 508 });
    // The blank import row the card was built for.
    await db.createEntry({ name: "abandoned add", type: "Movie" });
    // A real entry: reachable, and it must stay out of the scan.
    await db.createEntry({ name: "Dune", type: "Movie", watchDate: "2026-10-29", screentime: 155 });

    const invalid = await db.listInvalidEntries();
    const names = invalid.map(row => row.name);
    assert.deepEqual(names, ["down cemetry", "abandoned add"], "both undated rows, and only those");
    assert.equal(invalid[0].screentime, 508, "the row's own numbers are reported, not filtered away");
    assert.equal(invalid[0].watchDate, null);
  });
});

test("a row whose date is stored but unreadable is unreachable too", { skip: NO_SQLITE }, async () => {
  await withStore(async store => {
    // Nothing the write paths produce any more (parseDateParts rejects it), but
    // an import or a hand-edited row can still hold one - and `toWireRow` reads
    // it as no year at all, so the site cannot show it either.
    store.file.prepare(
      "INSERT INTO entries (name, type, screentime, watch_date, dup_key, created_at, updated_at)" +
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("bad date row", "Movie", 0, "2026-13-99", "", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
    const invalid = await db.listInvalidEntries();
    assert.deepEqual(invalid.map(row => row.name), ["bad date row"]);
    assert.equal(invalid[0].watchDate, "2026-13-99", "the raw stored value is shown so it can be judged");
  });
});

// ── THE DUPLICATE RULE ON AN EDIT ─────────────────────────────────────────

test("an edit cannot create a duplicate the add path refuses", { skip: NO_SQLITE }, async () => {
  await withStore(async store => {
    const first = await db.createEntry({ name: "You, Me, Us", type: "Movie", watchDate: "2026-10-29", screentime: 100 });
    const second = await db.createEntry({ name: "You, Me, Us", type: "Movie", watchDate: "2026-10-30", screentime: 100 });
    assert.ok(first.id && second.id, "two separate watches are two rows");

    // Move the second onto the first's date and screentime: the pair the insert
    // path refuses, so the update must refuse it too.
    const refused = await db.updateEntry(second.id, {
      name: "You, Me, Us",
      type: "Movie",
      watchDate: "2026-10-29",
      screentime: 100,
    });
    assert.deepEqual(refused, { duplicate: first.id }, "the edit names the row it collided with");
    assert.equal(isoRow(store, second.id).watch_date, "2026-10-30", "and changed nothing");

    // An edit that does not collide still saves - including one that changes a
    // field the duplicate key ignores.
    const saved = await db.updateEntry(second.id, {
      name: "You, Me, Us",
      type: "Movie",
      watchDate: "2026-10-30",
      screentime: 100,
      genre: "Drama",
      platform: "Netflix",
    });
    assert.deepEqual(saved, { id: second.id });
    assert.equal(isoRow(store, second.id).genre, "Drama");

    // The same title as a different *kind* is not a duplicate, exactly as the
    // insert path decides: a film and a same-named series are different watches.
    const movie = await db.createEntry({ name: "Fargo", type: "Movie", watchDate: "2026-10-29", screentime: 98 });
    const series = await db.createEntry({ name: "Fargo", type: "Series/Show", watchDate: "2026-10-29", screentime: 98 });
    const movedSeries = await db.updateEntry(series.id, {
      name: "Fargo",
      type: "Series/Show",
      watchDate: "2026-10-29",
      screentime: 98,
    });
    assert.deepEqual(movedSeries, { id: series.id }, "a film does not block a same-named series");
    assert.ok(movie.id);
  });
});

test("editing a row that is gone says so instead of reporting a save", { skip: NO_SQLITE }, async () => {
  await withStore(async () => {
    const updated = await db.updateEntry(999, { name: "Ghost", type: "Movie", watchDate: "2026-10-29" });
    assert.equal(updated, 0, "no row, no id - the endpoint answers 404 for this");
  });
});

// ── THE YEARLY GOAL ───────────────────────────────────────────────────────

test("a goal that could not be read is not a goal that was never set", { skip: NO_SQLITE }, async () => {
  // A store that answers nothing: the shape of one transient D1 failure.
  const broken = {
    prepare() {
      throw new Error("D1 unavailable");
    },
  };
  db.setDatabase(broken);
  try {
    assert.equal(await db.readGoal(), null, "a failed read is reported as a failure");
    const result = await db.setGoal(120, "2026");
    assert.equal(result.status, "error", "and the write is refused rather than bypassing the lock");
    assert.match(result.message, /could not read|nothing was changed/i);
  } finally {
    db.setDatabase(null);
  }
});

test("the goal read on the public endpoint fails loudly", { skip: NO_SQLITE }, async () => {
  db.setDatabase({
    prepare() {
      throw new Error("D1 unavailable");
    },
  });
  try {
    const response = await watchlist.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { goal: "1" } });
    assert.equal(response.statusCode, 502, "not a 200 carrying {hrs: 0}");
    assert.match(JSON.parse(response.body).error, /goal/i);
  } finally {
    db.setDatabase(null);
  }
});

test("a set goal stays locked for its year, and the answer is what was stored", { skip: NO_SQLITE }, async () => {
  await withStore(async () => {
    const first = await db.setGoal(1000, "2026");
    assert.equal(first.status, "ok");
    assert.deepEqual(first.goal, { hrs: 1000, year: "2026" });

    const changed = await db.setGoal(1200, "2026");
    assert.equal(changed.status, "error", "the year is locked once set");

    const same = await db.setGoal(1000, "2026");
    assert.equal(same.status, "ok", "re-setting the same value is a no-op, not an error");

    const nextYear = await db.setGoal(300, "2027");
    assert.equal(nextYear.status, "ok", "1 January unlocks it");
    assert.deepEqual(nextYear.goal, { hrs: 300, year: "2027" });
  });
});

// ── STORED RATINGS ────────────────────────────────────────────────────────

test("a fetched rating rides the wire row; a rating of 0 writes nothing", { skip: NO_SQLITE }, async () => {
  await withStore(async () => {
    const show1 = await db.createEntry({ name: "The Bear", season: "1", type: "Series/Show", watchDate: "2026-10-29", screentime: 240, episodes: 8 });
    const show2 = await db.createEntry({ name: "The Bear", season: "2", type: "Series/Show", watchDate: "2026-10-30", screentime: 250, episodes: 10 });
    const film = await db.createEntry({ name: "Dune", type: "Movie", watchDate: "2026-10-31", screentime: 155 });

    // The table does not exist in this schema (only 0001 is loaded), so the
    // read must answer without ratings rather than break the watchlist.
    const before = await db.listEntries();
    assert.equal(before.find(r => r._row === show1.id).Rating, "");
    assert.equal(before.find(r => r._row === film.id).Rating, "");

    assert.equal(await db.setEntryRatingByName("The Bear", "Series/Show", 8.4), 2, "one lookup fills both seasons");
    assert.equal(await db.setEntryRatingByName("The Bear", "Series/Show", 0), 0, "0 is unknown, not a score to store");
    assert.equal(await db.setEntryRatingByName("The Bear", "Series/Show", 11), 0, "an out-of-range rating is refused");

    const after = await db.listEntries();
    assert.equal(after.find(r => r._row === show1.id).Rating, "8.4");
    assert.equal(after.find(r => r._row === show2.id).Rating, "8.4");
    assert.equal(after.find(r => r._row === film.id).Rating, "", "a different title keeps its unknown rating");

    assert.deepEqual(await db.entryForRating(show1.id), { id: show1.id, name: "The Bear", type: "Series/Show", season: "1" });
    assert.equal(await db.entryForRating(9999), null);
  });
});

test("a row-aware lookup writes the fetched rating into the store", { skip: NO_SQLITE }, async () => {
  await withStore(async store => {
    const entry = await db.createEntry({ name: "Dune", type: "Movie", watchDate: "2026-10-29", screentime: 155 });
    const originalFetch = globalThis.fetch;
    const savedKey = process.env.TMDB_API_KEY;
    const savedOmdb = process.env.OMDB_API_KEY;
    globalThis.fetch = async url => {
      const text = String(url);
      if (text.includes("/search/multi")) {
        return { ok: true, status: 200, async json() { return { results: [{ id: 438631, media_type: "movie", title: "Dune", vote_average: 7.8, poster_path: "/dune.jpg" }] }; } };
      }
      if (text.includes("/external_ids")) {
        return { ok: true, status: 200, async json() { return { imdb_id: "tt1160419" }; } };
      }
      return { ok: true, status: 200, async json() { return {}; } };
    };
    process.env.TMDB_API_KEY = "test";
    delete process.env.OMDB_API_KEY;
    try {
      const response = await search.handler({
        httpMethod: "GET",
        headers: { "x-nf-client-connection-ip": "203.0.113.90" },
        queryStringParameters: { light: "1", title: "Dune", type: "movie", row: String(entry.id) },
      });
      assert.equal(response.statusCode, 200);
      // The handler used the row's stored title, fetched the rating, and wrote
      // it through the same helper the store test above exercises.
      const stored = store.file.prepare("SELECT rating FROM entry_ratings WHERE entry_id = ?").get(entry.id);
      assert.equal(stored.rating, 7.8, "the fetched rating is stored with the row");
      assert.equal(JSON.parse(response.body).saved, true, "the answer confirms the store took the rating");
      const rows = await db.listEntries();
      assert.equal(rows.find(r => r._row === entry.id).Rating, "7.8", "and rides the wire row back out");
    } finally {
      globalThis.fetch = originalFetch;
      if (savedKey === undefined) delete process.env.TMDB_API_KEY;
      else process.env.TMDB_API_KEY = savedKey;
      if (savedOmdb === undefined) delete process.env.OMDB_API_KEY;
      else process.env.OMDB_API_KEY = savedOmdb;
    }
  });
});

test("a stored title is searched under its clean name, and only a saved rating counts", { skip: NO_SQLITE }, async () => {
  await withStore(async store => {
    const anyone = await db.createEntry({ name: "Anyone But You Season 1", type: "Movie", watchDate: "2026-10-29", screentime: 103 });
    const squad = await db.createEntry({ name: "Suicide Squad (2021)", type: "Movie", watchDate: "2026-10-30", screentime: 132 });
    const squid = await db.createEntry({ name: "Squid Games 2", season: "2", type: "Series", watchDate: "2026-10-31", screentime: 420 });
    const hers = await db.createEntry({ name: "His and Hers", season: "1", type: "Series", watchDate: "2026-11-01", screentime: 264 });
    const originalFetch = globalThis.fetch;
    const savedKey = process.env.TMDB_API_KEY;
    const savedOmdb = process.env.OMDB_API_KEY;
    const queries = [];
    const movie = (id, title, release, score, popularity) => ({ id, media_type: "movie", title, release_date: release, vote_average: score, popularity });
    const tv = (id, name, score, popularity) => ({ id, media_type: "tv", name, vote_average: score, popularity });
    globalThis.fetch = async url => {
      const text = String(url);
      if (text.includes("/search/multi")) {
        const query = new URL(text).searchParams.get("query");
        queries.push(query);
        const results = {
          "Anyone But You": [movie(1, "Anyone but You", "2023-12-21", 6.1, 14.8)],
          "Suicide Squad": [movie(2, "Suicide Squad", "2016-08-03", 5.9, 8.8), movie(3, "The Suicide Squad", "2021-07-28", 7.2, 13.7)],
          "Squid Games": [],
          "Squid Game": [tv(4, "Squid Game", 7.9, 63.2)],
          "His and Hers": [tv(5, "His And Hers", 0, 1.8), tv(6, "HIS & HERS", 7.1, 13.7)],
        }[query] || [];
        return { ok: true, status: 200, async json() { return { results }; } };
      }
      if (text.includes("/external_ids")) return { ok: true, status: 200, async json() { return {}; } };
      return { ok: true, status: 200, async json() { return {}; } };
    };
    process.env.TMDB_API_KEY = "test";
    delete process.env.OMDB_API_KEY;
    const lookup = async (entry, title) => {
      const response = await search.handler({
        httpMethod: "GET",
        headers: { "x-nf-client-connection-ip": "203.0.113.95" },
        queryStringParameters: { light: "1", title, type: entry.type === "Movie" ? "movie" : "tv", row: String(entry.id) },
      });
      assert.equal(response.statusCode, 200);
      return JSON.parse(response.body);
    };
    try {
      const first = await lookup(anyone, "Anyone But You Season 1");
      assert.equal(first.rating, 6.1, "the decorated stored name is searched as Anyone But You");
      assert.equal(first.saved, true);
      assert.deepEqual(queries, ["Anyone But You"]);

      const second = await lookup(squad, "Suicide Squad (2021)");
      assert.equal(second.rating, 7.2, "the year in the stored title chooses The Suicide Squad (2021), not the 2016 film");
      assert.equal(second.saved, true);

      queries.length = 0;
      const third = await lookup(squid, "Squid Games 2");
      assert.deepEqual(queries, ["Squid Games", "Squid Game"], "the season marker is dropped, and the empty plural answer gets one singular retry");
      assert.equal(third.rating, 7.9);
      assert.equal(third.saved, true);

      const fourth = await lookup(hers, "His and Hers");
      assert.equal(fourth.rating, 7.1, "& and 'and' are one title, and the popular 2026 show wins the exact tie");
      assert.equal(fourth.saved, true);

      const stored = store.file.prepare("SELECT entry_id, rating FROM entry_ratings ORDER BY entry_id").all();
      assert.deepEqual(stored.map(row => [row.entry_id, row.rating]), [[anyone.id, 6.1], [squad.id, 7.2], [squid.id, 7.9], [hers.id, 7.1]], "every confirmed rating is really in the store");
    } finally {
      globalThis.fetch = originalFetch;
      if (savedKey === undefined) delete process.env.TMDB_API_KEY;
      else process.env.TMDB_API_KEY = savedKey;
      if (savedOmdb === undefined) delete process.env.OMDB_API_KEY;
      else process.env.OMDB_API_KEY = savedOmdb;
    }
  });
});

test("a lookup the store cannot write says saved is false instead of claiming a fill", { skip: NO_SQLITE }, async () => {
  await withStore(async store => {
    // The rating write fails soft (0 rows written). The answer still carries the
    // rating, and says plainly that it is not in the store.
    const originalFetch = globalThis.fetch;
    const savedKey = process.env.TMDB_API_KEY;
    const savedOmdb = process.env.OMDB_API_KEY;
    const originalWrite = db.setEntryRatingByName;
    const entry = await db.createEntry({ name: "Dune", type: "Movie", watchDate: "2026-10-29", screentime: 155 });
    globalThis.fetch = async url => {
      const text = String(url);
      if (text.includes("/search/multi")) {
        return { ok: true, status: 200, async json() { return { results: [{ id: 438631, media_type: "movie", title: "Dune", vote_average: 7.8, popularity: 60 }] }; } };
      }
      return { ok: true, status: 200, async json() { return {}; } };
    };
    process.env.TMDB_API_KEY = "test";
    delete process.env.OMDB_API_KEY;
    db.setEntryRatingByName = async () => 0;
    try {
      const response = await search.handler({
        httpMethod: "GET",
        headers: { "x-nf-client-connection-ip": "203.0.113.96" },
        queryStringParameters: { light: "1", title: "Dune", type: "movie", row: String(entry.id) },
      });
      const body = JSON.parse(response.body);
      assert.equal(response.statusCode, 200);
      assert.equal(body.rating, 7.8, "the fetched rating is still answered");
      assert.equal(body.saved, false, "but the answer does not claim the store took it");
      void store;
      const listed = await db.listEntries();
      assert.equal(listed.find(row => row._row === entry.id).Rating, "", "nothing was stored");
    } finally {
      db.setEntryRatingByName = originalWrite;
      globalThis.fetch = originalFetch;
      if (savedKey === undefined) delete process.env.TMDB_API_KEY;
      else process.env.TMDB_API_KEY = savedKey;
      if (savedOmdb === undefined) delete process.env.OMDB_API_KEY;
      else process.env.OMDB_API_KEY = savedOmdb;
    }
  });
});

test("the rating migration creates the table the store reads", { skip: NO_SQLITE }, async () => {
  const file = new sqlite.DatabaseSync(":memory:");
  file.exec(SCHEMA);
  file.exec(RATING_MIGRATION);
  const tables = file.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'entry_ratings'").all();
  assert.equal(tables.length, 1);
});

test("a store with no goal row says so without inventing one", { skip: NO_SQLITE }, async () => {
  await withStore(async () => {
    assert.deepEqual(await db.readGoal(), { hrs: 0, year: "" });
  });
});
