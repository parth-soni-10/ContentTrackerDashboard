/* The Per Hour view.
 *
 * Loaded by app.js with import('./views/perhour.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on the global object at the end, because
 * an ES module cannot assign a global the way a classic script can.
 */
// ── PER HOUR ──────────────────────────────────────────────────────────────
// Two figures from numbers the store holds, now that the fetched rating is
// saved with the row:
//   episodes per hour = Episode Count ÷ (Screentime ÷ 60), content density;
//   value score       = Rating × Episode Count;
//   value per hour    = value score ÷ (Screentime ÷ 60).
// A rating of 0 or no rating has no value figure. A film has 0 episodes, so it
// counts as one unit and scores its rating; the same rule covers any row with
// no episodes. A row with no runtime can still show its score, just not a rate.
// The page shows an em dash and sorts an absent per-hour figure last.
let perHourScan = { running: false, done: 0, total: 0 };

function perHourRowHTML(row, position) {
  const episodeRate = PerHour.episodesPerHour(row.episodes, row.screentime);
  const valueRate = PerHour.valuePerHour(row.rating, row.episodes, row.screentime);
  const valueScore = PerHour.valueScore(row.rating, row.episodes);
  const hours = PerHour.hours(row.screentime);
  const rating = PerHour.ratingOf(row.rating);
  const isMovie = String(row.type || '').toLowerCase() === 'movie';
  const season = isMovie ? '' : ' S' + (row.season || '1');
  const episodeText = row.episodes > 0 ? row.episodes + (row.episodes === 1 ? ' episode' : ' episodes') : '';
  const ratingText = rating === null ? 'rating unknown' : 'rating ' + PerHour.formatRating(rating);
  const meta = [row.type || 'Title', episodeText, ratingText].filter(Boolean).join(' · ');
  const metaHours = hours === null ? '' : '<span class="ph-meta-hours"> · ' + PerHour.formatHours(hours) + '</span>';
  const episodeReason = hours === null ? 'no runtime' : 'no episode count';
  const episodeFigure = episodeRate === null
    ? '<span class="ph-none">—</span>' + (rating === null ? '<span class="ph-unit">' + episodeReason + '</span>' : '')
    : '<strong class="ph-figure">' + PerHour.format(episodeRate) + '</strong><span class="ph-unit">episodes / hour</span>';
  const valueReason = rating === null ? 'no rating'
    : hours === null ? 'no runtime'
      : valueScore === null ? 'no episode count' : '';
  const scoreLine = valueScore === null ? '' : '<span class="ph-score">score ' + PerHour.formatScore(valueScore) + '</span>';
  const valueFigure = valueRate === null
    ? '<span class="ph-none">—</span><span class="ph-unit">' + valueReason + '</span>' + scoreLine
    : '<strong class="ph-figure">' + PerHour.format(valueRate) + '</strong>' +
      '<span class="ph-unit">value / hour</span>' + scoreLine;
  return '<li class="ph-row' + (episodeRate === null && valueRate === null && valueScore === null ? ' is-none' : '') + '">' +
    '<span class="ph-rank" aria-hidden="true">' + position + '</span>' +
    '<div class="ph-title"><div class="ph-name">' + escapeHTML(row.name) + escapeHTML(season) + '</div>' +
      '<div class="ph-meta">' + escapeHTML(meta) + metaHours + '</div></div>' +
    '<span class="ph-hours">' + PerHour.formatHours(hours) + '</span>' +
    '<div class="ph-cell ph-eps">' + episodeFigure + '</div>' +
    '<div class="ph-cell ph-value">' + valueFigure + '</div></li>';
}

function updatePerHourSummary() {
  const summary = PerHour.summarize(rawData);
  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  set('ph-with-value', String(summary.withValue));
  set('ph-without-value', String(summary.withoutValue));
  set('ph-median-value', summary.medianValue === null ? '—' : PerHour.format(summary.medianValue));
  set('ph-median-episodes', summary.median === null ? '—' : PerHour.format(summary.median));
  const count = document.getElementById('ph-count');
  if (count) {
    count.innerHTML = '<strong>' + summary.total + '</strong> titles · <strong>' + summary.withValue +
      '</strong> with a value · <strong>' + summary.withoutValue + '</strong> without · ' +
      Shared.number(Math.round(summary.hours)) + ' hrs logged';
  }
  const btn = document.getElementById('ph-load');
  if (btn) {
    if (perHourScan.running) {
      btn.disabled = true;
      btn.textContent = 'Loading ratings ' + perHourScan.done + '/' + perHourScan.total;
    } else {
      const need = missingRatingRows(rawData).length;
      btn.disabled = need === 0;
      btn.textContent = need ? 'Load missing ratings' : 'No missing ratings';
    }
  }
}

