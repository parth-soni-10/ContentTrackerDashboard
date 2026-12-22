/* The field gate's verdict, pinned to p75 and to what the report leaves out.
 *
 * The verdict is p75, the percentile Google's own assessment uses. p95 is
 * printed as context and must never decide a row: a p75 pass beside a p95 fail
 * is green. The policy tests that predate this split (the 50-session minimum,
 * readiness versus enforce, no rows at all) live in tests/seo.test.mjs.
 *
 * The report also has to be honest about synthetic traffic: known bots are
 * excluded and counted, the weekly lab workflow blocks the beacon so its runs
 * never enter the figures, and a manual lab run cannot be identified.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  MIN_SESSIONS,
  PARTIAL_READ_ATTEMPTS,
  PARTIAL_READ_DELAY_MS,
  TAIL_MIN_SAMPLES,
  VERDICT_PERCENTILE,
  fieldVerdict,
  gateFailures,
  measuredRow,
  overallStatus,
  readCoverageGap,
  reportNotes,
  retryPartialRead,
  tailRow,
  thinTail,
} from "../tools/cloudflare-analytics.mjs";

const row = (over = {}) => ({
  device: "desktop",
  path: "/",
  sessions: MIN_SESSIONS,
  pageviews: 60,
  lcp_ms: 1200,
  lcp_p95_ms: 2000,
  inp_ms: 90,
  inp_p95_ms: 150,
  cls: 0.01,
  cls_p95: 0.06,
  ...over,
});

test("p95 never decides: a p75 pass with a p95 fail reads green", () => {
  const rows = [row({ lcp_ms: 1200, lcp_p95_ms: 9000, inp_ms: 90, inp_p95_ms: 900, cls: 0.01, cls_p95: 0.9 })];
  assert.deepEqual(gateFailures(rows, rows, { mode: "readiness" }), []);
  assert.deepEqual(gateFailures(rows, rows, { mode: "enforce" }), []);
  assert.match(fieldVerdict(rows, rows, { mode: "readiness" }), /passed/);
});

test("the gate judges p75 only", () => {
  assert.equal(VERDICT_PERCENTILE, "p75");
});

test("a p75 failure is still a failure when p95 is good", () => {
  const failures = gateFailures([row({ lcp_ms: 5000, lcp_p95_ms: 1000 })], [], { mode: "readiness" });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].percentile, "p75");
  assert.equal(failures[0].status, "poor");
});

test("readiness: a measured row outside the Good band fails at p75", () => {
  const failures = gateFailures([row({ cls: 0.3, cls_p95: 0.05 })], [], { mode: "readiness" });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].metric, "cls");
  assert.equal(failures[0].percentile, "p75");
});

test("a row under the minimum is not measured, even when it carries a value", () => {
  assert.equal(measuredRow(row({ sessions: 1, lcp_ms: 1200 })), false);
  assert.equal(measuredRow(row()), true);
});

test("the verdict says gap, not passed, when nothing was measured", () => {
  const line = fieldVerdict([row({ sessions: 1, lcp_ms: 1200 })], [], { mode: "readiness" });
  assert.match(line, /gap - nothing was measured/);
  assert.match(line, /not a pass/);
});

test("the verdict names the measured rows when the gate passes", () => {
  const line = fieldVerdict([row()], [], { mode: "readiness" });
  assert.match(line, /passed - 1 measured row/);
  assert.match(line, /at p75/);
});

test("a window Cloudflare answers with -1 is a gap, not a pass", () => {
  const empty = row({
    sessions: 300,
    pageviews: 360,
    lcp_ms: null,
    lcp_p95_ms: null,
    inp_ms: null,
    inp_p95_ms: null,
    cls: null,
    cls_p95: null,
  });
  assert.match(fieldVerdict([empty], [], { mode: "enforce" }), /gap/);
});

test("a device with pageviews and no sessions is a partial read, not a pass", () => {
  // The 03:59 read of the real window: 70 desktop pageviews, 0 sessions.
  assert.equal(readCoverageGap([row({ sessions: 0, pageviews: 70 })], []).length, 1);
  assert.equal(readCoverageGap([row()], [row({ sessions: 0, pageviews: 50 })]).length, 0);
  assert.equal(readCoverageGap([], [row({ sessions: 50, pageviews: 50 })]).length, 1);
  assert.equal(readCoverageGap([], []).length, 0, "an empty window is a gap, not a broken read");
});

test("a partial sessions read is asked again after a wait, not at once", async () => {
  const answers = [
    { deviceRows: [row({ sessions: 0, pageviews: 70 })], pathRows: [] },
    { deviceRows: [row({ sessions: 0, pageviews: 70 })], pathRows: [] },
    { deviceRows: [row({ sessions: 120, pageviews: 130 })], pathRows: [] },
  ];
  const waits = [];
  let reads = 0;
  const result = await retryPartialRead(async () => answers[reads++], read => readCoverageGap(read.deviceRows, read.pathRows).length === 0, {
    wait: async ms => { waits.push(ms); },
  });
  assert.equal(result.complete, true);
  assert.equal(result.attempts, 3, "the third read is the one that covered the rows");
  assert.equal(result.result.deviceRows[0].sessions, 120);
  assert.equal(reads, 3);
  assert.deepEqual(waits, [PARTIAL_READ_DELAY_MS, PARTIAL_READ_DELAY_MS * 2], "reads are spaced, and each wait is longer");
});

test("a read that never covers the rows is still a gap after every attempt", async () => {
  let reads = 0;
  const waits = [];
  const result = await retryPartialRead(async () => {
    reads += 1;
    return { deviceRows: [row({ sessions: 0, pageviews: 70 })], pathRows: [] };
  }, read => readCoverageGap(read.deviceRows, read.pathRows).length === 0, {
    wait: async ms => { waits.push(ms); },
  });
  assert.equal(result.complete, false, "it never becomes a pass");
  assert.equal(result.attempts, PARTIAL_READ_ATTEMPTS);
  assert.equal(reads, PARTIAL_READ_ATTEMPTS);
  assert.equal(waits.length, PARTIAL_READ_ATTEMPTS - 1, "no wait after the last attempt");
});

test("a complete read is used at once, with no wait", async () => {
  const waits = [];
  let reads = 0;
  const result = await retryPartialRead(async () => {
    reads += 1;
    return { deviceRows: [row()], pathRows: [] };
  }, read => readCoverageGap(read.deviceRows, read.pathRows).length === 0, {
    wait: async ms => { waits.push(ms); },
  });
  assert.equal(result.complete, true);
  assert.equal(result.attempts, 1);
  assert.equal(reads, 1);
  assert.equal(waits.length, 0);
});

test("a row with no INP sample reads good, not 'needs work'", () => {
  assert.equal(overallStatus(125, ["good", "unknown", "good"]), "good (partial)");
  assert.equal(overallStatus(125, ["good", "good", "good"]), "good");
  assert.equal(overallStatus(125, ["good", "needs-improvement", "good"]), "needs work");
  assert.equal(overallStatus(125, ["good", "poor", "good"]), "poor");
  assert.equal(overallStatus(10, ["good", "good", "good"]), "insufficient data");
});

test("the report names the bot count and is honest about lab visits", () => {
  const notes = reportNotes({ bots: { pageviews: 12, sessions: 8 } });
  assert.match(notes[0], /12 pageview\(s\), 8 session\(s\) excluded \(bot = 1\)/);
  assert.match(notes[1], /weekly lab workflow blocks the analytics beacon/);
  assert.match(notes[1], /manual Lighthouse or throttled run .* cannot be identified/);
  // A route change is a pageview without a document load, so its LCP cannot be
  // read as a first-visit paint - the exact trap the /suggestions tail set.
  assert.match(notes[2], /routing-apis/);
  assert.match(notes[2], /no document load/);
  assert.equal(notes[3], "p75 decides the verdict; p95 is context only.");
});

test("a tail row counts pageviews, keeps both TTFB percentiles, and has no sessions", () => {
  const row = tailRow({
    count: 3,
    dimensions: { requestPath: "/suggestions", deviceType: "Desktop" },
    quantiles: {
      largestContentfulPaintP75: 15338000,
      largestContentfulPaintP95: 15338000,
      timeToFirstByteP75: 90000,
      timeToFirstByteP95: 122000,
      lcpResourceLoadDelayP95: 2000,
      lcpResourceLoadTimeP95: 14000000,
      lcpElementRenderDelayP95: 100000,
      cumulativeLayoutShiftP95: 0.02,
    },
  });
  // The group count is pageviews, not LCP values, and it is not a session count.
  assert.equal(row.pageviews, 3);
  assert.equal(row.sessions, undefined);
  assert.equal(row.lcp_ms, 15338);
  assert.equal(row.lcp_p95_ms, 15338);
  assert.equal(row.ttfb_ms, 90);
  assert.equal(row.ttfb_p95_ms, 122);
  assert.equal(row.resource_load_p95_ms, 14000);
  assert.equal(row.cls_p95, 0.02);
  // Cloudflare's -1 means no sample; it must not read as -0.001 s.
  assert.equal(tailRow({ count: 20, quantiles: { largestContentfulPaintP95: -1 } }).lcp_p95_ms, null);
});

test("a percentile under five pageviews is marked as thin", () => {
  assert.equal(TAIL_MIN_SAMPLES, 5);
  assert.equal(thinTail(2), true);
  assert.equal(thinTail(5), false);
});
