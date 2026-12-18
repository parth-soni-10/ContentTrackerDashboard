/* The Submit view.
 *
 * Loaded by app.js with import('./views/submit.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on window at the end: a module's
 * top-level declarations are private, and the shell asks a loaded view by name.
 */
// ── SUBMIT SUGGESTIONS ───────────────────────────────────────────────────
// A read that failed is not an empty inbox. suggData alone cannot say which of
// the two it is, and the sidebar renders a joke about nobody submitting anything
// - so the shared read keeps one state (suggState) for the sidebar to branch on.

// `bust` reads past the CDN's (and the browser's) five-minute copy. A submit
// just wrote to the store, so the cached list is the one from before it.

// The sidebar's retry: same read, past the cache, then the same paint.
function suggRetry(button) {
  if (button) { button.disabled = true; button.textContent = 'Retrying…'; }
  loadSuggestions(true).then(renderSubmitSidebar);
}

function renderSubmit() {
  const genres    = [...new Set(rawData.map(r => r.genre).filter(Boolean))].sort();
  const platforms = [...new Set(rawData.map(r => r.platform).filter(Boolean))].sort();

  const genreOpts = genres.map(g => '<option value="' + escapeHTML(g) + '">' + escapeHTML(g) + '</option>').join('');
  const platOpts  = platforms.map(p => '<option value="' + escapeHTML(p) + '">' + escapeHTML(p) + '</option>').join('');

  document.getElementById('app').innerHTML = `
    <div class="page-header">
      <div class="ph-left"><h1>Submit a Suggestion</h1><p>Recommend a show or movie to add to the watchlist</p></div>
    </div>
    <div class="submit-page">
      <div class="submit-left">
        <form class="submit-form-card" id="suggestion-form" method="POST" action="/.netlify/functions/suggestions" novalidate>
            <h2 class="submit-heading">New Suggestion</h2>
          <p class="submit-sub">Fill in the details below - all submissions are saved straight to the list.</p>

          <div class="sf-field">
            <label class="sf-lbl" for="sf-title">Title <span class="sf-req">*</span></label>
            <input id="sf-title" name="Title" type="text" class="sf-input" placeholder="e.g. Severance, Dune: Part Two…" aria-describedby="sf-msg" required aria-required="true" maxlength="120">
          </div>

          <div class="sf-row">
            <div class="sf-field">
              <label class="sf-lbl" for="sf-type">Type <span class="sf-req">*</span></label>
              <select id="sf-type" name="Type" class="sf-input" required aria-required="true" data-glide data-glide-menu-width="180">
                <option value="Show">Show</option>
                <option value="Movie">Movie</option>
              </select>
            </div>
            <div class="sf-field">
              <label class="sf-lbl" for="sf-genre">Genre</label>
              <select id="sf-genre" name="Genre" class="sf-input" data-glide data-glide-menu-width="220" data-glide-placeholder="Select genre">
                <option value="">- Select -</option>
                ${genreOpts}
              </select>
            </div>
          </div>

          <div class="sf-field">
            <label class="sf-lbl" for="sf-plat">Platform</label>
            <select id="sf-plat" name="Platform" class="sf-input" data-glide data-glide-menu-width="220" data-glide-placeholder="Select platform">
              <option value="">- Select -</option>
              ${platOpts}
              <option value="Other">Other</option>
            </select>
          </div>

          <div class="sf-field">
            <label class="sf-lbl" for="sf-why">Why watch it?</label>
            <textarea id="sf-why" name="Note" class="sf-input sf-ta" placeholder="What makes this worth watching? Keep it short…" maxlength="200" data-chars="sf-chars"></textarea>
            <div class="sf-chars"><span id="sf-chars">0</span> / 200</div>
          </div>

          <div id="sf-msg" role="status" aria-live="polite"></div>

          <button class="sf-submit-btn" type="submit">
            <span>${ic('plus')}</span> Submit Suggestion
          </button>
        </form>
      </div>

      <div class="submit-right">
        <div id="submit-sidebar-content">
          <div class="submit-side-card">
            <div class="submit-side-title">Loading suggestions…</div>
          </div>
        </div>
        <div class="note-card">
          <div class="note-icon">${ic('bulb')}</div>
          <div class="note-body"><strong>How it works</strong>Submissions go straight into my suggestions list - they won't automatically appear in the main tracker, they're a wishlist to pick from.</div>
        </div>
      </div>
    </div>`;

  loadSuggestions().then(renderSubmitSidebar);
}

