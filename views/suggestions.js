/* The Random Pick view.
 *
 * Loaded by app.js with import('./views/suggestions.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on window at the end: a module's
 * top-level declarations are private, and the shell asks a loaded view by name.
 */
// ── SUGGESTIONS ───────────────────────────────────────────────────────────
// Uniform pick excluding the current suggestion so re-spins try someone new.
function pickFrom(pool, excludeName) {
  const filtered = pool.filter(r => r.name !== excludeName);
  const list = filtered.length ? filtered : pool;
  return list.length ? list[Math.floor(Math.random() * list.length)] : null;
}

function renderSuggestions() {
  const genres = [...new Set(rawData.map(r => r.genre).filter(Boolean))].sort();
  const types  = [...new Set(rawData.map(r => r.type).filter(Boolean))].sort();

  const genreOptions = genres.map(g => `<option value="${escapeHTML(g)}">${escapeHTML(g)}</option>`).join('');
  const typeOptions  = types.map(t  => `<option value="${escapeHTML(t)}">${escapeHTML(t)}</option>`).join('');

  document.getElementById('app').innerHTML = `
    <div class="page-header"><div class="ph-left"><h1>What Should I Watch?</h1><p>Spin for a random pick from your own watchlist - the Submit tab is where you recommend a <em>new</em> title</p></div></div>
    <div class="sugg-page">
      <div class="sugg-inner">
        <div class="sugg-filters">
          <div>
            <label class="sf-label" for="sg-genre">Genre</label>
            <select id="sg-genre" class="sf-select" data-glide data-glide-size="sm" data-glide-menu-width="200" data-change="updateSuggCount">
              <option value="all">All Genres</option>${genreOptions}
            </select>
          </div>
          <div>
            <label class="sf-label" for="sg-type">Type</label>
            <select id="sg-type" class="sf-select" data-glide data-glide-size="sm" data-glide-menu-width="200" data-change="updateSuggCount">
              <option value="all">All Types</option>${typeOptions}
            </select>
          </div>
        </div>
        <div class="result-card" id="sugg-card">
          <div class="result-tag">Your Pick</div>
          <div class="result-name empty" id="sugg-name"><span>${ic('film')}</span>Hit spin to get a suggestion</div>
          <div class="result-meta" id="sugg-meta"></div>
        </div>
        <button class="spin-btn" id="sugg-spin" data-act="suggSpin">
          <span class="sbi">${ic('dice')}</span> Spin for a Suggestion
        </button>
        <button class="try-btn" id="sugg-try" data-act="suggTryAgain" disabled>
          <span class="arr">↻</span> Not feeling it - try another
        </button>
        <button class="try-btn sugg-similar-btn" id="sugg-similar" type="button" data-act="suggSimilar" disabled>
          <span class="arr">≈</span> More like this
        </button>
        <div class="sugg-similar-note" id="sugg-similar-note" hidden></div>
        <div class="sugg-count" id="sugg-count"></div>
      </div>
    </div>`;

  updateSuggCount();
}

function getSuggFiltered() {
  const g = document.getElementById('sg-genre')?.value || 'all';
  const t = document.getElementById('sg-type')?.value  || 'all';
  return rawData.filter(r => (g === 'all' || r.genre === g) && (t === 'all' || r.type === t));
}

function updateSuggCount() {
  const pool = getSuggFiltered();
  const el = document.getElementById('sugg-count');
  if (el) el.innerHTML = `<strong>${pool.length}</strong> title${pool.length !== 1 ? 's' : ''} available`;
}

function suggSpin(e) {
  const btn  = document.getElementById('sugg-spin');
  const pool = getSuggFiltered();
  if (!pool.length) { showSuggResult(null); return; }
  btn.disabled = true;
  btn.classList.add('spinning');
  addRipple(btn, e);
  let f = 0;
  const iv = setInterval(() => {
    const t  = pool[Math.floor(Math.random() * pool.length)];
    const ne = document.getElementById('sugg-name');
    if (ne) { ne.textContent = t.name; ne.className = 'result-name'; }
    const me = document.getElementById('sugg-meta');
    if (me) me.innerHTML = '';
    setSuggPoster(null);
    if (++f >= 7) {
      clearInterval(iv);
      const pick = pickFrom(pool, suggLastPick?.name);
      suggLastPick = pick;
      showSuggResult(pick);
      btn.disabled = false;
      btn.classList.remove('spinning');
      const tryBtn = document.getElementById('sugg-try');
      if (tryBtn) tryBtn.disabled = false;
    }
  }, 80);
}

function suggTryAgain() {
  const pool  = getSuggFiltered();
  const pick  = pickFrom(pool, suggLastPick?.name);
  suggLastPick = pick;
  showSuggResult(pick, true);
}

function genreLabel(key) {
  return String(key || '').split(' ').map(part => part ? part[0].toUpperCase() + part.slice(1) : part).join(' ');
}

