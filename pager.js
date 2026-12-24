/* DataPager - a plain-stack pagination component for the Data table.
 *
 * Rebuilt from uispace's Pagination (MIT) in the site's own stack: page links
 * with previous, next and ellipses, a <nav> labelled "Pagination" and the
 * current page marked with aria-current="page".
 *
 *   DataPager.pageWindow(5, 17)  ->  [1, 'gap', 4, 5, 6, 'gap', 17]
 *   DataPager.render({ page: 5, totalPages: 17 })  ->  HTML string
 *
 * The buttons carry the same data-page-step contract the Prev/Next controls
 * always used ('prev', 'next'), and a page number uses its own number as the
 * value ('5'). app.js owns what happens on click, so the keyboard path, the
 * scroll back to the table and the focus restore stay in one place.
 *
 * UMD: the browser gets window.DataPager, while node:test imports the same
 * object without a DOM.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DataPager = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function whole(value, fallback) {
    var n = Math.floor(Number(value));
    return isFinite(n) ? n : fallback;
  }

  // The page numbers to show, with 'gap' where pages are skipped. First and
  // last always stay reachable, the current page keeps `siblings` neighbours,
  // and a gap never replaces a single page (it would be wider and less useful).
  function pageWindow(current, total, siblings) {
    var last = Math.max(1, whole(total, 1));
    var now = Math.max(1, Math.min(last, whole(current, 1)));
    var reach = siblings == null ? 1 : Math.max(0, whole(siblings, 1));
    var windowSize = reach * 2 + 1;
    var pages = [];
    var i;
    if (last <= windowSize + 4) {
      for (i = 1; i <= last; i++) pages.push(i);
      return pages;
    }
    var start = Math.max(1, now - reach);
    var end = Math.min(last, now + reach);
    if (start <= 3) {
      start = 1;
      end = Math.min(last, windowSize + 2);
    } else if (end >= last - 2) {
      end = last;
      start = Math.max(1, last - windowSize - 1);
    }
    if (start > 2) { pages.push(1, 'gap'); } else { start = 1; }
    for (i = start; i <= end; i++) pages.push(i);
    if (end < last - 1) pages.push('gap', last);
    else if (end < last) pages.push(last);
    return pages;
  }

  function render(options) {
    var opts = options || {};
    var total = Math.max(1, whole(opts.totalPages, 1));
    if (total < 2) return '';
    var current = Math.max(1, Math.min(total, whole(opts.page, 1)));
    var items = pageWindow(current, total, opts.siblings);
    var html = '<nav class="pager" aria-label="Pagination">';
    html += '<button class="pag-btn pager-prev" type="button" data-page-step="prev" aria-label="Previous page"' +
      (current <= 1 ? ' disabled' : '') + '>← Prev</button>';
    html += '<ol class="pager-list">';
    items.forEach(function (item) {
      if (item === 'gap') {
        html += '<li class="pager-item pager-gap" aria-hidden="true">…</li>';
        return;
      }
      var isCurrent = item === current;
      html += '<li class="pager-item">' +
        '<button class="pag-num" type="button" data-page-step="' + item + '" aria-label="Page ' + item + '"' +
        (isCurrent ? ' aria-current="page"' : '') + '>' + item + '</button>' +
        '</li>';
    });
    html += '</ol>';
    html += '<button class="pag-btn pager-next" type="button" data-page-step="next" aria-label="Next page"' +
      (current >= total ? ' disabled' : '') + '>Next →</button>';
    html += '</nav>';
    return html;
  }

  return { render: render, pageWindow: pageWindow };
});