function renderPerHourList() {
  const list = document.getElementById('ph-list');
  if (!list) return;
  const parts = String(perHourSort || 'value-desc').split('-');
  const metric = parts[0] === 'episodes' ? 'episodes' : 'value';
  const direction = parts[1] === 'asc' ? 'asc' : 'desc';
  const rows = PerHour.rank(rawData, direction, metric);
  list.innerHTML = rows.map((row, index) => perHourRowHTML(row, index + 1)).join('');
  updatePerHourSummary();
}

async function loadPerHourRatings(button) {
  if (perHourScan.running) return;
  const pending = missingRatingRows(rawData);
  if (!pending.length) { updatePerHourSummary(); return; }
  perHourScan = { running: true, done: 0, total: pending.length };
  if (button) { button.disabled = true; button.textContent = 'Loading ratings 0/' + pending.length; }
  await scanRatings(pending, (done, total) => {
    perHourScan.done = done;
    if (button && (done % 4 === 0 || done === total)) {
      button.textContent = 'Loading ratings ' + done + '/' + total;
    }
  });
  perHourScan.running = false;
  renderPerHourList();
}

function renderPerHour() {
  const summary = PerHour.summarize(rawData);
  document.getElementById('app').innerHTML = `
    <div class="page-header">
      <div class="ph-left"><h1>Per Hour</h1><p>Rating × episodes, per hour of watch</p></div>
    </div>
    <div class="ph-main">
      <div class="note-card ph-note">
        <div class="note-icon" aria-hidden="true">${ic('bulb')}</div>
        <div class="note-body">
          <strong>Rating × episodes, per hour of watch. Only rows with a rating are counted.</strong>
          The value score is the public 0-10 rating multiplied by the episode count; a film has no episodes, so it counts as one. Value per hour divides that score by the runtime in hours. A long season of good episodes scores higher than one short good clip.
          The rating is now stored with the watchlist, not only in this browser. A rating of 0 means the site could not find one, not a score of zero.
          <div class="ph-formula">Value score = Rating × Episode Count (a film counts as 1) · Value per hour = Value score ÷ (Screentime ÷ 60)</div>
          <div class="ph-note-gap" aria-hidden="true"></div>
          <span class="ph-em">A film has no episodes, so it counts as one:</span> a 2-hour film rated 8.4 has a value score of 8.4, or 4.20 an hour. A row with no rating or no runtime has no value per hour, and shows "—"; a row with no runtime can still show its score. Episodes per hour stays beside the value figure: it measures content density, not value.
        </div>
      </div>
      <div class="kpi-row ph-kpis">
        <div class="kpi-card a1"><div class="kpi-label">With a value</div><div class="kpi-val" id="ph-with-value">—</div><div class="kpi-sub">of ${summary.total} titles</div></div>
        <div class="kpi-card a2"><div class="kpi-label">Median value</div><div class="kpi-val"><span id="ph-median-value">—</span><small> / hr</small></div><div class="kpi-sub">half are higher, half lower</div></div>
        <div class="kpi-card a3"><div class="kpi-label">Median episodes</div><div class="kpi-val"><span id="ph-median-episodes">—</span><small> eps/hr</small></div><div class="kpi-sub">the content-density figure</div></div>
        <div class="kpi-card a4"><div class="kpi-label">No value figure</div><div class="kpi-val" id="ph-without-value">—</div><div class="kpi-sub">no rating or runtime</div></div>
      </div>
      <div class="ph-toolbar">
        <div class="ph-count" id="ph-count" aria-live="polite"></div>
        <label class="ph-sort-label" for="ph-sort">Sort</label>
        <select class="ph-select" id="ph-sort" aria-label="Sort titles by value per hour or episodes per hour">
          <option value="value-desc">Value per hour: high to low</option>
          <option value="value-asc">Value per hour: low to high</option>
          <option value="episodes-desc">Episodes per hour: high to low</option>
          <option value="episodes-asc">Episodes per hour: low to high</option>
        </select>
        <button class="tool-btn ph-load" id="ph-load" type="button">Load missing ratings</button>
      </div>
      <div class="ph-head" aria-hidden="true"><span>#</span><span>Title</span><span>Hours</span><span>Episodes / hour</span><span>Value / hour</span></div>
      <ol class="ph-list" id="ph-list"></ol>
    </div>`;
  const select = document.getElementById('ph-sort');
  if (select) {
    select.value = perHourSort;
    select.addEventListener('change', () => {
      perHourSort = select.value || 'value-desc';
      renderPerHourList();
    });
  }
  const load = document.getElementById('ph-load');
  if (load) load.addEventListener('click', () => loadPerHourRatings(load));
  renderPerHourList();
}

// ── WHAT THE SHELL CALLS ─────────────────────────────────────────────────
// The app and the other views reach this one through the global object: a module's
// declarations are private to it, and navigateTo calls a view by name.
Object.assign(window, {
  renderPerHour
});
