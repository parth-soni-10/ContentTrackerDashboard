/* The Timeline view.
 *
 * Loaded by app.js with import('./views/timeline.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on window at the end: a module's
 * top-level declarations are private, and the shell asks a loaded view by name.
 */
// ── TIMELINE ──────────────────────────────────────────────────────────────

function renderTimeline() {
  const dated = rawData.filter(r => r.watchDate).slice().sort((a, b) => Shared.dateStamp(b.watchDate) - Shared.dateStamp(a.watchDate));
  const byKey = {};
  dated.forEach(r => { const k = (r.year || '?') + '|' + (r.month || ''); (byKey[k] = byKey[k] || []).push(r); });
  const keys = Object.keys(byKey);
  keys.sort((a, b) => {
    const [ya, ma] = a.split('|');
    const [yb, mb] = b.split('|');
    if (ya !== yb) return Number(yb || 0) - Number(ya || 0);
    return MONTHS.indexOf(mb || '') - MONTHS.indexOf(ma || '');
  });
  // 370 entries in one scroll was the worst page to actually use: long months
  // now start collapsed, the month headers stick, and a jump bar skips years.
  const COLLAPSE_AFTER = 5;
  const yearSeen = {};
  const sections = keys.map(k => {
    const [year, month] = k.split('|');
    const items = byKey[k].map((r, i) => {
      const season = (r.season ? ' <span class="tl-season">S' + escapeHTML(r.season) + '</span>' : '');
      const type = r.type && r.type.toLowerCase() === 'movie' ? 'Movie' : 'Show';
      const typeKey = type === 'Movie' ? 'movie' : 'show';
      const extra = i >= COLLAPSE_AFTER ? ' tl-extra' : '';
      return '<div class="tl-item tl-item-' + typeKey + extra + '">' +
        '<span class="tl-name">' + escapeHTML(r.name) + season + '</span>' +
        '<span class="tl-meta"><span class="tl-type tl-type-' + typeKey + '">' + escapeHTML(type) + '</span> · ' + escapeHTML(r.genre || '') + '</span>' +
        '<span class="tl-date">' + escapeHTML(shortDate(r.watchDate)) + '</span>' +
      '</div>';
    }).join('');
    // The first section of each year carries the anchor the jump bar targets.
    const anchor = yearSeen[year] ? '' : ' id="tl-y' + escapeHTML(String(year)) + '"';
    yearSeen[year] = true;
    const hiddenCount = byKey[k].length - COLLAPSE_AFTER;
    const moreBtn = hiddenCount > 0
      ? '<button class="tl-more" type="button" aria-expanded="false">Show ' + hiddenCount + ' more</button>'
      : '';
    // timeline-calendar.js reads the label and count from here, so the pinned
    // bar keeps naming the month once the heading itself has scrolled away.
    const label = (month || 'N/A') + ' ' + String(year);
    return '<div class="tl-section"' + anchor + ' data-tl-label="' + escapeHTML(label) + '" data-tl-count="' + byKey[k].length + '">' +
      '<div class="tl-head">' + escapeHTML(month || 'N/A') + ' ' + escapeHTML(String(year)) + '<span class="tl-count">' + byKey[k].length + '</span></div>' +
      '<div class="tl-list">' + items + moreBtn + '</div>' +
    '</div>';
  }).join('');

  const years = [...new Set(keys.map(k => k.split('|')[0]))];
  const jumpBar = years.length > 1
    ? '<div class="tl-jump"><span class="tl-jump-label">Jump to</span>' +
        years.map(y => '<button class="tl-jump-btn" type="button" data-year="' + escapeHTML(String(y)) + '">' + escapeHTML(String(y)) + '</button>').join('') +
      '</div>'
    : '';

  document.getElementById('app').innerHTML =
    '<div class="page-header"><div class="ph-left"><h1>Timeline</h1><p>Your watch history, month by month</p></div></div>' +
    '<div class="timeline' + (jumpBar ? ' has-jump' : '') + '" data-timeline-calendar>' +
      '<div class="tl-trend" id="tlTrend" data-ac-label="titles watched"></div>' +
      jumpBar +
      '<div data-tl-header data-tl-caption="Timeline" data-tl-noun="month"></div>' +
      (sections || '<div class="empty-state"><span>' + ic('calendar') + '</span>No dated titles yet</div>') +
    '</div>';

  bindTimelineNav();
  renderTimelineTrend(dated);
}

/* Watches per month, as the design system's analytics-chart. The rows already
   carry year and month for the pinned bar, so the counts come from the same
   grouping the page is built from - no second query and no second definition
   of "a watch month". */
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
      value: dated.filter(r => Number(r.year) === d.getFullYear() && r.month === name).length,
    });
  }
  AnalyticsChart.render(host, points, { label: 'titles watched' });
}

// Jump bar + month expanders for the timeline.
function bindTimelineNav() {
  document.querySelectorAll('.tl-jump-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = document.getElementById('tl-y' + btn.dataset.year);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
  renderTimeline
});
