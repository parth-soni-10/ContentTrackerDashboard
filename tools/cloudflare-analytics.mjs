#!/usr/bin/env node
/**
 * Read Cloudflare Web Analytics (RUM) for this site and gate field Core Web
 * Vitals at both p75 and p95.
 *
 *   node tools/cloudflare-analytics.mjs --check
 *   node tools/cloudflare-analytics.mjs --days=7 --markdown
 *   node tools/cloudflare-analytics.mjs --days=7 --gate
 *   node tools/cloudflare-analytics.mjs --since=2026-12-02 --gate --write-field
 *
 * The GraphQL Analytics API accepts API tokens only, so the token needs
 * Account -> Account Analytics -> Read. It is read from CLOUDFLARE_API_TOKEN or
 * from `.dev.vars`/`.env` and is never printed.
 *
 * A percentile over fewer than MIN_SESSIONS sessions is set by one visitor, so
 * it is not a measurement of the site. `--gate` treats that as a failure, not
 * as a pass: "insufficient data" and "Good" are different answers, and a gate
 * that cannot tell them apart is not a gate.
 *
 * Web Analytics also has to be enabled on the site once, in the Cloudflare
 * dashboard (Speed -> Web Analytics -> Add a site). This script can read the
 * RUM dataset but cannot turn collection on; `--check` reports whether a site
 * is registered.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.cloudflare.com/client/v4";
const GRAPHQL = `${API}/graphql`;
const SITE_HOST = process.env.PERF_HOST || "contenttrackerdashboard.pages.dev";

export const MIN_SESSIONS = 50;
/** Google's bands: [good, poor]. Above `poor` is Poor. */
export const THRESHOLDS = {
  lcp_ms: [2500, 4000],
  inp_ms: [200, 500],
  cls: [0.1, 0.25],
  fcp_ms: [1800, 3000],
  ttfb_ms: [800, 1800],
};
export const GATED_METRICS = ["lcp_ms", "inp_ms", "cls"];
export const GATED_PERCENTILES = ["p75", "p95"];

/** good | needs-improvement | poor | insufficient | unknown */
export function metricStatus(metric, value, samples) {
  if (typeof samples !== "number" || samples < MIN_SESSIONS) return "insufficient";
  if (typeof value !== "number" || !Number.isFinite(value)) return "unknown";
  const band = THRESHOLDS[metric];
  if (!band) return "unknown";
  if (value <= band[0]) return "good";
  if (value > band[1]) return "poor";
  return "needs-improvement";
}

export function metricKey(metric, percentile) {
  if (percentile === "p75") return metric;
  if (metric === "cls") return `cls_${percentile}`;
  return `${metric.replace(/_ms$/, "")}_${percentile}_ms`;
}

/**
 * Every device row and every device × path row is judged at p75 and p95.
 * A row under MIN_SESSIONS is a failure with status "insufficient".
 */
export function gateFailures(deviceRows = [], pathRows = []) {
  const failures = [];
  const check = (row, scope) => {
    const samples = Number(row && row.samples) || 0;
    for (const percentile of GATED_PERCENTILES) {
      for (const metric of GATED_METRICS) {
        const value = row ? row[metricKey(metric, percentile)] : undefined;
        const status = metricStatus(metric, value, samples);
        if (status === "good") continue;
        failures.push({
          scope,
          ...(scope === "path"
            ? { path: row.path, device: row.device }
            : { device: row ? row.device : "(none)" }),
          metric,
          percentile,
          status,
          value: value ?? null,
          samples,
        });
      }
    }
  };
  if (!deviceRows.length) {
    failures.push({
      scope: "device",
      device: "(no field data)",
      metric: "*",
      percentile: "p95",
      status: "insufficient",
      value: null,
      samples: 0,
    });
    return failures;
  }
  for (const row of deviceRows) check(row, "device");
  for (const row of pathRows) check(row, "path");
  return failures;
}

function readArgument(args, name, fallback) {
  const prefix = `--${name}=`;
  const found = args.find(value => value.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

/** Local secrets: `.dev.vars` wins over `.env`; values are never logged. */
export function readLocalEnv(root = ROOT) {
  const values = {};
  for (const name of [".dev.vars", ".env"]) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!match || values[match[1]]) continue;
      let value = match[2].trim();
      if (value.length > 1 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
        value = value.slice(1, -1);
      }
      values[match[1]] = value;
    }
  }
  return values;
}

