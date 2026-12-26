/* Tooltip - a short label on hover or keyboard focus.
 *
 * Rebuilt from uispace's Tooltip (MIT) in the site's own stack: any element
 * carrying data-tip gets one shared tooltip node (role="tooltip"), linked to
 * its trigger with aria-describedby while it is open. It opens on pointer
 * hover and on focus, and Escape hides it without moving focus.
 *
 *   <th data-tip="Sort by name" tabindex="0">Name</th>
 *
 * Listening on the document means a view can re-render its table without
 * re-binding anything. The tooltip is fixed to the viewport so the Data
 * table's own scrollport cannot clip it, and it flips below the trigger when
 * there is no room above. Motion is a short fade that prefers-reduced-motion
 * removes.
 */
(function (global) {
  'use strict';
  if (!global.document) return;

  var doc = global.document;
  var TIP_ID = 'ct-tip';
  var SHOW_DELAY = 140;
  var tip = null;
  var trigger = null;
  var ownedDescription = false;
  var showTimer = 0;
  var hideTimer = 0;
  var shownOnce = false; // after the first hint, the rest of the session shows at once
  var pointerDown = false;
  var EDGE = 8;

  function ensureTip() {
    if (tip && tip.isConnected) return tip;
    tip = doc.getElementById(TIP_ID);
    if (!tip) {
      tip = doc.createElement('div');
      tip.id = TIP_ID;
      tip.className = 'ct-tip';
      tip.setAttribute('role', 'tooltip');
      tip.hidden = true;
      doc.body.appendChild(tip);
    }
    return tip;
  }

  function clearTimers() {
    if (showTimer) { global.clearTimeout(showTimer); showTimer = 0; }
    if (hideTimer) { global.clearTimeout(hideTimer); hideTimer = 0; }
  }

  function place(el) {
    var node = ensureTip();
    node.hidden = false;
    var r = el.getBoundingClientRect();
    var w = node.offsetWidth;
    var h = node.offsetHeight;
    var left = r.left + r.width / 2 - w / 2;
    var maxLeft = Math.max(EDGE, global.innerWidth - w - EDGE);
    left = Math.max(EDGE, Math.min(maxLeft, left));
    var top = r.top - h - 8;
    var side = 'top';
    if (top < EDGE) {
      top = r.bottom + 8;
      side = 'bottom';
    }
    node.style.left = Math.round(left) + 'px';
    node.style.top = Math.round(top) + 'px';
    node.setAttribute('data-side', side);
  }

  function show(el) {
    var text = el && el.getAttribute('data-tip');
    if (!text) return;
    clearTimers();
    if (trigger === el && tip && !tip.hidden) return;
    hideNow();
    shownOnce = true;
    var node = ensureTip();
    trigger = el;
    node.textContent = text;
    ownedDescription = !el.hasAttribute('aria-describedby');
    if (ownedDescription) el.setAttribute('aria-describedby', TIP_ID);
    place(el);
    node.classList.add('is-open');
  }

  function hideNow() {
    if (trigger && ownedDescription && trigger.getAttribute('aria-describedby') === TIP_ID) {
      trigger.removeAttribute('aria-describedby');
    }
    trigger = null;
    ownedDescription = false;
    if (tip) {
      tip.hidden = true;
      tip.classList.remove('is-open');
    }
  }

  function hideSoon(delay) {
    clearTimers();
    hideTimer = global.setTimeout(hideNow, delay);
  }

  function hide() {
    clearTimers();
    hideNow();
  }

  function targetOf(event) {
    var t = event.target;
    return t && t.closest ? t.closest('[data-tip]') : null;
  }

  doc.addEventListener('pointerover', function (event) {
    if (event.pointerType === 'touch') return;
    var el = targetOf(event);
    if (!el) return;
    if (hideTimer) { global.clearTimeout(hideTimer); hideTimer = 0; }
    if (trigger === el) return;
    if (showTimer) global.clearTimeout(showTimer);
    // The first hint waits a moment so a pointer passing over is not trailed
    // by labels; every later one in the session is there at once.
    if (shownOnce) { showTimer = 0; show(el); return; }
    showTimer = global.setTimeout(function () { showTimer = 0; show(el); }, SHOW_DELAY);
  });

  doc.addEventListener('pointerout', function (event) {
    if (event.pointerType === 'touch') return;
    var el = targetOf(event);
    if (!el) return;
    if (event.relatedTarget && el.contains(event.relatedTarget)) return;
    if (showTimer) { global.clearTimeout(showTimer); showTimer = 0; }
    if (trigger === el) hideSoon(80);
  });

  // Focus shows the hint for keyboard and screen-reader users. A focus that
  // arrives right after a pointer press (a click on a sortable header, or the
  // focus the sort restore puts back inside the same press) does not: a
  // pointer user aims at the control, not at a label over it.
  doc.addEventListener('pointerdown', function () {
    pointerDown = true;
    global.setTimeout(function () { pointerDown = false; }, 0);
  }, true);
  doc.addEventListener('keydown', function () { pointerDown = false; }, true);

  doc.addEventListener('focusin', function (event) {
    if (pointerDown) return;
    var el = targetOf(event);
    if (!el) return;
    show(el);
  });

  doc.addEventListener('focusout', function (event) {
    var el = targetOf(event);
    if (el && trigger === el) hideSoon(0);
  });

  doc.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && trigger) hide();
  });

  // Scrolling keeps the hint with its trigger (the table's own scrollport and
  // the page both scroll) and drops it once the trigger leaves the viewport.
  global.addEventListener('scroll', function () {
    if (!trigger) return;
    if (!trigger.isConnected) { hide(); return; }
    var r = trigger.getBoundingClientRect();
    if (r.bottom < 0 || r.top > global.innerHeight || r.right < 0 || r.left > global.innerWidth) { hide(); return; }
    place(trigger);
  }, true);
  global.addEventListener('resize', function () { if (trigger) hide(); });

  global.Tooltip = { hide: hide, show: show, id: TIP_ID };
})(typeof window !== 'undefined' ? window : this);
