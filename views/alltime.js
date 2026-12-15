/* The All Time view.
 *
 * Loaded by app.js with import('./views/alltime.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on window at the end: a module's
 * top-level declarations are private, and the shell asks a loaded view by name.
 */
// The view owns its filter state and gives the shell the live object, so the
// markup only names the key it edits.
let allFilters = { year: 'all', platform: 'all', genre: 'all' };
bindViewFilters('allTime', () => allFilters);

// ── ALL TIME ──────────────────────────────────────────────────────────────
function renderAllTime() {
  const years     = ['all', ...[...new Set(rawData.map(r => r.year))].sort((a, b) => b - a).map(y => y.toString())];
  const platforms = ['all', ...uniqueVals('platform')];
  const genres    = ['all', ...uniqueVals('genre')];

  const yearOptions  = optTags(years, 'All Years');
  const platOptions  = optTags(platforms, 'All');
  const genreOptions = optTags(genres, 'All');

  document.getElementById('app').innerHTML = `
    <div class="page-header">
      <div class="ph-left"><h1>All Time Numbers</h1><p>Complete viewing history · all years</p></div>
    </div>
    <div class="filter-bar" role="group" aria-label="Filters">
      ${phFilter('Year', 'af-year', 'year', 'allTime', yearOptions)}
      ${phFilter('Platform', 'af-plat', 'platform', 'allTime', platOptions)}
      ${phFilter('Genre', 'af-genre', 'genre', 'allTime', genreOptions)}
    </div>
    <div class="main" id="at-main"></div>`;

  // Same persisted-filter re-sync as Current Year, for all three dropdowns.
  allFilters.year     = syncFilterSelect('af-year', allFilters.year);
  allFilters.platform = syncFilterSelect('af-plat', allFilters.platform);
  allFilters.genre    = syncFilterSelect('af-genre', allFilters.genre);
  updateAllTime();
}

function updateAllTime() {
  const d      = filterData(rawData, allFilters);
  const shows  = d.filter(r => r.type.includes('Show') || r.type.includes('Series')).length;
  const movies = d.filter(r => r.type.toLowerCase() === 'movie').length;
  const st     = d.reduce((s, r) => s + r.screentime, 0);

  const platCounts = countBy(d, 'platform').slice(0, 8);
  const genCounts  = countBy(d, 'genre').slice(0, 5);
  const totalGen   = genCounts.reduce((s, g) => s + g[1], 0);
  const topPlat    = platCounts[0] || ['-', 0];
  const topGenre   = genCounts[0]  || ['-', 0];
  const bestMo     = Object.entries(countByMonth(d)).sort((a, b) => b[1] - a[1])[0] || ['-', 0];
  const distinctMonthsAt = new Set(d.filter(r => r.month).map(r => r.year + '-' + r.month)).size;
  const avgMo      = distinctMonthsAt ? (d.length / distinctMonthsAt).toFixed(1) : '-';

  // ── Pre-compute ALL dynamic values before template literals ───────────
  const showsPct  = d.length ? (shows / d.length * 100).toFixed(1) : 0;
  const moviesPct = d.length ? (movies / d.length * 100).toFixed(1) : 0;
  const totalEpsat = d.filter(r => r.type.includes('Show') || r.type.includes('Series')).reduce((s, r) => s + r.episodes, 0);
  const genrePct  = totalGen ? (topGenre[1] / totalGen * 100).toFixed(1) : 0;

  destroyCharts();

  document.getElementById('at-main').innerHTML = `
    <div class="kpi-row">
      <div class="kpi-card a1">
        <div class="kpi-label">Total Titles</div>
        <div class="kpi-val">${d.length}</div>
        <div class="kpi-sub">${shows} shows + ${movies} movies</div>
      </div>
      <div class="kpi-card accent-gold a2">
        <div class="kpi-label">Screentime All Time</div>
        <div class="kpi-val">${Shared.number(Math.round(st / 60))}<small> hrs</small></div>
        <div class="kpi-sub">≈ ${Shared.number(Math.round(st / 60 / 24))} days of screen time</div>
      </div>
      <div class="kpi-card a3">
        <div class="kpi-label">Shows (All Time)</div>
        <div class="kpi-val">${shows}</div>
        <div class="kpi-sub"><span class="badge badge-green">${showsPct}%</span> of titles · ${totalEpsat} eps</div>
      </div>
      <div class="kpi-card a4">
        <div class="kpi-label">Movies (All Time)</div>
        <div class="kpi-val">${movies}</div>
        <div class="kpi-sub"><span class="badge badge-gold">${moviesPct}%</span> of titles</div>
      </div>
    </div>
    <div class="charts-row">
      <div class="chart-card a5">
        <div class="chart-title">By Platform</div>
        <div class="plat-bars">${buildPlatBars(platCounts)}</div>
      </div>
      <div class="chart-card a6">
        <div class="chart-title">Total Count by Month (All Years)</div>
        <div class="chart-canvas-wrap"><canvas id="at-monthly"></canvas></div>
      </div>
    </div>
    <div class="bottom-row">
      <div class="chart-card chart-card-late">
        <div class="chart-title">By Genre</div>
        <div class="treemap">${buildTreemap(genCounts, totalGen)}</div>
      </div>
      <div class="stat-sidebar">
        <div class="stat-card a1">
          <div class="stat-info"><div class="stat-label">Top Platform</div><div class="stat-val">${topPlat[0] !== '-' ? providerMark(topPlat[0]) : ''}${escapeHTML(topPlat[0])}</div></div>
          <span class="stat-badge2">${topPlat[1]} titles</span>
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
          <div class="stat-info"><div class="stat-label">Avg Per Month</div><div class="stat-val">${avgMo}</div></div>
          <div class="stat-info"><div class="stat-label stat-label-stack">titles / month</div></div>
        </div>
      </div>
    </div>
    <div class="chart-card taste-map-card">
      <div class="chart-title">Taste Map</div>
      <div class="taste-map-legend">
        <span class="taste-map-key show"><i></i>Series</span>
        <span class="taste-map-key movie"><i></i>Movies</span>
        <span class="taste-map-key size"><i></i>Bubble = screentime</span>
      </div>
      ${d.length
        ? '<div class="taste-map-wrap"><canvas id="at-taste" role="img" aria-label="Map of ' + d.length + ' watched titles by watch year and genre"></canvas></div>' +
          '<div class="taste-map-note">Each bubble is a title in this view; click one to open it in Data.</div>'
        : '<div class="empty-state"><span>' + ic('search') + '</span>No titles match these filters</div>'}
    </div>`;

  paintTreemapWidths();
  const moData = countByMonth(d);
  initLineChart('at-monthly', MONTHS, MONTHS.map(m => moData[m]), '--blue');
  if (d.length) initTasteMap('at-taste', d);
}

// ── WHAT THE SHELL CALLS ─────────────────────────────────────────────────
// The app and the other views reach this one through the global object: a module's
// declarations are private to it, and navigateTo calls a view by name.
Object.assign(window, {
  renderAllTime, updateAllTime
});
