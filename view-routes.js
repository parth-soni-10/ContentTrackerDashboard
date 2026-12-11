/* The client's view address vocabulary.
 *
 * A view is a path, not a fragment: /current, /data and /calendar are real
 * addresses. The page list and the mapping live here so app.js, app-machines.js
 * and the routing tests cannot drift. UMD: the browser gets window.ViewRoutes,
 * while node:test can import the same functions without a DOM.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ViewRoutes = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var PAGES = ['readme', 'current', 'alltime', 'data', 'timeline', 'calendar', 'perhour', 'suggestions', 'submit', 'admin'];

  function pagePath(page) {
    return page === 'readme' ? '/' : '/' + page;
  }

  function pageFromPath(pathname) {
    var clean = String(pathname || '/').replace(/\/+$/, '') || '/';
    if (clean === '/' || clean === '/index.html') return 'readme';
    var name = clean.slice(1);
    return PAGES.indexOf(name) === -1 ? null : name;
  }

  function hashPage(hash) {
    var name = String(hash || '').replace(/^#/, '').split('?')[0];
    return PAGES.indexOf(name) === -1 ? null : name;
  }

  // The pathname wins on a real view address, but a legacy /#data entry has
  // pathname "/" and must still resolve to Data (including on Back/Forward,
  // where the browser restores the fragment before the app sees it).
  function pageFor(pathname, hash) {
    var path = pageFromPath(pathname);
    if (path && path !== 'readme') return path;
    return hashPage(hash) || path || 'readme';
  }

  return { PAGES: PAGES, pagePath: pagePath, pageFromPath: pageFromPath, hashPage: hashPage, pageFor: pageFor };
});
