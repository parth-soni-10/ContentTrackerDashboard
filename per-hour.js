/* The Per Hour view's calculation.
 *
 * The watchlist stores an episode count and a screentime in minutes, so the
 * only per-hour figure it supports is episodes per hour. This file is the
 * single definition of that figure: hours, the division, the display format,
 * the sort and the summary. app.js renders it; tests/per-hour.test.mjs pins it.
 *
 * A missing value is null, never 0 and never Infinity:
 *   - no runtime (blank, 0, negative, not a number) has no hours;
 *   - no episode count (every film, and a series with none recorded) has no
 *     numerator.
 * Both cases are "no figure", which the page shows as an em dash and sorts
 * last. Dividing by zero runtime would render Infinity, which reads as a real
 * figure and is exactly the invention the view must not make.
 *
 * UMD, like view-routes.js: the browser gets window.PerHour, node:test can
 * require the same functions without a DOM.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PerHour = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** A finite number above zero, or null. */
  function positive(value) {
    var n = Number(value);
    return isFinite(n) && n > 0 ? n : null;
  }

  /** Screentime in minutes as hours, or null when there is no runtime. */
  function hours(minutes) {
    var m = positive(minutes);
    return m === null ? null : m / 60;
  }

  /**
   * Episodes per hour: episodes ÷ (minutes ÷ 60).
   * null when either side is missing, so the caller can never paint Infinity.
   */
  function episodesPerHour(episodes, minutes) {
    var count = positive(episodes);
    var runtime = hours(minutes);
    if (count === null || runtime === null) return null;
    return count / runtime;
  }

  /**
   * A figure with two decimals and grouped thousands: 48.89, 1.20, 123.60.
   * Two decimals matter here: the visible hours are two decimals too, so a
   * reader can reproduce the figure from the row (22 ÷ 0.45 = 48.89).
   * null is the page's em dash.
   */
  function format(value) {
    var n = Number(value);
    if (value === null || value === undefined || !isFinite(n) || n < 0) return '—';
    return n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /** Runtime hours with the same two decimals, so the division is checkable. */
  function formatHours(value) {
    var n = Number(value);
    if (value === null || value === undefined || !isFinite(n) || n < 0) return '—';
    return format(n) + ' hrs';
  }

  /**
   * The rows in per-hour order. Rows without a figure stay at the bottom in
   * both directions - an absent number is not the smallest number, and an
   * ascending sort that lifted every film to the top would read as a ranking.
   */
  function rank(items, direction) {
    var dir = direction === 'asc' ? 1 : -1;
    return (items || []).slice().sort(function (a, b) {
      var va = episodesPerHour(a.episodes, a.screentime);
      var vb = episodesPerHour(b.episodes, b.screentime);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va - vb) * dir;
    });
  }

  /** The middle of a set of figures, or null when there are none. */
  function median(values) {
    var sorted = (values || [])
      .filter(function (value) { return typeof value === 'number' && isFinite(value); })
      .sort(function (a, b) { return a - b; });
    if (!sorted.length) return null;
    var middle = Math.floor(sorted.length / 2);
    return sorted.length % 2
      ? sorted[middle]
      : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  /**
   * The numbers above the list: how many rows have a figure, the median of
   * those figures, the total runtime in the list, and the row count. The total
   * is every row with a runtime, not only the ranked ones, so "hours logged"
   * stays true to the list.
   */
  function summarize(items) {
    var list = items || [];
    var measured = [];
    var runtimeHours = 0;
    list.forEach(function (item) {
      var value = episodesPerHour(item.episodes, item.screentime);
      var runtime = hours(item.screentime);
      if (runtime !== null) runtimeHours += runtime;
      if (value !== null) measured.push(value);
    });
    return {
      total: list.length,
      ranked: measured.length,
      median: median(measured),
      hours: runtimeHours
    };
  }

  return {
    hours: hours,
    episodesPerHour: episodesPerHour,
    format: format,
    formatHours: formatHours,
    rank: rank,
    median: median,
    summarize: summarize
  };
});
