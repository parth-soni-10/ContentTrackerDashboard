/* The Data view.
 *
 * Loaded by app.js with import('./views/data.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on window at the end: a module's
 * top-level declarations are private, and the shell asks a loaded view by name.
 */
// The view owns its filter state and gives the shell the live object, so the
// markup only names the key it edits.
let datFilters = { year: 'all', platform: 'all', type: 'all', genre: 'all', month: 'all', search: '' };
bindViewFilters('dataTable', () => datFilters);

// ── DATA TAB ──────────────────────────────────────────────────────────────
function renderData() {
  const years     = ['all', ...[...new Set(rawData.map(r => r.year))].sort((a, b) => b - a).map(y => y.toString())];
  const platforms = ['all', ...uniqueVals('platform')];
  const genres    = ['all', ...uniqueVals('genre')];
  const types     = ['all', ...uniqueVals('type')];
  const months    = ['all', ...MONTHS.filter(m => rawData.some(r => r.month === m))];

  const yearOpts  = optTags(years, 'All Years');
  const platOpts  = optTags(platforms, 'All Platforms');
  const typeOpts  = optTags(types, 'All Types');
  const genreOpts = optTags(genres, 'All Genres');
  const monthOpts = optTags(months, 'All Months');

  document.getElementById('app').innerHTML = `
    <div class="page-header">
      <div class="ph-left"><h1>All shows &amp; movies</h1><p>Full watchlist, sorted by watch date</p></div>
      <div class="ph-right">
        <div class="dh-pill">${ic('tv')} <strong id="dh-shows">-</strong> shows</div>
        <div class="dh-pill">${ic('film')} <strong id="dh-movies">-</strong> movies</div>
        <div class="dh-pill">Total <strong id="dh-total">-</strong></div>
      </div>
    </div>
    <div class="data-filters data-filters--data">
      <div class="df-select"><select id="df-year" aria-label="Year" data-glide data-glide-menu-width="150"  data-filter="year" data-rebuild="dataTable" data-page-reset>${yearOpts}</select></div>
      <div class="df-select"><select id="df-plat" aria-label="Platform" data-glide data-glide-menu-width="180"  data-filter="platform" data-rebuild="dataTable" data-page-reset>${platOpts}</select></div>
      <div class="df-select"><select id="df-type" aria-label="Type" data-glide data-glide-menu-width="150"  data-filter="type" data-rebuild="dataTable" data-page-reset>${typeOpts}</select></div>
      <div class="df-select"><select id="df-genre" aria-label="Genre" data-glide data-glide-menu-width="180"  data-filter="genre" data-rebuild="dataTable" data-page-reset>${genreOpts}</select></div>
      <div class="df-select"><select id="df-month" aria-label="Month" data-glide data-glide-menu-width="150"  data-filter="month" data-rebuild="dataTable" data-page-reset>${monthOpts}</select></div>
      <div class="df-search">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="6.5" cy="6.5" r="5" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5L14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        <input id="df-search" type="text" aria-label="Search by name" placeholder="Search by name…" data-filter="search" data-rebuild="dataTable" data-page-reset>
      </div>
    </div>
    <div class="data-main">
      <div class="data-header-row">
        <div class="data-count" id="dat-count"></div>
        <div class="data-tools">
          <label class="tool-select" data-tip="How many rows to show at once">Rows
            <select id="data-per" aria-label="Rows per page" data-glide data-glide-size="sm" data-glide-menu-width="110">
              <option value="25">25</option>
              <option value="50">50</option>
              <option value="100">100</option>
              <option value="9999">All</option>
            </select>
          </label>
          <span class="rating-status" id="rat-status"></span>
          <span class="rating-meter meter" id="rat-meter" data-meter data-meter-label="Rating coverage" data-meter-value="0" data-meter-max="0" data-meter-text=""><span class="meter-fill"></span></span>
          <button class="tool-btn" id="rat-load" type="button" data-tip="Fetch the public rating for every title still missing one, so sorting and the CSV export cover the whole list">Load all ratings</button>
          <button class="tool-btn" id="data-export" type="button" data-tip="Download the filtered list as CSV">Download CSV</button>
          <button class="data-reset tu-btn" id="data-reset" type="button">Reset filters</button>
        </div>
      </div>
      <p class="table-hint" aria-hidden="false">Swipe sideways to see every column</p>
      <div id="dat-table"></div>
      <div class="pagination" id="dat-pag"></div>
      <div class="sr-only" id="dat-live" role="status" aria-live="polite" aria-atomic="true"></div>
    </div>`;

  // Reset filters is the table's destructive control: it throws away every
  // choice at once. It applies immediately, then the button itself becomes the
  // undo window - no modal and no "are you sure" before a reversible action.
  const resetBtn = document.getElementById('data-reset');
  const resetIds = ['df-year', 'df-plat', 'df-type', 'df-genre', 'df-month'];
  const readFilterValues = () => {
    const values = {};
    resetIds.forEach(id => { const node = document.getElementById(id); if (node) values[id] = node.value; });
    const search = document.getElementById('df-search');
    if (search) values.search = search.value;
    return values;
  };
  const paintFilterValues = values => {
    resetIds.forEach(id => { const node = document.getElementById(id); if (node) node.value = values[id] || 'all'; });
    const search = document.getElementById('df-search');
    if (search) search.value = values.search || '';
  };
  const resetFilters = () => {
    resetBtn.__tuBefore = { filters: { ...datFilters }, page: dataPageNum, values: readFilterValues() };
    datFilters = { year: 'all', platform: 'all', type: 'all', genre: 'all', month: 'all', search: '' };
    dataPageNum = 1;
    paintFilterValues({});
    updateDataTable();
    return true;
  };
  const undoReset = () => {
    const before = resetBtn.__tuBefore;
    if (!before) return;
    datFilters = { ...before.filters };
    dataPageNum = before.page;
    paintFilterValues(before.values);
    updateDataTable();
  };
  // The six-second undo window is the kit's. It is a listed requirement of this
  // view (KITS_BY_PAGE), so it should always be here - but a missing widget must
  // not take the table down with it, so the button still resets without it.
  if (window.TimeUndo) {
    TimeUndo.mount(resetBtn, { seconds: 6, onStart: resetFilters, onCancel: undoReset, onCommit: () => { delete resetBtn.__tuBefore; } });
  } else {
    resetBtn.addEventListener('click', resetFilters);
  }
  document.getElementById('data-export').addEventListener('click', exportDataCSV);
  document.getElementById('dat-table').addEventListener('click', event => {
    const th = event.target.closest('th[data-sort]');
    if (th) { sortDataBy(th.dataset.sort); return; }
    // A row with a resolved IMDb link is one click target; the link itself
    // already handles its own click.
    if (event.target.closest('a, button')) return;
    const row = event.target.closest('tr.has-imdb');
    const link = row && row.querySelector('a.name-link');
    if (link) window.open(link.href, '_blank', 'noopener');
  });
  document.getElementById('dat-table').addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    const row = event.target.closest && event.target.closest('tr.has-imdb');
    if (!row || event.target.closest('a, button')) return;
    const link = row.querySelector('a.name-link');
    if (link) { event.preventDefault(); window.open(link.href, '_blank', 'noopener'); }
  });
  // Same sort, from the keyboard (Enter / Space on a focused header cell).
  document.getElementById('dat-table').addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
    const th = event.target.closest('th[data-sort]');
    if (!th) return;
    event.preventDefault();
    sortDataBy(th.dataset.sort);
  });
  const perSel = document.getElementById('data-per');
  if (perSel) {
    perSel.value = String(dataPerPage);
    perSel.addEventListener('change', () => {
      dataPerPage = Math.max(1, parseInt(perSel.value, 10) || PER_PAGE);
      dataPageNum = 1;
      updateDataTable();
    });
  }
  const ratingBtn = document.getElementById('rat-load');
  if (ratingBtn) ratingBtn.addEventListener('click', loadAllRatings);
  applyDataFilters();
  updateDataTable();
}

