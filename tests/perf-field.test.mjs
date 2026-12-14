/* The field gate's policy, pinned against the data that failed it.
 *
 * On 2 and 3 December 2026 the scheduled job was red on a window with 0 and 1
 * sessions: every gated row was "insufficient", and the gate counted that as a
 * failure. `readiness` exists so a site with a handful of sessions reports a
 * gap instead of a permanent red mark, and `enforce` keeps the stricter answer
 * for a site that does have traffic. These tests hold both modes to the logs
 * that caught it, plus the tail that a window with real traffic now measures.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  MIN_SESSIONS,
  gateFailures,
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

test("readiness: the 3 December window (1 session) is a gap, not a failure", () => {
  const samples = row({
    sessions: 1,
    pageviews: 2,
    lcp_ms: null,
    lcp_p95_ms: null,
    inp_ms: null,
    inp_p95_ms: null,
    cls: null,
    cls_p95: null,
  });
  assert.deepEqual(gateFailures([samples], [samples], { mode: "readiness" }), []);
  assert.ok(unmeasuredRows([samples], [samples]).length > 0);
});

test("enforce: that same one-session window fails on every gated row", () => {
  const samples = row({
    sessions: 1,
    pageviews: 2,
    lcp_ms: null,
    lcp_p95_ms: null,
    inp_ms: null,
    inp_p95_ms: null,
    cls: null,
    cls_p95: null,
  });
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