function renderSubmitSidebar() {
  const box = document.getElementById('submit-sidebar-content');
  if (!box) return; // user navigated away before the suggestions loaded
  if (suggState === 'waiting') {
    box.innerHTML =
      '<div class="submit-side-card">' +
        '<div class="submit-side-title">Loading suggestions…</div>' +
      '</div>';
    return;
  }
  if (suggState === 'failed') {
    box.innerHTML =
      '<div class="submit-side-card">' +
        '<div class="submit-side-title">Recent Suggestions</div>' +
        '<div class="sr-empty">Couldn\'t load the suggestions just now - this is a failed read, not an empty list.</div>' +
        '<div class="sr-retry"><button class="try-btn" type="button" data-act="suggRetry">↻ Try again</button></div>' +
      '</div>';
    return;
  }
  const topGenre = (() => {
    const m = {};
    suggData.forEach(r => { if (r.Genre) m[r.Genre] = (m[r.Genre] || 0) + 1; });
    const e = Object.entries(m).sort((a,b) => b[1]-a[1]);
    return e[0] ? e[0][0] : '-';
  })();
  const topPlat = (() => {
    const m = {};
    suggData.forEach(r => { if (r.Platform) m[r.Platform] = (m[r.Platform] || 0) + 1; });
    const e = Object.entries(m).sort((a,b) => b[1]-a[1]);
    return e[0] ? e[0][0] : '-';
  })();

  const recent = suggData.slice(-5).reverse();
  // one mark for every suggestion row
  const recentRows = recent.length ? recent.map((r, i) => {
    const meta = [r.Type, r.Genre, r.Platform].filter(Boolean).map(escapeHTML).join(' · ');
    return '<div class="sr-item">' +
      '<div class="sr-icon">' + ic('film') + '</div>' +
      '<div><div class="sr-name">' + escapeHTML(r.Title || '-') + '</div><div class="sr-meta">' + (meta || '-') + '</div></div>' +
    '</div>';
  }).join('') : '<div class="sr-empty">Apparently nobody wants me to watch anything. Rude.</div>';

  document.getElementById('submit-sidebar-content').innerHTML =
    '<div class="submit-side-card">' +
      '<div class="submit-side-title">Recent Suggestions</div>' +
      recentRows +
    '</div>' +
    '<div class="submit-side-card">' +
      '<div class="submit-side-title">Stats</div>' +
      '<div class="sr-stat"><span class="sr-stat-l">Total suggestions</span><span class="sr-stat-r">' + suggData.length + '</span></div>' +
      '<div class="sr-stat"><span class="sr-stat-l">Top genre</span><span class="sr-stat-r">' + escapeHTML(topGenre) + '</span></div>' +
      '<div class="sr-stat"><span class="sr-stat-l">Top platform</span><span class="sr-stat-r">' + escapeHTML(topPlat) + '</span></div>' +
    '</div>';
}

async function submitSuggestion() {
  const btn   = document.querySelector('.sf-submit-btn');
  if (!btn || btn.disabled) return;
  const title = document.getElementById('sf-title').value.trim();
  const type  = document.getElementById('sf-type').value;
  const genre = document.getElementById('sf-genre').value;
  const plat  = document.getElementById('sf-plat').value;
  const why   = document.getElementById('sf-why').value.trim();
  const msg   = document.getElementById('sf-msg');
  const titleField = document.getElementById('sf-title');

  if (!title) {
    titleField.setAttribute('aria-invalid', 'true');
    msg.innerHTML = '<div class="sf-error">Please enter a title.</div>';
    titleField.focus();
    return;
  }
  titleField.removeAttribute('aria-invalid');

  btn.disabled = true;
  btn.innerHTML = '<span>⏳</span> Submitting…';
  msg.textContent = '';

  const today = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

  try {
    const answer = await Shared.requestJSON('/.netlify/functions/suggestions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ Title: title, Type: type, Genre: genre, Platform: plat, Note: why, Date: today }) });
    // A 200 that is not the endpoint's JSON (an edge page in its place) reads as
    // null here rather than throwing past the check into a generic message.
    const json = answer.data;

    if (!answer.ok || !json || json.status !== 'ok') {
      msg.innerHTML = '<div class="sf-error">' + escapeHTML(json && json.error ? json.error : 'Could not save the suggestion (' + answer.status + '). Please try again.') + '</div>';
      btn.disabled = false;
      btn.innerHTML = '<span>' + ic('plus') + '</span> Submit Suggestion';
      return;
    }

    // Clear form
    ['sf-title','sf-why'].forEach(id => document.getElementById(id).value = '');
    // value= (not selectedIndex=) so the GlideSelect chip re-reads the empty
    // option and drops its old label along with the native control.
    ['sf-genre','sf-plat'].forEach(id => { document.getElementById(id).value = ''; });
    document.getElementById('sf-chars').textContent = '0';
    // Re-read past the cache and only then say where the row is. The old line
    // claimed "it's now in the suggestions list" while the list it painted came
    // from a copy taken up to five minutes before the write.
    await loadSuggestions(true);
    renderSubmitSidebar();
    const landed = suggState !== 'failed' && suggData.some(r => String(r.Title || '').trim().toLowerCase() === title.toLowerCase());
    msg.innerHTML = landed
      ? '<div class="sf-success">✓ Suggestion submitted! It\'s now in the suggestions list.</div>'
      : '<div class="sf-success">✓ Suggestion saved.' + (suggState === 'failed'
        ? ' The list below could not be refreshed - reload the page to see it.</div>'
        : ' It is not in the list just read back, which may be a moment behind - reload to check.</div>');
  } catch (e) {
    msg.innerHTML = '<div class="sf-error">Something went wrong. Please try again.</div>';
  }

  btn.disabled = false;
  btn.innerHTML = '<span>' + ic('plus') + '</span> Submit Suggestion';
}

document.addEventListener('submit', event => {
  if (!event.target || event.target.id !== 'suggestion-form') return;
  event.preventDefault();
  submitSuggestion();
});

// ── WHAT THE SHELL CALLS ─────────────────────────────────────────────────
// The app and the other views reach this one through the global object: a module's
// declarations are private to it, and navigateTo calls a view by name.
Object.assign(window, {
  renderSubmit, submitSuggestion, suggRetry
});
