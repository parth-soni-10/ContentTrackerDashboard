/* The Timeline view.
 *
 * Loaded by app.js with import('./views/timeline.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on window at the end: a module's
 * top-level declarations are private, and the shell asks a loaded view by name.
 */
// ── TIMELINE ──────────────────────────────────────────────────────────────
// Months come from the parsed watch date, not from the separate month/year
// columns: those can disagree after an edit, and a text sort can put April
// above November. Future-dated rows are kept, but they sit outside the watched
// journal in their own flagged block so the month list and its header start
// with the latest month actually watched.
function buildTimelineModel(rows, now) {
  const ref = now instanceof Date ? now : new Date();
  const todayStart = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate()).getTime();
  const entries = [];
  (rows || []).forEach(row => {
    if (!row || !row.watchDate) return;
    const date = Shared.parseDate(row.watchDate);
    if (!date || isNaN(date.getTime())) return;
    const ts = date.getTime();
    const year = date.getFullYear();
    const monthIdx = date.getMonth();
    entries.push({
      row: row,
      date: date,
      ts: ts,
      year: year,
      monthIdx: monthIdx,
      month: MONTHS[monthIdx] || '',
      key: year + '|' + String(monthIdx).padStart(2, '0'),
      future: ts > todayStart
    });
  });
  const byKey = {};
  const future = [];
  entries.forEach(entry => {
    if (entry.future) future.push(entry);
    else (byKey[entry.key] = byKey[entry.key] || []).push(entry);
  });
  const months = Object.keys(byKey).map(key => {
    const items = byKey[key].slice().sort((a, b) => b.ts - a.ts);
    return {
      key: key,
      year: items[0].year,
      month: items[0].month,
      monthIdx: items[0].monthIdx,
      ts: items[0].ts,
      items: items
    };
  }).sort((a, b) => (b.ts - a.ts) || (b.monthIdx - a.monthIdx));
  future.sort((a, b) => a.ts - b.ts);
  return { months: months, future: future, entries: entries };
}

function timelineDate(value, withYear) {
  const d = value instanceof Date ? value : Shared.parseDate(value);
  if (!d || isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', withYear
    ? { day: '2-digit', month: 'short', year: 'numeric' }
    : { day: '2-digit', month: 'short' });
}

function timelineRowHTML(row) {
  const season = (row.season ? ' <span class="tl-season">S' + escapeHTML(row.season) + '</span>' : '');
  const type = row.type && row.type.toLowerCase() === 'movie' ? 'Movie' : 'Show';
  const typeKey = type === 'Movie' ? 'movie' : 'show';
  return '<span class="tl-name">' + escapeHTML(row.name) + season + '</span>' +
    '<span class="tl-meta"><span class="tl-type tl-type-' + typeKey + '">' + escapeHTML(type) + '</span> · ' + escapeHTML(row.genre || '') + '</span>' +
    '<span class="tl-date">' + escapeHTML(timelineDate(row.watchDate, false)) + '</span>';
}

