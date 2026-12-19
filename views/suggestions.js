/* The Random Pick view.
 *
 * Loaded by app.js with import('./views/suggestions.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on window at the end: a module's
 * top-level declarations are private, and the shell asks a loaded view by name.
 */
// ── SUGGESTIONS ───────────────────────────────────────────────────────────
const SUGG_PROMPTS = [
  'One spin, no second-guessing.',
  'Let the watchlist surprise you.',
  'Trust the dice and press play.',
  'Your next favourite is already on the list.',
  'A fresh pick is one spin away.',
];
let suggPromptIndex = 0;

function prefersReducedMotion() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Uniform pick excluding the current suggestion so re-spins try someone new.
function pickFrom(pool, excludeName) {
  const filtered = pool.filter(r => r.name !== excludeName);
  const list = filtered.length ? filtered : pool;
  return list.length ? list[Math.floor(Math.random() * list.length)] : null;
}

function renderSuggestions() {
  const hasRows = rawData.length > 0;
  const genres = [...new Set(rawData.map(r => r.genre).filter(Boolean))].sort();
  const types  = [...new Set(rawData.map(r => r.type).filter(Boolean))].sort();

  const genreOptions = genres.map(g => `<option value="${escapeHTML(g)}">${escapeHTML(g)}</option>`).join('');
  const typeOptions  = types.map(t  => `<option value="${escapeHTML(t)}">${escapeHTML(t)}</option>`).join('');
  const emptyIcon = hasRows ? ic('film') : ic('alert');
  const emptyTitle = hasRows ? 'Your next watch is hiding in the list' : 'Nothing in the watchlist yet';
  const emptyCopy = hasRows
    ? 'Pick a mood and spin the reel. Let your watchlist choose.'
    : 'Add a title in Admin, then come back and spin.';
  suggPromptIndex = 0;

  document.getElementById('app').innerHTML = `
    <div class="page-header sugg-header">
      <div class="ph-left">
        <span class="sugg-kicker">Random pick</span>
        <h1>What should I watch?</h1>
        <p>Let your watchlist choose. Pick a mood, spin the reel, or <a href="/submit" data-page="submit">suggest a missing title</a>.</p>
      </div>
    </div>
    <div class="sugg-page">
      <div class="sugg-inner">
        <div class="sugg-filters" role="group" aria-label="Filter the pick">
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
        <div class="sugg-actions">
          <button class="spin-btn" id="sugg-spin" type="button" data-act="suggSpin">
            <span class="sbi" aria-hidden="true">${ic('dice')}</span><span class="spin-label">Spin for a suggestion</span>
          </button>
          <div class="sugg-subactions">
            <button class="try-btn" id="sugg-try" type="button" data-act="suggTryAgain" disabled>
              <span class="arr" aria-hidden="true">↻</span> Try another
            </button>
            <button class="try-btn sugg-similar-btn" id="sugg-similar" type="button" data-act="suggSimilar" disabled>
              <span class="arr" aria-hidden="true">≈</span> More like this
            </button>
          </div>
        </div>
        <p class="sugg-prompt">
          <span class="sugg-prompt-label">Tonight's nudge</span>
          <span class="sugg-prompt-text" id="sugg-prompt-text">${SUGG_PROMPTS[0]}</span>
        </p>
        <div class="result-card is-empty" id="sugg-card" aria-busy="false">
          <div class="result-head">
            <div class="result-tag">Your pick</div>
            <div class="sugg-count" id="sugg-count"></div>
          </div>
          <div class="result-name empty" id="sugg-name">
            <span class="empty-icon" aria-hidden="true">${emptyIcon}</span>
            <span class="empty-title">${emptyTitle}</span>
            <span class="empty-copy">${emptyCopy}</span>
          </div>
          <div class="result-meta" id="sugg-meta"></div>
          <p class="sugg-similar-note" id="sugg-similar-note" hidden></p>
        </div>
        <section class="sugg-moods" aria-labelledby="sugg-moods-title">
          <div class="sugg-moods-head">
            <h2 id="sugg-moods-title">Need a nudge?</h2>
            <p>Pick a mood and we'll set the filters for you.</p>
          </div>
          <div class="sugg-mood-grid">
            <button class="sugg-mood" type="button" data-act="suggMood" data-genre="all" data-type="all">
              <span class="sugg-mood-icon" aria-hidden="true">${ic('dice')}</span>
              <span class="sugg-mood-text"><strong>Surprise me</strong><small>Anything goes</small></span>
            </button>
            <button class="sugg-mood" type="button" data-act="suggMood" data-genre="all" data-type="Movie">
              <span class="sugg-mood-icon" aria-hidden="true">${ic('film')}</span>
              <span class="sugg-mood-text"><strong>Movie night</strong><small>One film, no cliffhanger</small></span>
            </button>
            <button class="sugg-mood" type="button" data-act="suggMood" data-genre="all" data-type="Series">
              <span class="sugg-mood-icon" aria-hidden="true">${ic('tv')}</span>
              <span class="sugg-mood-text"><strong>Series night</strong><small>Just one more episode</small></span>
            </button>
          </div>
          <div class="sugg-moods-foot">
            <span>Every pick comes from your own watched list.</span>
            <a href="/submit" data-page="submit">Missing a title? Suggest it <span aria-hidden="true">→</span></a>
          </div>
        </section>
        <section class="sugg-steps" aria-label="How the pick works">
          <div class="sugg-step">
            <span class="sugg-step-n" aria-hidden="true">1</span>
            <div><strong>Pick a mood</strong><p>Choose a genre, a type, or tap a quick mood.</p></div>
          </div>
          <div class="sugg-step">
            <span class="sugg-step-n" aria-hidden="true">2</span>
            <div><strong>Spin the reel</strong><p>Every pick comes from your own watched list.</p></div>
          </div>
          <div class="sugg-step">
            <span class="sugg-step-n" aria-hidden="true">3</span>
            <div><strong>Not sold yet?</strong><p>Try another pick or ask for something more like it.</p></div>
          </div>
        </section>
      </div>
      <span class="sr-only" id="sugg-live" role="status" aria-live="polite"></span>
    </div>`;

  updateSuggCount();
}

