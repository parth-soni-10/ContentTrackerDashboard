/* view-filters.js - the view filter registry and its delegated handler.
 *
 * Each view owns its filter object and gives it to the shell with
 * bindViewFilters(). The view passes a getter, not the object once, because the
 * Data tab's reset replaces datFilters wholesale - a captured reference would
 * silently stop applying filters after a reset, and that failure would read as
 * a broken table, not as a detached object. Markup names only the key it edits,
 * never a global variable.
 *
 * Loaded before app.js as a classic script, because the view modules call
 * bindViewFilters when they load.
 */
(function () {
  'use strict';

  const VIEW_FILTERS = {};

  // Each view hands the shell its own filter object and the redraw it wants after
  // a change. The getter reads the live binding, so a reassignment is picked up.
  function bindViewFilters(section, readFilters, onChange) {
    VIEW_FILTERS[section] = { readFilters, onChange: onChange || null };
  }

  // The view that owns the section has already loaded (its page is on screen),
  // so its redraw is on the global object by the time a filter fires.
  function rebuildSection(which) {
    const name = { currentYear: 'updateCurrentYear', allTime: 'updateAllTime', dataTable: 'updateDataTable', suggCount: 'updateSuggCount', calendar: 'updateCalendar' }[which];
    const fn = name && window[name];
    if (typeof fn !== 'function') return;
    // polish.js wraps the redraw in the View Transitions API where it exists
    // and falls back to an instant swap where it does not. Without polish.js
    // (or in the node tests) the redraw runs at once, as before.
    if (window.Polish && window.Polish.transition) window.Polish.transition(fn);
    else fn();
  }

  function onFilterEvent(event) {
    const el = event.target && event.target.closest ? event.target.closest('[data-filter]') : null;
    if (!el) return;
    const key = el.dataset.filter;
    const entry = VIEW_FILTERS[el.dataset.rebuild];
    const target = entry && entry.readFilters();
    if (!target || !(key in target)) return;
    target[key] = el.value;
    if (el.hasAttribute('data-page-reset')) dataPageNum = 1;
    rebuildSection(el.dataset.rebuild);
    if (entry.onChange) entry.onChange(key, el.value);
  }

  document.addEventListener('change', onFilterEvent);
  document.addEventListener('input', onFilterEvent);
  window.bindViewFilters = bindViewFilters;
})();
