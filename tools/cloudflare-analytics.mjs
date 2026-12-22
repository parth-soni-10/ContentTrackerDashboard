#!/usr/bin/env node
/**
 * Read Cloudflare Web Analytics (RUM) for this site and gate field Core Web
 * Vitals at p75, the percentile Google's own assessment uses. p95 is printed
 * beside it as context and never decides the verdict.
 *
 *   node tools/cloudflare-analytics.mjs --check
 *   node tools/cloudflare-analytics.mjs --days=7 --markdown
 *   node tools/cloudflare-analytics.mjs --days=7 --gate
 *   node tools/cloudflare-analytics.mjs --since=2026-12-02 --gate --write-field
 *   node tools/cloudflare-analytics.mjs --days=7 --breakdown
 *
 * The GraphQL Analytics API accepts API tokens only, so the token needs
 * Account -> Account Analytics -> Read. It is read from CLOUDFLARE_API_TOKEN or
 * from `.dev.vars`/`.env` and is never printed.
 *
 * Cloudflare returns LCP, INP, FCP and TTFB quantiles in microseconds, and CLS
 * unitless. RUM's group `count` is a pageview count, not a session count, so
 * sessions are read from `rumPageloadEventsAdaptiveGroups.sum.visits`.
 *
 * A percentile over fewer than MIN_SESSIONS sessions is set by one visitor, so
 * it is not a measurement of the site. `--gate` therefore has two modes, and
 * they answer different questions:
 *
 *   readiness (the default)  Fail only on a measured row that is outside
 *                            Google's Good band. A row under the session
 *                            minimum is reported as unmeasured and does not
 *                            fail: on a site with one session a week, a gate
 *                            that calls that a failure is red forever, and a
 *                            permanently red check hides the regression it was
 *                            meant to catch.
 *   enforce (--enforce)      A row that is unmeasured is a failure too. This is
 *                            for a site that does have field traffic: there, a
 *                            missing measurement means the instrumentation is
 *                            broken. The 50-session minimum is unchanged.
 *
 * Neither mode treats "insufficient" as "Good". They differ in whether missing
 * evidence is an error or a gap to report.
 *
 * Known bots are excluded from every query (bot = 1) and the report names how
 * many pageviews that removed. A Lighthouse or throttled run cannot be told
 * apart from a visitor: RUM stores the parsed browser and OS, not the user
 * agent string, and carries no automation flag. The report says that plainly
 * instead of guessing.
 *
 * --breakdown answers "who is in the slow tail, and which phase is slow". It
 * slices the same window by page x device, navigation type, browser and OS
 * version, country, the LCP element and its four phases, the CLS element, and
 * the connection/DNS/TLS timings. RUM has no connection-type dimension - the
 * beacon does not record it - so the connection timings stand in for it, and
 * the report says so. Each row prints the number of pageviews behind its
 * percentiles, because a p95 from two samples is one visit, not a trend. A
 * client-side route change is its own pageview ('routing-apis', or
 * 'soft-navigation' on Chrome 151+); it has no document load, so its LCP is
 * not a first-visit paint.
 *
 * Web Analytics is enabled on the Pages project. `--check` verifies the token
 * and, when the token can read account settings, whether the site is
 * registered; otherwise it says that registration was not checked.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.cloudflare.com/client/v4";
const GRAPHQL = `${API}/graphql`;
const SITE_HOST = process.env.PERF_HOST || "contenttrackerdashboard.pages.dev";
/** Cloudflare's "token was rejected" answers; the GraphQL endpoint uses 400 + 9106. */
const AUTH_ERROR_CODES = new Set([9106, 10000]);

export const MIN_SESSIONS = 50;
/** Below this many vitals samples, one visit sets the percentile. */
export const TAIL_MIN_SAMPLES = 5;
/** Google's bands: [good, poor]. Above `poor` is Poor. */
export const THRESHOLDS = {
  lcp_ms: [2500, 4000],
  inp_ms: [200, 500],
  cls: [0.1, 0.25],
  fcp_ms: [1800, 3000],
  ttfb_ms: [800, 1800],
};
export const GATED_METRICS = ["lcp_ms", "inp_ms", "cls"];
/** The one percentile that decides the verdict. p95 is context beside it. */
export const VERDICT_PERCENTILE = "p75";

