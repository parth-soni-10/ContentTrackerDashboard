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
    var scrolled = strip.scrollLeft > 1;
    strip.classList.toggle('scrolled', scrolled);
    if (!scrolled) return strip.style.removeProperty('--nav-fade-left');
    // End the left mask where the first whole tab starts: everything before it
    // is the previous tab's tail, everything after is a tab nobody should lose
    // opacity over. A fixed stop would dim a tab at narrow widths.
    var s = strip.getBoundingClientRect();
    var tabs = strip.querySelectorAll('.nav-tab');
    var first = null;
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].getBoundingClientRect().left >= s.left - 0.5) { first = tabs[i]; break; }
    }
    if (!first) return strip.style.removeProperty('--nav-fade-left');
    var stop = Math.max(0, Math.min(s.width, first.getBoundingClientRect().left - s.left));
    strip.style.setProperty('--nav-fade-left', stop.toFixed(1) + 'px');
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
