/* The Current Year view.
 *
 * Loaded by app.js with import('./views/current.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on window at the end: a module's
 * top-level declarations are private, and the shell asks a loaded view by name.
 */
// The view owns its filter state and gives the shell the live object, so the
// markup only names the key it edits.
let curFilters = { platform: 'all', genre: 'all' };
bindViewFilters('currentYear', () => curFilters);

function renderCurrentYear() {
  const cy        = maxYear();
  const platforms = ['all', ...uniqueVals('platform')];
  const genres    = ['all', ...uniqueVals('genre')];

  const platOptions  = optTags(platforms, 'All');
  const genreOptions = optTags(genres, 'All');

  document.getElementById('app').innerHTML = `
    <div class="page-header">
      <div class="ph-left"><h1>Current Year Numbers</h1><p>${cy} · All months so far</p></div>
    </div>
    <div class="filter-bar" role="group" aria-label="Filters">
      ${phFilter('Platform', 'cf-plat', 'platform', 'currentYear', platOptions)}
      ${phFilter('Genre', 'cf-genre', 'genre', 'currentYear', genreOptions)}
    </div>
    <div class="main" id="cy-main"></div>`;

  // Filters persist across visits; re-select them so the dropdowns match the
  // data actually being shown.
  curFilters.platform = syncFilterSelect('cf-plat', curFilters.platform);
  curFilters.genre    = syncFilterSelect('cf-genre', curFilters.genre);
  updateCurrentYear();
}

