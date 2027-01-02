/* The Readme view.
 *
 * Loaded by app.js with import('./views/readme.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on window at the end: a module's
 * top-level declarations are private, and the shell asks a loaded view by name.
 */
// ── README ────────────────────────────────────────────────────────────────
function renderReadme() {
  const cy       = maxYear();
  const total    = rawData.length;
  const shows    = rawData.filter(r => r.type.includes('Show') || r.type.includes('Series')).length;
  const movies   = rawData.filter(r => r.type.toLowerCase() === 'movie').length;
  const allST    = rawData.reduce((s, r) => s + r.screentime, 0);
  const cyrData  = rawData.filter(r => r.year === cy);
  const cyrST    = cyrData.reduce((s, r) => s + r.screentime, 0);
  const prevData = rawData.filter(r => r.year === cy - 1);
  const prevST   = prevData.reduce((s, r) => s + r.screentime, 0);
  const topPlat  = countBy(rawData, 'platform')[0];
  const topGenre = countBy(rawData, 'genre')[0];
  const bestMo   = Object.entries(countByMonth(rawData)).sort((a, b) => b[1] - a[1])[0];
  const distinctMonths = new Set(rawData.filter(r => r.month).map(r => r.year + '-' + r.month)).size;
  const avgMo    = distinctMonths ? (total / distinctMonths).toFixed(1) : '-';

  // ── Insights + watch goal ────────────────────────────────────────────────
  const longestStreak = rows => {
    const dayList = [...new Set(rows.map(r => r.watchDate ? Shared.dateStamp(r.watchDate) : 0).filter(t => t > 0))].sort((a, b) => a - b);
    let best = 0, curStreak = 0, prevDay = 0;
    dayList.forEach(t => { curStreak = (!prevDay || t - prevDay <= 90000000) ? curStreak + 1 : 1; prevDay = t; if (curStreak > best) best = curStreak; });
    return best;
  };
  const streak = longestStreak(rawData);
  const cyStreak = longestStreak(cyrData);
  // Shared yearly goal: stored server-side so every device sees the same
  // target and lock state (set once per year, unlocks on 1 January).
  let goalHrs = Number(goalState.hrs) || 0;
  const goalLocked = goalHrs > 0 && String(goalState.year || '') === String(cy);
  if (!(goalHrs > 0)) goalHrs = Math.round(prevST / 60) || 1;
  // Offered, not published: the store has no goal for this year, and this
  // device remembers one. Prefilling the Set input is honest; writing it on a
  // page load was not.
  const goalHint = !goalState.hrs && localGoalHint && String(localGoalHint.year || cy) === String(cy) ? localGoalHint.hrs : 0;
  const goalPct = Math.min(100, (cyrST / (goalHrs * 60)) * 100).toFixed(0);

  // ── Roadmap insights ────────────────────────────────────────────────────
  const monthIdx = { January:0, February:1, March:2, April:3, May:4, June:5, July:6, August:7, September:8, October:9, November:10, December:11 };
  const movieST = movies ? rawData.filter(r => r.type.toLowerCase() === 'movie').reduce((s, r) => s + r.screentime, 0) : 0;
  const showST = allST - movieST;
  const stShowsPct = allST ? Math.round(showST / allST * 100) : 0;
  const cyMovieST = cyrData.filter(r => r.type.toLowerCase() === 'movie').reduce((s, r) => s + r.screentime, 0);
  const cyShowsPct = cyrST ? Math.round((cyrST - cyMovieST) / cyrST * 100) : 0;
  const cyMoviesPct = cyrST ? 100 - cyShowsPct : 0;

  const platAgg = {};
  countBy(rawData, 'platform').forEach(([p, n]) => { if (p && n >= 3) platAgg[p] = Math.round(rawData.filter(r => r.platform === p).reduce((s, r) => s + r.screentime, 0) / n); });
  const bingePlat = Object.entries(platAgg).sort((a, b) => b[1] - a[1])[0] || ['-', 0];

  const cyMonths = [...new Set(cyrData.map(r => r.month).filter(Boolean))].sort((a, b) => monthIdx[a] - monthIdx[b]);
  const latestMo = cyMonths[cyMonths.length - 1] || '';
  // Which month is "now" (used by the like-for-like comparisons below).
  const latestMoIdx = latestMo ? monthIdx[latestMo] : -1;
  const calNow = new Date();
  let yoyMonth = null;
  if (latestMo) {
    const cur = cyrData.filter(r => r.month === latestMo);
    let pr = prevData.filter(r => r.month === latestMo);
    // A month that is still running can't be compared with a finished one: cap
    // last year's side at the same day of the month (e.g. 1–5 Oct vs 1–5 Oct).
    const monthRunning = cy === calNow.getFullYear() && latestMoIdx === calNow.getMonth();
    if (monthRunning) {
      const cutoff = calNow.getDate();
      pr = pr.filter(r => { const dt = Shared.parseDate(r.watchDate); return !!dt && dt.getDate() <= cutoff; });
    }
    yoyMonth = { name: latestMo, monthRunning: monthRunning, curTitles: cur.length, prevTitles: pr.length, curST: cur.reduce((s, r) => s + r.screentime, 0), prevST: pr.reduce((s, r) => s + r.screentime, 0) };
  }

  // Group seasons/sequels by title, but remember the first spelling seen so the
  // insight can show "The Blacklist" instead of the lowercased grouping key.
  const deep = {};
  rawData.forEach(r => {
    const label = String(r.name || '').trim();
    const key   = label.toLowerCase();
    if (!key) return;
    if (!deep[key]) deep[key] = { hrs: 0, label: label };
    deep[key].hrs += r.screentime || 0;
  });
  const deepTop = Object.entries(deep).sort((a, b) => b[1].hrs - a[1].hrs)[0] || ['', { hrs: 0, label: '' }];
  const deepFranchise = [deepTop[1].label, deepTop[1].hrs];
  const deepCount = rawData.filter(r => String(r.name || '').trim().toLowerCase() === deepTop[0]).length;

  // Months elapsed drives the pace/projection line. If the latest entry is
  // dated in the future of the current year, don't let it count the year as
  // complete - cap at the real current month in that case.
  const elapsed = (cy === calNow.getFullYear() && latestMoIdx > calNow.getMonth())
    ? calNow.getMonth() + 1
    : (latestMoIdx >= 0 ? latestMoIdx + 1 : 0);
  const projectedHrs = elapsed ? Math.round((cyrST / 60) / elapsed * 12) : Math.round(cyrST / 60);
  const paceDiff = Math.round((cyrST / 60) - (goalHrs / 12) * elapsed);
  const paceNote = goalError
    ? goalError
    : (paceDiff >= 0 ? 'On track by ' + Math.abs(paceDiff) + ' hrs. ' : Math.abs(paceDiff) + ' hrs behind pace. ') +
      'Projected ' + projectedHrs + ' hrs this year; last year ' + Shared.hours(prevST) + '.';
  // ── Year over year, like for like ───────────────────────────────────────
  // Comparing year-to-date against a whole previous year (9 months vs 12) made
  // the change look several points worse than it is, so both sides use the same
  // months, and a month that is still running is left out of both. The goal and
  // pace lines above still use the full-year figure and say so.
  const partialMo = (cy === calNow.getFullYear() && latestMoIdx === calNow.getMonth()) ? latestMo : '';
  const yoyMonths = cyMonths.filter(m => m !== partialMo);
  const yoySet    = new Set(yoyMonths);
  const yoyCurST  = cyrData.filter(r => yoySet.has(r.month)).reduce((s, r) => s + r.screentime, 0);
  const yoyPrevST = prevData.filter(r => yoySet.has(r.month)).reduce((s, r) => s + r.screentime, 0);
  const diff      = yoyCurST - yoyPrevST;
  const diffPct   = yoyPrevST ? ((diff / yoyPrevST) * 100).toFixed(1) : null;
  const yoyRange  = yoyMonths.length
    ? (yoyMonths.length === 1 ? yoyMonths[0] : yoyMonths[0].slice(0, 3) + '–' + yoyMonths[yoyMonths.length - 1].slice(0, 3))
    : '';
  const yoyTip    = 'Same months compared with ' + (cy - 1) + ' (' + yoyRange + '), not year-to-date against a full year';

  const cyTopGenre = countBy(cyrData, 'genre')[0] || ['-', 0];
  const cyTopPlat = countBy(cyrData, 'platform')[0] || ['-', 0];
  const cyBestMo = Object.entries(countByMonth(cyrData)).sort((a, b) => b[1] - a[1])[0] || ['-', 0];

  // Pre-compute dynamic classes - avoids single quotes inside template literals
  const diffBadgeClass = diff >= 0 ? 'badge badge-green' : 'badge badge-red';
  const diffSign       = diff >= 0 ? '+' : '';
  const diffBadge      = diffPct === null ? '-' : diffSign + diffPct + '%';
  const yoyBarWidth    = yoyPrevST ? Math.min((yoyCurST / yoyPrevST) * 100, 100) : 50;

  // Recent watches - the newest seven with a valid watch date, sorted newest
  // first. The first becomes the hero card; the other six fill the shelf, so
  // the newest title is not shown twice in the same view.
  const fmtShortDate = s => {
    if (!s) return '';
    var clean = String(s).trim();
    var pre = clean.match(/^(\d{1,2}\s+[A-Za-z]{3})\s+\d{4}$/);
    if (pre) return pre[1];
    var dt = Shared.parseDate(clean);
    return dt ? dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '';
  };
  // "Recently watched" means actually watched - future-dated entries are
  // planned, so they don't appear here (they still show in Data/Timeline).
  const recent = rawData
    .filter(r => r.watchDate && Shared.dateStamp(r.watchDate) <= Date.now())
    .sort((a, b) => Shared.dateStamp(b.watchDate) - Shared.dateStamp(a.watchDate))
    .slice(0, 7);
  const isMovieRow = r => String((r && r.type) || '').toLowerCase() === 'movie';
  const seasonOf = r => isMovieRow(r) ? '' : ' S' + (r.season || '1');
  // Honest hero stamp: the newest date actually watched (future-dated rows are
  // planned, so they don't count), not whatever today happens to be.
  const lastWatchedTs = rawData.reduce((max, r) => {
    const t = r.watchDate ? Shared.dateStamp(r.watchDate) : 0;
    return (t > 0 && t <= Date.now() && t > max) ? t : max;
  }, 0);
  const lastWatched = lastWatchedTs
    ? new Date(lastWatchedTs).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    : '-';
  const recentHTML = recent.slice(1).map(r => {
    const movie      = isMovieRow(r);
    const typeClass  = movie ? 'rw-pill movie' : 'rw-pill show';
    const typeLabel  = movie ? 'Movie' : 'Show';
    const genre      = r.genre ? '<span class="rw-genre">' + escapeHTML(r.genre) + '</span>' : '';
    const seasonStr  = seasonOf(r);
    const epsBadge   = r.episodes ? '<span class="rw-genre">' + escapeHTML(r.episodes + ' eps') + '</span>' : '';
    const posterTitle = escapeHTML(r.name || '');
    const ratingKey   = String(r.name || '').trim().toLowerCase();
    return '<div class="rw-card">' +
      // Poster + text sit in one span that becomes a link to the exact IMDb
      // page once the media lookup resolves (see applyImdbLink).
      '<span class="rw-link" data-tk="' + escapeHTML(ratingKey) + '">' +
        '<img class="rw-poster" alt="" loading="lazy" width="48" height="72" src="/poster-placeholder.svg" data-poster="' + posterTitle + '" data-type="' + (movie ? 'movie' : 'tv') + '" data-row="' + (r.row || '') + '">' +
        '<div class="rw-info">' +
          '<div class="rw-name">' + escapeHTML(r.name) + escapeHTML(seasonStr) + '</div>' +
          '<div class="rw-meta">' +
            '<span class="' + typeClass + '">' + typeLabel + '</span>' +
            genre +
            epsBadge +
            '<span class="rw-date">' + escapeHTML(fmtShortDate(r.watchDate)) + '</span>' +
          '</div>' +
        '</div>' +
      '</span>' +
    '</div>';
  }).join('');

  // The newest watch gets a small poster card in the hero. It gives the page a
  // face instead of a lone date floating at the end of the title row; the shelf
  // below starts one row earlier, so the same title is never shown twice.
  const latest = recent[0] || null;
  const latestIsMovie = latest ? isMovieRow(latest) : false;
  const latestType = latest ? (latestIsMovie ? 'Movie' : 'Show') : '';
  const latestSeason = latest ? seasonOf(latest) : '';
  const latestPoster = latest
    ? '<img class="ru-poster" alt="" loading="lazy" width="56" height="84" src="/poster-placeholder.svg" data-poster="' + escapeHTML(latest.name || '') + '" data-type="' + (latestIsMovie ? 'movie' : 'tv') + '" data-row="' + (latest.row || '') + '">'
    : '';
  // The same poster, blurred and scrimmed behind the hero, lets the newest
  // watch pull its colour into the header. Decorative: aria-hidden and an empty
  // alt, and a failed poster collapses to nothing instead of a placeholder box.
  const heroPhoto = latest
    ? '<div class="readme-hero-photo" aria-hidden="true"><img class="hero-photo" alt="" loading="lazy" width="56" height="84" src="/poster-placeholder.svg" data-poster="' + escapeHTML(latest.name || '') + '" data-type="' + (latestIsMovie ? 'movie' : 'tv') + '" data-row="' + (latest.row || '') + '"></div>'
    : '';
  const heroLatest = latest
    ? `<div class="readme-latest" title="Newest watch logged in the watchlist">
        ${latestPoster}
        <div class="ru-copy">
          <span class="ru-title">${escapeHTML(latest.name)}${escapeHTML(latestSeason)}</span>
          <span class="ru-meta">Last watched ${lastWatched}, ${latestType}${latest.genre ? ', ' + escapeHTML(latest.genre) : ''}</span>
        </div>
      </div>`
    : `<div class="readme-updated" title="Newest watch date logged in the watchlist"><strong>${lastWatched}</strong>Last watched</div>`;

  document.getElementById('app').innerHTML = `
    <div class="readme-hero${latest ? ' has-photo' : ''}">
      ${heroPhoto}
      <div class="readme-top">
        <div>
          <h1>Parth's watchlist</h1>
          <p class="readme-desc">Screentime, genres, platforms and years, from the list.</p>
        </div>
        ${heroLatest}
      </div>
      <div class="readme-stats">
        <div class="readme-stat">
          <div class="rs-label">Total titles</div>
          <div class="rs-val">${total}</div>
          <div class="rs-sub"><span class="rs-count">${shows} shows</span>, <span class="rs-count rs-count-alt">${movies} movies</span></div>
        </div>
        <div class="readme-stat">
          <div class="rs-label">All-time screentime</div>
          <div class="rs-val">${Shared.number(Math.round(allST / 60))}<small> hrs</small></div>
          <div class="rs-sub">About <span class="rs-count rs-count-alt">${Shared.number(Math.round(allST / 60 / 24))} days</span> of screen time</div>
        </div>
        <div class="readme-stat">
          <div class="rs-label">This year (${cy})</div>
          <div class="rs-val">${Math.round(cyrST / 60)}<small> hrs</small></div>
          <div class="rs-sub"><span class="rs-accent">${cyrData.length} titles</span> watched in <span class="rs-year">${cy}</span></div>
        </div>
        <div class="readme-stat">
          <div class="rs-label">Top platform</div>
          <div class="rs-val">${topPlat ? escapeHTML(topPlat[0]) : '-'}</div>
          <div class="rs-sub">${topPlat ? '<span class="rs-count">' + topPlat[1] + ' titles</span> all time' : ''}</div>
        </div>
      </div>
    </div>
    <div class="readme-main">
      <div>
        <div class="cards-grid slim">
          <a class="info-card slim" href="/current" data-page="current" title="This year's stats - shows vs movies, platform breakdown, genre split and monthly viewing trend."><div class="ic-icon">${ic('calendar')}</div><div class="ic-body"><h2>Current year</h2></div></a>
          <a class="info-card slim" href="/alltime" data-page="alltime" title="Complete viewing history across all years. Filter by year, platform or genre to spot long-term patterns."><div class="ic-icon">${ic('trend')}</div><div class="ic-body"><h2>All time</h2></div></a>
          <a class="info-card slim" href="/data" data-page="data" title="Full list of every title logged. Search by name, filter by type, genre, platform or month."><div class="ic-icon">${ic('table')}</div><div class="ic-body"><h2>Data</h2></div></a>
          <a class="info-card slim" href="/suggestions" data-page="suggestions" title="Can't decide what to watch? Spin for a random pick from your own list, filtered by genre or type."><div class="ic-icon">${ic('dice')}</div><div class="ic-body"><h2>Random pick</h2></div></a>
        </div>
        <div class="rw-section">
          <div class="rw-head"><h2>Recently watched</h2><a href="/data" data-page="data">View all</a></div>
          <div class="rw-strip" id="rw-strip">${recentHTML}</div>
        </div>
        <div class="recap-card">
          <div class="recap-head"><h2 class="recap-title">Your year in ${cy}</h2></div>
          <div class="recap-grid">
            <div class="recap-cell"><div class="recap-val">${cyrData.length}</div><div class="recap-lbl">titles</div></div>
            <div class="recap-cell"><div class="recap-val">${Shared.number(Math.round(cyrST / 60))}</div><div class="recap-lbl">hours</div></div>
            <div class="recap-cell"><div class="recap-val recap-name">${escapeHTML(String(cyTopGenre[0]))}</div><div class="recap-lbl">top genre</div></div>
            <div class="recap-cell"><div class="recap-val recap-name">${escapeHTML(String(cyTopPlat[0]))}</div><div class="recap-lbl">top platform</div></div>
            <div class="recap-cell"><div class="recap-val">${escapeHTML(String(cyBestMo[0]))}</div><div class="recap-lbl">best month</div></div>
            <div class="recap-cell"><div class="recap-val">${cyStreak}</div><div class="recap-lbl">day streak</div></div>
          </div>
          <div class="recap-bar"><div class="recap-fill" data-w="${cyShowsPct}"></div></div>
          <div class="recap-foot"><span class="recap-movies">${cyMoviesPct}% movies</span><span class="recap-shows">${cyShowsPct}% shows</span><span class="recap-foot-note">by time</span></div>
        </div>
        <div class="yoy-card">
          <div class="yoy-title">Year on year</div>
          <div class="yoy-row">
            <div><div class="yoy-label">${yoyRange || 'This year'} so far</div><div class="yoy-val">${Shared.hours(yoyCurST)}</div></div>
            <span class="${diffBadgeClass}" title="${yoyTip}">${diffBadge}</span>
          </div>
          <div class="yoy-bar-track"><div class="yoy-bar-fill" data-w="${yoyBarWidth}"></div></div>
          <div class="yoy-note">vs ${Shared.hours(yoyPrevST)} in the same months of ${cy - 1}</div>
          <div class="yoy-note">full ${cy - 1}: ${Shared.hours(prevST)}</div>
        </div>
      </div>
      <div class="readme-sidebar">
        <div class="fact-card">
          <div class="fact-title">Quick facts</div>
          <div class="fact-row"><div class="fact-l">Top genre</div><div class="fact-r">${topGenre ? escapeHTML(topGenre[0]) : '-'}</div></div>
          <div class="fact-row"><div class="fact-l">Best month</div><div class="fact-r">${bestMo ? bestMo[0] : '-'}</div></div>
          <div class="fact-row"><div class="fact-l">Avg / month</div><div class="fact-r">${avgMo} titles</div></div>
          <div class="fact-row"><div class="fact-l">Shows (of titles)</div><div class="fact-r">${total ? (shows / total * 100).toFixed(1) : 0}%</div></div>
          <div class="fact-row"><div class="fact-l">Movies (of titles)</div><div class="fact-r">${total ? (movies / total * 100).toFixed(1) : 0}%</div></div>
        </div>
        <div class="fact-card">
          <div class="fact-title">Insights</div>
          <div class="ins-row"><div class="ins-l">Longest binge streak</div><div class="ins-r">${streak} day${streak === 1 ? '' : 's'}</div></div>
          <div class="ins-row"><div class="ins-l">Screen-time split</div><div class="ins-r">${stShowsPct}%<span class="ins-sub"> shows / ${100 - stShowsPct}% movies</span></div></div>
          <div class="ins-row"><div class="ins-l">Most time per title</div><div class="ins-r">${escapeHTML(String(bingePlat[0]))}<span class="ins-sub"> ${Shared.hours(bingePlat[1])}/title</span></div></div>
          ${yoyMonth ? `<div class="ins-row"><div class="ins-l">${escapeHTML(yoyMonth.name)}${yoyMonth.monthRunning ? ' so far' : ''}</div><div class="ins-r">${yoyMonth.curTitles}<span class="ins-sub"> vs ${yoyMonth.prevTitles} ${yoyMonth.monthRunning ? 'by this day in ' + (cy - 1) : 'in ' + (cy - 1)}</span></div></div>` : ''}
          <div class="ins-row"><div class="ins-l">Deepest franchise</div><div class="ins-r">${escapeHTML(String(deepFranchise[0]) || '-')}<span class="ins-sub"> ${Shared.hours(deepFranchise[1])}, ${deepCount} rows</span></div></div>
        </div>
        <div class="fact-card">
          <div class="goal-top"><div class="fact-title fact-title-flush">Watch goal · ${cy}</div><div class="goal-count"><strong>${String(Shared.hours(cyrST)).replace(/ hrs$/, '')}</strong> of ${goalHrs} hrs</div></div>
          <div class="goal-track meter" id="goal-meter" data-meter data-meter-label="Watch goal progress" data-meter-value="${Math.round(cyrST / 60)}" data-meter-max="${goalHrs}" data-meter-text="${String(Shared.hours(cyrST)).replace(/ hrs$/, '')} of ${goalHrs} hrs watched in ${cy}"><div class="goal-fill meter-fill" data-w="${goalPct}"></div></div>
          ${goalLocked ? '' : `<div class="goal-edit">
            <input id="goal-input" class="sf-input" type="number" aria-label="Target hours" inputmode="numeric" min="0" max="9999" placeholder="Target hrs" value="${goalHint || goalHrs}">
            <button class="try-btn btn-compact" id="goal-set" type="button">Set</button>
          </div>`}
          <div class="goal-note">${paceNote}</div>
          ${goalHint ? `<div class="goal-note">No goal is set for ${cy} yet. This device remembers ${goalHint} hrs - press Set to publish it, or type another target.</div>` : ''}
          ${goalLocked ? `<div class="goal-note goal-lock-note">Locked for ${cy} - unlocks to set a new target on 1 Jan.</div>` : ''}
        </div>
      </div>
    </div>`;

  const goalSet = document.getElementById('goal-set');
  if (goalSet) {
    goalSet.addEventListener('click', async () => {
      const input = document.getElementById('goal-input');
      const raw = input ? input.value.trim() : '';
      // The kit keeps every character typed, so a word can sit here where a
      // native number field refused it: say so instead of saving 0 hours.
      if (raw && !/^-?\d+(\.\d+)?$/.test(raw)) {
        goalError = 'Enter a number of hours.';
        renderReadme();
        return;
      }
      const v = Math.max(0, parseFloat(raw) || 0);
      if (input) input.disabled = true;
      goalSet.disabled = true;
      goalSet.textContent = 'Saving…';
      goalError = '';
      const saved = await setSharedGoal(v, String(cy));
      if (saved) {
        goalState = saved;
        localGoalHint = null;
      } else {
        // Server save unavailable (backend not redeployed yet / offline): keep
        // the card working on this device and say so instead of pretending.
        try {
          localStorage.setItem('ct-goal', v ? String(v) : '0');
          localStorage.setItem('ct-goal-year', String(cy));
        } catch (e) {}
        goalState = { hrs: v, year: v ? String(cy) : '' };
        // setSharedGoal has already named a refused session - that reason is
        // more useful than "syncing is unavailable", and it is actionable.
        if (!goalError) goalError = 'Saved on this device only - syncing is unavailable right now.';
      }
      renderReadme();
    });
  }

  // The goal is one number with a small set of useful steps; the stepper keeps
  // the Set button as the commit and leaves the hidden input as the value the
  // save path reads. Typing a large target still works on the number itself.
  const goalInput = document.getElementById('goal-input');
  if (goalInput && window.Stepper) {
    Stepper.attach(goalInput, {
      min: 0,
      max: 9999,
      label: 'Target hours',
      unit: 'hr',
      size: 'sm'
    });
  }

  // Posters for the strip and the newest-watch card (same cached TMDB lookup
  // the Data table uses).
  const rwStrip = document.getElementById('rw-strip');
  if (rwStrip) loadVisiblePosters(rwStrip);
  const heroPoster = document.querySelector('.readme-hero');
  if (heroPoster) loadVisiblePosters(heroPoster);
}

// ── WHAT THE SHELL CALLS ─────────────────────────────────────────────────
// The app and the other views reach this one through the global object: a module's
// declarations are private to it, and navigateTo calls a view by name.
Object.assign(window, {
  renderReadme
});
