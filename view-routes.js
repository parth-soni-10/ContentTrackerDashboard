/* The client's view address vocabulary.
 *
 * A view is a path, not a fragment: /current, /data and /calendar are real
 * addresses. This file is the one list of views. The fields beside each page
 * are what the rest of the site derives from it, so adding a view is one entry
 * here rather than an edit in every consumer:
 *
 *   path       the address, and the canonical URL
 *   kits       the widget scripts the view's own markup draws with
 *   markdown   the Markdown twin of the page
 *   snapshot   the server renders a summary of it from the data
 *   dataStamped its <lastmod> is the data's time, not the source commit's
 *   sources    the files that decide its content (null: not in the sitemap)
 *   trailingSlash  /perhour/ is an alias of /perhour, as it always was
 *
 * UMD: the browser gets window.ViewRoutes, while node:test and the Functions
 * can import the same object without a DOM.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ViewRoutes = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VIEW_SOURCES = ['index.html', 'app.js', 'view-routes.js'];

  var VIEWS = [
    { page: 'readme', path: '/', kits: ['stepper'], markdown: '/index.md', snapshot: false, dataStamped: false, sources: VIEW_SOURCES },
    { page: 'current', path: '/current', kits: ['analytics-chart', 'glide-select'], markdown: '/current.md', snapshot: true, dataStamped: true, sources: VIEW_SOURCES },
    { page: 'alltime', path: '/alltime', kits: ['analytics-chart', 'glide-select'], markdown: '/alltime.md', snapshot: true, dataStamped: true, sources: VIEW_SOURCES },
    { page: 'data', path: '/data', kits: ['glide-select', 'time-undo', 'dynamic-button'], markdown: '/data.md', snapshot: true, dataStamped: true, sources: VIEW_SOURCES },
    { page: 'timeline', path: '/timeline', kits: ['timeline-calendar', 'analytics-chart'], markdown: '/timeline.md', snapshot: true, dataStamped: true, sources: VIEW_SOURCES },
    { page: 'calendar', path: '/calendar', kits: ['glide-select', 'rubber-segment', 'jelly-radio', 'dynamic-button'], markdown: '/calendar.md', snapshot: true, dataStamped: true, sources: VIEW_SOURCES },
    { page: 'perhour', path: '/perhour', kits: ['glide-select', 'per-hour'], markdown: '/perhour.md', snapshot: true, dataStamped: true, trailingSlash: true, sources: ['index.html', 'app.js', 'view-routes.js', 'per-hour.js'] },
    { page: 'suggestions', path: '/suggestions', kits: ['glide-select', 'dynamic-button'], markdown: '/suggestions.md', snapshot: true, dataStamped: true, sources: VIEW_SOURCES },
    { page: 'submit', path: '/submit', kits: ['glide-select'], markdown: '/submit.md', snapshot: true, dataStamped: true, sources: VIEW_SOURCES },
    // Admin embeds the calendar, so it loads the calendar's own filter widgets too.
    { page: 'admin', path: '/admin', kits: ['glide-select', 'swipe-row', 'slide-commit', 'stepper', 'inline-table', 'inline-menu', 'jelly-radio', 'rubber-segment', 'dynamic-button'], markdown: '/admin.md', snapshot: false, dataStamped: false, sources: null },
  ];

  var PAGES = VIEWS.map(function (view) { return view.page; });

  function recordOf(page) {
    for (var i = 0; i < VIEWS.length; i += 1) if (VIEWS[i].page === page) return VIEWS[i];
    return null;
  }

  function pagePath(page) {
    var record = recordOf(page);
    return record ? record.path : '/' + page;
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

  // The view module that draws a page. app.js imports it at paint time and the
  // shell preloads it, so the name is written once instead of twice.
  function viewModule(page) {
    return 'views/' + (PAGES.indexOf(page) === -1 ? 'readme' : page) + '.js';
  }

  /* ── THE VIEWS THE REST OF THE SITE DERIVES ─────────────────────────────── */

  /** The widgets a view draws with: { page: [kit, ...] }. */
  function kitsByPage() {
    var out = {};
    VIEWS.forEach(function (view) { out[view.page] = view.kits; });
    return out;
  }

  /** The HTML asset behind each view address: { '/data': '/index.html' }. */
  function viewHtmlAssets() {
    var out = {};
    VIEWS.forEach(function (view) { out[view.path] = '/index.html'; });
    return out;
  }

  /** Each view's canonical address, plus the one trailing-slash alias. */
  function viewCanonicals() {
    var out = {};
    VIEWS.forEach(function (view) {
      out[view.path] = view.path;
      if (view.trailingSlash) out[view.path + '/'] = view.path;
    });
    return out;
  }

  /** Each view's Markdown twin: { '/data.md': '/data' }. */
  function viewMarkdownAliases() {
    var out = {};
    VIEWS.forEach(function (view) { out[view.markdown] = view.path; });
    return out;
  }

  /** The views whose summary the server renders from the data. */
  function snapshotViews() {
    return VIEWS.filter(function (view) { return view.snapshot; }).map(function (view) { return view.path; });
  }

  /** The views whose <lastmod> comes from the data, not the source commit. */
  function dataStampedViews() {
    return VIEWS.filter(function (view) { return view.dataStamped; }).map(function (view) { return view.path; });
  }

  /**
   * The paths whose <lastmod> is written at runtime from data rather than from
   * git: the data-stamped views plus the written status page. The sitemap router
   * and the metadata builder both read this one list.
   */
  function runtimeStampedPaths() {
    return dataStampedViews().concat("/status");
  }

  /** The views that are sitemap pages, and the files that decide their content. */
  function pageSources() {
    var out = {};
    VIEWS.forEach(function (view) { if (view.sources) out[view.path] = view.sources; });
    return out;
  }

  // Start the route's module as early as the page can. app.js is only the shared
  // shell now, and the view should arrive alongside it rather than one round trip
  // behind it. A browser without modulepreload ignores the hint and fetches the
  // same file at import() time; one with it parses the module once and reuses it.
  if (typeof document !== 'undefined' && document.head) {
    var link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = viewModule(pageFor(location.pathname, location.hash));
    document.head.appendChild(link);
  }

  return {
    PAGES: PAGES,
    VIEWS: VIEWS,
    pagePath: pagePath,
    pageFromPath: pageFromPath,
    hashPage: hashPage,
    pageFor: pageFor,
    viewModule: viewModule,
    kitsByPage: kitsByPage,
    viewHtmlAssets: viewHtmlAssets,
    viewCanonicals: viewCanonicals,
    viewMarkdownAliases: viewMarkdownAliases,
    snapshotViews: snapshotViews,
    dataStampedViews: dataStampedViews,
    runtimeStampedPaths: runtimeStampedPaths,
    pageSources: pageSources,
  };
});
