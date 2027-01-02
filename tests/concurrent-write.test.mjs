// Concurrent double-fire tests for every write path in the app.
//
// Each path is fired twice in the same event-loop turn (Promise.all) against a
// real in-memory SQLite built from the committed migrations. Writes yield before
// running so both requests are genuinely in flight together, the way two clicks
// or a retry hit D1; SQLite/D1 executes each statement atomically.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const db = require("../netlify/functions/lib/db.js");
const adminEntry = require("../netlify/functions/admin-entry.js");
const adminImport = require("../netlify/functions/admin-import.js");
const adminLogin = require("../netlify/functions/admin-login.js");
const goal = require("../netlify/functions/goal.js");
const suggestions = require("../netlify/functions/suggestions.js");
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
const WM_SCHEMA = readFileSync(join(root, "migrations", "0002_watchmode.sql"), "utf8");
const RATING_SCHEMA = readFileSync(join(root, "migrations", "0003_entry_ratings.sql"), "utf8");

const SECRET = "test-concurrent-session-secret";
const PASSWORD = "correct horse battery staple";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** A D1 binding over real in-memory SQLite, with a yield before each write. */
function realD1({ writeDelayMs = 8, settingWriteDelays = null } = {}) {
  const file = new sqlite.DatabaseSync(":memory:");
  file.exec(SCHEMA);
  file.exec(WM_SCHEMA);
  file.exec(RATING_SCHEMA);
  let settingWrites = 0;
  const binding = {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async all() {
              await Promise.resolve();
              return { results: file.prepare(sql).all(...params) };
            },
            async run() {
              let delay = writeDelayMs;
              if (settingWriteDelays && /INSERT\s+INTO\s+settings/i.test(sql)) {
                const delays = Array.isArray(settingWriteDelays) ? settingWriteDelays : [settingWriteDelays];
                delay = delays[Math.min(settingWrites, delays.length - 1)];
                settingWrites += 1;
              }
              if (delay > 0) await sleep(delay);
              else await Promise.resolve();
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
  return { binding, file };
}

async function withStore(options, run) {
  const store = realD1(options);
  db.setDatabase(store.binding);
  try {
    await run(store);
  } finally {
    db.setDatabase(null);
  }
}

async function withEnv(run) {
  const saved = {
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
    TMDB_API_KEY: process.env.TMDB_API_KEY,
    OMDB_API_KEY: process.env.OMDB_API_KEY,
  };
  process.env.ADMIN_PASSWORD = PASSWORD;
  process.env.ADMIN_SESSION_SECRET = SECRET;
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function tokenFor(exp) {
  const payload = Buffer.from(JSON.stringify({ sub: "admin", exp })).toString("base64url");
  const signature = crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

const adminHeaders = () => ({
  cookie: `ct_admin=${tokenFor(Date.now() + 60_000)}`,
  "content-type": "application/json",
});

const post = (headers, body) => ({
  httpMethod: "POST",
  headers,
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const count = (file, table) => Number(file.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);

// ── admin-entry: add, edit, delete ────────────────────────────────────────

test("double-fired admin add writes one row and names the same duplicate", { skip: NO_SQLITE }, async () => {
  await withEnv(async () => {
    await withStore({}, async store => {
      const body = { name: "Dune", type: "Movie", watchDate: "2026-10-29", screentime: 155, genre: "Sci-Fi", platform: "Netflix" };
      const answers = await Promise.all([
        adminEntry.handler(post(adminHeaders(), body)),
        adminEntry.handler(post(adminHeaders(), body)),
      ]);
      assert.deepEqual(answers.map(a => a.statusCode), [200, 200]);
      const results = answers.map(a => JSON.parse(a.body));
      assert.equal(results.filter(r => r.duplicate === false).length, 1, "exactly one insert wins");
      assert.equal(results.filter(r => r.duplicate === true).length, 1, "the other is answered as a duplicate");
      assert.equal(results[0].rowNumber, results[1].rowNumber, "both name the one row");
      assert.equal(count(store.file, "entries"), 1, "no duplicate row in D1");
    });
  });
});

test("double-fired admin edit leaves one row and confirms both writes", { skip: NO_SQLITE }, async () => {
  await withEnv(async () => {
    await withStore({}, async store => {
      const seed = await db.createEntry({ name: "Dune", type: "Movie", watchDate: "2026-10-29", screentime: 155 });
      const body = {
        action: "update", row: seed.id,
        name: "Dune: Part Two", type: "Movie", watchDate: "2026-10-29",
        screentime: 166, genre: "Sci-Fi", platform: "Netflix",
      };
      const answers = await Promise.all([
        adminEntry.handler(post(adminHeaders(), body)),
        adminEntry.handler(post(adminHeaders(), body)),
      ]);
      assert.deepEqual(answers.map(a => a.statusCode), [200, 200]);
      const results = answers.map(a => JSON.parse(a.body));
      for (const result of results) {
        assert.equal(result.duplicate, false);
        assert.equal(result.rowNumber, seed.id);
      }
      assert.equal(count(store.file, "entries"), 1, "the edit did not add a row");
      const row = store.file.prepare("SELECT name, screentime FROM entries WHERE id = ?").get(seed.id);
      assert.equal(row.name, "Dune: Part Two");
      assert.equal(row.screentime, 166);
    });
  });
});

test("double-fired admin delete removes one row: one 200 and one honest 404", { skip: NO_SQLITE }, async () => {
  await withEnv(async () => {
    await withStore({}, async store => {
      const seed = await db.createEntry({ name: "Dune", type: "Movie", watchDate: "2026-10-29", screentime: 155 });
      const body = { action: "delete", row: seed.id };
      const answers = await Promise.all([
        adminEntry.handler(post(adminHeaders(), body)),
        adminEntry.handler(post(adminHeaders(), body)),
      ]);
      assert.deepEqual(answers.map(a => a.statusCode).sort(), [200, 404]);
      const missing = answers.map(a => JSON.parse(a.body)).find(r => r.code === "ENTRY_MISSING");
      assert.ok(missing, "the second delete reports the row is gone");
      assert.equal(count(store.file, "entries"), 0, "the row is removed once");
    });
  });
});

// ── admin-import ──────────────────────────────────────────────────────────

test("double-fired admin import inserts every row once", { skip: NO_SQLITE }, async () => {
  await withEnv(async () => {
    await withStore({}, async store => {
      const rows = [
        { Name: "Dune", Type: "Movie", "Watch Date": "2026-10-29", Screentime: "155" },
        { Name: "The Bear", Season: "1", Type: "Series/Show", "Watch Date": "2026-10-30", Screentime: "240" },
        { Name: "Heat", Type: "Movie", "Watch Date": "2026-10-31", Screentime: "170" },
      ];
      const answers = await Promise.all([
        adminImport.handler(post(adminHeaders(), { rows })),
        adminImport.handler(post(adminHeaders(), { rows })),
      ]);
      assert.deepEqual(answers.map(a => a.statusCode), [200, 200]);
      const reports = answers.map(a => JSON.parse(a.body));
      assert.equal(reports.reduce((sum, r) => sum + r.inserted, 0), 3, "three rows inserted across both runs");
      assert.equal(reports.reduce((sum, r) => sum + r.duplicates, 0), 3, "the same three are duplicates in the other run");
      assert.equal(count(store.file, "entries"), 3, "no row imported twice");
    });
  });
});

// ── public suggestions form ───────────────────────────────────────────────

test("double-fired suggestion submits store one suggestion", { skip: NO_SQLITE }, async () => {
  await withStore({}, async store => {
    const headers = { "content-type": "application/json", "x-nf-client-connection-ip": "198.51.100.61" };
    const body = {
      Title: "The Studio", Type: "Series/Show", Genre: "Comedy",
      Platform: "Apple TV+", Note: "Please add it", Date: "2026-12-31",
    };
    const answers = await Promise.all([
      suggestions.handler(post(headers, body)),
      suggestions.handler(post(headers, body)),
    ]);
    assert.deepEqual(answers.map(a => a.statusCode), [200, 200]);
    assert.equal(count(store.file, "suggestions"), 1, "a double-click must not duplicate the suggestion");
    const row = store.file.prepare("SELECT title, note, submitted_date FROM suggestions").get();
    assert.equal(row.title, "The Studio");
    assert.equal(row.note, "Please add it");
    assert.equal(row.submitted_date, "2026-12-31");
  });
});

// ── yearly goal ───────────────────────────────────────────────────────────

test("double-fired goal with the same value settles on one goal", { skip: NO_SQLITE }, async () => {
  await withEnv(async () => {
    await withStore({}, async store => {
      const headers = adminHeaders();
      const body = { hrs: 100, year: "2026" };
      const answers = await Promise.all([
        goal.handler(post(headers, body)),
        goal.handler(post(headers, body)),
      ]);
      assert.deepEqual(answers.map(a => a.statusCode), [200, 200]);
      assert.deepEqual(answers.map(a => JSON.parse(a.body).status), ["ok", "ok"]);
      const row = store.file.prepare("SELECT value FROM settings WHERE key = 'watch-goal'").get();
      assert.deepEqual(JSON.parse(row.value), { hrs: 100, year: "2026" });
      assert.equal(count(store.file, "settings"), 1);
    });
  });
});

test("two different goals fired together: one wins the lock and only the winner reports ok", { skip: NO_SQLITE }, async () => {
  await withEnv(async () => {
    await withStore({ writeDelayMs: 0, settingWriteDelays: [10, 60] }, async store => {
      const [first, second] = await Promise.all([
        goal.handler(post(adminHeaders(), { hrs: 100, year: "2026" })),
        goal.handler(post(adminHeaders(), { hrs: 200, year: "2026" })),
      ]);
      const bodies = [first, second].map(a => JSON.parse(a.body));
      const ok = bodies.filter(b => b.status === "ok");
      const refused = bodies.filter(b => b.status === "error");
      assert.equal(ok.length, 1, "only the goal that actually won the lock may say ok");
      assert.equal(refused.length, 1, "the loser is refused by the lock");
      assert.match(refused[0].message, /already set and locked/i);
      const stored = JSON.parse(store.file.prepare("SELECT value FROM settings WHERE key = 'watch-goal'").get().value);
      assert.deepEqual(ok[0].goal, stored, "the reported goal is the goal in D1");
      assert.equal(count(store.file, "settings"), 1, "one settings row, not two");
    });
  });
});

// ── public rating lookup writes entry_ratings ─────────────────────────────

test("double-fired rating lookup stores one rating row", { skip: NO_SQLITE }, async () => {
  await withEnv(async () => {
    await withStore({}, async store => {
      const entry = await db.createEntry({ name: "Dune", type: "Movie", watchDate: "2026-10-29", screentime: 155 });
      const originalFetch = globalThis.fetch;
      process.env.TMDB_API_KEY = "test";
      delete process.env.OMDB_API_KEY;
      globalThis.fetch = async url => {
        const text = String(url);
        if (text.includes("/search/multi")) {
          return { ok: true, status: 200, async json() { return { results: [{ id: 438631, media_type: "movie", title: "Dune", vote_average: 7.8, popularity: 60 }] }; } };
        }
        return { ok: true, status: 200, async json() { return { imdb_id: "tt15239678" }; } };
      };
      const event = () => ({
        httpMethod: "GET",
        headers: { "x-nf-client-connection-ip": "198.51.100.62" },
        queryStringParameters: { light: "1", title: "Dune", type: "movie", row: String(entry.id) },
      });
      try {
        const answers = await Promise.all([search.handler(event()), search.handler(event())]);
        assert.deepEqual(answers.map(a => a.statusCode), [200, 200]);
        for (const answer of answers) {
          const body = JSON.parse(answer.body);
          assert.equal(body.saved, true);
          assert.equal(body.rating, 7.8);
        }
        assert.equal(count(store.file, "entry_ratings"), 1, "one row per entry, not one per lookup");
        const rating = store.file.prepare("SELECT rating FROM entry_ratings WHERE entry_id = ?").get(entry.id);
        assert.equal(rating.rating, 7.8);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });
});

// ── calendar cache writes (wm_cache, wm_lookups) ──────────────────────────

test("double-fired calendar cache writes upsert one row each", { skip: NO_SQLITE }, async () => {
  await withStore({}, async store => {
    const [cacheA, cacheB, lookupA, lookupB] = await Promise.all([
      db.writeWmCache("wm:test", '{"releases":[]}'),
      db.writeWmCache("wm:test", '{"releases":[]}'),
      db.writeWmLookup({ tmdbId: 438631, title: "Dune", poster: "/dune.jpg", rating: 7.8, popularity: 60 }),
      db.writeWmLookup({ tmdbId: 438631, title: "Dune", poster: "/dune.jpg", rating: 7.8, popularity: 60 }),
    ]);
    assert.deepEqual([cacheA, cacheB, lookupA, lookupB], [true, true, true, true]);
    assert.equal(count(store.file, "wm_cache"), 1, "one cache row per key");
    assert.equal(count(store.file, "wm_lookups"), 1, "one lookup row per TMDB id");
    assert.equal(store.file.prepare("SELECT title FROM wm_lookups WHERE tmdb_id = 438631").get().title, "Dune");
  });
});

// ── scheduled backup workflow ─────────────────────────────────────────────

test("the scheduled backup workflow serializes runs instead of overlapping", () => {
  const workflow = readFileSync(join(root, ".github/workflows/backup-d1.yml"), "utf8");
  assert.match(
    workflow,
    /concurrency:\s*\n\s*group: backup-d1\s*\n\s*cancel-in-progress: false/,
    "backup runs queue one at a time; the second one updates the same-day index row"
  );
});

// ── admin login / logout (cookie state, no database write) ────────────────

test("double-fired admin login mints sessions without touching a database", { skip: NO_SQLITE }, async () => {
  await withEnv(async () => {
    const headers = { "content-type": "application/json", "x-nf-client-connection-ip": "198.51.100.63" };
    const body = { password: PASSWORD };
    const answers = await Promise.all([
      adminLogin.handler(post(headers, body)),
      adminLogin.handler(post(headers, body)),
    ]);
    assert.deepEqual(answers.map(a => a.statusCode), [200, 200]);
    for (const answer of answers) {
      assert.match(answer.headers["Set-Cookie"], /^ct_admin=[^;]+;/);
    }
    // Logout is also cookie-only and safe to double-fire.
    const logouts = await Promise.all([
      adminLogin.handler(post(headers, { logout: true })),
      adminLogin.handler(post(headers, { logout: true })),
    ]);
    assert.deepEqual(logouts.map(a => a.statusCode), [200, 200]);
  });
});
