/* The Per Hour view's calculations.
 *
 * The watchlist stores a 0-10 rating (now saved on the server with each row),
 * an episode count and a screentime in minutes. Two figures share a row:
 *
 *   episodes per hour = Episode Count / (Screentime / 60)
 *   value score       = rating * Episode Count, where a row with no
 *                       episodes counts as one
 *   value per hour    = value score / (Screentime / 60)
 *
 * A rating of 0 means the store does not know the rating, not that the title
 * is worth nothing; a missing, negative or out-of-range rating is the same
 * unknown. An episode count of 0 is a real count (a film), and a film is one
 * unit of watch, so its value score is its rating. That keeps the page's own
 * rule - rating times episode count - true for every row: a series scores its
 * rating times its episodes, and anything with no episodes counts as one. A
 * missing/negative episode count or runtime has no value where that figure
 * needs it. Those cases are null, never Infinity, so the page can show an em
 * dash instead of inventing a number.
 *
 * This is not a money figure. "Value" here means how much good watch a title
 * is: its public rating multiplied by the number of episodes it contains (a
 * film counts as one episode).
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

  /** A finite count of zero or more, or null. Zero episodes is a film, not a gap. */
  function countOf(value) {
    var n = Number(value);
    return isFinite(n) && n >= 0 ? n : null;
  }

  /**
   * A public 0-10 rating, or null when the store does not have one.
   * Rounded once to one decimal: the page shows 8.4, so the score and the rate
   * must use 8.4 too, not 8.437 behind the same label.
   */
  function ratingOf(value) {
    var n = Number(value);
    if (!isFinite(n) || n <= 0 || n > 10) return null;
    return Math.round(n * 10) / 10;
  }

  /** Screentime in minutes as hours, or null when there is no runtime. */
  function hours(minutes) {
    var m = positive(minutes);
    return m === null ? null : m / 60;
  }

  /**
   * Episodes per hour: episodes / (minutes / 60).
   * null when either side is missing, so the caller can never paint Infinity.
   */
  function episodesPerHour(episodes, minutes) {
    var count = positive(episodes);
    var runtime = hours(minutes);
    if (count === null || runtime === null) return null;
    return count / runtime;
  }

  /**
   * Value score: rating * episodes, where a row with no episodes counts as one.
   * A rating of 0 is unknown, not a zero score. A film really has 0 episodes,
   * but it is one unit of watch, so it scores its rating; a missing/negative
   * count is no score.
   */
  function valueScore(rating, episodes) {
    var score = ratingOf(rating);
    var count = countOf(episodes);
    if (score === null || count === null) return null;
    return score * (count > 0 ? count : 1);
  }

  /**
   * Value per hour: value score / (minutes / 60).
   * The score and the runtime are both required; no zero-division.
   */
  function valuePerHour(rating, episodes, minutes) {
    var score = valueScore(rating, episodes);
    var runtime = hours(minutes);
    if (score === null || runtime === null) return null;
    return score / runtime;
  }

  /**
   * A figure with two decimals and grouped thousands: 48.89, 1.20, 123.60.
   * Two decimals matter here: the visible hours are two decimals too, so a
   * reader can reproduce the figure from the row (22 / 0.45 = 48.89).
   * null is the page's em dash.
   */
  function format(value) {
    var n = Number(value);
    if (value === null || value === undefined || !isFinite(n) || n < 0) return '—';
    return n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /** The value score has one decimal: 8.4 x 10 is 84.0, not 84. */
  function formatScore(value) {
    var n = Number(value);
    if (value === null || value === undefined || !isFinite(n) || n < 0) return '—';
    return n.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  /** A rating with one decimal, or the page's em dash when unknown. */
  function formatRating(value) {
    var rating = ratingOf(value);
    return rating === null ? '—' : formatScore(rating);
  }

  /** Runtime hours with the same two decimals, so the division is checkable. */
  function formatHours(value) {
    var n = Number(value);
    if (value === null || value === undefined || !isFinite(n) || n < 0) return '—';
    return format(n) + ' hrs';
  }

  /**
   * The rows in the chosen order. Rows without a figure stay at the bottom in
   * both directions - an absent number is not the smallest number, and an
   * ascending sort that lifted every unrated row to the top would read as a
   * ranking. The default figure is value per hour; 'episodes' keeps the old
   * episodes-per-hour sort.
   */
  function rank(items, direction, metric) {
    var dir = direction === 'asc' ? 1 : -1;
    var byEpisodes = metric === 'episodes';
    return (items || []).slice().sort(function (a, b) {
      var va = byEpisodes
        ? episodesPerHour(a.episodes, a.screentime)
        : valuePerHour(a.rating, a.episodes, a.screentime);
      var vb = byEpisodes
        ? episodesPerHour(b.episodes, b.screentime)
        : valuePerHour(b.rating, b.episodes, b.screentime);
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
   * The numbers above the list: how many rows have each figure, the median of
   * each, the total runtime in the list, and the row count. The total runtime
   * is every row with a runtime, not only the ranked ones, so "hours logged"
   * stays true to the list.
   */
  function summarize(items) {
    var list = items || [];
    var episodes = [];
    var values = [];
    var runtimeHours = 0;
    list.forEach(function (item) {
      var episodeRate = episodesPerHour(item.episodes, item.screentime);
      var valueRate = valuePerHour(item.rating, item.episodes, item.screentime);
      var runtime = hours(item.screentime);
      if (runtime !== null) runtimeHours += runtime;
      if (episodeRate !== null) episodes.push(episodeRate);
      if (valueRate !== null) values.push(valueRate);
    });
    return {
      total: list.length,
      ranked: episodes.length,
      median: median(episodes),
      withValue: values.length,
      withoutValue: list.length - values.length,
      medianValue: median(values),
      hours: runtimeHours
    };
  }

  return {
    hours: hours,
    ratingOf: ratingOf,
    episodesPerHour: episodesPerHour,
    valueScore: valueScore,
    valuePerHour: valuePerHour,
    format: format,
    formatScore: formatScore,
    formatRating: formatRating,
    formatHours: formatHours,
    rank: rank,
    median: median,
    summarize: summarize
  };
});
