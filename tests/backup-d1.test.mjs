// The D1 backup helper: validation, gzip path/metadata, upload and the
// site_backups index row, exercised against a local HTTP stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";

import {
  DATASET,
  backupObjectPath,
  buildBackup,
  runBackup,
  validateSql,
} from "../tools/backup-d1.mjs";

const SQL = 'CREATE TABLE entries (id integer);\nINSERT INTO entries VALUES (1);\n';
const KEY = "test-service-key";

function tempSql(contents) {
  const dir = mkdtempSync(join(tmpdir(), "ct-backup-"));
  const path = join(dir, "export.sql");
  writeFileSync(path, contents);
  return { path, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

async function withServer(handler, run) {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, res, body, requests);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await run({ url: `http://127.0.0.1:${port}`, requests });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("an empty or partial export is refused", () => {
  assert.throws(() => validateSql(""), /empty/i);
  assert.throws(() => validateSql("   \n"), /empty/i);
  assert.throws(() => validateSql("CREATE TABLE t (id integer);"), /no data/i);
  assert.throws(() => validateSql("INSERT INTO t VALUES (1);"), /no schema/i);
  assert.equal(validateSql(SQL), SQL);
});

test("the object path uses the UTC date and dataset", () => {
  assert.equal(backupObjectPath("2026-12-17"), "content-tracker/2026-12-17.sql.gz");
  assert.throws(() => backupObjectPath("2026-02-30"), /Invalid backup date/);
  assert.throws(() => backupObjectPath("17-12-2026"), /Invalid backup date/);
});

test("the backup is gzip-compressed with a matching byte count and sha256", () => {
  const takenAt = "2026-12-17T07:35:00.000Z";
  const backup = buildBackup(SQL, "2026-12-17", takenAt);
  assert.equal(backup.objectPath, "content-tracker/2026-12-17.sql.gz");
  assert.equal(backup.row.dataset, DATASET);
  assert.equal(backup.row.taken_at, takenAt);
  assert.equal(backup.row.object_path, backup.objectPath);
  assert.equal(backup.row.bytes, backup.gzip.length);
  assert.equal(backup.row.sha256, createHash("sha256").update(backup.gzip).digest("hex"));
  assert.equal(gunzipSync(backup.gzip).toString("utf8"), SQL);
  assert.match(backup.row.note, /content-tracker-watchlist.*schema and data/i);
});

test("runBackup uploads the gzip and writes one site_backups row", async () => {
  const file = tempSql(SQL);
  try {
    const result = await withServer(
      (req, res, body) => {
        res.setHeader("Content-Type", "application/json");
        if (req.method === "POST" && req.url === "/storage/v1/object/backups/content-tracker/2026-12-17.sql.gz") {
          res.statusCode = 200;
          res.end(JSON.stringify({ Key: "backups/content-tracker/2026-12-17.sql.gz" }));
        } else if (req.method === "GET" && req.url.startsWith("/rest/v1/site_backups?")) {
          res.statusCode = 200;
          res.end("[]");
        } else if (req.method === "POST" && req.url === "/rest/v1/site_backups") {
          res.statusCode = 201;
          const row = JSON.parse(body.toString("utf8"));
          res.end(JSON.stringify([{ id: 74, ...row }]));
        } else {
          res.statusCode = 404;
          res.end("unexpected");
        }
      },
      async ({ url, requests }) => {
        const result = await runBackup({
          sqlPath: file.path,
          supabaseUrl: url,
          supabaseKey: KEY,
          now: new Date("2026-12-17T07:35:00.000Z"),
        });
        assert.equal(result.id, 74);
        assert.equal(result.object_path, "content-tracker/2026-12-17.sql.gz");
        assert.equal(result.bytes, requests[0].body.length);
        assert.equal(result.uncompressedBytes, Buffer.byteLength(SQL));
        assert.equal(requests[0].headers.apikey, KEY);
        assert.equal(requests[0].headers.authorization, `Bearer ${KEY}`);
        assert.equal(requests[0].headers["content-type"], "application/gzip");
        assert.equal(requests[0].headers["x-upsert"], "true");
        assert.equal(gunzipSync(requests[0].body).toString("utf8"), SQL);
        assert.equal(requests.length, 3);
        const row = JSON.parse(requests[2].body.toString("utf8"));
        assert.equal(row.dataset, "content-tracker");
        assert.equal(row.bytes, result.bytes);
        assert.equal(row.sha256, result.sha256);
        assert.equal(row.object_path, result.object_path);
        return result;
      },
    );
    assert.equal(result.id, 74);
  } finally {
    file.cleanup();
  }
});

test("a same-day re-run updates the existing index row instead of adding a second", async () => {
  const file = tempSql(SQL);
  try {
    await withServer(
      (req, res, body) => {
        res.setHeader("Content-Type", "application/json");
        if (req.method === "POST" && req.url.startsWith("/storage/v1/object/backups/")) {
          res.statusCode = 200;
          res.end("{}");
        } else if (req.method === "GET" && req.url.startsWith("/rest/v1/site_backups?")) {
          res.statusCode = 200;
          res.end(JSON.stringify([{ id: 80 }]));
        } else if (req.method === "PATCH" && req.url === "/rest/v1/site_backups?id=eq.80") {
          res.statusCode = 200;
          const row = JSON.parse(body.toString("utf8"));
          res.end(JSON.stringify([{ id: 80, ...row }]));
        } else {
          res.statusCode = 404;
          res.end("unexpected");
        }
      },
      async ({ url, requests }) => {
        const result = await runBackup({
          sqlPath: file.path,
          supabaseUrl: url,
          supabaseKey: KEY,
          now: new Date("2026-12-17T08:00:00.000Z"),
        });
        assert.equal(result.id, 80);
        const methods = requests.map((request) => request.method);
        assert.deepEqual(methods, ["POST", "GET", "PATCH"]);
      },
    );
  } finally {
    file.cleanup();
  }
});

test("a failed upload or index write fails loudly and stops the run", async () => {
  const file = tempSql(SQL);
  try {
    await withServer(
      (req, res) => {
        res.statusCode = 500;
        res.end("storage unavailable");
      },
      async ({ url, requests }) => {
        await assert.rejects(
          runBackup({
            sqlPath: file.path,
            supabaseUrl: url,
            supabaseKey: KEY,
            now: new Date("2026-12-17T07:35:00.000Z"),
          }),
          /Upload content-tracker\/2026-12-17\.sql\.gz failed: HTTP 500 storage unavailable/,
        );
        assert.equal(requests.length, 1, "no index row is written after a failed upload");
      },
    );
    await withServer(
      (req, res) => {
        if (req.method === "POST" && req.url.startsWith("/storage/v1/object/backups/")) {
          res.statusCode = 200;
          res.end("{}");
        } else if (req.method === "GET") {
          res.statusCode = 200;
          res.end("[]");
        } else {
          res.statusCode = 409;
          res.end("index write refused");
        }
      },
      async ({ url }) => {
        await assert.rejects(
          runBackup({
            sqlPath: file.path,
            supabaseUrl: url,
            supabaseKey: KEY,
            now: new Date("2026-12-17T07:35:00.000Z"),
          }),
          /Write the website backup index row failed: HTTP 409/,
        );
      },
    );
  } finally {
    file.cleanup();
  }
});

test("an empty export file fails before any HTTP request", async () => {
  const file = tempSql("");
  try {
    let called = false;
    await assert.rejects(
      runBackup({
        sqlPath: file.path,
        supabaseUrl: "http://127.0.0.1:1",
        supabaseKey: KEY,
        now: new Date("2026-12-17T07:35:00.000Z"),
        fetchImpl: async () => {
          called = true;
          throw new Error("should not be called");
        },
      }),
      /D1 export is empty/,
    );
    assert.equal(called, false);
  } finally {
    file.cleanup();
  }
});

test("missing Supabase settings fail loudly", async () => {
  await assert.rejects(
    runBackup({ sqlPath: "/tmp/none.sql", supabaseUrl: "", supabaseKey: "x" }),
    /SUPABASE_URL is not set/,
  );
  await assert.rejects(
    runBackup({ sqlPath: "/tmp/none.sql", supabaseUrl: "http://127.0.0.1:1", supabaseKey: "" }),
    /SUPABASE_KEY is not set/,
  );
});
