/* The field gate's policy, pinned against the data that failed it.
 *
 * The 2 and 3 December 2026 runs were red for want of field data, not for a
 * fault in the read: 2 December's window held no rows at all, and 3 December's
 * held one session and two pageviews, under the 50-session minimum. The old
 * gate counted that as a failure; `readiness` reports it as a gap, and
 * `enforce` keeps the stricter answer for a site that has traffic. These tests
 * hold both modes to those rows, and the verdict to its promise that no
 * measurement is not a pass.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  MIN_SESSIONS,
  fieldVerdict,
  gateFailures,
  measuredRow,
  metricStatus,
  unmeasuredRows,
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

/** 3 December: one session, two pageviews, no vitals sample. */
const oneSessionRow = () => row({
  sessions: 1,
  pageviews: 2,
  lcp_ms: null,
  lcp_p95_ms: null,
  inp_ms: null,
  inp_p95_ms: null,
  cls: null,
  cls_p95: null,
});

test("readiness: the 3 December window (1 session) is a gap, not a failure", () => {
  const samples = oneSessionRow();
  assert.deepEqual(gateFailures([samples], [samples], { mode: "readiness" }), []);
  assert.ok(unmeasuredRows([samples], [samples]).length > 0);
});

test("enforce: that same one-session window fails on every gated row", () => {
  const samples = oneSessionRow();
  assert.equal(gateFailures([samples], [samples], { mode: "enforce" }).length, 12);
});

test("readiness: a window with no rows at all is not a failure", () => {
  assert.deepEqual(gateFailures([], [], { mode: "readiness" }), []);
});

test("enforce: a window with no rows at all is a failure", () => {
  const failures = gateFailures([], [], { mode: "enforce" });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].device, "(no field data)");
});

test("readiness: a measured row outside the Good band fails at p95 too", () => {
  const failures = gateFailures([row({ lcp_p95_ms: 5453 })], [], { mode: "readiness" });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].metric, "lcp_ms");
  assert.equal(failures[0].percentile, "p95");
  assert.equal(failures[0].status, "poor");
});

test("the minimum counts sessions, never pageviews", () => {
  assert.equal(metricStatus("lcp_ms", 1200, MIN_SESSIONS - 1), "insufficient");
  assert.equal(metricStatus("lcp_ms", 1200, MIN_SESSIONS), "good");
});

test("an unknown gate mode is refused, not read as readiness", () => {
  assert.throws(() => gateFailures([], [], { mode: "enforced" }), /Unknown gate mode/);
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
