/* Explicit state for the Content Tracker's own flows.
 *
 * The page code stays authoritative: every machine below reads the thing the
 * app already writes and names it, so CSS, tests and agents share one
 * vocabulary instead of re-deriving it. Nothing here drives a widget.
 *
 *   app    booting -> ready | error    the first watchlist read
 *   theme  light <-> dark              theme-init.js + the toggle
 *   page   readme | current | ...      the active nav tab (pathname)
 *   plus the kit's own controls, adopted by state-machine.js
 */
(function () {
  'use strict';

  var SM = window.StateMachine;
  if (!SM) return;

  var root = document.documentElement;

  /* 1. First load. The shell paints from the document, so the app is ready as
        soon as app.js has painted the live view over it: `data-boot` on <html>
        is how navigateTo() says so, and renderDataError() says 'error' - the
        retry page is the only error surface a failed first read has. */
  SM.mirror('app', {
    initial: 'booting',
    states: {
      booting: { on: { READY: 'ready', FAIL: 'error' } },
      ready: { on: { FAIL: 'error', BOOT: 'booting' } },
      error: { on: { RETRY: 'booting', READY: 'ready' } }
    },
    read: function () {
      return root.dataset.boot || 'booting';
    },
    watch: { el: root, options: { attributes: true, attributeFilter: ['data-boot'] } }
  }, root);

  /* 2. Theme. theme-init.js writes html.dark before first paint, and the
        toggle is the only control that changes it. */
  SM.mirror('theme', {
    initial: 'light',
    states: {
      light: { on: { TOGGLE: 'dark', DARK: 'dark' } },
      dark: { on: { TOGGLE: 'light', LIGHT: 'light' } }
    },
    read: function () {
      return root.classList.contains('dark') ? 'dark' : 'light';
    },
    watch: { el: root, options: { attributes: true, attributeFilter: ['class'] } }
  }, document.querySelector('.theme-toggle') || document.body);

  /* 3. Page. The pathname is the address of the page and app.js renders it; a
        closed set of states keeps an unknown path from inventing one. */
  var routes = window.ViewRoutes;
  var PAGES = routes ? routes.PAGES : ['readme', 'current', 'alltime', 'data', 'timeline', 'calendar', 'perhour', 'suggestions', 'submit', 'admin'];

  function pageName() {
    return (routes && routes.pageFromPath(window.location.pathname)) || 'readme';
  }

  var pageStates = {};
  PAGES.forEach(function (name) {
    pageStates[name] = { on: { NAVIGATE: '*' } };
  });

  SM.mirror('page', {
    initial: pageName(),
    states: pageStates,
    read: pageName,
    listen: function (sync) {
      window.addEventListener('ct:navigate', sync);
      window.addEventListener('popstate', sync);
      window.addEventListener('hashchange', sync);
    }
  }, document.getElementById('app') || document.body);

  /* 4. The Data page's filters. The URL is the canonical state, but
        history.replaceState emits no event; the controls mirror the URL and are
        observable, so they are what this reads. Every render rebuilds #app, and
        a filter change repaints the table, hence the subtree watch. */
  function filterState() {
    if (!document.querySelector('.data-filters')) return 'all';
    var active = 0;
    ['df-year', 'df-plat', 'df-type', 'df-genre', 'df-month'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && el.value && el.value !== 'all') active += 1;
    });
    var search = document.getElementById('df-search');
    if (search && search.value.trim()) active += 1;
    return active ? 'filtered' : 'all';
  }

  SM.mirror('filters', {
    initial: 'all',
    states: {
      all: { on: { FILTER: 'filtered' } },
      filtered: { on: { CLEAR: 'all' } }
    },
    read: filterState,
    watch: { el: document.getElementById('app'), options: { childList: true, subtree: true } },
    listen: function (sync) {
      ['change', 'input', 'sl-change'].forEach(function (type) {
        document.addEventListener(type, sync, true);
      });
      window.addEventListener('hashchange', sync);
      window.addEventListener('popstate', sync);
    }
  }, document.getElementById('app') || document.body);
})();