function getSuggFiltered() {
  const g = document.getElementById('sg-genre')?.value || 'all';
  const t = document.getElementById('sg-type')?.value  || 'all';
  return (rawData || []).filter(r => (g === 'all' || r.genre === g) && (t === 'all' || r.type === t));
}

function updateSuggCount() {
  const pool = getSuggFiltered();
  const el = document.getElementById('sugg-count');
  const empty = pool.length === 0;
  if (el) {
    if (!rawData.length) el.innerHTML = 'Nothing in the watchlist yet';
    else if (empty) el.innerHTML = 'No titles match these filters';
    else el.innerHTML = `<strong>${pool.length}</strong> title${pool.length !== 1 ? 's' : ''} in the hat`;
    el.classList.toggle('is-empty', empty);
  }
  const spin = document.getElementById('sugg-spin');
  if (spin) spin.disabled = empty;
  const tryBtn = document.getElementById('sugg-try');
  const similar = document.getElementById('sugg-similar');
  if (tryBtn) tryBtn.disabled = empty || !suggLastPick;
  if (similar) similar.disabled = empty || !suggLastPick;
}

function announceSugg(text) {
  const live = document.getElementById('sugg-live');
  if (live) live.textContent = text || '';
}

function setSuggPrompt(text) {
  const el = document.getElementById('sugg-prompt-text');
  if (el) el.textContent = text;
}

function rotateSuggPrompt() {
  suggPromptIndex = (suggPromptIndex + 1) % SUGG_PROMPTS.length;
  setSuggPrompt(SUGG_PROMPTS[suggPromptIndex]);
}

