/* DatePicker - one shared, dependency-free calendar date picker.
 *
 * Progressive enhancement for a native <input type="date">. The original input
 * stays in the form with its id, name, required flag and value format
 * (YYYY-MM-DD), so handlers, FormData, form.reset() and the server keep working
 * unchanged. A styled trigger and a fixed-position dialog render the calendar
 * in the site's warm-paper style, inspired by shadcn/ui's date picker.
 *
 * Used by Admin's Watch Date field today; any view that adds a native date
 * input gets the same picker by listing 'date-picker' in its kits.
 */
(function () {
  'use strict';

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var YEAR_MIN = 1900;
  var YEAR_MAX = 2100;

  var instances = new Set();
  var activeInstance = null;
  var uid = 0;

  function pad(value) { return String(value).padStart(2, '0'); }
  function toISO(date) {
    if (!date || isNaN(date.getTime())) return '';
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }
  function parseISO(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
    if (!match) return null;
    var year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    var date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
  }
  function todayDate() {
    var now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  function sameDay(a, b) { return !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function daysInMonth(year, month) { return new Date(year, month + 1, 0).getDate(); }
  function addDays(date, days) { return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days); }
  function addMonths(date, months) {
    var total = date.getMonth() + months;
    var year = date.getFullYear() + Math.floor(total / 12);
    var month = ((total % 12) + 12) % 12;
    return new Date(year, month, Math.min(date.getDate(), daysInMonth(year, month)));
  }
  function formatShort(date) { return date.getDate() + ' ' + MONTHS_SHORT[date.getMonth()] + ' ' + date.getFullYear(); }
  function formatLong(date) { return DAYS[date.getDay()] + ', ' + date.getDate() + ' ' + MONTHS[date.getMonth()] + ' ' + date.getFullYear(); }

  function icon(name) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var paths = name === 'calendar'
      ? ['<rect x="3" y="5" width="18" height="16" rx="2"></rect>', '<path d="M3 10h18M8 3v4M16 3v4"></path>']
      : name === 'prev' ? ['<path d="M15 18l-6-6 6-6"></path>'] : ['<path d="M9 6l6 6-6 6"></path>'];
    svg.innerHTML = paths.join('');
    return svg;
  }

  function findLabels(el) {
    var out = [];
    var labels = document.querySelectorAll('label[for]');
    for (var i = 0; i < labels.length; i++) {
      if (labels[i].htmlFor === el.id) out.push(labels[i]);
    }
    return out;
  }

  function cleanLabelText(text) {
    return String(text || '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
  }

  function labelFor(el, labels) {
    var aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return cleanLabelText(aria);
    var labelledby = el.getAttribute('aria-labelledby');
    if (labelledby) {
      var refs = document.getElementById(labelledby.split(/\s+/)[0]);
      if (refs && refs.textContent.trim()) return cleanLabelText(refs.textContent);
    }
    if (labels && labels.length) {
      var copy = labels[0].cloneNode(true);
      var req = copy.querySelectorAll('.sf-req');
      for (var i = 0; i < req.length; i++) req[i].remove();
      var text = cleanLabelText(copy.textContent);
      if (text) return text;
    }
    return 'Date';
  }

  function DatePicker(el) {
    var self = this;
    this.el = el;
    this.id = 'ct-date-' + (++uid);
    this.baseId = el.id || this.id;
    this.triggerId = this.baseId + '-trigger';
    this.dialogId = this.baseId + '-dialog';
    this.open = false;
    this.current = '';
    this.active = todayDate();
    this.viewYear = this.active.getFullYear();
    this.viewMonth = this.active.getMonth();
    this.keyToggled = false;
    this.pointerOpen = false;

    var proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    this.readNative = function () { return proto.get.call(el); };
    this.writeNative = function (value) { proto.set.call(el, value); };
    // Programmatic writes such as Admin's edit prefill (el.value = ISO) must
    // move the visible trigger too. The native prototype still owns the value;
    // this instance setter only mirrors it after the write.
    try {
      Object.defineProperty(el, 'value', {
        configurable: true,
        enumerable: true,
        get: function () { return proto.get.call(el); },
        set: function (value) { proto.set.call(el, value); self.syncFromNative(); },
      });
    } catch (_) {}

    var labels = findLabels(el);
    this.labelEl = labels[0] || null;
    this.labelText = labelFor(el, labels);

    this.root = document.createElement('span');
    this.root.className = 'ct-date';

    if (!this.labelEl) {
      this.labelEl = document.createElement('span');
      this.labelEl.className = 'sr-only';
      this.labelEl.id = this.baseId + '-label';
      this.labelEl.textContent = this.labelText;
      this.root.appendChild(this.labelEl);
    } else {
      if (!this.labelEl.id) this.labelEl.id = this.baseId + '-label';
      this.labelEl.htmlFor = this.triggerId;
    }

    this.trigger = document.createElement('button');
    this.trigger.type = 'button';
    this.trigger.id = this.triggerId;
    this.trigger.className = 'ct-date__trigger';
    this.trigger.setAttribute('aria-haspopup', 'dialog');
    this.trigger.setAttribute('aria-expanded', 'false');
    this.trigger.setAttribute('aria-controls', this.dialogId);
    var describedBy = el.getAttribute('aria-describedby');
    if (describedBy) this.trigger.setAttribute('aria-describedby', describedBy);

    this.valueSpan = document.createElement('span');
    this.valueSpan.className = 'ct-date__value';
    this.valueSpan.id = this.id + '-value';
    this.trigger.setAttribute('aria-labelledby', this.labelEl.id + ' ' + this.valueSpan.id);

    var iconWrap = document.createElement('span');
    iconWrap.className = 'ct-date__icon';
    iconWrap.appendChild(icon('calendar'));
    this.trigger.appendChild(this.valueSpan);
    this.trigger.appendChild(iconWrap);

    this.live = document.createElement('span');
    this.live.className = 'sr-only ct-date__live';
    this.live.setAttribute('role', 'status');
    this.live.setAttribute('aria-live', 'polite');
    this.live.setAttribute('aria-atomic', 'true');

    this.pop = document.createElement('div');
    this.pop.className = 'ct-date__popover';
    this.pop.id = this.dialogId;
    this.pop.hidden = true;
    this.pop.setAttribute('role', 'dialog');
    this.pop.setAttribute('aria-modal', 'false');
    this.pop.setAttribute('aria-label', 'Choose ' + this.labelText);

    var head = document.createElement('div');
    head.className = 'ct-date__head';

    this.prevBtn = document.createElement('button');
    this.prevBtn.type = 'button';
    this.prevBtn.className = 'ct-date__nav';
    this.prevBtn.setAttribute('data-nav', '-1');
    this.prevBtn.setAttribute('aria-label', 'Previous month');
    this.prevBtn.appendChild(icon('prev'));

    var jump = document.createElement('div');
    jump.className = 'ct-date__jump';

    this.monthSel = document.createElement('select');
    this.monthSel.className = 'ct-date__select ct-date__month';
    this.monthSel.setAttribute('data-role', 'month');
    this.monthSel.setAttribute('aria-label', 'Month');
    for (var m = 0; m < 12; m++) {
      var mo = document.createElement('option');
      mo.value = String(m);
      mo.textContent = MONTHS[m];
      this.monthSel.appendChild(mo);
    }

    this.yearSel = document.createElement('select');
    this.yearSel.className = 'ct-date__select ct-date__year';
    this.yearSel.setAttribute('data-role', 'year');
    this.yearSel.setAttribute('aria-label', 'Year');
    for (var y = YEAR_MIN; y <= YEAR_MAX; y++) {
      var yo = document.createElement('option');
      yo.value = String(y);
      yo.textContent = String(y);
      this.yearSel.appendChild(yo);
    }

    jump.appendChild(this.monthSel);
    jump.appendChild(this.yearSel);

    this.nextBtn = document.createElement('button');
    this.nextBtn.type = 'button';
    this.nextBtn.className = 'ct-date__nav';
    this.nextBtn.setAttribute('data-nav', '1');
    this.nextBtn.setAttribute('aria-label', 'Next month');
    this.nextBtn.appendChild(icon('next'));

    head.appendChild(this.prevBtn);
    head.appendChild(jump);
    head.appendChild(this.nextBtn);

    this.table = document.createElement('table');
    this.table.className = 'ct-date__table';
    this.table.setAttribute('role', 'grid');
    this.table.setAttribute('aria-label', 'Calendar days');
    var thead = document.createElement('thead');
    var headRow = document.createElement('tr');
    for (var d = 0; d < 7; d++) {
      var th = document.createElement('th');
      th.scope = 'col';
      th.abbr = DAYS[d];
      th.textContent = DAYS_SHORT[d].slice(0, 2);
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    this.tbody = document.createElement('tbody');
    this.table.appendChild(thead);
    this.table.appendChild(this.tbody);

    var foot = document.createElement('div');
    foot.className = 'ct-date__foot';
    this.clearBtn = document.createElement('button');
    this.clearBtn.type = 'button';
    this.clearBtn.className = 'ct-date__action';
    this.clearBtn.setAttribute('data-action', 'clear');
    this.clearBtn.textContent = 'Clear';
    this.todayBtn = document.createElement('button');
    this.todayBtn.type = 'button';
    this.todayBtn.className = 'ct-date__action';
    this.todayBtn.setAttribute('data-action', 'today');
    this.todayBtn.textContent = 'Today';
    foot.appendChild(this.clearBtn);
    foot.appendChild(this.todayBtn);

    this.pop.appendChild(head);
    this.pop.appendChild(this.table);
    this.pop.appendChild(foot);

    el.classList.add('ct-date__native');
    el.setAttribute('tabindex', '-1');
    el.setAttribute('aria-hidden', 'true');
    el.parentNode.insertBefore(this.root, el);
    this.root.appendChild(el);
    this.root.appendChild(this.trigger);
    this.root.appendChild(this.live);
    document.body.appendChild(this.pop);

    this.place = this.place.bind(this);
    this.onDocDown = this.onDocDown.bind(this);
    this.onPopKey = this.onPopKey.bind(this);
    this.onTriggerKey = this.onTriggerKey.bind(this);
    this.onNativeChange = function () { self.syncFromNative(); };
    this.onReset = function () { setTimeout(function () { self.syncFromNative(); }, 0); };

    this.bind();
    this.syncFromNative();
    instances.add(this);
  }

  DatePicker.prototype.bind = function () {
    var self = this;
    this.trigger.addEventListener('pointerdown', function () { self.pointerOpen = true; });
    this.trigger.addEventListener('click', function () {
      if (self.keyToggled) { self.keyToggled = false; return; }
      if (self.open) self.close(true);
      else self.openDialog();
    });
    this.trigger.addEventListener('keydown', this.onTriggerKey);
    this.trigger.addEventListener('blur', function () { self.pointerOpen = false; });

    this.pop.addEventListener('keydown', this.onPopKey);
    this.prevBtn.addEventListener('click', function () { self.shiftMonth(-1); });
    this.nextBtn.addEventListener('click', function () { self.shiftMonth(1); });
    this.monthSel.addEventListener('change', function () {
      self.setView(self.viewYear, Number(self.monthSel.value));
    });
    this.yearSel.addEventListener('change', function () {
      self.setView(Number(self.yearSel.value), self.viewMonth);
    });
    this.tbody.addEventListener('click', function (e) {
      var day = e.target.closest && e.target.closest('.ct-date__day');
      if (!day) return;
      self.pick(day.getAttribute('data-date'));
    });
    this.clearBtn.addEventListener('click', function () {
      self.close(false);
      self.applyValue('', true);
      self.trigger.focus({ preventScroll: true });
    });
    this.todayBtn.addEventListener('click', function () {
      self.close(false);
      self.applyValue(toISO(todayDate()), true);
      self.trigger.focus({ preventScroll: true });
    });

    this.el.addEventListener('change', this.onNativeChange);
    this.el.addEventListener('input', this.onNativeChange);
    if (this.el.form) this.el.form.addEventListener('reset', this.onReset);
  };

  DatePicker.prototype.onTriggerKey = function (e) {
    var k = e.key;
    if (k === 'Enter' || k === ' ') {
      e.preventDefault();
      this.keyToggled = true;
      var self = this;
      setTimeout(function () { self.keyToggled = false; }, 0);
      if (this.open) this.close(true);
      else this.openDialog();
    } else if (k === 'ArrowDown' || k === 'ArrowUp') {
      e.preventDefault();
      if (!this.open) this.openDialog();
    } else if (k === 'Escape' && this.open) {
      e.preventDefault();
      this.close(true);
    }
  };

  DatePicker.prototype.onDocDown = function (e) {
    if (this.root.contains(e.target) || this.pop.contains(e.target)) return;
    this.close(false);
  };

  DatePicker.prototype.focusables = function () {
    var nodes = this.pop.querySelectorAll('button, select');
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.disabled || n.tabIndex < 0 || n.hidden) continue;
      out.push(n);
    }
    return out;
  };

  DatePicker.prototype.onPopKey = function (e) {
    var k = e.key;
    if (k === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close(true);
      return;
    }
    if (k === 'Tab') {
      var list = this.focusables();
      if (!list.length) return;
      var first = list[0], last = list[list.length - 1], at = document.activeElement;
      if (e.shiftKey && at === first) { e.preventDefault(); last.focus({ preventScroll: true }); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus({ preventScroll: true }); }
      return;
    }
    delete this.pop.dataset.pointerFocus;
    var dayBtn = e.target.closest && e.target.closest('.ct-date__day');
    if (!dayBtn) return;
    var current = parseISO(dayBtn.getAttribute('data-date')) || this.active;
    var next = null;
    if (k === 'ArrowLeft') next = addDays(current, -1);
    else if (k === 'ArrowRight') next = addDays(current, 1);
    else if (k === 'ArrowUp') next = addDays(current, -7);
    else if (k === 'ArrowDown') next = addDays(current, 7);
    else if (k === 'Home') next = addDays(current, -current.getDay());
    else if (k === 'End') next = addDays(current, 6 - current.getDay());
    else if (k === 'PageUp') next = e.shiftKey ? addMonths(current, -12) : addMonths(current, -1);
    else if (k === 'PageDown') next = e.shiftKey ? addMonths(current, 12) : addMonths(current, 1);
    else if (k === 'Enter' || k === ' ') {
      e.preventDefault();
      this.pick(toISO(current));
      return;
    }
    if (!next && k !== 'Home' && k !== 'End' && k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'ArrowUp' && k !== 'ArrowDown' && k !== 'PageUp' && k !== 'PageDown') return;
    e.preventDefault();
    this.active = next;
    this.viewYear = next.getFullYear();
    this.viewMonth = next.getMonth();
    this.render();
    this.focusActive();
  };

  DatePicker.prototype.syncFromNative = function () {
    var iso = this.readNative();
    var date = parseISO(iso);
    var next = date ? toISO(date) : '';
    if (next !== this.current) {
      this.current = next;
      if (this.open) {
        this.active = date || todayDate();
        this.viewYear = this.active.getFullYear();
        this.viewMonth = this.active.getMonth();
        this.render();
      }
    }
    this.paintValue(date);
  };

  DatePicker.prototype.paintValue = function (date) {
    var placeholder = this.el.getAttribute('data-date-placeholder') || 'Select date';
    this.valueSpan.textContent = date ? formatShort(date) : placeholder;
    if (date) {
      this.trigger.setAttribute('data-value', toISO(date));
      this.valueSpan.removeAttribute('data-empty');
    } else {
      this.trigger.removeAttribute('data-value');
      this.valueSpan.setAttribute('data-empty', '');
    }
    var invalid = this.el.getAttribute('aria-invalid');
    if (invalid) this.trigger.setAttribute('aria-invalid', invalid);
    else this.trigger.removeAttribute('aria-invalid');
    this.trigger.disabled = this.el.disabled;
  };

  DatePicker.prototype.announce = function (text) {
    this.live.textContent = '';
    this.live.textContent = text;
  };

  DatePicker.prototype.applyValue = function (iso, announce) {
    var date = parseISO(iso);
    var next = date ? toISO(date) : '';
    var before = this.readNative();
    if (before !== next) this.writeNative(next);
    this.syncFromNative();
    if (announce) {
      this.announce(date ? this.labelText + ' set to ' + formatLong(date) : this.labelText + ' cleared');
    }
    if (before !== next) {
      this.el.dispatchEvent(new Event('input', { bubbles: true }));
      this.el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };

  DatePicker.prototype.pick = function (iso) {
    var date = parseISO(iso);
    if (!date) return;
    this.close(false);
    this.applyValue(iso, true);
    this.trigger.focus({ preventScroll: true });
  };

  DatePicker.prototype.setView = function (year, month) {
    this.viewYear = year;
    this.viewMonth = month;
    var day = Math.min(this.active.getDate(), daysInMonth(year, month));
    this.active = new Date(year, month, day);
    this.render();
  };

  DatePicker.prototype.shiftMonth = function (delta) {
    var target = addMonths(new Date(this.viewYear, this.viewMonth, 1), delta);
    this.setView(target.getFullYear(), target.getMonth());
  };

  DatePicker.prototype.ensureYear = function (year) {
    var text = String(year);
    var exists = false;
    for (var i = 0; i < this.yearSel.options.length; i++) {
      if (this.yearSel.options[i].value === text) { exists = true; break; }
    }
    if (!exists) {
      var opt = document.createElement('option');
      opt.value = text;
      opt.textContent = text;
      var after = null;
      for (var j = 0; j < this.yearSel.options.length; j++) {
        if (Number(this.yearSel.options[j].value) > year) { after = this.yearSel.options[j]; break; }
      }
      this.yearSel.insertBefore(opt, after);
    }
  };

  DatePicker.prototype.render = function () {
    var year = this.viewYear, month = this.viewMonth;
    this.ensureYear(year);
    this.monthSel.value = String(month);
    this.yearSel.value = String(year);
    this.table.setAttribute('aria-label', MONTHS[month] + ' ' + year);

    var selectedISO = this.current;
    var activeISO = toISO(this.active);
    var today = todayDate();
    var first = new Date(year, month, 1);
    var start = addDays(first, -first.getDay());
    var rows = [];
    for (var r = 0; r < 6; r++) {
      var cells = [];
      for (var c = 0; c < 7; c++) {
        var date = addDays(start, r * 7 + c);
        var iso = toISO(date);
        var selected = iso === selectedISO;
        var isToday = sameDay(date, today);
        var outside = date.getMonth() !== month;
        var cls = 'ct-date__day' + (outside ? ' is-outside' : '') + (isToday ? ' is-today' : '') + (selected ? ' is-selected' : '');
        var label = formatLong(date) + (isToday ? ', today' : '');
        cells.push('<td role="gridcell" aria-selected="' + (selected ? 'true' : 'false') + '">' +
          '<button type="button" class="' + cls + '" data-date="' + iso + '" tabindex="' + (iso === activeISO ? '0' : '-1') + '"' +
          ' aria-label="' + label + '"' + (isToday ? ' aria-current="date"' : '') + '>' + date.getDate() + '</button></td>');
      }
      rows.push('<tr role="row">' + cells.join('') + '</tr>');
    }
    this.tbody.innerHTML = rows.join('');
  };

  DatePicker.prototype.focusActive = function () {
    var iso = toISO(this.active);
    var btn = this.tbody.querySelector('.ct-date__day[data-date="' + iso + '"]');
    if (btn) btn.focus({ preventScroll: true });
  };

  DatePicker.prototype.place = function () {
    if (!this.open) return;
    var margin = 8;
    var vw = document.documentElement.clientWidth || window.innerWidth;
    var vh = window.innerHeight;
    this.pop.style.maxHeight = '';
    this.pop.style.left = '0px';
    this.pop.style.top = '0px';
    var pw = this.pop.offsetWidth || 320;
    var ph = this.pop.offsetHeight;
    var rect = this.trigger.getBoundingClientRect();
    var left = Math.max(margin, Math.min(rect.left, vw - margin - pw));
    var belowTop = rect.bottom + 6;
    var aboveTop = rect.top - 6 - ph;
    var roomBelow = vh - margin - belowTop;
    var roomAbove = rect.top - 6 - margin;
    var side = 'bottom';
    var top = belowTop;
    if (ph > roomBelow && roomAbove > roomBelow) {
      side = 'top';
      top = Math.max(margin, aboveTop);
    }
    if (top + ph > vh - margin) top = Math.max(margin, vh - margin - ph);
    if (top < margin) top = margin;
    this.pop.dataset.side = side;
    this.pop.style.left = Math.round(left) + 'px';
    this.pop.style.top = Math.round(top) + 'px';
  };

  DatePicker.prototype.openDialog = function () {
    if (this.trigger.disabled) return;
    if (activeInstance && activeInstance !== this) activeInstance.close(false);
    this.syncFromNative();
    var date = parseISO(this.current) || todayDate();
    this.active = date;
    this.viewYear = date.getFullYear();
    this.viewMonth = date.getMonth();
    this.open = true;
    activeInstance = this;
    this.pop.hidden = false;
    if (this.pointerOpen) {
      this.pop.dataset.pointerFocus = '';
      this.pointerOpen = false;
    } else {
      delete this.pop.dataset.pointerFocus;
    }
    this.render();
    var rect = this.trigger.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) {
      this.trigger.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    }
    this.place();
    this.trigger.setAttribute('aria-expanded', 'true');
    this.root.setAttribute('data-open', '');
    document.addEventListener('pointerdown', this.onDocDown, true);
    window.addEventListener('scroll', this.place, true);
    window.addEventListener('resize', this.place);
    this.focusActive();
  };

  DatePicker.prototype.close = function (returnFocus) {
    if (!this.open) return;
    this.open = false;
    if (activeInstance === this) activeInstance = null;
    this.pop.hidden = true;
    delete this.pop.dataset.pointerFocus;
    this.trigger.setAttribute('aria-expanded', 'false');
    this.root.removeAttribute('data-open');
    document.removeEventListener('pointerdown', this.onDocDown, true);
    window.removeEventListener('scroll', this.place, true);
    window.removeEventListener('resize', this.place);
    if (returnFocus) this.trigger.focus({ preventScroll: true });
  };

  DatePicker.prototype.destroy = function () {
    this.close(false);
    if (this.el.form) this.el.form.removeEventListener('reset', this.onReset);
    this.el.removeEventListener('change', this.onNativeChange);
    this.el.removeEventListener('input', this.onNativeChange);
    this.pop.remove();
    if (this.labelEl && this.labelEl.htmlFor === this.triggerId && this.el.id) {
      this.labelEl.htmlFor = this.el.id;
    }
    this.root.parentNode && this.root.parentNode.insertBefore(this.el, this.root);
    this.root.remove();
    this.el.classList.remove('ct-date__native');
    this.el.removeAttribute('tabindex');
    this.el.removeAttribute('aria-hidden');
    try { delete this.el.value; } catch (_) {}
    instances.delete(this);
  };

  function enhance(el) {
    if (!el || el.tagName !== 'INPUT' || el.type !== 'date') return null;
    var found = null;
    instances.forEach(function (inst) { if (inst.el === el) found = inst; });
    if (found) return found;
    if (!el.parentNode) return null;
    return new DatePicker(el);
  }

  function sweep() {
    instances.forEach(function (inst) {
      if (!document.documentElement.contains(inst.el)) inst.destroy();
    });
  }

  function autoInit(root) {
    sweep();
    var scope = root && root.querySelectorAll ? root : document;
    var nodes = [];
    if (scope.matches && scope.matches('input[type="date"]')) nodes.push(scope);
    var found = scope.querySelectorAll ? scope.querySelectorAll('input[type="date"]') : [];
    for (var i = 0; i < found.length; i++) nodes.push(found[i]);
    for (var j = 0; j < nodes.length; j++) enhance(nodes[j]);
  }

  function start() {
    autoInit(document);
    if (typeof MutationObserver !== 'function') return;
    var pending = false;
    var observer = new MutationObserver(function (records) {
      if (pending) return;
      var relevant = records.some(function (r) {
        if (r.type === 'childList' && r.addedNodes.length) {
          for (var i = 0; i < r.addedNodes.length; i++) {
            var n = r.addedNodes[i];
            if (n.nodeType === 1 && (n.matches('input[type="date"]') || n.querySelector('input[type="date"]'))) return true;
          }
        }
        return false;
      });
      if (!relevant) return;
      pending = true;
      Promise.resolve().then(function () { pending = false; autoInit(document); });
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  window.addEventListener('ct:navigate', function () {
    if (activeInstance) activeInstance.close(false);
  });

  window.DatePicker = {
    enhance: enhance,
    autoInit: autoInit,
    get: function (el) {
      var found = null;
      instances.forEach(function (inst) { if (inst.el === el) found = inst; });
      return found;
    },
    version: '1.0.0',
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