/** good | needs-improvement | poor | insufficient | unknown */
export function metricStatus(metric, value, sessions) {
  if (typeof sessions !== "number" || sessions < MIN_SESSIONS) return "insufficient";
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

/** The two gate policies. See the header for what each one answers. */
export const GATE_MODES = ["readiness", "enforce"];

/** A status that is a measurement outside Google's Good band. */
const isOutOfBand = status => status === "needs-improvement" || status === "poor";

/**
 * Every device row and every device × path row is judged at p75. p95 is
 * reported beside it as context; it never fails a row.
 *
 * In `enforce` mode a row that cannot be measured - under MIN_SESSIONS, or with
 * no vitals sample - is a failure. In `readiness` mode (the default) it is not:
 * only a measurement outside the Good band fails the gate. Pageviews are
 * reported alongside but do not satisfy the session minimum in either mode.
 */
export function gateFailures(deviceRows = [], pathRows = [], { mode = "readiness" } = {}) {
  if (!GATE_MODES.includes(mode)) throw new Error(`Unknown gate mode: ${mode}`);
  const enforce = mode === "enforce";
  const failures = [];
  const check = (row, scope) => {
    const sessions = Number(row && row.sessions) || 0;
    const pageviews = Number(row && row.pageviews) || 0;
    for (const metric of GATED_METRICS) {
      const value = row ? row[metricKey(metric, VERDICT_PERCENTILE)] : undefined;
      const status = metricStatus(metric, value, sessions);
      if (status === "good") continue;
      if (!enforce && !isOutOfBand(status)) continue;
      failures.push({
        scope,
        ...(scope === "path"
          ? { path: row.path, device: row.device }
          : { device: row ? row.device : "(none)" }),
        metric,
        percentile: VERDICT_PERCENTILE,
        status,
        value: value ?? null,
        sessions,
        pageviews,
      });
    }
  };
  if (!deviceRows.length) {
    if (enforce) {
      failures.push({
        scope: "device",
        device: "(no field data)",
        metric: "*",
        percentile: "p95",
        status: "insufficient",
        value: null,
        sessions: 0,
        pageviews: 0,
      });
    }
    return failures;
  }
  for (const row of deviceRows) check(row, "device");
  if (!pathRows.length) {
    if (enforce) {
      failures.push({
        scope: "path",
        path: "(no path field data)",
        device: "(unknown)",
        metric: "*",
        percentile: "p95",
        status: "insufficient",
        value: null,
        sessions: 0,
        pageviews: 0,
      });
    }
    return failures;
  }
  for (const row of pathRows) check(row, "path");
  return failures;
}

/**
 * The rows no measurement came from, so readiness can print them instead of
 * pretending they passed. One entry per row is enough: if the row is under the
 * session minimum, every metric on it is unmeasured for the same reason.
 */
export function unmeasuredRows(deviceRows = [], pathRows = []) {
  const notes = [];
  const collect = (row, scope) => {
    const sessions = Number(row && row.sessions) || 0;
    for (const metric of GATED_METRICS) {
      const status = metricStatus(metric, row ? row[metricKey(metric, VERDICT_PERCENTILE)] : undefined, sessions);
      if (status !== "insufficient" && status !== "unknown") continue;
      notes.push({
        scope,
        ...(scope === "path" ? { path: row.path } : {}),
        device: row ? row.device : "(none)",
        metric,
        status,
        sessions,
        pageviews: Number(row && row.pageviews) || 0,
      });
      return;
    }
  };
  if (!deviceRows.length) {
    notes.push({ scope: "device", device: "(no field data)", metric: "*", status: "insufficient", sessions: 0, pageviews: 0 });
  }
  for (const row of deviceRows) collect(row, "device");
  if (!pathRows.length) {
    notes.push({ scope: "path", path: "(no path field data)", device: "(unknown)", metric: "*", status: "insufficient", sessions: 0, pageviews: 0 });
  }
  for (const row of pathRows) collect(row, "path");
  return notes;
}

/**
 * A read that cannot be a measurement: a device with pageviews and no
 * sessions is an impossible pair, so one of the two datasets came back
 * partial. Path rows without any device row are the same sign. The gate must
 * not call that a pass.
 */
export function readCoverageGap(deviceRows = [], pathRows = []) {
  if (!deviceRows.length) {
    return pathRows.some(row => (Number(row && row.pageviews) || 0) > 0)
      ? [{ device: "(no device rows)" }]
      : [];
  }
  return deviceRows.filter(row =>
    (Number(row && row.pageviews) || 0) > 0 && (Number(row && row.sessions) || 0) === 0);
}

/** How many reads a partial sessions answer gets before it is a gap. */
export const PARTIAL_READ_ATTEMPTS = 4;
/** The first wait between reads; each later wait is a multiple of it. */
export const PARTIAL_READ_DELAY_MS = 2500;

/**
 * Read again until the answer covers the vitals rows. Cloudflare's sessions
 * dataset can answer a window with 0 visits while the vitals dataset already
 * has pageviews; an immediate second read tends to get the same partial answer,
 * so the reads are spaced out. `read` returns the value `isComplete` judges.
 */
export async function retryPartialRead(read, isComplete, {
  attempts = PARTIAL_READ_ATTEMPTS,
  delayMs = PARTIAL_READ_DELAY_MS,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  let result;
  let used = 0;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    used += 1;
    if (attempt > 0) await wait(delayMs * attempt);
    result = await read();
    if (isComplete(result)) return { result, attempts: used, complete: true };
  }
  return { result, attempts: used, complete: false };
}

/** A row the gate can judge: enough sessions and at least one vitals sample. */
export function measuredRow(row) {
  const sessions = Number(row && row.sessions) || 0;
  return sessions >= MIN_SESSIONS &&
    GATED_METRICS.some(metric => typeof row[metricKey(metric, VERDICT_PERCENTILE)] === "number");
}

/**
 * The one line the gate ends with when nothing failed. A window with no
 * measurement is a gap and says so, because "passed" on no evidence is the
 * false pass this line exists to prevent: Cloudflare answers -1 for a window
 * it has no quantiles for, and a row under the session minimum has no p75 to
 * judge.
 */
export function fieldVerdict(deviceRows = [], pathRows = [], { mode = "readiness" } = {}) {
  if (!GATE_MODES.includes(mode)) throw new Error(`Unknown gate mode: ${mode}`);
  const measured = [...deviceRows, ...pathRows].filter(measuredRow).length;
  const unmeasured = unmeasuredRows(deviceRows, pathRows).length;
  if (!measured) {
    return `Field gate (${mode}): gap - nothing was measured. ` +
      `No row has a vitals sample above the ${MIN_SESSIONS}-session minimum. ` +
      `${unmeasured} row(s) unmeasured. This is not a pass.`;
  }
  return `Field gate (${mode}): passed - ${measured} measured row(s), ` +
    `none outside the Good band at p75.` +
    (unmeasured ? ` ${unmeasured} row(s) unmeasured.` : "");
}

/**
 * What the figures include and leave out, one line each, so a reader never has
 * to guess whether a synthetic run is inside them.
 */
export function reportNotes({ bots = {} } = {}) {
  const pageviews = Number(bots.pageviews) || 0;
  const sessions = Number(bots.sessions) || 0;
  return [
    `Known bots: ${pageviews} pageview(s), ${sessions} session(s) excluded (bot = 1).`,
    "Lab visits: the weekly lab workflow blocks the analytics beacon, so its runs never enter these " +
      "figures. A manual Lighthouse or throttled run that does not block it cannot be identified - RUM " +
      "records the parsed browser and OS, not the user agent string, and has no automation flag.",
    "Soft navigations: a client-side route change (Cloudflare's 'routing-apis', or 'soft-navigation' " +
      "on Chrome 151+) is counted as its own pageview but has no document load, so its LCP is not a " +
      "first-visit paint.",
    "p75 decides the verdict; p95 is context only.",
  ];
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
    // A rejected token is the one failure a reader can fix without reading a
    // stack trace, so it says what to do in one line. The GraphQL endpoint
    // answers an invalid token with HTTP 400 and code 9106, not 401, so the
    // status alone does not catch it.
    const authError = body && Array.isArray(body.errors)
      ? body.errors.find(error => AUTH_ERROR_CODES.has(error.code))
      : null;
    if (response.status === 401 || response.status === 403 || authError) {
      const reason = authError
        ? `${authError.code} ${String(authError.message || "").replace(/\s*\(status: \d+\)\s*$/, "")}`
        : `HTTP ${response.status}`;
      throw new Error(`the Cloudflare API token was rejected (${reason}). ` +
        "Create a token with Account Analytics: Read, set it as CLOUDFLARE_API_TOKEN, and re-run.");
    }
    const detail = body && Array.isArray(body.errors) && body.errors.length
      ? body.errors.map(error => `${error.code ? `${error.code} ` : ""}${error.message || "unknown error"}`).join("; ")
      : `HTTP ${response.status}`;
    throw new Error(detail.slice(0, 300));
  }
  return body;
}

