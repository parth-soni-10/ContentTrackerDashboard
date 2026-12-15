/* shared.js - the small things every page does the same way.
 *
 * Numbers, dates and requests were written more than once: app.js had its own
 * thousands formatter and its own date parser, the templates called
 * toLocaleString directly, and every endpoint call repeated the same fetch,
 * the same JSON parse and the same "did it answer" test. They live here once.
 *
 * UMD, like view-routes.js and per-hour.js: the browser gets window.Shared,
 * while node:test can require the same functions without a DOM. Loaded before
 * app.js, which reads window.Shared.
 *
 * What is deliberately NOT here: the admin form's date-to-ISO parser and the
 * duplicate key built from it (admin-write.js - that is one rule with two
 * consumers, not formatting) and the Per Hour rounding (per-hour.js - the value
 * rule itself).
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Shared = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ── NUMBERS ─────────────────────────────────────────────────────────────
     One thousands separator for the whole site: en-GB, so 3,092 rather than
     3.092. `digits` fixes the decimals; without it the value is shown as it
     is, exactly as toLocaleString('en-GB') did at each call site. */
  function number(value, digits) {
    var n = Number(value);
    if (!isFinite(n)) return '-';
    return digits
      ? n.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })
      : n.toLocaleString('en-GB');
  }

  /* Minutes as the page prints them: one trimmed decimal, so 90 is "1.5 hrs"
     and 120 is "2 hrs". The figure stays a plain number - no thousands
     separator, the same string every call site printed before. */
  function hours(minutes) {
    var n = Number(minutes) || 0;
    return (n / 60).toFixed(1).replace(/\.0$/, '') + ' hrs';
  }

  /* ── DATES ───────────────────────────────────────────────────────────────
     A watch date as a LOCAL midnight Date. Date-only strings ("2026-08-29")
     parsed through new Date() are read as UTC, which shifts the calendar day
     for anyone outside UTC; parsing the parts directly is correct everywhere.
     Stored dates are already ISO, but the sheet-era formats still arrive. */
  function parseDate(value) {
    var text = String(value || '').trim();
    if (!text) return null;
    var iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    var date = iso
      ? new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
      : new Date(text);
    return isNaN(date.getTime()) ? null : date;
  }

  /* The same date as a sortable number. An unreadable date is 0, which is how
     the page sinks undated rows to the bottom of a sort. */
  function dateStamp(value) {
    var date = parseDate(value);
    return date ? date.getTime() : 0;
  }

  /* ── REQUESTS ────────────────────────────────────────────────────────────
     One endpoint call: same-origin, JSON, and an answer that says whether the
     service accepted it. Resolves for a refused request too - `ok` is the
     service's own answer, not an exception - because every caller has a
     something-went-wrong path to draw and none of them wants a thrown error
     for a 500. A body that is not JSON is null, which is how an edge page
     answering in the endpoint's place is caught rather than trusted. */
  async function requestJSON(url, options) {
    var response = await fetch(url, Object.assign(
      { credentials: 'same-origin', headers: { accept: 'application/json' } },
      options || {},
    ));
    var data = null;
    try { data = await response.json(); } catch (error) { data = null; }
    return { ok: response.ok, status: response.status, data: data };
  }

  /* ── READ STATE ──────────────────────────────────────────────────────────
     What one read is doing, as one value instead of two booleans that can
     disagree: waiting while a read is in flight, failed when the last read did
     not answer, empty when it answered with no rows, loaded otherwise. A failed
     read is never an empty read. */
  function readState(input) {
    var read = input || {};
    if (read.loading) return 'waiting';
    if (read.failed) return 'failed';
    if (!Array.isArray(read.rows) || !read.rows.length) return 'empty';
    return 'loaded';
  }

  return {
    number: number,
    hours: hours,
    parseDate: parseDate,
    dateStamp: dateStamp,
    requestJSON: requestJSON,
    readState: readState,
  };
});