function dataVal(r, key) {
  switch (key) {
    case 'name': return (r.name || '').toLowerCase();
    case 'type':
    case 'genre':
    case 'platform': return r[key] || '';
    // Missing numbers must read as EMPTY, not as the value 0: movies have no
    // episode count and a cold cache has no rating, and compareData() only
    // sinks empty values - sorting them as 0 dumped all 92 movies (or every
    // unrated row) on top of an ascending sort.
    case 'episodes':
    case 'screentime': {
      const n = Number(r[key]);
      return isFinite(n) && n > 0 ? n : '';
    }
    case 'rating': {
      const n = Number(r.rating);
      return isFinite(n) && n > 0 ? n : '';
    }
    // Same for dates the sheet never gave us a usable value for (the helper
    // reports those as 0, which is otherwise the oldest possible timestamp).
    case 'watchDate': {
      const t = Shared.dateStamp(r.watchDate);
      return t > 0 ? t : '';
    }
    default: return r[key] == null ? '' : String(r[key]);
  }
}
function compareData(a, b) {
  const va = dataVal(a, dataSort.key);
  const vb = dataVal(b, dataSort.key);
  const empty = v => v === '' || v === null || v === undefined || (typeof v === 'number' && isNaN(v));
  const aEmpty = empty(va), bEmpty = empty(vb);
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  const dir = dataSort.dir === 'asc' ? 1 : -1;
  if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
  return String(va).localeCompare(String(vb)) * dir;
}
// Sort state lives in one place so the header click and the keyboard handler
// can't drift apart.
function sortDataBy(key) {
  if (dataSort.key === key) dataSort.dir = dataSort.dir === 'asc' ? 'desc' : 'asc';
  else dataSort = { key: key, dir: key === 'watchDate' ? 'desc' : 'asc' };
  dataPageNum = 1;
  updateDataTable();
  // Sorting re-renders the table, which throws the header element away and
  // drops focus onto <body>. Put it back on the same column so a keyboard user
  // keeps their place; a mouse user sees no ring, because :focus-visible skips
  // programmatic focus that follows a pointer click. Both handlers come
  // through here so the mouse and keyboard paths can't drift apart.
  const again = document.querySelector('#dat-table th[data-sort="' + key + '"]');
  if (again) again.focus();
}
function dataHeader(key, label) {
  const active = dataSort.key === key;
  const arrow = active ? (dataSort.dir === 'asc' ? ' ▲' : ' ▼') : '';
  // title + aria-sort make the sorting discoverable, and tabindex keeps the
  // headers reachable for keyboard and screen-reader users.
  const state = active ? (dataSort.dir === 'asc' ? 'ascending' : 'descending') : 'none';
  // The hint is a tooltip (data-tip) rather than a title attribute: it opens on
  // keyboard focus too, and it says what the next activation will do.
  const tip = active
    ? 'Sorted ' + state + '. Activate to sort ' + (dataSort.dir === 'asc' ? 'descending' : 'ascending') + '.'
    : 'Sort by ' + label.toLowerCase() + '.';
  return '<th class="sortable" data-sort="' + key + '" tabindex="0" aria-sort="' + state + '" data-tip="' + escapeHTML(tip) + '">' + label +
    (active ? '<span class="sort-arrow">' + arrow + '</span>' : '') + '</th>';
}
// Page links (uispace's Pagination, rebuilt in pager.js): numbered pages with
// ellipses, first and last always reachable, Prev / Next kept. The fallback
// keeps the old bare Prev / Next when the kit is absent, so a missing widget
// never takes the table down with it.
function dataPagerHTML(pageNum, totalPages) {
  if (window.DataPager && typeof window.DataPager.render === 'function') {
    return window.DataPager.render({ page: pageNum, totalPages: totalPages });
  }
  if (totalPages < 2) return '';
  return '<div class="pag-btns">' +
    '<button class="pag-btn" type="button" data-page-step="prev"' + (pageNum <= 1 ? ' disabled' : '') + '>Previous</button>' +
    '<button class="pag-btn" type="button" data-page-step="next"' + (pageNum >= totalPages ? ' disabled' : '') + '>Next</button>' +
  '</div>';
}
function buildDataCSV() {
  // A 0 is a value, not an absence. `r.episodes || ''` wrote a legitimate zero as
  // an empty cell - the same mistake dataVal() was fixed for - so a film's 0
  // episodes and a blank column nobody had filled in exported identically.
  const num = v => (v === 0 || (v !== '' && v != null && Number.isFinite(Number(v)))) ? String(Number(v)) : '';
  // Ratings fall back to the device cache, so the export covers every row we
  // already know a rating for - not just the ones on screen right now.
  const rows = dataFiltered.map(r => [r.name, r.type, r.genre, r.platform, num(r.episodes), num(r.screentime), r.month || '', r.year || '', r.watchDate || '', r.rating || cachedRating(r.name) || '']);
  // A cell starting with = + - @ (or a tab/CR) is a live formula when the file is
  // opened in a spreadsheet, and these values are typed by hand or arrived from an
  // import - so one is quoted with a leading apostrophe. Numbers cannot trip it
  // (a screentime is never negative), so nothing numeric is turned into text.
  const esc = s => {
    s = String(s == null ? '' : s);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const head = ['Name','Type','Genre','Platform','Episodes','Screentime (mins)','Month','Year','Watch Date','Rating'].map(esc).join(',');
  return head + '\n' + rows.map(r => r.map(esc).join(',')).join('\n');
}
function exportDataCSV() {
  const blob = new Blob([buildDataCSV()], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'watchlist-export.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (e) {} }, 0);
}
// Read shareable filter params from the URL (e.g. ?year=2026) and sync the UI.
// A value that names nothing - a typo'd shared link, a platform since renamed -
// falls back to 'all' instead of filtering the page down to an empty table
// that reads as missing data.
function applyDataFilters() {
  const qs = new URLSearchParams(location.search);
  // The URL describes the whole filter state, so apply it to the defaults rather
  // than on top of whatever this tab already had. Applying it on top meant that
  // pasting a shared `/data?year=2026` link into a tab already filtered to
  // platform=Netflix gave Netflix∩2026 while the address bar said only `year` -
  // an empty table that reads as missing data, which is the failure this
  // function's own value check exists to prevent.
  datFilters = { year: 'all', platform: 'all', type: 'all', genre: 'all', month: 'all', search: '' };
  const known = {
    year: new Set(['all', ...rawData.map(r => String(r.year))]),
    platform: new Set(['all', ...rawData.map(r => r.platform)]),
    type: new Set(['all', ...rawData.map(r => r.type)]),
    genre: new Set(['all', ...rawData.map(r => r.genre)]),
    month: new Set(['all', ...MONTHS]),
  };
  ['year', 'platform', 'type', 'genre', 'month'].forEach(k => {
    const v = qs.get(k);
    if (v) datFilters[k] = known[k].has(v) ? v : 'all';
  });
  if (qs.get('search') != null) datFilters.search = qs.get('search');
  const sels = { 'df-year':'year','df-plat':'platform','df-type':'type','df-genre':'genre','df-month':'month' };
  Object.keys(sels).forEach(id => { const el = document.getElementById(id); if (el) el.value = datFilters[sels[id]]; });
  const s = document.getElementById('df-search'); if (s) s.value = datFilters.search;
}
function syncDataURL() {
  if (currentPage() !== 'data') return;
  const p = new URLSearchParams();
  ['year','platform','type','genre','month'].forEach(k => { if (datFilters[k] && datFilters[k] !== 'all') p.set(k, datFilters[k]); });
  if (datFilters.search) p.set('search', datFilters.search);
  const qs = p.toString();
  // The Data path owns the whole filter state. Writing the path (not a
  // fragment) also drops a stale query that would otherwise come back the next
  // time the page read it (applyDataFilters runs on every render).
  try { history.replaceState(null, '', '/data' + (qs ? '?' + qs : '')); } catch (e) {}
}

// The Data page is the one view whose contents are the dataset, so it carries
// an ItemList of the rows it is showing. Only the first 50 are named (a list of
// 380 would bloat every render and say nothing a search engine cannot already
// read from the table); numberOfItems reports the full filtered count. The
// block lives inside #app, so the next navigateTo() removes it with the page.
function updateDataItemList(rows) {
  const host = document.getElementById('app');
  if (!host) return;
  const existing = document.getElementById('data-itemlist');
  if (!rows.length) {
    if (existing) existing.remove();
    return;
  }
  let node = existing;
  if (!node) {
    node = document.createElement('script');
    node.type = 'application/ld+json';
    node.id = 'data-itemlist';
    host.appendChild(node);
  }
  // There is no per-title route, so every item would carry the same table URL.
  // A repeated URL is not an identity; omit it and let the name identify the row.
  const itemListElement = rows.slice(0, 50).map((row, index) => ({
    '@type': 'ListItem',
    position: index + 1,
    name: row.type && row.type.toLowerCase() === 'movie'
      ? row.name
      : row.name + ' S' + (row.season || '1')
  }));
  node.textContent = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Content Tracker watchlist',
    description: 'The titles and seasons currently shown in the Content Tracker watchlist table.',
    numberOfItems: rows.length,
    itemListOrder: dataSort.dir === 'asc'
      ? 'https://schema.org/ItemListOrderAscending'
      : 'https://schema.org/ItemListOrderDescending',
    itemListElement
  });
}