function renderTimeline() {
  const model = buildTimelineModel(rawData, new Date());
  // 370 entries in one scroll was the worst page to actually use: long months
  // now start collapsed, the month headers stick, and a jump bar skips years.
  const COLLAPSE_AFTER = 5;
  const yearSeen = {};
  const sections = model.months.map(group => {
    const year = String(group.year);
    const month = group.month;
    const items = group.items.map((entry, i) => {
      const row = entry.row;
      const typeKey = row.type && row.type.toLowerCase() === 'movie' ? 'movie' : 'show';
      const extra = i >= COLLAPSE_AFTER ? ' tl-extra' : '';
      return '<div class="tl-item tl-item-' + typeKey + extra + '">' +
        timelineRowHTML(row) +
      '</div>';
    }).join('');
    // The first section of each year carries the anchor the jump bar targets.
    const anchor = yearSeen[year] ? '' : ' id="tl-y' + escapeHTML(year) + '"';
    yearSeen[year] = true;
    const hiddenCount = group.items.length - COLLAPSE_AFTER;
    const moreBtn = hiddenCount > 0
      ? '<button class="tl-more" type="button" aria-expanded="false">Show ' + hiddenCount + ' more</button>'
      : '';
    // timeline-calendar.js reads the label and count from here, so the pinned
    // bar keeps naming the month once the heading itself has scrolled away.
    const label = (month || 'N/A') + ' ' + year;
    return '<div class="tl-section"' + anchor + ' data-tl-label="' + escapeHTML(label) + '" data-tl-count="' + group.items.length + '">' +
      '<div class="tl-head">' + escapeHTML(month || 'N/A') + ' ' + escapeHTML(year) + '<span class="tl-count">' + group.items.length + '</span></div>' +
      '<div class="tl-list">' + items + moreBtn + '</div>' +
    '</div>';
  }).join('');

  const futureBlock = model.future.length
    ? '<div class="tl-future" role="note" aria-label="Future-dated entries">' +
        '<div class="tl-future-head"><span class="tl-future-flag">Future date</span>' +
          '<span class="tl-future-title">' + model.future.length + ' future-dated ' + (model.future.length === 1 ? 'entry is' : 'entries are') + ' not yet watched</span></div>' +
        model.future.map(entry => {
          const row = entry.row;
          const season = row.season ? ' <span class="tl-season">S' + escapeHTML(row.season) + '</span>' : '';
          const type = row.type && row.type.toLowerCase() === 'movie' ? 'Movie' : 'Show';
          return '<div class="tl-future-item">' +
            '<span class="tl-future-name">' + escapeHTML(row.name) + season + '</span>' +
            '<span class="tl-future-meta">' + escapeHTML(type) + (row.genre ? ' · ' + escapeHTML(row.genre) : '') + '</span>' +
            '<span class="tl-future-date">' + escapeHTML(timelineDate(entry.date, true)) + '</span>' +
          '</div>';
        }).join('') +
        '<p class="tl-future-note">This date is after today. Check the watch date in Admin. Future-dated rows stay out of the watched-month journal and its header.</p>' +
      '</div>'
    : '';

  const years = [...new Set(model.months.map(group => String(group.year)))];
  const jumpBar = years.length > 1
    ? '<div class="tl-jump"><span class="tl-jump-label">Jump to</span>' +
        years.map(y => '<button class="tl-jump-btn" type="button" data-year="' + escapeHTML(y) + '">' + escapeHTML(y) + '</button>').join('') +
      '</div>'
    : '';

  const emptyBlock = model.months.length
    ? ''
    : (model.future.length
      ? '<div class="empty-state"><span>' + ic('calendar') + '</span>No watched months yet; the future-dated entries are flagged above</div>'
      : '<div class="empty-state"><span>' + ic('calendar') + '</span>No dated titles yet</div>');

  document.getElementById('app').innerHTML =
    '<div class="page-header"><div class="ph-left"><h1>Timeline</h1><p>Your watch history, month by month</p></div></div>' +
    '<div class="timeline' + (jumpBar ? ' has-jump' : '') + '" data-timeline-calendar>' +
      '<div class="tl-trend" id="tlTrend" data-ac-label="titles watched"></div>' +
      futureBlock +
      jumpBar +
      '<div data-tl-header data-tl-caption="Timeline" data-tl-noun="month"></div>' +
      (sections || emptyBlock) +
    '</div>';

  bindTimelineNav();
  renderTimelineTrend(model.entries.filter(entry => !entry.future));
}

/* Watches per month, as the design system's analytics-chart. The rows already
   carry parsed dates, so the counts come from the same entries the page is
   built from - no second query and no second definition of "a watch month". */
function renderTimelineTrend(dated) {
  const host = document.getElementById('tlTrend');
  if (!host || !window.AnalyticsChart) return;
  const now = new Date();
  const points = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const name = MONTHS[d.getMonth()];
    points.push({
      label: name.slice(0, 3) + ' ' + String(d.getFullYear()).slice(2),
      value: dated.filter(entry => entry.year === d.getFullYear() && entry.month === name).length,
    });
  }
  AnalyticsChart.render(host, points, { label: 'titles watched' });
}

// Jump bar + month expanders for the timeline.
function bindTimelineNav() {
  document.querySelectorAll('.tl-jump-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = document.getElementById('tl-y' + btn.dataset.year);
      if (target) target.scrollIntoView({ block: 'start' });
    });
  });
  document.querySelectorAll('.tl-more').forEach(btn => {
    btn.addEventListener('click', () => {
      const section = btn.closest('.tl-section');
      if (!section) return;
      const open = section.classList.toggle('expanded');
      btn.setAttribute('aria-expanded', String(open));
      const hidden = section.querySelectorAll('.tl-extra').length;
      btn.textContent = open ? 'Show less' : 'Show ' + hidden + ' more';
    });
  });
}

// ── WHAT THE SHELL CALLS ─────────────────────────────────────────────────
// The app and the other views reach this one through the global object: a module's
// declarations are private to it, and navigateTo calls a view by name.
Object.assign(window, {
  renderTimeline, buildTimelineModel
});