function credentials() {
  const local = readLocalEnv();
  return {
    token: process.env.CLOUDFLARE_API_TOKEN || local.CLOUDFLARE_API_TOKEN || "",
    account: process.env.CLOUDFLARE_ACCOUNT_ID || local.CLOUDFLARE_ACCOUNT_ID || "",
  };
}

async function request(url, token, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    signal: AbortSignal.timeout(20000),
  });
  const text = await response.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!response.ok || (body && body.success === false)) {
    const detail = body && Array.isArray(body.errors) && body.errors.length
      ? body.errors.map(error => `${error.code ? `${error.code} ` : ""}${error.message || "unknown error"}`).join("; ")
      : `HTTP ${response.status}`;
    throw new Error(detail.slice(0, 300));
  }
  return body;
}

function groupsOf(body) {
  const accounts = body && body.data && body.data.viewer ? body.data.viewer.accounts : null;
  const account = Array.isArray(accounts) ? accounts[0] : null;
  return (account && account.rumWebVitalsEventsAdaptiveGroups) || [];
}

const quantiles = `
  largestContentfulPaintP75 largestContentfulPaintP95
  interactionToNextPaintP75 interactionToNextPaintP95
  cumulativeLayoutShiftP75 cumulativeLayoutShiftP95
  firstContentfulPaintP75 firstContentfulPaintP95
  timeToFirstByteP75 timeToFirstByteP95`;

function query(byPath) {
  return `query Vitals($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumWebVitalsEventsAdaptiveGroups(
        limit: ${byPath ? 200 : 10}
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host, bot: 0 }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { ${byPath ? "requestPath deviceType" : "deviceType"} }
        quantiles { ${quantiles} }
      }
    }
  }
}`;
}

function toRow(group) {
  const q = group.quantiles || {};
  const dimensions = group.dimensions || {};
  return {
    device: String(dimensions.deviceType || "unknown").toLowerCase(),
    ...(dimensions.requestPath ? { path: dimensions.requestPath } : {}),
    samples: Number(group.count) || 0,
    lcp_ms: q.largestContentfulPaintP75,
    lcp_p95_ms: q.largestContentfulPaintP95,
    inp_ms: q.interactionToNextPaintP75,
    inp_p95_ms: q.interactionToNextPaintP95,
    cls: q.cumulativeLayoutShiftP75,
    cls_p95: q.cumulativeLayoutShiftP95,
    fcp_ms: q.firstContentfulPaintP75,
    fcp_p95_ms: q.firstContentfulPaintP95,
    ttfb_ms: q.timeToFirstByteP75,
    ttfb_p95_ms: q.timeToFirstByteP95,
  };
}

function fixed(value, digits = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : "-";
}

function printTable(rows) {
  console.log("\ndevice       sessions   LCP p75/p95   INP p75/p95   CLS p75/p95   status");
  console.log("-".repeat(82));
  for (const row of rows) {
    const statuses = GATED_PERCENTILES.flatMap(percentile =>
      GATED_METRICS.map(metric => metricStatus(metric, row[metricKey(metric, percentile)], row.samples)));
    const overall = row.samples < MIN_SESSIONS
      ? "insufficient data"
      : statuses.every(status => status === "good") ? "good" : statuses.includes("poor") ? "poor" : "needs work";
    console.log(
      `${row.device.padEnd(12)} ${String(row.samples).padStart(8)}   ` +
      `${fixed(row.lcp_ms).padStart(5)}/${fixed(row.lcp_p95_ms).padEnd(6)}   ` +
      `${fixed(row.inp_ms).padStart(5)}/${fixed(row.inp_p95_ms).padEnd(6)}   ` +
      `${fixed(row.cls, 3).padStart(5)}/${fixed(row.cls_p95, 3).padEnd(6)}   ${overall}`
    );
  }
}

async function verifyToken(token, account) {
  try {
    return await request(`${API}/user/tokens/verify`, token);
  } catch (error) {
    if (!account) throw error;
    return request(`${API}/accounts/${account}/tokens/verify`, token);
  }
}

/** null when the token cannot read site settings; an empty array is a real "none". */
async function listRumSites(token, account) {
  try {
    const body = await request(`${API}/accounts/${account}/rum/site_info/list?per_page=50`, token);
    return (body && body.result) || [];
  } catch {
    return null;
  }
}