function groupsOf(body, dataset = "rumWebVitalsEventsAdaptiveGroups") {
  const accounts = body && body.data && body.data.viewer ? body.data.viewer.accounts : null;
  const account = Array.isArray(accounts) ? accounts[0] : null;
  return (account && account[dataset]) || [];
}

const quantiles = `
  largestContentfulPaintP75 largestContentfulPaintP95
  interactionToNextPaintP75 interactionToNextPaintP95
  cumulativeLayoutShiftP75 cumulativeLayoutShiftP95
  firstContentfulPaintP75 firstContentfulPaintP95
  timeToFirstByteP75 timeToFirstByteP95`;

function vitalsQuery(byPath) {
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

/** Known-bot pageviews, so the report can say what the bot filter removed. */
function botQuery() {
  return `query Bots($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumPageloadEventsAdaptiveGroups(
        limit: 1
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host, bot: 1 }
      ) {
        count
        sum { visits }
      }
    }
  }
}`;
}

function pageloadQuery(byPath) {
  return `query Sessions($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumPageloadEventsAdaptiveGroups(
        limit: ${byPath ? 200 : 10}
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host, bot: 0 }
      ) {
        count
        sum { visits }
        dimensions { ${byPath ? "requestPath deviceType" : "deviceType"} }
      }
    }
  }
}`;
}

/* ── SLOW-TAIL BREAKDOWN ─────────────────────────────────────────────────── */

/**
 * One slice of the vitals groups. The four LCP phases at p95 are requested
 * together, because the phase that carries the tail is the answer: a late
 * TTFB is the origin, a late resource load is bytes, and a late render delay
 * is main-thread work.
 */
function tailVitalsQuery(dimensions, limit = 200) {
  return `query Tail($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumWebVitalsEventsAdaptiveGroups(
        limit: ${limit}
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host, bot: 0 }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { ${dimensions.join(" ")} }
        quantiles {
          largestContentfulPaintP75 largestContentfulPaintP95
          timeToFirstByteP75 timeToFirstByteP95
          lcpResourceLoadDelayP95 lcpResourceLoadTimeP95 lcpElementRenderDelayP95
          cumulativeLayoutShiftP95
        }
      }
    }
  }
}`;
}

/**
 * Connection setup timings. RUM records no connection type (no dimension for
 * it), so these are the nearest measured answer to "was the link slow": a
 * long DNS/TLS/TCP setup is a network path, not a site fault.
 */
function tailConnectionQuery() {
  return `query TailConn($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumPerformanceEventsAdaptiveGroups(
        limit: 50
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host, bot: 0 }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { deviceType countryName }
        quantiles { connectionTimeP75 connectionTimeP95 dnsTimeP95 tlsTimeP95 }
      }
    }
  }
}`;
}

/**
 * One vitals group as a tail row. `pageviews` is the group's count, which is
 * not the number of LCP values: Cloudflare answers a percentile from the
 * pageviews that reported the metric. Keep both TTFB percentiles, because with
 * two pageviews p75 and p95 are the two values and the tail has to be read.
 */
export function tailRow(group, extra = {}) {
  const q = group.quantiles || {};
  return {
    ...extra,
    pageviews: Number(group.count) || 0,
    lcp_ms: microsToMs(q.largestContentfulPaintP75),
    lcp_p95_ms: microsToMs(q.largestContentfulPaintP95),
    ttfb_ms: microsToMs(q.timeToFirstByteP75),
    ttfb_p95_ms: microsToMs(q.timeToFirstByteP95),
    resource_delay_p95_ms: microsToMs(q.lcpResourceLoadDelayP95),
    resource_load_p95_ms: microsToMs(q.lcpResourceLoadTimeP95),
    render_delay_p95_ms: microsToMs(q.lcpElementRenderDelayP95),
    cls_p95: unitless(q.cumulativeLayoutShiftP95),
  };
}

/** A percentile this thin is one or two pageviews, so it marks the row. */
export function thinTail(pageviews) {
  return !(Number(pageviews) >= TAIL_MIN_SAMPLES);
}

function tailGroups(body, extraOf) {
  return groupsOf(body).map(group => tailRow(group, extraOf(group.dimensions || {}, group)));
}

function byP95(a, b) {
  return (b.lcp_p95_ms ?? -1) - (a.lcp_p95_ms ?? -1);
}

/** Join each page row to the sessions the pageload dataset counted for it. */
function attachPageSessions(rows, pathRows) {
  const key = row => `${row.device}\u0000${row.path || ""}`;
  const sessions = new Map(pathRows.map(row => [key(row), Number(row.sessions) || 0]));
  return rows.map(row => ({ ...row, sessions: sessions.get(key(row)) ?? null }));
}

/**
 * The slices read in one pass, in table order. The combined 'slow' slice is the
 * one row that answers "who is in the tail": page, device, browser, OS,
 * country, navigation type and the 5-minute bucket together, instead of three
 * tables a reader has to join by eye.
 */
const TAIL_SLICES = [
  {
    name: "page",
    dimensions: ["requestPath", "deviceType"],
    extra: dims => ({
      path: dims.requestPath || "(none)",
      device: String(dims.deviceType || "unknown").toLowerCase(),
    }),
  },
  {
    name: "slow",
    dimensions: [
      "requestPath", "deviceType", "userAgentBrowser", "browserVersion",
      "userAgentOS", "osVersion", "countryName", "navigationType", "datetimeFiveMinutes",
    ],
    limit: 500,
    extra: dims => ({
      path: dims.requestPath || "(none)",
      device: String(dims.deviceType || "unknown").toLowerCase(),
      browser: dims.userAgentBrowser || "(unknown)",
      browser_version: dims.browserVersion || "",
      os: dims.userAgentOS || "(unknown)",
      os_version: dims.osVersion || "",
      country: dims.countryName || "(unknown)",
      navigation: dims.navigationType || "(none)",
      time: dims.datetimeFiveMinutes || "(unknown)",
    }),
  },
  {
    name: "navigation",
    dimensions: ["requestPath", "navigationType"],
    extra: dims => ({ path: dims.requestPath || "(none)", navigation: dims.navigationType || "(none)" }),
  },
  {
    name: "browser",
    dimensions: ["requestPath", "userAgentBrowser", "browserVersion"],
    extra: dims => ({
      path: dims.requestPath || "(none)",
      browser: dims.userAgentBrowser || "(unknown)",
      version: dims.browserVersion || "",
    }),
  },
  {
    name: "os",
    dimensions: ["requestPath", "userAgentOS", "osVersion"],
    extra: dims => ({
      path: dims.requestPath || "(none)",
      os: dims.userAgentOS || "(unknown)",
      version: dims.osVersion || "",
    }),
  },
  {
    name: "country",
    dimensions: ["requestPath", "countryName"],
    extra: dims => ({ path: dims.requestPath || "(none)", country: dims.countryName || "(unknown)" }),
  },
  {
    name: "lcp",
    dimensions: ["requestPath", "lcpInitiatorType", "largestContentfulPaintObjectHost", "largestContentfulPaintObjectPath"],
    extra: dims => ({
      path: dims.requestPath || "(none)",
      initiator: dims.lcpInitiatorType || "(unknown)",
      object: [dims.largestContentfulPaintObjectHost, dims.largestContentfulPaintObjectPath].filter(Boolean).join("") || "(none)",
    }),
  },
  {
    name: "cls",
    dimensions: ["requestPath", "cumulativeLayoutShiftElement"],
    extra: dims => ({ path: dims.requestPath || "(none)", element: dims.cumulativeLayoutShiftElement || "(unknown)" }),
  },
];

async function readTail(filters, token, pathRows) {
  const send = query => request(GRAPHQL, token, {
    method: "POST",
    body: JSON.stringify({ query, variables: filters }),
  });
  // Promise.allSettled: one slice Cloudflare cannot answer is a named gap in
  // the diagnosis, not a reason to lose the other seven. None of it can change
  // the gate: readTail() runs after the gate's rows are read and its errors are
  // printed as notes.
  const results = await Promise.allSettled([
    ...TAIL_SLICES.map(slice => send(tailVitalsQuery(slice.dimensions, slice.limit))),
    send(tailConnectionQuery()),
  ]);
  const tail = { slices: {}, errors: [] };
  TAIL_SLICES.forEach((slice, index) => {
    const result = results[index];
    if (result.status === "rejected") {
      tail.errors.push(`${slice.name}: ${result.reason && result.reason.message ? result.reason.message : result.reason}`);
      tail.slices[slice.name] = [];
      return;
    }
    tail.slices[slice.name] = tailGroups(result.value, slice.extra);
  });
  tail.slices.page = attachPageSessions(tail.slices.page, pathRows).filter(row => row.pageviews > 0).sort(byP95);
  for (const name of ["slow", "navigation", "browser", "os", "country", "lcp"]) {
    tail.slices[name] = tail.slices[name].sort(byP95);
  }
  // Only the slow rows: a 45-row combined table hides the two that matter.
  tail.slices.slow = tail.slices.slow
    .filter(row => (row.lcp_p95_ms ?? 0) >= 2500 || (row.lcp_ms ?? 0) >= 2500);
  tail.slices.cls = tail.slices.cls.sort((a, b) => (b.cls_p95 ?? -1) - (a.cls_p95 ?? -1));
  const connBody = results[TAIL_SLICES.length];
  if (connBody.status === "fulfilled") {
    tail.connection = groupsOf(connBody.value, "rumPerformanceEventsAdaptiveGroups").map(group => {
      const q = group.quantiles || {};
      const dims = group.dimensions || {};
      return {
        device: String(dims.deviceType || "unknown").toLowerCase(),
        country: dims.countryName || "(unknown)",
        pageviews: Number(group.count) || 0,
        connection_ms: microsToMs(q.connectionTimeP75),
        connection_p95_ms: microsToMs(q.connectionTimeP95),
        dns_p95_ms: microsToMs(q.dnsTimeP95),
        tls_p95_ms: microsToMs(q.tlsTimeP95),
      };
    }).sort((a, b) => (b.connection_p95_ms ?? -1) - (a.connection_p95_ms ?? -1));
  } else {
    tail.connection = [];
    tail.errors.push(`connection: ${connBody.reason && connBody.reason.message ? connBody.reason.message : connBody.reason}`);
  }
  return tail;
}

function printTail(tail, { since, until }) {
  console.log(`\nSlow tail breakdown (${since} .. ${until}). pageviews = pages viewed in the group;`);
  console.log(`a percentile uses the pageviews that reported a value. ~ marks a row under ${TAIL_MIN_SAMPLES} pageviews.`);
  console.log("LCP phases are p95: TTFB + resource delay + resource load + render delay. RUM does not record a connection type.");
  console.log("Groups are adaptively sampled, so a device p95 and a path p95 are different populations and need not match.");

  const table = (title, rows, columns) => {
    if (!rows.length) {
      console.log(`\n${title}: no rows.`);
      return;
    }
    console.log(`\n${title}`);
    console.log(columns.map(c => c.label).join("  "));
    for (const row of rows.slice(0, 14)) {
      const mark = thinTail(row.pageviews) ? "~" : " ";
      console.log(mark + columns.map(c => c.cell(row)).join("  "));
    }
    if (rows.length > 14) console.log(`  ...and ${rows.length - 14} more.`);
  };

  const views = { label: "views", cell: r => String(r.pageviews).padStart(5) };
  const phaseCols = [
    views,
    { label: "LCP75", cell: r => String(fixed(r.lcp_ms)).padStart(6) },
    { label: "LCP95", cell: r => String(fixed(r.lcp_p95_ms)).padStart(6) },
    { label: "TTFB75", cell: r => String(fixed(r.ttfb_ms)).padStart(6) },
    { label: "TTFB95", cell: r => String(fixed(r.ttfb_p95_ms)).padStart(6) },
    { label: "delay95", cell: r => String(fixed(r.resource_delay_p95_ms)).padStart(7) },
    { label: "load95", cell: r => String(fixed(r.resource_load_p95_ms)).padStart(6) },
    { label: "render95", cell: r => String(fixed(r.render_delay_p95_ms)).padStart(8) },
    { label: "CLS95", cell: r => String(fixed(r.cls_p95, 3)).padStart(5) },
  ];

  table("By page and device (slowest p95 first):", tail.slices.page, [
    views,
    { label: "sessions", cell: r => String(r.sessions ?? "-").padStart(8) },
    { label: "LCP75", cell: r => String(fixed(r.lcp_ms)).padStart(6) },
    { label: "LCP95", cell: r => String(fixed(r.lcp_p95_ms)).padStart(6) },
    { label: "TTFB75", cell: r => String(fixed(r.ttfb_ms)).padStart(6) },
    { label: "TTFB95", cell: r => String(fixed(r.ttfb_p95_ms)).padStart(6) },
    { label: "load95", cell: r => String(fixed(r.resource_load_p95_ms)).padStart(6) },
    { label: "render95", cell: r => String(fixed(r.render_delay_p95_ms)).padStart(8) },
    { label: "CLS95", cell: r => String(fixed(r.cls_p95, 3)).padStart(5) },
    { label: "page (device)", cell: r => `${r.path} (${r.device})` },
  ]);

  if (!tail.slices.slow.length) {
    console.log("\nSlow visits (LCP p75 or p95 at 2.5 s or more): none.");
  } else {
    console.log("\nSlow visits (LCP p75 or p95 at 2.5 s or more), one row each:");
    for (const row of tail.slices.slow.slice(0, 20)) {
      console.log(
        `${thinTail(row.pageviews) ? "~" : " "}${row.time} ${row.path} (${row.device}) · ` +
        `${row.browser} ${row.browser_version} · ${row.os} ${row.os_version} · ${row.country} · ${row.navigation}`
      );
      console.log(
        `    views ${row.pageviews} · LCP ${fixed(row.lcp_ms)}/${fixed(row.lcp_p95_ms)} · ` +
        `TTFB ${fixed(row.ttfb_ms)}/${fixed(row.ttfb_p95_ms)} · delay ${fixed(row.resource_delay_p95_ms)} · ` +
        `load ${fixed(row.resource_load_p95_ms)} · render ${fixed(row.render_delay_p95_ms)} · CLS ${fixed(row.cls_p95, 3)}`
      );
    }
    if (tail.slices.slow.length > 20) console.log(`  ...and ${tail.slices.slow.length - 20} more.`);
  }

  table("By navigation type:", tail.slices.navigation, [
    ...phaseCols,
    { label: "page (navigation)", cell: r => `${r.path} (${r.navigation})` },
  ]);
  table("By browser:", tail.slices.browser, [
    ...phaseCols,
    { label: "page (browser)", cell: r => `${r.path} (${r.browser} ${r.version})` },
  ]);
  table("By OS version:", tail.slices.os, [
    ...phaseCols,
    { label: "page (os)", cell: r => `${r.path} (${r.os} ${r.version})` },
  ]);
  table("By country:", tail.slices.country, [
    ...phaseCols,
    { label: "page (country)", cell: r => `${r.path} (${r.country})` },
  ]);
  table("LCP element:", tail.slices.lcp, [
    ...phaseCols,
    { label: "page / initiator / object", cell: r => `${r.path} · ${r.initiator} · ${r.object}` },
  ]);
  table("CLS element:", tail.slices.cls, [
    views,
    { label: "CLS95", cell: r => String(fixed(r.cls_p95, 3)).padStart(5) },
    { label: "page / element", cell: r => `${r.path} · ${r.element}` },
  ]);
  table("Connection timings at p95 (no connection-type dimension exists):", tail.connection, [
    views,
    { label: "connect75", cell: r => String(fixed(r.connection_ms)).padStart(9) },
    { label: "connect95", cell: r => String(fixed(r.connection_p95_ms)).padStart(9) },
    { label: "dns95", cell: r => String(fixed(r.dns_p95_ms)).padStart(6) },
    { label: "tls95", cell: r => String(fixed(r.tls_p95_ms)).padStart(6) },
    { label: "device (country)", cell: r => `${r.device} (${r.country})` },
  ]);
  if (tail.errors.length) {
    console.log("\nBreakdown gaps (the gate is unaffected):");
    for (const error of tail.errors) console.log(`  ${error}`);
  }
}

/** Cloudflare RUM durations are microseconds; -1 means no sample. */
function microsToMs(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value / 1000 : null;
}

function unitless(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function toRow(group) {
  const q = group.quantiles || {};
  const dimensions = group.dimensions || {};
  return {
    device: String(dimensions.deviceType || "unknown").toLowerCase(),
    ...(dimensions.requestPath ? { path: dimensions.requestPath } : {}),
    pageviews: Number(group.count) || 0,
    sessions: 0,
    lcp_ms: microsToMs(q.largestContentfulPaintP75),
    lcp_p95_ms: microsToMs(q.largestContentfulPaintP95),
    inp_ms: microsToMs(q.interactionToNextPaintP75),
    inp_p95_ms: microsToMs(q.interactionToNextPaintP95),
    cls: unitless(q.cumulativeLayoutShiftP75),
    cls_p95: unitless(q.cumulativeLayoutShiftP95),
    fcp_ms: microsToMs(q.firstContentfulPaintP75),
    fcp_p95_ms: microsToMs(q.firstContentfulPaintP95),
    ttfb_ms: microsToMs(q.timeToFirstByteP75),
    ttfb_p95_ms: microsToMs(q.timeToFirstByteP95),
  };
}

function sessionRows(body, byPath) {
  return groupsOf(body, "rumPageloadEventsAdaptiveGroups").map(group => {
    const dimensions = group.dimensions || {};
    return {
      device: String(dimensions.deviceType || "unknown").toLowerCase(),
      ...(byPath && dimensions.requestPath ? { path: dimensions.requestPath } : {}),
      sessions: Number(group.sum && group.sum.visits) || 0,
      pageviews: Number(group.count) || 0,
    };
  });
}

function rowKey(row) {
  return `${row.device}\u0000${row.path || ""}`;
}

function attachSessions(rows, visits) {
  const byKey = new Map(visits.map(row => [rowKey(row), row]));
  return rows.map(row => {
    const visit = byKey.get(rowKey(row));
    return {
      ...row,
      sessions: visit ? visit.sessions : 0,
      pageviews: Math.max(row.pageviews || 0, visit ? visit.pageviews : 0),
    };
  });
}

/**
 * Rows with a path but no web-vitals sample are still path evidence: the
 * browser told Cloudflare the page loaded, it just did not send an LCP/INP/CLS
 * sample. Keep them so the gate can call that path unknown instead of silently
 * dropping it.
 */
export function mergePathSessions(rows, visits) {
  const seen = new Set(rows.map(rowKey));
  const missing = visits
    .filter(visit => visit.path && !seen.has(rowKey(visit)))
    .map(visit => ({
      device: visit.device,
      path: visit.path,
      sessions: Number(visit.sessions) || 0,
      pageviews: Number(visit.pageviews) || 0,
      lcp_ms: null,
      lcp_p95_ms: null,
      inp_ms: null,
      inp_p95_ms: null,
      cls: null,
      cls_p95: null,
      fcp_ms: null,
      fcp_p95_ms: null,
      ttfb_ms: null,
      ttfb_p95_ms: null,
    }));
  return attachSessions(rows, visits).concat(missing);
}

function fixed(value, digits = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : "-";
}

/**
 * The row's label at p75. A metric with no sample is not a fault: it reads
 * "good (partial)" so a green gate never sits beside "needs work" for a value
 * that was simply not measured.
 */
export function overallStatus(sessions, statuses) {
  if (Number(sessions) < MIN_SESSIONS) return "insufficient data";
  if (statuses.includes("poor")) return "poor";
  if (statuses.includes("needs-improvement")) return "needs work";
  if (statuses.includes("unknown")) return "good (partial)";
  return "good";
}

function printTable(rows) {
  console.log("\ndevice       sessions pageviews   LCP p75/p95   INP p75/p95   CLS p75/p95   p75 status");
  console.log("-".repeat(93));
  for (const row of rows) {
    const sessions = Number(row.sessions) || 0;
    const pageviews = Number(row.pageviews) || 0;
    const statuses = GATED_METRICS.map(metric =>
      metricStatus(metric, row[metricKey(metric, VERDICT_PERCENTILE)], sessions));
    const overall = overallStatus(sessions, statuses);
    console.log(
      `${row.device.padEnd(12)} ${String(sessions).padStart(8)} ${String(pageviews).padStart(9)}   ` +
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
    console.log("Usage: node tools/cloudflare-analytics.mjs [--check] [--days=7] [--since=YYYY-MM-DD] [--until=YYYY-MM-DD] [--gate] [--enforce] [--breakdown] [--json] [--markdown] [--write-field]");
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

  const [deviceBody, pathBody, botBody] = await Promise.all([
    request(GRAPHQL, token, {
      method: "POST",
      body: JSON.stringify({ query: vitalsQuery(false), variables: filters }),
    }),
    request(GRAPHQL, token, {
      method: "POST",
      body: JSON.stringify({ query: vitalsQuery(true), variables: filters }),
    }),
    request(GRAPHQL, token, {
      method: "POST",
      body: JSON.stringify({ query: botQuery(), variables: filters }),
    }),
  ]);
  // The sessions datasets are read together and read again, with a wait, when
  // a device has pageviews and no sessions: Cloudflare has answered a window
  // with 0 visits while the vitals dataset already held the pageviews, and an
  // immediate retry got the same partial answer.
  const sessionsRead = await retryPartialRead(async () => {
    const [deviceSessionsBody, pathSessionsBody] = await Promise.all([
      request(GRAPHQL, token, {
        method: "POST",
        body: JSON.stringify({ query: pageloadQuery(false), variables: filters }),
      }),
      request(GRAPHQL, token, {
        method: "POST",
        body: JSON.stringify({ query: pageloadQuery(true), variables: filters }),
      }),
    ]);
    return {
      deviceRows: attachSessions(groupsOf(deviceBody).map(toRow), sessionRows(deviceSessionsBody, false)),
      pathRows: mergePathSessions(
        groupsOf(pathBody).map(toRow).filter(row => row.path),
        sessionRows(pathSessionsBody, true),
      ),
    };
  }, read => readCoverageGap(read.deviceRows, read.pathRows).length === 0);
  const { deviceRows, pathRows } = sessionsRead.result;
  // A total the sessions dataset did not cover cannot be a measurement.
  const uncovered = readCoverageGap(deviceRows, pathRows);
  if (uncovered.length) {
    console.error(`Field read incomplete: ${uncovered.map(row => row.device).join(", ")} ` +
      `(no sessions for ${uncovered.map(row => (Number(row.pageviews) || 0) + " pageviews").join(", ")} ` +
      `after ${sessionsRead.attempts} reads). ` +
      "A device with pageviews and no sessions is a partial read, not a measurement. Re-run the job.");
    return 4;
  }

  const botGroup = groupsOf(botBody, "rumPageloadEventsAdaptiveGroups")[0];
  const bots = {
    pageviews: Number(botGroup && botGroup.count) || 0,
    sessions: Number(botGroup && botGroup.sum && botGroup.sum.visits) || 0,
  };
  const report = { site: SITE_HOST, since, until, minSessions: MIN_SESSIONS, bots, devices: deviceRows, paths: pathRows };
  let tail = null;
  if (args.includes("--breakdown")) {
    tail = await readTail(filters, token, pathRows);
    report.tail = tail;
  }
  if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else {
    printTable(deviceRows);
    console.log();
    for (const note of reportNotes({ bots })) console.log(note);
    if (tail) printTail(tail, { since, until });
  }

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
      console.log(`| ${row.device} | ${row.sessions} | ${fixed(row.lcp_ms)} | ${fixed(row.lcp_p95_ms)} | ${fixed(row.inp_ms)} | ${fixed(row.inp_p95_ms)} | ${fixed(row.cls, 3)} | ${fixed(row.cls_p95, 3)} |`);
    }
  }

  // --enforce implies the gate; it is the same check with missing evidence
  // counted as a failure instead of a gap.
  const enforce = args.includes("--enforce");
  if (!args.includes("--gate") && !enforce) return 0;
  const mode = enforce ? "enforce" : "readiness";
  const failures = gateFailures(deviceRows, pathRows, { mode });
  const unmeasured = unmeasuredRows(deviceRows, pathRows);
  if (unmeasured.length) {
    console.log(`\nUnmeasured rows (${mode} mode: ` +
      (enforce ? "a failure, because field data is expected" : "reported, not a failure") + "):");
    for (const note of unmeasured.slice(0, 20)) {
      const where = note.scope === "path" ? `${note.path} (${note.device})` : note.device;
      console.log(`  ${where} · ${note.metric} · ${note.status} · ${note.sessions} sessions, ${note.pageviews} pageviews`);
    }
    if (unmeasured.length > 20) console.log(`  ...and ${unmeasured.length - 20} more.`);
  }
  if (!failures.length) {
    console.log(`\n${fieldVerdict(deviceRows, pathRows, { mode })}`);
    return 0;
  }
  console.error(`\nField gate (${mode}): ${failures.length} failure(s).`);
  for (const failure of failures.slice(0, 40)) {
    const where = failure.scope === "path" ? `${failure.path} (${failure.device})` : failure.device;
    console.error(`  ${where} · ${failure.metric} ${failure.percentile} = ${failure.value} (${failure.status}, ${failure.sessions} sessions, ${failure.pageviews} pageviews)`);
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