// A title from the same filtered pool, ranked by the traits a reader can see:
// shared genre first, then kind, then service. No hidden embedding is implied.
function suggSimilar() {
  const seed = suggLastPick;
  if (!seed) return;
  const seedGenres = genreTokens(seed.genre);
  const ranked = getSuggFiltered()
    .filter(row => row.name !== seed.name)
    .map(row => {
      const shared = genreTokens(row.genre).filter(key => seedGenres.indexOf(key) !== -1);
      const sameKind = (String(seed.type).toLowerCase() === 'movie') === (String(row.type).toLowerCase() === 'movie');
      const samePlatform = Boolean(seed.platform) && seed.platform === row.platform;
      return { row: row, score: shared.length * 4 + (sameKind ? 2 : 0) + (samePlatform ? 1 : 0), shared: shared, sameKind: sameKind, samePlatform: samePlatform };
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.row.name.localeCompare(b.row.name));

  if (!ranked.length) {
    setSuggNote('No close match in this filtered list.');
    return;
  }
  const best = ranked[0].score;
  const choices = ranked.filter(entry => entry.score === best);
  const pick = choices[Math.floor(Math.random() * choices.length)];
  suggLastPick = pick.row;
  const common = [];
  if (pick.shared.length) common.push('the same genre (' + pick.shared.map(genreLabel).join(', ') + ')');
  if (pick.sameKind) common.push(seed.type.toLowerCase() === 'movie' ? 'it is also a movie' : 'it is also a series');
  if (pick.samePlatform) common.push('it is also on ' + seed.platform);
  showSuggResult(pick.row, true, 'Because it has ' + common.join(', ') + ' in common with ' + seed.name + '.');
}

function setSuggNote(text) {
  const note = document.getElementById('sugg-similar-note');
  if (!note) return;
  note.textContent = text || '';
  note.hidden = !text;
}

function showSuggResult(item, animate = true, note = '') {
  const ne = document.getElementById('sugg-name');
  const me = document.getElementById('sugg-meta');
  if (!ne || !me) return;
  if (!item) {
    ne.className = 'result-name empty';
    ne.innerHTML = 'No matches. Try different filters';
    me.innerHTML = '';
    setSuggPoster(null);
    setSuggNote('');
    const similar = document.getElementById('sugg-similar');
    if (similar) similar.disabled = true;
    const tryBtn = document.getElementById('sugg-try');
    if (tryBtn) tryBtn.disabled = true;
    suggLastPick = null;
    return;
  }
  ne.className = animate ? 'result-name spinning' : 'result-name';
  if (animate) ne.addEventListener('animationend', () => ne.classList.remove('spinning'), { once: true });
  ne.textContent = item.name;
  setSuggPoster(item);
  // the type badge carries the type as text
  // Every one of these is stored free text, so it is escaped on the way into
  // the DOM: a genre or type cell is whatever the admin form (or an imported
  // row) put there.
  me.innerHTML = `
    <span class="rm-badge plat">${escapeHTML(item.platform)}</span>
    <span class="rm-badge type">${escapeHTML(item.type)}</span>
    <span class="rm-badge genre">${escapeHTML(item.genre)}</span>
    <span class="rm-badge time">${escapeHTML(Shared.hours(item.screentime))}</span>`;
  const similar = document.getElementById('sugg-similar');
  if (similar) similar.disabled = false;
  setSuggNote(note);
  burstConfetti();
}

// Poster for the current pick, created per spin so a title the media API can't
// resolve never sticks around: the old poster is removed whether it is still
// an <img> or already the placeholder span a failed lookup swapped it for (the
// span carries no id, so removing by id alone stacked a dead placeholder over
// every later pick).
function setSuggPoster(item) {
  const card = document.getElementById('sugg-card');
  if (!card) return;
  card.querySelectorAll('.result-poster').forEach(el => el.remove());
  if (!item) return;
  const img = document.createElement('img');
  img.className = 'result-poster';
  img.id = 'sugg-poster';
  img.alt = '';
  img.width = 84;
  img.height = 126;
  if (item.type === 'Movie') img.dataset.type = 'movie';
  else img.dataset.type = 'tv';
  card.insertBefore(img, card.querySelector('.result-name'));
  loadPoster(item.name, img);
}

function burstConfetti() {
  const card = document.getElementById('sugg-card');
  if (!card) return;
  const cols = ['--green', '--gold', '--blue', '--rust', '--plum']
    .map(name => cssVar(name, '#1f6049'));
  for (let i = 0; i < 12; i++) {
    const dot  = document.createElement('div');
    dot.className = 'confetti-dot';
    const a    = (i / 12) * 360;
    const dist = 40 + Math.random() * 50;
    dot.style.cssText = `left:50%;top:50%;background:${cols[i % cols.length]};--dx:${Math.cos(a * Math.PI / 180) * dist}px;--dy:${Math.sin(a * Math.PI / 180) * dist}px;animation-delay:${i * .02}s;`;
    card.appendChild(dot);
    dot.addEventListener('animationend', () => dot.remove());
  }
}

function addRipple(btn, e) {
  const r2 = btn.getBoundingClientRect();
  const rp = document.createElement('div');
  rp.className = 'ripple';
  rp.style.left = (e.clientX - r2.left - 30) + 'px';
  rp.style.top  = (e.clientY - r2.top  - 30) + 'px';
  btn.appendChild(rp);
  rp.addEventListener('animationend', () => rp.remove());
}

// ── WHAT THE SHELL CALLS ─────────────────────────────────────────────────
// The app and the other views reach this one through the global object: a module's
// declarations are private to it, and navigateTo calls a view by name.
Object.assign(window, {
  renderSuggestions, updateSuggCount, suggSpin, suggTryAgain, suggSimilar
});