function setSuggLoading(on) {
  const card = document.getElementById('sugg-card');
  const btn = document.getElementById('sugg-spin');
  const label = btn?.querySelector?.('.spin-label');
  if (card) {
    card.classList.toggle('is-loading', on);
    card.setAttribute('aria-busy', on ? 'true' : 'false');
  }
  if (btn) btn.classList.toggle('spinning', on);
  if (label) label.textContent = on ? 'Spinning the reel…' : 'Spin for a suggestion';
}

function suggSpin(e) {
  const btn  = document.getElementById('sugg-spin');
  const pool = getSuggFiltered();
  if (!pool.length) { showSuggResult(null); return; }
  if (btn && btn.disabled) return;
  if (btn) btn.disabled = true;
  setSuggLoading(true);
  setSuggNote('');
  announceSugg('Spinning the reel for a suggestion.');
  if (e) addRipple(btn, e);

  const finish = () => {
    const pick = pickFrom(pool, suggLastPick?.name);
    suggLastPick = pick;
    showSuggResult(pick);
    if (btn) btn.disabled = false;
  };

  if (prefersReducedMotion()) {
    finish();
    return;
  }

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
      finish();
    }
  }, 80);
}

function suggTryAgain() {
  const pool  = getSuggFiltered();
  const pick  = pickFrom(pool, suggLastPick?.name);
  suggLastPick = pick;
  showSuggResult(pick, true);
}

function setSuggSelect(id, value) {
  const sel = document.getElementById(id);
  if (!sel) return;
  const options = sel.options ? Array.from(sel.options) : [];
  const allowed = !options.length || options.some(option => option.value === value);
  sel.value = allowed ? value : 'all';
  if (typeof sel.dispatchEvent === 'function') sel.dispatchEvent(new Event('change', { bubbles: true }));
}

function suggMood(el) {
  setSuggSelect('sg-genre', el?.dataset?.genre || 'all');
  setSuggSelect('sg-type', el?.dataset?.type || 'all');
  updateSuggCount();
  suggSpin();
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
    announceSugg('No close match in this filtered list.');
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
  const card = document.getElementById('sugg-card');
  if (!ne || !me) return;
  setSuggLoading(false);
  if (card) card.classList.toggle('is-empty', !item);
  if (!item) {
    ne.className = 'result-name empty';
    ne.innerHTML = `<span class="empty-icon" aria-hidden="true">${ic('film')}</span>` +
      '<span class="empty-title">No matches for that mix</span>' +
      '<span class="empty-copy">Loosen a filter and spin again.</span>';
    me.innerHTML = '';
    setSuggPoster(null);
    setSuggNote('');
    const similar = document.getElementById('sugg-similar');
    if (similar) similar.disabled = true;
    const tryBtn = document.getElementById('sugg-try');
    if (tryBtn) tryBtn.disabled = true;
    const spin = document.getElementById('sugg-spin');
    if (spin && !getSuggFiltered().length) spin.disabled = true;
    suggLastPick = null;
    setSuggPrompt('Tough crowd. Loosen a filter and give the reel another go.');
    announceSugg('No titles match these filters. Try looser filters.');
    return;
  }
  const reduced = prefersReducedMotion();
  ne.className = animate && !reduced ? 'result-name spinning' : 'result-name';
  if (animate && !reduced) ne.addEventListener('animationend', () => ne.classList.remove('spinning'), { once: true });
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
  const tryBtn = document.getElementById('sugg-try');
  if (tryBtn) tryBtn.disabled = false;
  setSuggNote(note);
  rotateSuggPrompt();
  announceSugg('Your pick is ' + item.name + (item.genre ? ', ' + item.genre : '') + '.');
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
  if (prefersReducedMotion()) return;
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
  if (!btn || !e || typeof e.clientX !== 'number' || prefersReducedMotion()) return;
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
  renderSuggestions, updateSuggCount, suggSpin, suggTryAgain, suggSimilar, suggMood
});