function updateCurrentYear() {
  const cy   = maxYear();
  const base = rawData.filter(r => r.year === cy);
  const d    = filterData(base, curFilters);
  // Last year gets the same filters, otherwise a platform/genre filter would
  // compare a filtered year against an unfiltered one.
  const prev = filterData(rawData.filter(r => r.year === cy - 1), curFilters);

  const shows  = d.filter(r => r.type.includes('Show') || r.type.includes('Series')).length;
  const movies = d.filter(r => r.type.toLowerCase() === 'movie').length;
  const st     = d.reduce((s, r) => s + r.screentime, 0);
  const prevFullST = prev.reduce((s, r) => s + r.screentime, 0);

  // Difference YoY is like-for-like: the same months on both sides, skipping a
  // month that is still running (year-to-date against a whole previous year
  // made the drop look ~7 points worse than it is).
  const calNowY      = new Date();
  const cyMonthsAll  = [...new Set(base.map(r => r.month).filter(Boolean))].sort((a, b) => MONTHS.indexOf(a) - MONTHS.indexOf(b));
  const lastMo       = cyMonthsAll[cyMonthsAll.length - 1] || '';
  const runningMo    = (cy === calNowY.getFullYear() && lastMo && MONTHS.indexOf(lastMo) === calNowY.getMonth()) ? lastMo : '';
  const yoyMonths    = cyMonthsAll.filter(m => m !== runningMo);
  const yoySet       = new Set(yoyMonths);
  const yoyCurST     = d.filter(r => yoySet.has(r.month)).reduce((s, r) => s + r.screentime, 0);
  const yoyPrevST    = prev.filter(r => yoySet.has(r.month)).reduce((s, r) => s + r.screentime, 0);
  const diff   = yoyCurST - yoyPrevST;
  const diffPct = yoyPrevST ? ((diff / yoyPrevST) * 100).toFixed(1) : null;
  const yoyRange = yoyMonths.length
    ? (yoyMonths.length === 1 ? yoyMonths[0] : yoyMonths[0].slice(0, 3) + '–' + yoyMonths[yoyMonths.length - 1].slice(0, 3))
    : '';
  const yoyTip   = 'Same months compared with ' + (cy - 1) + ' (' + (yoyRange || 'no months yet') + '), not year-to-date against a full year. Full ' + (cy - 1) + ': ' + Shared.hours(prevFullST) + '.';

  const platCounts = countBy(d, 'platform').slice(0, 8);
  const genCounts  = countBy(d, 'genre').slice(0, 5);
  const totalGen   = genCounts.reduce((s, g) => s + g[1], 0);
  const topGenre   = genCounts[0] || ['-', 0];
  const bestMo     = Object.entries(countByMonth(d)).sort((a, b) => b[1] - a[1])[0] || ['-', 0];

  // ── Pre-compute ALL dynamic classes before template literals ──────────
  const showsPct   = d.length ? (shows / d.length * 100).toFixed(0) : 0;
  const moviesPct  = d.length ? (movies / d.length * 100).toFixed(0) : 0;
  const totalEpscy = d.filter(r => r.type.includes('Show') || r.type.includes('Series')).reduce((s, r) => s + r.episodes, 0);
  const diffCardClass = diff < 0 ? 'kpi-card accent-red a4' : 'kpi-card accent-gold a4';
  const diffValClass  = diff < 0 ? 'kpi-val negative' : 'kpi-val';
  const diffBadgeClass = diff < 0 ? 'badge badge-red' : 'badge badge-green';
  const diffSign      = diff >= 0 ? '+' : '';
  const diffBadge      = diffPct === null ? '-' : diffSign + diffPct + '%';
  const diffHrs       = Math.round(diff / 60);
  const genrePct      = totalGen ? (topGenre[1] / totalGen * 100).toFixed(1) : 0;
  const topPlatName   = platCounts[0] ? platCounts[0][0] : '-';
  const topPlatCount  = platCounts[0] ? platCounts[0][1] + ' titles' : '';

  destroyCharts();

  document.getElementById('cy-main').innerHTML = `
    <div class="kpi-row">
      <div class="kpi-card a1">
        <div class="kpi-label">Shows This Year</div>
        <div class="kpi-val">${shows}</div>
        <div class="kpi-sub"><span class="badge badge-green">${showsPct}%</span> of titles · ${totalEpscy} eps</div>
      </div>
      <div class="kpi-card a2">
        <div class="kpi-label">Movies This Year</div>
        <div class="kpi-val">${movies}</div>
        <div class="kpi-sub"><span class="badge badge-gold">${moviesPct}%</span> of titles</div>
      </div>
      <div class="kpi-card a3">
        <div class="kpi-label">Screentime This Year</div>
        <div class="kpi-val">${Shared.hours(st)}</div>
        <div class="kpi-sub">Across ${d.length} titles</div>
      </div>
      <div class="${diffCardClass}">
        <div class="kpi-label">Difference YoY</div>
        <div class="${diffValClass}">${diffSign}${diffHrs} <small>hrs</small></div>
        <div class="kpi-sub"><span class="${diffBadgeClass}" title="${yoyTip}">${diffBadge}</span> vs ${escapeHTML(yoyRange || 'last year')} ${cy - 1}</div>
      </div>
    </div>
    <div class="charts-row">
      <div class="chart-card a5">
        <div class="chart-title">By Platform</div>
        <div class="plat-bars">${buildPlatBars(platCounts)}</div>
      </div>
      <div class="chart-card a6">
        <div class="chart-title">Titles by Month</div>
        <div class="chart-canvas-wrap"><canvas id="cy-monthly"></canvas></div>
      </div>
    </div>
    <div class="bottom-row">
      <div class="chart-card chart-card-late">
        <div class="chart-title">By Genre</div>
        <div class="treemap">${buildTreemap(genCounts, totalGen)}</div>
      </div>
      <div class="stat-sidebar">
        <div class="stat-card a1">
          <div class="stat-info"><div class="stat-label">Top Platform</div><div class="stat-val">${topPlatName !== '-' ? providerMark(topPlatName) : ''}${escapeHTML(topPlatName)}</div></div>
          <span class="stat-badge2">${topPlatCount}</span>
        </div>
        <div class="stat-card a2">
          <div class="stat-info"><div class="stat-label">Top Genre</div><div class="stat-val">${escapeHTML(topGenre[0])}</div></div>
          <span class="stat-badge2">${genrePct}%</span>
        </div>
        <div class="stat-card a3">
          <div class="stat-info"><div class="stat-label">Best Month</div><div class="stat-val">${escapeHTML(bestMo[0])}</div></div>
          <span class="stat-badge2">${bestMo[1]} titles</span>
        </div>
        <div class="stat-card a4">
          <div class="stat-info"><div class="stat-label">Total Watched</div><div class="stat-val">${d.length}</div></div>
          <div class="stat-info"><div class="stat-label stat-label-stack">titles in ${cy}</div></div>
        </div>
      </div>
    </div>`;

  paintTreemapWidths();
  const moData   = countByMonth(d);
  const moLabels = MONTHS.filter(m => moData[m] > 0);
  const moVals   = moLabels.map(m => moData[m]);
  initLineChart('cy-monthly', moLabels, moVals);
}

// ── WHAT THE SHELL CALLS ─────────────────────────────────────────────────
// The app and the other views reach this one through the global object: a module's
// declarations are private to it, and navigateTo calls a view by name.
Object.assign(window, {
  renderCurrentYear, updateCurrentYear
});
