// The read-only D1 export: SQL literals, pagination, schema order and failures.
import test from "node:test";
import assert from "node:assert/strict";

import {
  databaseIdFromToml,
  d1Client,
  exportDatabase,
  PAGE_SIZE,
  quoteIdent,
  sqlLiteral,
} from "../tools/export-d1.mjs";

test("SQL literals escape quotes, preserve NULL/numbers and hex-encode control bytes", () => {
  assert.equal(sqlLiteral(null), "NULL");
  assert.equal(sqlLiteral(undefined), "NULL");
  assert.equal(sqlLiteral(0), "0");
  assert.equal(sqlLiteral(7.5), "7.5");
  assert.equal(sqlLiteral(true), "1");
  assert.equal(sqlLiteral("O'Brien"), "'O''Brien'");
  assert.equal(sqlLiteral("plain"), "'plain'");
  const nul = "Dune\u0000S1\u00002026-01-01\u000090";
  const literal = sqlLiteral(nul);
  assert.match(literal, /^CAST\(X'([0-9A-F]+)' AS TEXT\)$/);
  const bytes = Buffer.from(literal.match(/X'([0-9A-F]+)'/)[1], "hex");
  assert.equal(bytes.toString("utf8"), nul);
  assert.match(sqlLiteral("two\nlines"), /^CAST\(X'[0-9A-F]+' AS TEXT\)$/);
  assert.throws(() => sqlLiteral({ a: 1 }), /Unsupported value type/);
  assert.throws(() => sqlLiteral(Infinity), /Unsupported numeric value/);
  assert.equal(quoteIdent('odd "name"'), '"odd ""name"""');
});

test("databaseIdFromToml finds the DB binding even with other D1 entries", () => {
  const toml = `
[[d1_databases]]
binding = "OTHER"
database_id = "other-id"

[[d1_databases]]
binding = "DB"
database_name = "content-tracker-watchlist"
database_id = "c5c4e1f6-6f5e-4c0b-955d-b0e2d6b27826"
`;
  assert.equal(databaseIdFromToml(toml), "c5c4e1f6-6f5e-4c0b-955d-b0e2d6b27826");
  assert.throws(() => databaseIdFromToml('binding = "DB"'), /No \[\[d1_databases\]\]/);
});

function fakeD1({ rows, failQuery = "", shortAt = -1 } = {}) {
  const requests = [];
  const query = async (sql, params) => {
    requests.push({ sql, params });
    if (failQuery && sql.includes(failQuery)) {
      throw new Error("simulated D1 failure");
    }
    if (sql.startsWith("SELECT type, name, tbl_name, sql FROM sqlite_master")) {
      return [
        { type: "table", name: "entries", sql: 'CREATE TABLE entries (id INTEGER PRIMARY KEY, name TEXT)' },
        { type: "table", name: "settings", sql: "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)" },
        { type: "table", name: "_cf_KV", sql: "CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB)" },
        { type: "index", name: "entries_name_idx", sql: "CREATE INDEX entries_name_idx ON entries (name)" },
      ];
    }
    if (sql.startsWith("PRAGMA table_info(\"entries\")")) {
      return [
        { cid: 0, name: "id", type: "INTEGER", pk: 1 },
        { cid: 1, name: "name", type: "TEXT", pk: 0 },
        { cid: 2, name: "dup_key", type: "TEXT", pk: 0 },
        { cid: 3, name: "screentime", type: "REAL", pk: 0 },
        { cid: 4, name: "watch_date", type: "TEXT", pk: 0 },
      ];
    }
    if (sql.startsWith("PRAGMA table_info(\"settings\")")) {
      return [
        { cid: 0, name: "key", type: "TEXT", pk: 1 },
        { cid: 1, name: "value", type: "TEXT", pk: 0 },
      ];
    }
    if (sql === 'SELECT COUNT(*) AS count FROM "entries"') {
      return [{ count: shortAt >= 0 ? shortAt : rows.length }];
    }
    if (sql === 'SELECT COUNT(*) AS count FROM "settings"') return [{ count: 1 }];
    if (sql.startsWith('SELECT * FROM "entries"')) {
      const limit = Number(sql.match(/LIMIT (\d+)/)[1]);
      const offset = Number(sql.match(/OFFSET (\d+)/)[1]);
      return rows.slice(offset, offset + limit);
    }
    if (sql.startsWith('SELECT * FROM "settings"')) {
      return [{ key: "watch-goal", value: '{"hrs":120,"year":"2026"}' }];
    }
    throw new Error(`unexpected query: ${sql}`);
  };
  return { client: { query }, requests };
}

