#!/usr/bin/env node
/**
 * Build the committed calendar snapshots.
 *
 * The Release Calendar assembles TMDB films, TVmaze episodes and a Watchmode
 * release feed in one request. That is over the free plan's CPU budget for a
 * month window, so the archive pages and the feeds answered 503 while every
 * other page was fine. This script does the assembly once, off the request
 * path, and writes what the site actually needs:
 *
 *   data/calendar/YYYY-MM.json   one month of compact archive rows
 *   data/calendar/upcoming.json  the next ~100 days of full feed rows
 *   data/calendar/index.json     month labels and counts for the sitemap
 *
 * Run it from the repository root:
 *
 *   node tools/build-calendar-snapshot.mjs             local, uses .dev.vars
 *   node tools/build-calendar-snapshot.mjs --remote    reads the live site
 *
 * Local mode calls `calendar.js` in-process with the TMDB key from .dev.vars.
 * Remote mode asks the deployed `/data/calendar.json` for the same windows,
 * for a machine with no local secrets; it is best-effort, because the deployed
 * handler is CPU-bound and answers 503 intermittently. Both modes retry, so
 * one failed window is not a reason to publish nothing.
 *
 * A failed month keeps the previous file. The script prints what it could not
 * build and exits 0: a scheduled refresh that fails should not turn into a red
 * workflow every time TVmaze has a bad minute. `--strict` makes it exit 1.
 */

import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { itemsFromCalendar } from "../functions/_rules.js";
import { archiveMonths, monthLabel, withoutDailyStrips } from "../functions/_calendar-archive.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data", "calendar");
const SITE_URL = "https://contenttrackerdashboard.pages.dev";
const FEED_DAYS = 100;
const CHUNK_DAYS = 12;
const args = new Set(process.argv.slice(2));
const remote = args.has("--remote");
const strict = args.has("--strict");
const verbose = args.has("--verbose");

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const pad = value => String(value).padStart(2, "0");
const iso = date => date.toISOString().slice(0, 10);
const dayOf = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const keyOf = (year, month) => `${year}-${pad(month)}`;

function loadDevVars() {
  if (remote || !existsSync(join(ROOT, ".dev.vars"))) return;
  const text = readFileSync(join(ROOT, ".dev.vars"), "utf8");
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_]+)\s*=\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    // Do not overwrite a value the caller set deliberately.
    if (!process.env[match[1]]) process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}

function monthRange(key) {
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  return { from: `${key}-01`, to: `${key}-${pad(dayOf(year, month))}` };
}

function daysBetween(from, to) {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const days = [];
  for (let day = start; day <= end; day = new Date(day.getTime() + 86400000)) days.push(iso(day));
  return days;
}

function chunkDays(days, size) {
  const chunks = [];
  for (let index = 0; index < days.length; index += size) chunks.push(days.slice(index, index + size));
  return chunks;
}

async function callLive(params, label) {
  const query = new URLSearchParams({ ...params, fresh: String(Date.now()) });
  const response = await fetch(`${SITE_URL}/data/calendar.json?${query}`, {
    headers: { "User-Agent": "ContentTracker calendar snapshot builder" },
  });
  if (response.status !== 200) throw new Error(`${label}: HTTP ${response.status}`);
  return response.json();
}

async function callLocal(params, label) {
  // Load the server handler only in local mode, so remote mode and the shared
  // rules this tool reads do not pull the handler into the module graph.
  const { default: calendarModule } = await import("../netlify/functions/calendar.js");
  const result = await calendarModule.handler({
    httpMethod: "GET",
    headers: {},
    queryStringParameters: params,
  });
  if (!result || result.statusCode !== 200) {
    throw new Error(`${label}: calendar answered ${result ? result.statusCode : "nothing"}`);
  }
  return JSON.parse(result.body || "{}");
}

async function call(params, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const data = remote ? await callLive(params, label) : await callLocal(params, label);
      if (data && (Array.isArray(data.movies) || Array.isArray(data.episodes))) {
        if (verbose && Array.isArray(data.warnings) && data.warnings.length) {
          console.warn(`  ${label}: ${data.warnings.slice(0, 2).join(" · ")}`);
        }
        return data;
      }
      lastError = new Error(`${label}: no calendar arrays`);
    } catch (error) {
      lastError = error;
    }
    await sleep(600 * attempt);
  }
  throw lastError || new Error(`${label}: failed`);
}

/** One month of full feed-shaped items, assembled from films and episode chunks. */
async function buildMonth(key) {
  const { from, to } = monthRange(key);
  const movies = await call({ from, to, region: "US", include: "movies" }, `${key} films`);
  const episodes = [];
  for (const chunk of chunkDays(daysBetween(from, to), CHUNK_DAYS)) {
    const start = chunk[0];
    const end = chunk[chunk.length - 1];
    const data = await call({
      from: start,
      to: end,
      region: "US",
      include: "episodes",
      backfill: `${start},${end}`,
    }, `${key} episodes ${start}..${end}`);
    episodes.push(...(data.episodes || []));
  }
  return itemsFromCalendar({ movies: movies.movies || [], episodes });
}

