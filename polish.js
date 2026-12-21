/* polish.js - the plain-stack motion layer.
 *
 * Small, optional enhancements that never change content or behaviour:
 *   - fade and slide below-the-fold blocks in once, then clear the state so
 *     hover and press transitions keep working;
 *   - count KPI and summary numbers up once, the first time they are seen;
 *   - grow chart bars and the circular taste-map marks on first view;
 *   - wrap page and section changes in the View Transitions API where it
 *     exists, with an instant fallback where it does not.
 *
 * Everything is off when prefers-reduced-motion: reduce matches. There is no
 * inline style or inline script: the CSP allows 'self' only, and all state is
 * carried by classes or by CSSOM properties the page already owns.
 */
(function () {
  'use strict';

  var reduceQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function reduced() { return !!(reduceQuery && reduceQuery.matches); }

  /* ── VIEW TRANSITIONS ────────────────────────────────────────────────────
     The callback updates the DOM; without the API, or with reduced motion on,
     it runs at once. Returns a promise that settles when the update is done,
     so callers can focus or scroll without waiting for the cross-fade. */
  function transition(update) {
    if (typeof document.startViewTransition !== 'function' || reduced()) {
      update();
      return Promise.resolve();
    }
    var vt = document.startViewTransition(update);
    if (vt && vt.finished && vt.finished.catch) vt.finished.catch(function () {});
    return vt && vt.updateCallbackDone ? vt.updateCallbackDone : Promise.resolve();
  }

  /* ── REVEAL ──────────────────────────────────────────────────────────────
     Only blocks that start below the viewport are marked, so nothing on the
     first screen waits for the observer. After the transition ends the classes
     are removed: the card's normal transform is free for its hover lift. */
  var REVEAL_SELECTOR = [
    '.readme-main > div > *', '.readme-sidebar > *',
    '.kpi-row > *', '.charts-row > *', '.bottom-row > *', '.stat-sidebar > *',
    '.data-filters', '.data-main > *', '.tl-trend', '.tl-section',
    '.cal-scopes', '.cal-month-bar', '.cal-main > *',
    '.submit-page > .submit-left > *', '.submit-page > .submit-right > *',
    '.submit-form-card', '.admin-panels > *', '.sugg-page > *', '.doc-main > *',
    '.fact-card', '.chart-card', '.taste-map-card', '.info-card', '.rw-card'
  ].join(',');
  var revealSeen = new WeakSet();
  var revealObserver = null;

  function clearReveal(el) { el.classList.remove('ct-reveal', 'ct-reveal-in'); }

  function reveal(el) {
    if (!el.classList.contains('ct-reveal')) { clearReveal(el); return; }
    el.classList.add('ct-reveal-in');
    var done = false;
    function finish(event) {
      if (event && event.target !== el) return;
      if (event && event.propertyName && event.propertyName !== 'opacity' && event.propertyName !== 'transform') return;
      if (done) return;
      done = true;
      el.removeEventListener('transitionend', finish);
      clearTimeout(timer);
      clearReveal(el);
    }
    var timer = setTimeout(finish, 700);
    el.addEventListener('transitionend', finish);
  }

  function ensureRevealObserver() {
    if (revealObserver || typeof IntersectionObserver !== 'function') return revealObserver;
    revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        revealObserver.unobserve(entry.target);
        reveal(entry.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
    return revealObserver;
  }

  function setupReveals(scope) {
    if (reduced()) return;
    // Admin is a working panel whose rows are measured as they are: keep its
    // exact geometry and let the hover, press and transition layers do the work
    // there instead of hiding a block until it scrolls into view.
    if (document.body && document.body.dataset.page === 'admin') return;
    var observer = ensureRevealObserver();
    if (!observer) return;
    var marked = new Set();
    Array.prototype.forEach.call(scope.querySelectorAll(REVEAL_SELECTOR), function (el) {
      if (revealSeen.has(el)) return;
      if (el.closest('.ct-reveal, .ct-reveal-in')) { revealSeen.add(el); return; }
      var parent = el.parentElement;
      while (parent) {
        if (marked.has(parent)) { revealSeen.add(el); return; }
        parent = parent.parentElement;
      }
      var rect = el.getBoundingClientRect();
      if (!rect.height) return;
      revealSeen.add(el);
      if (rect.top <= window.innerHeight * 0.92) return;
      marked.add(el);
      el.classList.add('ct-reveal');
      observer.observe(el);
    });
  }

  /* ── COUNT-UP ────────────────────────────────────────────────────────────
     The first number in a KPI or summary value counts from zero when the
     block is first visible, then the original text is restored exactly. The
     value is left alone until then, so a screen reader never reads a zero. */
  var COUNT_SELECTOR = '.kpi-val, .stat-val, .rs-val, .recap-val, .sr-stat-r, .goal-count strong, .dh-pill strong, .tl-count';
  var numberSeen = new WeakSet();
  var numberJobs = new WeakMap();
  var numberObserver = null;
  var activeCounts = [];

  function formatNumber(value, decimals, grouped) {
    return value.toLocaleString('en-GB', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: grouped
    });
  }

  function firstNumberNode(el) {
    if (typeof document.createTreeWalker !== 'function') return null;
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var node;
    while ((node = walker.nextNode())) {
      if (/-?\d[\d,]*(?:\.\d+)?/.test(node.nodeValue)) return node;
    }
    return null;
  }

  function finishCount(job) {
    if (!job.running) return;
    job.running = false;
    if (job.frame) cancelAnimationFrame(job.frame);
    if (job.node) job.node.nodeValue = job.original;
    var index = activeCounts.indexOf(job);
    if (index >= 0) activeCounts.splice(index, 1);
  }

  function startCount(job) {
    if (job.running) return;
    if (reduced()) { if (job.node) job.node.nodeValue = job.original; return; }
    job.running = true;
    job.start = 0;
    activeCounts.push(job);
    if (job.node) job.node.nodeValue = job.prefix + formatNumber(0, job.decimals, job.grouped) + job.suffix;
    function step(now) {
      if (!job.running) return;
      if (reduced()) { finishCount(job); return; }
      if (!job.start) job.start = now;
      var t = Math.min(1, (now - job.start) / 650);
      var eased = 1 - Math.pow(1 - t, 3);
      if (job.node) job.node.nodeValue = job.prefix + formatNumber(job.target * eased, job.decimals, job.grouped) + job.suffix;
      if (t < 1) job.frame = requestAnimationFrame(step);
      else finishCount(job);
    }
    job.frame = requestAnimationFrame(step);
  }

  function ensureNumberObserver() {
    if (numberObserver || typeof IntersectionObserver !== 'function') return numberObserver;
    numberObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        numberObserver.unobserve(entry.target);
        var job = numberJobs.get(entry.target);
        if (job) startCount(job);
      });
    }, { threshold: 0.35 });
    return numberObserver;
  }

  function setupNumbers(scope) {
    if (reduced()) return;
    var observer = ensureNumberObserver();
    if (!observer) return;
    Array.prototype.forEach.call(scope.querySelectorAll(COUNT_SELECTOR), function (el) {
      if (numberSeen.has(el)) return;
      var node = firstNumberNode(el);
      if (!node) return;
      var match = node.nodeValue.match(/(-?\d[\d,]*(?:\.\d+)?)/);
      if (!match) return;
      var token = match[1];
      var negative = token.charAt(0) === '-';
      var raw = negative ? token.slice(1) : token;
      var decimals = raw.indexOf('.') >= 0 ? raw.split('.')[1].length : 0;
      var grouped = raw.indexOf(',') >= 0;
      var target = Number(raw.replace(/,/g, ''));
      if (!isFinite(target)) return;
      var job = {
        node: node,
        original: node.nodeValue,
        prefix: node.nodeValue.slice(0, match.index) + (negative ? '-' : ''),
        suffix: node.nodeValue.slice(match.index + token.length),
        decimals: decimals,
        grouped: grouped,
        target: target,
        running: false,
        start: 0,
        frame: 0
      };
      numberSeen.add(el);
      numberJobs.set(el, job);
      var rect = el.getBoundingClientRect();
      if (rect.height && rect.top < window.innerHeight && rect.bottom > 0) startCount(job);
      else if (rect.height) observer.observe(el);
    });
  }

  /* ── GROW ────────────────────────────────────────────────────────────────
     Bars (the data-w fills and the mobile treemap bars) scale from their
     left edge; the circular taste-map marks scale from their centre. The
     classes are cleared after the transition so hover transforms are free. */
  var GROW_SELECTOR = '[data-w], .tm-bar, .taste-bubble';
  var growSeen = new WeakSet();
  var growObserver = null;
  var growWatches = new WeakMap();
  var growObserved = new WeakSet();

  function clearGrow(el) { el.classList.remove('ct-grow', 'ct-grow-in'); }

  function growIn(el) {
    if (reduced()) { clearGrow(el); return; }
    if (!el.getBoundingClientRect().height) { clearGrow(el); return; }
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        if (!el.isConnected) return;
        el.classList.add('ct-grow-in');
      });
    });
    var done = false;
    function finish(event) {
      if (event && event.target !== el) return;
      if (event && event.propertyName && event.propertyName !== 'transform') return;
      if (done) return;
      done = true;
      el.removeEventListener('transitionend', finish);
      clearTimeout(timer);
      clearGrow(el);
    }
    var timer = setTimeout(finish, 900);
    el.addEventListener('transitionend', finish);
  }

  function ensureGrowObserver() {
    if (growObserver || typeof IntersectionObserver !== 'function') return growObserver;
    growObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        growObserver.unobserve(entry.target);
        var jobs = growWatches.get(entry.target) || [];
        growWatches.delete(entry.target);
        jobs.forEach(growIn);
      });
    }, { threshold: 0.01 });
    return growObserver;
  }

  function setupGrow(scope) {
    if (reduced()) return;
    var observer = ensureGrowObserver();
    if (!observer) return;
    Array.prototype.forEach.call(scope.querySelectorAll(GROW_SELECTOR), function (el) {
      if (growSeen.has(el)) return;
      // Width can still be zero on the first scan (the bar's --w is painted by
      // app.js one microtask later), so only a missing height means hidden.
      var rect = el.getBoundingClientRect();
      if (!rect.height) return;
      growSeen.add(el);
      el.classList.add('ct-grow');
      if (rect.top < window.innerHeight && rect.bottom > 0) { growIn(el); return; }
      // Observe the bar's track: the bar's own box is scaled to zero while it
      // waits, so it would never intersect the viewport itself.
      var watch = el.parentElement || el;
      var jobs = growWatches.get(watch);
      if (!jobs) { jobs = []; growWatches.set(watch, jobs); }
      jobs.push(el);
      if (!growObserved.has(watch)) {
        growObserved.add(watch);
        observer.observe(watch);
      }
    });
  }

  /* ── SCAN AND CLEAN-UP ───────────────────────────────────────────────────
     One scan after a paint and one after any DOM change. A live preference
     change to reduced motion finishes every running count and clears every
     pending class at once. */
  function refresh(scope) {
    scope = scope || document;
    setupReveals(scope);
    setupNumbers(scope);
    setupGrow(scope);
  }

  function clearMotion() {
    Array.prototype.forEach.call(document.querySelectorAll('.ct-reveal, .ct-reveal-in'), clearReveal);
    Array.prototype.forEach.call(document.querySelectorAll('.ct-grow, .ct-grow-in'), clearGrow);
    activeCounts.slice().forEach(finishCount);
  }

  var queued = false;
  function scheduleRefresh() {
    if (queued) return;
    queued = true;
    Promise.resolve().then(function () {
      queued = false;
      refresh(document);
    });
  }

  function init() {
    refresh(document);
    if (document.body && typeof MutationObserver === 'function') {
      new MutationObserver(scheduleRefresh).observe(document.body, { childList: true, subtree: true });
    }
    document.addEventListener('ct:navigate', scheduleRefresh);
    if (reduceQuery) {
      var onChange = function () { if (reduced()) clearMotion(); };
      if (reduceQuery.addEventListener) reduceQuery.addEventListener('change', onChange);
      else if (reduceQuery.addListener) reduceQuery.addListener(onChange);
    }
  }

  window.Polish = { transition: transition, reduced: reduced, refresh: scheduleRefresh };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