test("exportDatabase writes schema, all paginated rows and quoted/encoded values", async () => {
  const rows = Array.from({ length: PAGE_SIZE + 5 }, (_, index) => ({
    id: index + 1,
    name: index === 0 ? "O'Brien" : `Title ${index + 1}`,
    dup_key: index === 0 ? "o'brien\u0000s1\u00002026-01-01\u000090" : `k${index}`,
    screentime: index === 0 ? 90 : 0,
    watch_date: index === 0 ? null : "2026-01-01",
  }));
  const { client, requests } = fakeD1({ rows });
  const generatedAt = new Date("2026-12-17T07:35:00.000Z");
  const { sql, tables } = await exportDatabase({ client, generatedAt });

  assert.deepEqual(tables, [
    { name: "entries", rows: PAGE_SIZE + 5 },
    { name: "settings", rows: 1 },
  ]);
  assert.ok(requests.some((request) => request.sql.includes("FROM sqlite_master")));
  assert.ok(requests.some((request) => request.sql.includes("LIMIT 200 OFFSET 0")));
  assert.ok(requests.some((request) => request.sql.includes("LIMIT 200 OFFSET 200")));
  assert.match(sql, /-- Generated at: 2026-12-17T07:35:00\.000Z/);
  assert.match(sql, /PRAGMA defer_foreign_keys=TRUE;/);
  assert.match(sql, /CREATE TABLE entries \(id INTEGER PRIMARY KEY, name TEXT\);/);
  assert.match(sql, /CREATE TABLE settings/);
  assert.match(sql, /CREATE INDEX entries_name_idx ON entries \(name\);/);
  assert.ok(
    sql.indexOf("CREATE TABLE entries") < sql.indexOf("INSERT INTO \"entries\""),
    "schema comes before data",
  );
  assert.equal((sql.match(/INSERT INTO "entries"/g) || []).length, PAGE_SIZE + 5);
  assert.match(sql, /INSERT INTO "entries" \("id", "name", "dup_key", "screentime", "watch_date"\) VALUES \(\d+, 'O''Brien', CAST\(X'[0-9A-F]+' AS TEXT\), 90, NULL\);/);
  assert.match(sql, /'watch-goal', '\{"hrs":120,"year":"2026"\}'/);
  assert.match(sql, /-- Row counts: entries=205, settings=1/);
  assert.ok(!/INSERT INTO "_cf_KV"/.test(sql), "D1 internal tables are not exported");
  assert.ok(!/CREATE TABLE _cf_KV/.test(sql), "D1 internal table schema is not exported");
  assert.ok(requests.some((request) => request.sql.includes("NOT LIKE '\\_cf\\_%' ESCAPE '\\'")));
  assert.equal(client._called, undefined);
});

test("D1 client sends the query endpoint with auth and surfaces API errors", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      async json() {
        return { success: true, result: [{ success: true, results: [{ n: 1 }] }], errors: [] };
      },
    };
  };
  const client = d1Client({
    accountId: "acct",
    apiToken: "token",
    databaseId: "db-id",
    fetchImpl,
    apiBase: "https://api.example.test",
  });
  assert.deepEqual(await client.query("SELECT 1 AS n"), [{ n: 1 }]);
  assert.equal(calls[0].url, "https://api.example.test/accounts/acct/d1/database/db-id/query");
  assert.equal(calls[0].init.headers.Authorization, "Bearer token");
  assert.deepEqual(JSON.parse(calls[0].init.body), { sql: "SELECT 1 AS n", params: [] });

  const rejected = d1Client({
    accountId: "acct",
    apiToken: "token",
    databaseId: "db-id",
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      async json() {
        return { success: false, errors: [{ message: "Authentication error [code: 10000]" }], result: null };
      },
    }),
  });
  await assert.rejects(rejected.query("SELECT 1"), /D1 query failed: Authentication error \[code: 10000\]/);

  const nonJson = d1Client({
    accountId: "acct",
    apiToken: "token",
    databaseId: "db-id",
    fetchImpl: async () => ({ ok: true, status: 200, async json() { throw new Error("bad json"); } }),
  });
  await assert.rejects(nonJson.query("SELECT 1"), /HTTP 200 \(response was not JSON\)/);
});

test("a short read or failed query fails the export instead of writing a partial dump", async () => {
  const rows = [
    { id: 1, name: "One", dup_key: "k1", screentime: 1, watch_date: "2026-01-01" },
  ];
  const short = fakeD1({ rows, shortAt: 2 });
  await assert.rejects(exportDatabase({ client: short.client }), /stopped at row 1 of 2|wrote/);

  const failed = fakeD1({ rows, failQuery: "SELECT * FROM" });
  await assert.rejects(exportDatabase({ client: failed.client }), /simulated D1 failure/);
});
