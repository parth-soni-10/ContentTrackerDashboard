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
      <div class="ph-left"><h1>All time numbers</h1><p>Every year on record</p></div>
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
  const bestMo     = bestMonth(d);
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
        <div class="kpi-label">Total titles</div>
        <div class="kpi-val">${d.length}</div>
        <div class="kpi-sub">${shows} shows + ${movies} movies</div>
      </div>
      <div class="kpi-card accent-gold a2">
        <div class="kpi-label">Screentime all time</div>
        <div class="kpi-val">${Shared.number(Math.round(st / 60))}<small> hrs</small></div>
        <div class="kpi-sub">About ${Shared.number(Math.round(st / 60 / 24))} days of screen time</div>
      </div>
      <div class="kpi-card a3">
        <div class="kpi-label">Shows</div>
        <div class="kpi-val">${shows}</div>
        <div class="kpi-sub"><span class="badge badge-green">${showsPct}%</span> of titles · ${totalEpsat} eps</div>
      </div>
      <div class="kpi-card a4">
        <div class="kpi-label">Movies</div>
        <div class="kpi-val">${movies}</div>
        <div class="kpi-sub"><span class="badge badge-gold">${moviesPct}%</span> of titles</div>
      </div>
    </div>
    <div class="charts-row">
      <div class="chart-card a5">
        <div class="chart-title">By platform</div>
        <div class="plat-bars">${buildPlatBars(platCounts)}</div>
      </div>
      <div class="chart-card a6">
        <div class="chart-title">Titles by month, all years</div>
        <div class="chart-canvas-wrap"><canvas id="at-monthly"></canvas></div>
      </div>
    </div>
    <div class="bottom-row">
      <div class="chart-card chart-card-late">
        <div class="chart-title">By genre</div>
        <div class="treemap">${buildTreemap(genCounts, totalGen)}</div>
      </div>
      <div class="stat-sidebar">
        <div class="stat-card a1">
          <div class="stat-info"><div class="stat-label">Top platform</div><div class="stat-val">${escapeHTML(topPlat[0])}</div></div>
          <span class="stat-badge2">${topPlat[1]} titles</span>
        </div>
        <div class="stat-card a2">
          <div class="stat-info"><div class="stat-label">Top genre</div><div class="stat-val">${escapeHTML(topGenre[0])}</div></div>
          <span class="stat-badge2">${genrePct}%</span>
        </div>
        <div class="stat-card a3">
          <div class="stat-info"><div class="stat-label">Best month</div><div class="stat-val">${escapeHTML(bestMo[0])}</div></div>
          <span class="stat-badge2">${bestMo[1]} titles</span>
        </div>
        <div class="stat-card a4">
          <div class="stat-info"><div class="stat-label">Avg per month</div><div class="stat-val">${avgMo}</div></div>
          <div class="stat-info"><div class="stat-label stat-label-stack">titles / month</div></div>
        </div>
      </div>
    </div>
    <div class="chart-card taste-map-card">
      <div class="chart-title">Taste map</div>
      <div class="taste-map-legend">
        <span class="taste-map-key show"><i></i>Series</span>
        <span class="taste-map-key movie"><i></i>Movies</span>
        <span class="taste-map-key size"><i></i>Bubble size shows screentime</span>
      </div>
      ${d.length
        ? '<div class="taste-map-wrap"><div id="at-taste" class="taste-map" role="group" aria-label="Map of ' + d.length + ' watched titles by watch year and genre"></div></div>' +
          '<div class="taste-map-readout" id="taste-readout" role="status" aria-live="polite">Focus a bubble for details. Click it to open the title in Data.</div>'
        : '<div class="empty-state"><span>' + ic('search') + '</span>No titles match these filters</div>'}
    </div>`;

  paintTreemapWidths();
  const moData = countByMonth(d);
  initLineChart('at-monthly', MONTHS, MONTHS.map(m => moData[m]), '--blue');
  if (d.length) renderTasteMap(document.getElementById('at-taste'), d);
}

// ── TASTE MAP ──────────────────────────────────────────────────────────────
// A DOM chart, not a canvas: bubbles are focusable buttons with a readable
// label and a detail line, and their layout can be recalculated at the real
// container width. Each genre is a row; bubbles are packed into non-overlapping
// lanes, so a busy year grows the row instead of stacking circles on each other.
let tasteMapObserver = null;

function tastePointDate(row) {
  const parsed = row.watchDate ? Shared.parseDate(row.watchDate) : null;
  const year = parsed ? parsed.getFullYear() : Number(row.year) || 0;
  const month = parsed ? parsed.getMonth() : MONTHS.indexOf(row.month);
  return { year: year, month: month >= 0 ? month : 0 };
}

function layoutTasteMap(rows, width) {
  const genreCounts = countBy(rows, 'genre').filter(entry => entry[0] && entry[0] !== '-');
  const topGenres = genreCounts.slice(0, 8).map(entry => entry[0]);
  const hasOther = rows.some(row => topGenres.indexOf(row.genre) === -1);
  const labels = topGenres.concat(hasOther ? ['Other'] : []);
  const dated = rows.map(row => {
    const when = tastePointDate(row);
    return { row: row, year: when.year, month: when.month };
  }).filter(item => item.year > 0);
  if (!dated.length) return { labels: [], rows: [], minYear: 0, maxYear: 0, ticks: [] };
  const minYear = Math.min(...dated.map(item => item.year));
  const maxYear = Math.max(...dated.map(item => item.year));
  const span = Math.max(1, maxYear + 1 - minYear);
  const compact = width < 520;
  const labelW = compact ? 66 : 104;
  const padX = compact ? 8 : 14;
  const plotW = Math.max(120, width - labelW - padX * 2);
  const minR = compact ? 4 : 5;
  const maxR = compact ? 8.5 : 11.5;
  const laneH = maxR * 2 + 6;
  const maxST = Math.max(1, ...dated.map(item => Number(item.row.screentime) || 0));
  const grouped = {};
  dated.forEach(item => {
    const genre = topGenres.indexOf(item.row.genre) === -1 ? 'Other' : item.row.genre;
    (grouped[genre] = grouped[genre] || []).push(item);
  });
  const layoutRows = labels.map((label, rowIndex) => {
    const points = (grouped[label] || []).map(item => {
      const st = Math.max(0, Number(item.row.screentime) || 0);
      const frac = Math.max(0, Math.min(1, (item.year + (item.month + 0.5) / 12 - minYear) / span));
      const isMovie = String(item.row.type || '').toLowerCase() === 'movie';
      return {
        row: item.row,
        x: padX + frac * plotW,
        xPct: frac * 100,
        r: minR + Math.sqrt(st / maxST) * (maxR - minR),
        kind: isMovie ? 'Movie' : 'Series',
        isMovie: isMovie,
        hours: Shared.hours(st),
        when: item.row.month ? item.row.month.slice(0, 3) + ' ' + item.year : String(item.year)
      };
    }).sort((a, b) => a.x - b.x);
    const laneEnds = [];
    points.forEach(point => {
      let lane = laneEnds.findIndex(end => end <= point.x - point.r - 3);
      if (lane === -1) { lane = laneEnds.length; laneEnds.push(0); }
      laneEnds[lane] = point.x + point.r + 3;
      point.lane = lane;
    });
    const laneCount = Math.max(1, laneEnds.length);
    const height = Math.max(compact ? 34 : 42, laneCount * laneH + 8);
    points.forEach(point => { point.top = 4 + (point.lane + 0.5) * laneH; });
    return { label: label, index: rowIndex, height: height, points: points };
  });
  const ticks = [];
  for (let year = minYear; year <= maxYear; year++) {
    ticks.push({ year: year, pct: ((year + 0.5 - minYear) / span) * 100 });
  }
  return { labels: labels, rows: layoutRows, minYear: minYear, maxYear: maxYear, ticks: ticks, labelW: labelW, padX: padX, compact: compact };
}

function paintTasteMap(host, rows) {
  if (!host || !host.isConnected) return;
  const width = Math.max(280, Math.round(host.clientWidth || 900));
  const layout = layoutTasteMap(rows, width);
  host.textContent = '';
  if (!layout.rows.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No dated titles match these filters';
    host.appendChild(empty);
    return;
  }
  const readout = document.getElementById('taste-readout');
  const mapPoints = [];
  const body = document.createElement('div');
  body.className = 'taste-map-body';
  body.style.setProperty('--tm-label-w', layout.labelW + 'px');
  const yCol = document.createElement('div');
  yCol.className = 'taste-map-ylabels';
  yCol.setAttribute('aria-hidden', 'true');
  const plot = document.createElement('div');
  plot.className = 'taste-map-plot';
  const axis = document.createElement('div');
  axis.className = 'taste-map-xaxis';
  axis.style.setProperty('--tm-label-w', layout.labelW + 'px');
  axis.setAttribute('aria-hidden', 'true');
  layout.ticks.forEach(tick => {
    const line = document.createElement('span');
    line.className = 'taste-map-gridline';
    line.style.left = tick.pct.toFixed(3) + '%';
    plot.appendChild(line);
    const label = document.createElement('span');
    label.className = 'taste-map-tick';
    label.style.left = tick.pct.toFixed(3) + '%';
    label.textContent = String(tick.year);
    axis.appendChild(label);
  });
  layout.rows.forEach(layoutRow => {
    const yLabel = document.createElement('div');
    yLabel.className = 'taste-map-genre';
    yLabel.style.height = layoutRow.height + 'px';
    yLabel.textContent = layoutRow.label;
    yCol.appendChild(yLabel);
    const lane = document.createElement('div');
    lane.className = 'taste-map-row';
    lane.style.height = layoutRow.height + 'px';
    layoutRow.points.forEach(point => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'taste-bubble ' + (point.isMovie ? 'is-movie' : 'is-series');
      button.style.left = point.x.toFixed(1) + 'px';
      button.style.top = point.top.toFixed(1) + 'px';
      // The button is the 44px target; the dot inside keeps the screentime size.
      button.style.setProperty('--dot', (point.r * 2).toFixed(1) + 'px');
      button.setAttribute('aria-label', point.row.name + (point.row.season ? ' S' + point.row.season : '') + ', ' + point.kind + ', ' + (point.row.genre || 'genre unknown') + ', ' + (point.row.platform || 'no platform') + ', ' + point.when + ', ' + point.hours + '. Open in Data');
      const detail = point.row.name + (point.row.season ? ' · S' + point.row.season : '') + ' — ' + point.kind + ' · ' + (point.row.genre || 'Genre unknown') + ' · ' + (point.row.platform || 'No platform') + ' · ' + point.when + ' · ' + point.hours;
      const showDetail = () => { if (readout) { readout.textContent = detail; readout.classList.add('is-active'); } };
      const openPoint = () => goToDataTitle(point.row.name);
      button.addEventListener('focus', showDetail);
      button.addEventListener('click', openPoint);
      mapPoints.push({ button: button, x: point.x, top: point.top, showDetail: showDetail, open: openPoint });
      lane.appendChild(button);
    });
    plot.appendChild(lane);
  });
  body.appendChild(yCol);
  body.appendChild(plot);
  host.appendChild(body);
  host.appendChild(axis);

  // Targets are 44px but can overlap on a dense map. Pointer taps therefore go
  // to the nearest dot centre inside that box, so the topmost box never steals
  // a neighbour's tap. Keyboard focus and Enter still use each button directly.
  let hovered = null;
  const nearestPoint = (event) => {
    const rect = plot.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const half = Math.max(1, (mapPoints[0] ? mapPoints[0].button.offsetWidth : 44) / 2);
    let best = null;
    let bestDistance = Infinity;
    mapPoints.forEach((item) => {
      if (Math.abs(px - item.x) > half || Math.abs(py - item.top) > half) return;
      const distance = (px - item.x) * (px - item.x) + (py - item.top) * (py - item.top);
      if (distance < bestDistance) { bestDistance = distance; best = item; }
    });
    return best;
  };
  const setHovered = (item) => {
    if (hovered === item) return;
    if (hovered) hovered.button.classList.remove('is-hover');
    hovered = item;
    if (hovered) hovered.button.classList.add('is-hover');
    plot.classList.toggle('is-pointing', !!hovered);
  };
  plot.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const item = nearestPoint(event);
    setHovered(item);
    if (item) item.showDetail();
  });
  plot.addEventListener('pointerleave', () => setHovered(null));
  plot.addEventListener('click', (event) => {
    if (event.target && event.target.closest && event.target.closest('.taste-bubble')) return;
    const item = nearestPoint(event);
    if (!item) return;
    item.showDetail();
    item.open();
  });
}

function renderTasteMap(host, rows) {
  if (tasteMapObserver) { tasteMapObserver.disconnect(); tasteMapObserver = null; }
  if (!host) return;
  let lastWidth = 0;
  const draw = () => {
    if (!host.isConnected) return;
    const width = Math.round(host.clientWidth || 0);
    if (width && Math.abs(width - lastWidth) < 2) return;
    lastWidth = width;
    paintTasteMap(host, rows);
  };
  draw();
  if (window.ResizeObserver) {
    tasteMapObserver = new ResizeObserver(() => {
      if (!host.isConnected) { tasteMapObserver.disconnect(); tasteMapObserver = null; return; }
      draw();
    });
    tasteMapObserver.observe(host);
  }
}

// ── WHAT THE SHELL CALLS ─────────────────────────────────────────────────
// The app and the other views reach this one through the global object: a module's
// declarations are private to it, and navigateTo calls a view by name.
Object.assign(window, {
  renderAllTime, updateAllTime
});
