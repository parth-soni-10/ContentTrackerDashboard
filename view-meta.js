/* The title and description of every view, in one place.
 *
 * A view is reachable two ways: a direct request, where the server writes the
 * head from functions/_documents.js, and a navigation inside the app, where
 * app.js rewrites document.title and the meta tags. Both must say the same
 * thing, so both read this file: the server imports it and the browser gets it
 * as window.ViewMeta. Two hand-kept copies is how the /perhour description
 * drifted - the server promised the value score and the browser did not.
 *
 * The text here is the text the server already sends. The homepage entry is the
 * one in index.html's head, character for character, so the two agree as well.
 *
 * UMD, like view-routes.js: the browser gets window.ViewMeta, node:test and the
 * Functions import the same object without a DOM.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ViewMeta = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VIEW_META = {
    '/': {
      title: 'Content Tracker - media watchlist & analytics dashboard',
      description: 'Content Tracker is a personal media watchlist and analytics dashboard: films and series by genre, platform, screentime and watch date, with yearly trends.'
    },
    '/current': {
      title: 'Current Year - Content Tracker',
      description: "This year's viewing at a glance: films and seasons watched, total hours, the platforms and genres that dominated, and the monthly trend."
    },
    '/alltime': {
      title: 'All Time - Content Tracker',
      description: 'Every year of viewing in one place: all-time hours, titles by platform and genre, and a year-by-year history of everything watched.'
    },
    '/data': {
      title: 'Data - Content Tracker',
      description: 'Search, filter and sort every logged film and season, then export the filtered watchlist as CSV - genre, platform, episodes, screentime and date.'
    },
    '/timeline': {
      title: 'Timeline - Content Tracker',
      description: 'The watchlist month by month, grouped by year, with each title, its season, its platform and the date it was watched.'
    },
    '/calendar': {
      title: 'Release Calendar - Content Tracker',
      description: 'Upcoming film releases and TV episodes on the streaming services this watchlist follows, day by day, with per-service calendar feeds.'
    },
    '/perhour': {
      title: 'Per Hour - Content Tracker',
      description: 'Value per hour for every logged title: its public 0-10 rating multiplied by episode count (a film counts as one) and divided by runtime hours, with episodes per hour, the value score and rows without a rating shown as unknown.'
    },
    '/suggestions': {
      title: 'Random Pick - Content Tracker',
      description: 'Draw a random film or season from the watchlist, filtered by genre or type, when you cannot decide what to watch next.'
    },
    '/submit': {
      title: 'Submit a Title - Content Tracker',
      description: 'Suggest a film or series that is missing from the watchlist. Suggestions are stored separately from the watchlist and reviewed later.'
    },
    '/admin': {
      title: 'Admin - Content Tracker',
      description: 'Protected admin panel for direct watchlist writes.'
    }
  };

  function forPath(path) {
    return VIEW_META[path] || VIEW_META['/'];
  }

  return { VIEW_META: VIEW_META, forPath: forPath };
});
