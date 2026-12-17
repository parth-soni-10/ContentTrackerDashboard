#!/usr/bin/env node
/**
 * Compress a D1 SQL export and upload it to the private `backups` bucket in
 * the parth-backups Supabase project, then index it in `site_backups`.
 *
 *   node tools/backup-d1.mjs <path-to-export.sql>
 *
 * The workflow exports the live database with `wrangler d1 export --remote`
 * first. This script refuses an empty export, an export with no schema or no
 * data, a failed upload, and a failed index write; it never prints the
 * Supabase URL or key.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { pathToFileURL } from "node:url";

export const DATASET = "content-tracker";
export const BUCKET = "backups";

/** Validate the calendar date and return the bucket path for that day's file. */
export function backupObjectPath(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid backup date: ${date}`);
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`Invalid backup date: ${date}`);
  }
  return `${DATASET}/${date}.sql.gz`;
}

/** Refuse a missing, empty or partial export rather than uploading it. */
export function validateSql(sql) {
  if (typeof sql !== "string" || !sql.trim()) throw new Error("D1 export is empty.");
  if (!/\bCREATE\s+TABLE\b/i.test(sql)) throw new Error("D1 export has no schema (CREATE TABLE is missing).");
  if (!/\bINSERT\s+INTO\b/i.test(sql)) throw new Error("D1 export has no data (INSERT INTO is missing).");
  return sql;
}

/** Build the compressed file and the matching site_backups row fields. */
export function buildBackup(sql, date, takenAt) {
  validateSql(sql);
  const gzip = gzipSync(Buffer.from(sql, "utf8"), { level: 9 });
  const objectPath = backupObjectPath(date);
  return {
    gzip,
    objectPath,
    row: {
      taken_at: takenAt,
      dataset: DATASET,
      bytes: gzip.length,
      sha256: createHash("sha256").update(gzip).digest("hex"),
      object_path: objectPath,
      note: `Cloudflare D1 content-tracker-watchlist remote export (schema and data, ${Buffer.byteLength(sql, "utf8")} bytes SQL)`,
    },
  };
}

function authHeaders(key) {
  return { apikey: key, Authorization: `Bearer ${key}` };
}

async function expectOk(response, action) {
  let body = "";
  try {
    body = await response.text();
  } catch {
    // The status line still explains the failure.
  }
  if (!response.ok) {
    throw new Error(`${action} failed: HTTP ${response.status}${body ? ` ${body.slice(0, 300)}` : ""}`);
  }
  return body;
}

async function uploadObject({ supabaseUrl, supabaseKey, gzip, objectPath, fetchImpl }) {
  const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
  const response = await fetchImpl(`${supabaseUrl}/storage/v1/object/${BUCKET}/${encodedPath}`, {
    method: "POST",
    headers: {
      ...authHeaders(supabaseKey),
      "Content-Type": "application/gzip",
      "Cache-Control": "no-cache",
      "x-upsert": "true",
    },
    body: gzip,
  });
  await expectOk(response, `Upload ${objectPath}`);
}

async function writeIndexRow({ supabaseUrl, supabaseKey, row, fetchImpl }) {
  const rest = `${supabaseUrl}/rest/v1/site_backups`;
  const filter =
    `dataset=eq.${encodeURIComponent(DATASET)}` +
    `&object_path=eq.${encodeURIComponent(row.object_path)}&select=id`;
  const lookup = await fetchImpl(`${rest}?${filter}`, {
    headers: { ...authHeaders(supabaseKey), Accept: "application/json" },
  });
  const foundText = await expectOk(lookup, "Look up the website backup index row");
  let found;
  try {
    found = JSON.parse(foundText);
  } catch {
    throw new Error("Look up the website backup index row failed: response was not JSON.");
  }
  if (!Array.isArray(found)) throw new Error("Look up the website backup index row failed: response was not a list.");

  const headers = {
    ...authHeaders(supabaseKey),
    Accept: "application/json",
    "Content-Type": "application/json",
    Prefer: "return=representation",
  };
  const response = found.length
    ? await fetchImpl(`${rest}?id=eq.${encodeURIComponent(found[0].id)}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify(row),
      })
    : await fetchImpl(rest, { method: "POST", headers, body: JSON.stringify(row) });
  const savedText = await expectOk(response, "Write the website backup index row");
  let saved;
  try {
    saved = savedText ? JSON.parse(savedText) : null;
  } catch {
    saved = null;
  }
  return (Array.isArray(saved) && saved[0]?.id) || found[0]?.id || null;
}

/** Run the complete upload and index step for one SQL export. */
export async function runBackup({ sqlPath, supabaseUrl, supabaseKey, now = new Date(), fetchImpl = fetch }) {
  if (!sqlPath) throw new Error("Usage: node tools/backup-d1.mjs <path-to-export.sql>");
  if (!supabaseUrl) throw new Error("SUPABASE_URL is not set.");
  if (!supabaseKey) throw new Error("SUPABASE_KEY is not set.");
  const baseUrl = supabaseUrl.replace(/\/+$/, "");
  const sql = readFileSync(sqlPath, "utf8");
  const takenAt = now.toISOString();
  const backup = buildBackup(sql, takenAt.slice(0, 10), takenAt);
  await uploadObject({
    supabaseUrl: baseUrl,
    supabaseKey,
    gzip: backup.gzip,
    objectPath: backup.objectPath,
    fetchImpl,
  });
  const id = await writeIndexRow({
    supabaseUrl: baseUrl,
    supabaseKey,
    row: backup.row,
    fetchImpl,
  });
  return { ...backup.row, id, uncompressedBytes: Buffer.byteLength(sql, "utf8") };
}

async function main() {
  const result = await runBackup({
    sqlPath: process.argv[2],
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseKey: process.env.SUPABASE_KEY,
  });
  console.log(
    `Backed up D1 to ${BUCKET}/${result.object_path}: ${result.bytes} gzip bytes ` +
      `(${result.uncompressedBytes} SQL bytes), sha256 ${result.sha256}, site_backups id ${result.id ?? "unknown"}.`,
  );
}

const invokedDirectly = Boolean(process.argv[1]) && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`backup-d1: ${error.message}`);
    process.exit(1);
  });
}
