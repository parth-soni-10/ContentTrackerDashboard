/* Meter - a gauge for a value within a known range.
 *
 * Rebuilt from uispace's Meter (MIT) in the site's own stack: role="meter"
 * with aria-valuemin, aria-valuemax, aria-valuenow and a readable
 * aria-valuetext, over a track whose fill width is written through CSSOM.
 *
 *   <div class="goal-track meter" data-meter
 *        data-meter-label="Watch goal progress"
 *        data-meter-value="715" data-meter-max="800"
 *        data-meter-text="715 of 800 hrs watched in 2026">
 *     <div class="goal-fill meter-fill"></div>
 *   </div>
 *
 * Meter.autoInit(scope) adopts markup already in the document;
 * Meter.attach(host, { value, max, text, state }) updates it in place for a
 * view that repaints on its own (the Data page's rating coverage), and writes
 * the same values back to the data attributes so a later autoInit agrees.
 * A value past the top of the range fills the track and is clamped for
 * aria-valuenow; aria-valuetext still gives the real figure.
 *
 * UMD: the browser gets window.Meter, while node:test imports the same
 * object without a DOM.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Meter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clamp(value, min, max) {
    var n = Number(value);
    if (!isFinite(n)) return min;
    return Math.max(min, Math.min(max, n));
  }

  function percent(value, max) {
    var top = Number(max);
    if (!isFinite(top) || top <= 0) return 0;
    return clamp((Number(value) / top) * 100, 0, 100);
  }

  function readOptions(host) {
    var value = Number(host.getAttribute('data-meter-value'));
    var max = Number(host.getAttribute('data-meter-max'));
    return {
      label: host.getAttribute('data-meter-label') || '',
      value: isFinite(value) ? value : 0,
      max: isFinite(max) ? Math.max(0, max) : 0,
      text: host.getAttribute('data-meter-text') || '',
      state: host.getAttribute('data-meter-state') || 'idle'
    };
  }

  function attach(host, options) {
    if (!host) return null;
    if (options == null && host.__meter) return host.__meter;
    var current = host.__meter || readOptions(host);
    var opts = options || {};
    var next = {
      label: opts.label !== undefined ? String(opts.label) : current.label,
      value: opts.value !== undefined ? Number(opts.value) : current.value,
      max: opts.max !== undefined ? Number(opts.max) : current.max,
      text: opts.text !== undefined ? String(opts.text) : current.text,
      state: opts.state !== undefined ? String(opts.state) : current.state
    };
    if (!isFinite(next.value)) next.value = 0;
    if (!isFinite(next.max) || next.max < 0) next.max = 0;
    var now = clamp(next.value, 0, next.max);
    var pct = percent(next.value, next.max);

    host.setAttribute('role', 'meter');
    if (next.label) host.setAttribute('aria-label', next.label);
    host.setAttribute('aria-valuemin', '0');
    host.setAttribute('aria-valuemax', String(next.max));
    host.setAttribute('aria-valuenow', String(now));
    if (next.text) host.setAttribute('aria-valuetext', next.text);
    else host.removeAttribute('aria-valuetext');
    host.setAttribute('data-meter-state', next.state);
    host.classList.toggle('is-running', next.state === 'running');

    // Keep the data attributes in step with the live values so a later
    // autoInit pass over the same node reads what the view last set.
    host.setAttribute('data-meter-value', String(next.value));
    host.setAttribute('data-meter-max', String(next.max));
    host.setAttribute('data-meter-text', next.text);
    if (next.label) host.setAttribute('data-meter-label', next.label);

    var fill = host.querySelector('.meter-fill');
    if (fill) fill.style.setProperty('--w', pct.toFixed(2) + '%');

    host.__meter = next;
    return next;
  }

  function autoInit(root) {
    var scope = root || (typeof document !== 'undefined' ? document : null);
    if (!scope || !scope.querySelectorAll) return;
    var nodes = scope.querySelectorAll('[data-meter]');
    for (var i = 0; i < nodes.length; i++) attach(nodes[i]);
  }

  return { attach: attach, autoInit: autoInit, percent: percent, clamp: clamp };
});
