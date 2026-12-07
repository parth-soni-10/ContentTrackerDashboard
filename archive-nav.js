// The month archive borrows the app's tab strip but, deliberately, not app.js:
// a static document must not boot the SPA over itself. Nothing else brings the
// server-rendered active tab into view on a phone, so this does exactly that -
// the same centre-and-clear-the-fade rule as app.js's centerActiveTab().
(function () {
  'use strict';

  var strip = document.querySelector('.nav-tabs');
  var active = strip && strip.querySelector('.nav-tab.active');
  if (!strip || !active) return;

  function syncFade() {
    strip.classList.toggle('scrolled', strip.scrollLeft > 1);
  }

  function center() {
    syncFade();
    if (strip.scrollWidth <= strip.clientWidth + 1) return;
    var s = strip.getBoundingClientRect();
    var a = active.getBoundingClientRect();
    var fade = 16;
    if (a.left >= s.left - 1 && a.right <= s.right - fade) return;
    var target = strip.scrollLeft + (a.left - s.left) - (s.width - a.width) / 2;
    strip.scrollTo({ left: Math.max(0, target), behavior: 'auto' });
    syncFade();
  }

  strip.addEventListener('scroll', syncFade, { passive: true });
  window.addEventListener('resize', center);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', center, { once: true });
  } else {
    center();
  }
  // The tab labels are measured, and the fallback face can be wider than the
  // downloaded one: re-centre once the real fonts have settled.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(center);
})();