function updateDataTable() {
  // Sort by the active column (default: newest watch date first); empty values
  // always drop to the bottom.
  const d = filterData(rawData, datFilters).slice().sort(compareData);
  dataFiltered = d;
  syncDataURL();
  updateDataItemList(d);

  const shows  = d.filter(r => r.type && (r.type.includes('Show') || r.type.includes('Series'))).length;
  const movies = d.filter(r => r.type && r.type.toLowerCase() === 'movie').length;

  const el = id => document.getElementById(id);
  if (el('dh-shows'))  el('dh-shows').textContent  = shows;
  if (el('dh-movies')) el('dh-movies').textContent = movies;
  if (el('dh-total'))  el('dh-total').textContent  = d.length;

  const totalPages = Math.max(1, Math.ceil(d.length / dataPerPage));
  if (dataPageNum > totalPages) dataPageNum = 1;
  const start = (dataPageNum - 1) * dataPerPage;
  const end   = start + dataPerPage;
  const page  = d.slice(start, end);

  const countEl = el('dat-count');
  if (countEl) countEl.innerHTML = '<strong>' + d.length + '</strong> title' + (d.length !== 1 ? 's' : '') + ' found';
  const live = el('dat-live');
  if (live) live.textContent = d.length + ' title' + (d.length === 1 ? '' : 's') + ' found';

  if (!d.length) {
    el('dat-table').innerHTML = '<div class="empty-state"><span>' + ic('search') + '</span>' +
      (rawData.length === 0 ? 'No titles in the watchlist yet' : 'No titles match your filters') + '</div>';
    el('dat-pag').innerHTML = '';
    return;
  }

  const fmtDate = function(s) {
    if (!s) return '-';
    var clean = String(s).trim();
    if (/^\d{1,2}\s+[A-Za-z]{3}\s+\d{4}$/.test(clean)) return clean;
    var dt = Shared.parseDate(clean);
    return dt ? dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : clean;
  };

  // Build each row with pure string concatenation - no template literals
  var rowsHTML = '';
  for (var i = 0; i < page.length; i++) {
    var r = page[i];
    var pillClass  = (r.type && r.type.toLowerCase() === 'movie') ? 'type-pill movie' : 'type-pill show';
    var typeLabel  = escapeHTML(r.type || '-');
    var genre      = escapeHTML(r.genre || '-');
    var platName   = r.platform ? providerMark(r.platform) + escapeHTML(r.platform) : '-';
    var name       = r.name || '-';
    var isMovie      = r.type && r.type.toLowerCase() === 'movie';
    var seasonStr    = isMovie ? '' : ' S' + (r.season || '1');
    var epsStr       = r.episodes ? r.episodes + ' eps' : '-';
    name = escapeHTML(name);
    var    posterTitle  = escapeHTML(r.name || '');
    var ratingKey   = String(r.name || '').trim().toLowerCase();
    // The whole name cell (poster + title) starts as plain text and becomes a
    // link to its EXACT IMDb page once the lookup returns an imdbID
    // (see applyImdbLink) - never a find page.
    rowsHTML += '<tr>';
    rowsHTML += '<td class="row-num">' + (start + i + 1) + '</td>';
    // The Episodes column is dropped on phones to stop the table scrolling so
    // far, so the count rides along under the title instead of disappearing.
    var epsMobile  = (r.episodes && !isMovie) ? '<span class="meta-mobile">' + escapeHTML(r.episodes + ' eps') + '</span>' : '';
    rowsHTML += '<td class="td-strong"><span class="name-link" data-tk="' + escapeHTML(ratingKey) + '">' +
      '<img class="poster" alt="" loading="lazy" width="42" height="60" src="/poster-placeholder.svg" data-poster="' + posterTitle + '" data-type="' + (isMovie ? 'movie' : 'tv') + '" data-row="' + (r.row || '') + '">' +
      '<span class="name-text"><span class="title-cell">' + name + '<span class="season-note">' + escapeHTML(seasonStr) + '</span></span>' + epsMobile + '</span>' +
      '</span></td>';
    rowsHTML += '<td><span class="' + pillClass + '">' + typeLabel + '</span></td>';
    rowsHTML += '<td>' + genre + '</td>';
    rowsHTML += '<td class="td-plat">' + platName + '</td>';
    rowsHTML += '<td class="td-mid">' + escapeHTML(epsStr) + '</td>';
    rowsHTML += '<td class="td-mid">' + escapeHTML(r.screentime ? r.screentime + ' mins' : '-') + '</td>';
    rowsHTML += '<td class="rating-cell" data-rk="' + escapeHTML(ratingKey) + '">' + (isFinite(Number(r.rating)) && Number(r.rating) > 0 ? ratingStars(r.rating) : '<span class="rt-na">-</span>') + '</td>';
    rowsHTML += '<td class="td-soft">' + escapeHTML(fmtDate(r.watchDate)) + '</td>';
    rowsHTML += '</tr>';
  }

  el('dat-table').innerHTML =
    '<table>' +
      '<thead><tr>' +
        '<th>#</th>' +
        dataHeader('name', 'Name') +
        dataHeader('type', 'Type') +
        dataHeader('genre', 'Genre') +
        dataHeader('platform', 'Platform') +
        dataHeader('episodes', 'Episodes') +
        dataHeader('screentime', 'Screentime') +
        dataHeader('rating', 'Rating') +
        dataHeader('watchDate', 'Watch Date') +
      '</tr></thead>' +
      '<tbody>' + rowsHTML + '</tbody>' +
    '</table>';
  loadVisiblePosters(el('dat-table'));

  el('dat-pag').innerHTML =
    '<div class="pag-info">Showing ' + (start + 1) + '–' + Math.min(end, d.length) + ' of ' + d.length +
      (totalPages > 1 ? ' <span class="pag-page">Page ' + dataPageNum + ' of ' + totalPages + '</span>' : '') + '</div>' +
    dataPagerHTML(dataPageNum, totalPages);

  updateRatingStatus();
}

// ── WHAT THE SHELL CALLS ─────────────────────────────────────────────────
// The app and the other views reach this one through the global object: a module's
// declarations are private to it, and navigateTo calls a view by name.
Object.assign(window, {
  renderData, updateDataTable
});