function compact(items) {
  return items.map(item => ({
    title: item.title,
    date: item.date,
    platforms: item.platforms,
    rating: item.rating || 0,
    url: item.url,
  }));
}

function unique(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = `${item.kind}:${item.id}:${item.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || String(a.title).localeCompare(String(b.title)));
}

async function main() {
  loadDevVars();
  if (!remote) process.env.WATCHMODE_API_KEY = "";

  await mkdir(OUT, { recursive: true });
  const now = new Date();
  const today = iso(now);
  const horizon = iso(new Date(now.getTime() + FEED_DAYS * 86400000));

  const archive = archiveMonths(now);
  const keys = new Set(archive.map(month => month.key));
  // The feed reaches past the archive window; generate those months too so the
  // upcoming file is not cut short by the archive's one-month look-ahead.
  let cursor = keyOf(now.getUTCFullYear(), now.getUTCMonth() + 1);
  for (let guard = 0; guard < 8; guard += 1) {
    const { from } = monthRange(cursor);
    if (from > horizon) break;
    keys.add(cursor);
    const year = Number(cursor.slice(0, 4));
    const month = Number(cursor.slice(5, 7)) + 1;
    cursor = keyOf(month > 12 ? year + 1 : year, month > 12 ? 1 : month);
  }

  const months = {};
  const all = [];
  const failures = [];

  for (const key of [...keys].sort()) {
    try {
      const items = await buildMonth(key);
      all.push(...items);
      const existing = join(OUT, `${key}.json`);
      const previous = existsSync(existing) ? JSON.parse(await readFile(existing, "utf8")) : null;
      const count = items.length || (previous && previous.count) || 0;
      const compacted = compact(items);
      const snapshotItems = items.length ? compacted : (previous && Array.isArray(previous.items) ? previous.items : []);
      const dailyCount = withoutDailyStrips(snapshotItems).dailyItems.length;
      // `generatedAt` records when this file was last written, so a month whose
      // releases did not change keeps the date it already carries and a rebuilt
      // snapshot leaves the tree unchanged. It is provenance, not the archive's
      // published date: that is the first day of the month (`archiveDate()` in
      // `functions/_calendar-archive.js`), so a weekly run cannot restamp the
      // page, its structured data or its sitemap entry.
      const sameItems = Boolean(previous) && items.length > 0 &&
        JSON.stringify(previous.items || []) === JSON.stringify(compacted);
      const keep = Boolean(previous) && (sameItems || items.length === 0);
      let generatedAt = keep ? String(previous.generatedAt || "") : "";
      if (!keep) {
        generatedAt = new Date().toISOString();
        await writeFile(existing, JSON.stringify({
          key,
          label: monthLabel(key),
          generatedAt,
          count,
          items: compacted,
        }), "utf8");
      }
      months[key] = { label: monthLabel(key), count, dailyCount, ...(generatedAt ? { generatedAt } : {}) };
      console.log(`${key}  ${count} items`);
    } catch (error) {
      failures.push(key);
      const existing = join(OUT, `${key}.json`);
      if (existsSync(existing)) {
        const previous = JSON.parse(await readFile(existing, "utf8"));
        const previousDaily = typeof previous.dailyCount === "number"
          ? previous.dailyCount
          : withoutDailyStrips(previous.items || []).dailyItems.length;
        months[key] = {
          label: monthLabel(key),
          count: previous.count || (previous.items || []).length,
          dailyCount: previousDaily,
          ...(previous.generatedAt ? { generatedAt: previous.generatedAt } : {}),
        };
        console.warn(`${key}  kept the previous snapshot (${months[key].count} items): ${error.message}`);
      } else {
        months[key] = { label: monthLabel(key), count: 0, dailyCount: 0 };
        console.warn(`${key}  no snapshot: ${error.message}`);
      }
    }
    await sleep(remote ? 1200 : 350);
  }

  // The archive manifest only needs the months the site publishes, not the
  // extra feed-only months.
  const manifest = {};
  for (const month of archive) manifest[month.key] = months[month.key] || { label: month.label, count: 0, dailyCount: 0 };
  await writeFile(join(OUT, "index.json"), JSON.stringify({
    generatedAt: new Date().toISOString(),
    months: manifest,
  }), "utf8");

  const upcoming = unique(all.filter(item => item.date >= today && item.date <= horizon));
  if (upcoming.length) {
    await writeFile(join(OUT, "upcoming.json"), JSON.stringify({
      generatedAt: new Date().toISOString(),
      range: { from: today, to: horizon },
      items: upcoming,
    }), "utf8");
  }
  console.log(`\n${Object.keys(manifest).length} archive months, ${upcoming.length} upcoming items, ${failures.length} failed month(s)`);
  if (failures.length) console.warn(`Failed: ${failures.join(", ")}`);
  if (strict && failures.length) process.exitCode = 1;
}

const invokedDirectly = Boolean(process.argv[1]) && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly) {
  main().catch(error => {
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
  });
}