async function runCheck(token, account) {
  if (!account) {
    console.error("Set CLOUDFLARE_ACCOUNT_ID: an account-scoped token cannot list accounts.");
    return false;
  }
  const verify = await verifyToken(token, account);
  console.log(`Token: ${(verify && verify.result && verify.result.status) || "unknown"}`);
  const sites = await listRumSites(token, account);
  if (sites === null) {
    console.log("Web Analytics sites: not readable with this token (needs Account Settings Read); registration was not checked.");
    return true;
  }
  console.log(`Web Analytics sites: ${sites.length}`);
  for (const site of sites) {
    const host = String((site.rules && site.rules[0] && site.rules[0].host) || site.host || "").replace(/[()$^]/g, "");
    console.log(`  host=${host || "unknown"} site_tag=${site.site_tag || "unknown"}`);
  }
  if (!sites.some(site => JSON.stringify(site).includes("contenttrackerdashboard"))) {
    console.log("  This site is not registered yet: enable Web Analytics on the Pages project (Metrics -> Web Analytics).");
  }
  return true;
}

async function main() {
  const args = process.argv.slice(2);
  const { token, account } = credentials();
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node tools/cloudflare-analytics.mjs [--check] [--days=7] [--since=YYYY-MM-DD] [--until=YYYY-MM-DD] [--gate] [--json] [--markdown] [--write-field]");
    return 0;
  }
  if (!token || !account) {
    console.error("Missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID.");
    console.error("Create a token with Account -> Account Analytics -> Read and set both as repository secrets.");
    return 3;
  }
  if (args.includes("--check")) {
    return (await runCheck(token, account)) ? 0 : 1;
  }

  const days = Number(readArgument(args, "days", "7")) || 7;
  const until = readArgument(args, "until", new Date().toISOString().slice(0, 10));
  const since = readArgument(args, "since", new Date(Date.parse(`${until}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10));
  const filters = { account, host: SITE_HOST, since: `${since}T00:00:00Z`, until: `${until}T00:00:00Z` };

  const deviceBody = await request(GRAPHQL, token, {
    method: "POST",
    body: JSON.stringify({ query: query(false), variables: filters }),
  });
  const pathBody = await request(GRAPHQL, token, {
    method: "POST",
    body: JSON.stringify({ query: query(true), variables: filters }),
  });
  const deviceRows = groupsOf(deviceBody).map(toRow);
  const pathRows = groupsOf(pathBody).map(toRow).filter(row => row.path);

  const report = { site: SITE_HOST, since, until, minSessions: MIN_SESSIONS, devices: deviceRows, paths: pathRows };
  if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else printTable(deviceRows);

  if (args.includes("--write-field")) {
    const dir = path.join(ROOT, "perf");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `field-${until}.json`);
    fs.writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
    console.log(`\nWrote ${path.relative(ROOT, file)}`);
  }

  if (args.includes("--markdown")) {
    console.log("\n| device | sessions | LCP p75 | LCP p95 | INP p75 | INP p95 | CLS p75 | CLS p95 |");
    console.log("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const row of deviceRows) {
      console.log(`| ${row.device} | ${row.samples} | ${fixed(row.lcp_ms)} | ${fixed(row.lcp_p95_ms)} | ${fixed(row.inp_ms)} | ${fixed(row.inp_p95_ms)} | ${fixed(row.cls, 3)} | ${fixed(row.cls_p95, 3)} |`);
    }
  }

  if (!args.includes("--gate")) return 0;
  const failures = gateFailures(deviceRows, pathRows);
  if (!failures.length) {
    console.log("\nField gate: every device and path is Good at p75 and p95.");
    return 0;
  }
  console.error(`\nField gate: ${failures.length} failure(s).`);
  for (const failure of failures.slice(0, 40)) {
    const where = failure.scope === "path" ? `${failure.path} (${failure.device})` : failure.device;
    console.error(`  ${where} · ${failure.metric} ${failure.percentile} = ${failure.value} (${failure.status}, ${failure.samples} sessions)`);
  }
  if (failures.length > 40) console.error(`  ...and ${failures.length - 40} more.`);
  return 1;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().then(code => process.exit(code)).catch(error => {
    console.error(`cloudflare-analytics: ${error.message}`);
    process.exit(1);
  });
}
