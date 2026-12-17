#!/usr/bin/env node
/**
 * Export the live Content Tracker D1 database read-only: schema and data as SQL.
 *
 *   node tools/export-d1.mjs <path-to-output.sql>
 *
 * The Cloudflare D1 `/export` endpoint needs D1 Write and locks the database
 * while it runs. This tool uses the read-only D1 `/query` API with the D1 Read
 * token instead: it reads sqlite_master, each table's columns and rows, and
 * writes a complete SQL dump. Any API error or short read fails the command.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PAGE_SIZE = 200;

export function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

/** A SQLite literal that preserves quotes, NULLs, numbers and control bytes. */
export function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`Unsupported numeric value in D1 export: ${value}`);
    return String(value);
  }
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "string") {
    // NUL and other control characters can break a plain quoted literal (dup_key
    // contains NUL), so encode those strings as UTF-8 bytes.
    if (/[\u0000-\u001f\u007f]/.test(value)) {
      return `CAST(X'${Buffer.from(value, "utf8").toString("hex").toUpperCase()}' AS TEXT)`;
    }
    return `'${value.replace(/'/g, "''")}'`;
  }
  throw new Error(`Unsupported value type in D1 export: ${typeof value}`);
}

/** Read the DB binding's database_id from wrangler.toml. */
export function databaseIdFromToml(text) {
  const blocks = String(text).split(/^\s*\[\[d1_databases\]\]\s*$/m).slice(1);
  for (const block of blocks) {
    const next = block.search(/^\s*\[/m);
    const body = next >= 0 ? block.slice(0, next) : block;
    if (!/^\s*binding\s*=\s*"DB"\s*$/m.test(body)) continue;
    const id = body.match(/^\s*database_id\s*=\s*"([^"]+)"\s*$/m);
    if (id) return id[1];
  }
  throw new Error("No [[d1_databases]] entry with binding = \"DB\" and a database_id in wrangler.toml.");
}

/** A small read-only client for the D1 `/query` endpoint. */
export function d1Client({
  accountId,
  apiToken,
  databaseId,
  fetchImpl = fetch,
  apiBase = "https://api.cloudflare.com/client/v4",
}) {
  return {
    async query(sql, params = []) {
      const response = await fetchImpl(
        `${apiBase}/accounts/${accountId}/d1/database/${databaseId}/query`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiToken}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ sql, params }),
        },
      );
      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new Error(`D1 query failed: HTTP ${response.status} (response was not JSON)`);
      }
      if (!response.ok || !payload.success) {
        const detail =
          (Array.isArray(payload.errors) ? payload.errors.map((error) => error.message || JSON.stringify(error)).join("; ") : "") ||
          `HTTP ${response.status}`;
        throw new Error(`D1 query failed: ${detail}`);
      }
      const first = Array.isArray(payload.result) ? payload.result[0] : payload.result;
      if (!first || first.success === false) {
        throw new Error(`D1 query failed: ${first?.error || "no result"}`);
      }
      return Array.isArray(first.results) ? first.results : [];
    },
  };
}

/** Read every table from the live database and return a complete SQL dump. */
export async function exportDatabase({ client, databaseName = "content-tracker-watchlist", generatedAt = new Date() }) {
  const master = await client.query(
    "SELECT type, name, tbl_name, sql FROM sqlite_master " +
      "WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' " +
      "AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' " +
      "ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'trigger' THEN 2 WHEN 'view' THEN 3 ELSE 4 END, name",
  );
  // D1 keeps its own internal tables (such as _cf_KV) beside the app's tables.
  // They are not readable through the query API (SQLITE_AUTH), so skip them.
  const isD1Internal = (name) => /^_cf_/i.test(String(name));
  const tables = master.filter((row) => row.type === "table" && !isD1Internal(row.name));
  const others = master.filter((row) => row.type !== "table" && !isD1Internal(row.name));
  for (const table of tables) {
    if (/^\s*CREATE\s+VIRTUAL\s+TABLE\b/i.test(table.sql || "")) {
      throw new Error(`D1 export does not support virtual table ${table.name}.`);
    }
  }

  const sections = [
    `-- Content Tracker D1 read-only export`,
    `-- Database: ${databaseName}`,
    `-- Generated at: ${generatedAt.toISOString()}`,
    "",
    "PRAGMA defer_foreign_keys=TRUE;",
    "",
  ];
  for (const row of tables) sections.push(`${String(row.sql).trim().replace(/;?$/, ";")}\n`);
  for (const row of others) sections.push(`${String(row.sql).trim().replace(/;?$/, ";")}\n`);

  const counts = [];
  for (const table of tables) {
    const name = table.name;
    const info = await client.query(`PRAGMA table_info(${quoteIdent(name)})`);
    const columns = info.map((column) => column.name);
    if (!columns.length) throw new Error(`D1 export found no columns for table ${name}.`);
    const primaryKey = info
      .filter((column) => Number(column.pk) > 0)
      .sort((a, b) => Number(a.pk) - Number(b.pk))
      .map((column) => column.name);
    const order = primaryKey.length ? primaryKey.map(quoteIdent).join(", ") : "rowid";
    const countRows = await client.query(`SELECT COUNT(*) AS count FROM ${quoteIdent(name)}`);
    const total = Number(countRows[0]?.count);
    if (!Number.isInteger(total) || total < 0) {
      throw new Error(`D1 export could not read the row count for table ${name}.`);
    }

    const insertPrefix =
      `INSERT INTO ${quoteIdent(name)} (${columns.map(quoteIdent).join(", ")}) VALUES `;
    let written = 0;
    for (let offset = 0; offset < total; offset += PAGE_SIZE) {
      const page = await client.query(
        `SELECT * FROM ${quoteIdent(name)} ORDER BY ${order} LIMIT ${PAGE_SIZE} OFFSET ${offset}`,
      );
      if (!page.length) throw new Error(`D1 export stopped at row ${offset} of ${total} in table ${name}.`);
      for (const record of page) {
        const values = columns.map((column) =>
          sqlLiteral(Object.prototype.hasOwnProperty.call(record, column) ? record[column] : null),
        );
        sections.push(`${insertPrefix}(${values.join(", ")});\n`);
        written++;
      }
    }
    if (written !== total) throw new Error(`D1 export wrote ${written} of ${total} rows for table ${name}.`);
    counts.push({ name, rows: total });
  }

  sections.push(`-- Row counts: ${counts.map((item) => `${item.name}=${item.rows}`).join(", ") || "none"}\n`);
  return { sql: sections.join("\n"), tables: counts };
}

async function main() {
  const output = process.argv[2];
  if (!output) throw new Error("Usage: node tools/export-d1.mjs <path-to-output.sql>");
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId) throw new Error("CLOUDFLARE_ACCOUNT_ID is not set.");
  if (!apiToken) throw new Error("CLOUDFLARE_API_TOKEN is not set.");
  const toml = readFileSync(join(ROOT, "wrangler.toml"), "utf8");
  const databaseId = databaseIdFromToml(toml);
  const client = d1Client({ accountId, apiToken, databaseId });
  const { sql, tables } = await exportDatabase({ client });
  if (!sql.trim()) throw new Error("D1 export produced no SQL.");
  writeFileSync(output, sql);
  const rowSummary = tables.map((table) => `${table.name}=${table.rows}`).join(", ");
  console.log(`Exported D1 schema and data to ${output}: ${Buffer.byteLength(sql)} bytes (${rowSummary}).`);
}

const invokedDirectly = Boolean(process.argv[1]) && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`export-d1: ${error.message}`);
    process.exit(1);
  });
}
