/* The Admin view.
 *
 * Loaded by app.js with import('./views/admin.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on window at the end: a module's
 * top-level declarations are private, and the shell asks a loaded view by name.
 */
// The Admin page embeds the same Release Calendar the tab shows.
import './calendar.js';

// ── ADMIN ─────────────────────────────────────────────────────────────────
function renderAdmin() {
  if (typeof calDropDrawer === 'function') calDropDrawer();
  if (typeof calStopAuto === 'function') calStopAuto();
  // Keep the admin session across page refreshes (sessionStorage is per-tab,
  // so it survives reloads but is cleared when the tab closes).
  if (!adminAuthenticated && sessionStorage.getItem('ct_admin_session') === '1') adminAuthenticated = true;
  if (!adminAuthenticated) {
    calAdminAdd = false;
    document.getElementById('app').innerHTML = `
      <div class="page-header"><div class="ph-left"><h1>Admin</h1><p>Sign in to add a title directly to the tracker</p></div></div>
      <div class="admin-page"><div class="admin-card">
        <div class="admin-icon" aria-hidden="true">${ic('lock')}</div>
        <h2>Admin access</h2><p class="submit-sub">Enter the admin password to continue.</p>
        <form id="admin-login-form">
          <div class="sf-field"><label class="sf-lbl" for="admin-password">Password</label><input id="admin-password" name="password" class="sf-input" type="password" autocomplete="current-password" required></div>
          <div id="admin-login-msg" aria-live="polite"></div>
          <button class="sf-submit-btn" type="submit">Unlock Admin</button>
        </form>
      </div></div>`;
    document.getElementById('admin-login-form').addEventListener('submit', async event => {
      event.preventDefault();
      const password = document.getElementById('admin-password').value;
      const message = document.getElementById('admin-login-msg');
      const button = event.currentTarget.querySelector('button[type="submit"]');
      if (!password) return;
      button.disabled = true;
      button.textContent = 'Unlocking…';
      message.textContent = '';
      try {
        let response, result;
        try {
          response = await fetch('/.netlify/functions/admin-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ password }) });
          result = await response.json();
        } catch (networkError) {
          // A dropped connection or an edge error page is not a password
          // answer: "Failed to fetch" / a JSON parse error is not plain copy.
          throw new Error('The admin service did not answer. Check your connection and try again.');
        }
        if (!response.ok) throw new Error(result && result.error ? result.error : 'Unable to sign in');
        adminAuthenticated = true;
        sessionStorage.setItem('ct_admin_session', '1');
        renderAdminForm();
      } catch (error) {
        message.innerHTML = `<div class="sf-error">${escapeHTML(error.message)}</div>`;
      } finally {
        button.disabled = false;
        button.textContent = 'Unlock Admin';
      }
    });
    return;
  }
  renderAdminForm();
}

// The custom genre/platform inputs are shown only while their select says
// "Other". Starting an edit or cancelling one used to leave a stale visible
// custom value behind, which the form then ignored.
function resetAdminCustomFields() {
  ['genre', 'platform'].forEach(key => {
    const custom = document.getElementById('admin-' + key + '-custom');
    if (custom) { custom.value = ''; custom.hidden = true; }
  });
}

function syncAdminCustomField(key) {
  const select = document.getElementById('admin-' + key);
  const custom = document.getElementById('admin-' + key + '-custom');
  if (!select || !custom) return;
  custom.hidden = select.value !== 'Other';
}

function renderAdminForm() {
  // A fresh form is always create mode: without this, starting an edit,
  // navigating away and coming back would leave adminEditRow set while the
  // form reads "Add a Title" - the next submit would silently
  // overwrite the old row instead of adding an entry.
  adminEditRow = null;
  const genres = [...new Set(rawData.map(row => row.genre).filter(Boolean))].sort();
  const platforms = [...new Set(rawData.map(row => row.platform).filter(Boolean))].sort();
  const genreOpts = genres.map(genre => `<option value="${escapeHTML(genre)}">${escapeHTML(genre)}</option>`).join('');
  const platOpts = platforms.map(platform => `<option value="${escapeHTML(platform)}">${escapeHTML(platform)}</option>`).join('');

  document.getElementById('app').innerHTML = `
    <div class="page-header"><div class="ph-left"><h1>Admin</h1><p>Add a title directly to the live watchlist</p></div></div>
    <div class="submit-page admin-signedin-page"><div class="submit-left"><div class="submit-form-card">
      <h2 class="submit-heading" id="admin-form-heading">Add a Title</h2><p class="submit-sub" id="admin-form-sub">Saved through the protected admin service.</p>
      <form id="admin-entry-form">
        <div class="sf-field"><label class="sf-lbl" for="admin-name">Name <span class="sf-req">*</span></label><div class="admin-name-row"><input id="admin-name" name="name" class="sf-input" maxlength="160" required aria-describedby="admin-entry-msg"><button id="admin-check-name" class="try-btn admin-check-btn" type="button">Check watchlist</button><button id="admin-autofill" class="try-btn admin-autofill-btn" type="button">Autofill</button></div><div id="admin-name-result" class="admin-name-result" aria-live="polite"></div><div id="admin-autofill-results" class="admin-autofill-results" aria-live="polite"></div></div>
        <div class="sf-row"><div class="sf-field"><label class="sf-lbl" for="admin-type">Type <span class="sf-req">*</span></label><select id="admin-type" name="type" class="sf-input" aria-describedby="admin-entry-msg" data-glide data-glide-menu-width="200"><option>Movie</option><option>Series/Show</option></select></div><div class="sf-field"><label class="sf-lbl" for="admin-season">Season</label><input id="admin-season" name="season" class="sf-input" maxlength="20"></div></div>
        <div class="sf-row"><div class="sf-field"><label class="sf-lbl" for="admin-genre">Genre</label><select id="admin-genre" name="genre" class="sf-input" data-glide data-glide-menu-width="240" data-glide-placeholder="Select genre"><option value="">Select genre</option>${genreOpts}<option value="Other">Other</option></select><input id="admin-genre-custom" class="sf-input sf-custom-value" type="text" maxlength="80" placeholder="Enter a genre" aria-label="Custom genre" hidden></div><div class="sf-field"><label class="sf-lbl" for="admin-platform">Platform</label><select id="admin-platform" name="platform" class="sf-input" data-glide data-glide-menu-width="240" data-glide-placeholder="Select platform"><option value="">Select platform</option>${platOpts}<option value="Other">Other</option></select><input id="admin-platform-custom" class="sf-input sf-custom-value" type="text" maxlength="160" placeholder="Enter a platform" aria-label="Custom platform" hidden></div></div>
        <div class="sf-row"><div class="sf-field"><label class="sf-lbl" for="admin-episodes">Episodes</label><input id="admin-episodes" name="episodes" class="sf-input" type="number" min="0" max="9999" inputmode="numeric"></div><div class="sf-field"><label class="sf-lbl" for="admin-screentime">Screentime (mins)</label><input id="admin-screentime" name="screentime" class="sf-input" type="number" min="0" max="100000" inputmode="numeric"></div></div>
        <div class="sf-field"><label class="sf-lbl" for="admin-date">Watch Date <span class="sf-req">*</span></label><input id="admin-date" name="watchDate" class="sf-input" type="date" required aria-describedby="admin-entry-msg" data-date-picker></div>
        <div id="admin-edit-bar" class="admin-edit-bar" hidden><span>Editing row <strong id="admin-edit-row"></strong></span><span class="admin-edit-actions"><button class="try-btn admin-edit-delete" id="admin-delete-edit" type="button">Delete this title</button><button class="try-btn admin-edit-cancel" id="admin-cancel-edit" type="button">Cancel edit</button></span></div>
        <div id="admin-entry-msg" aria-live="polite"></div><button class="sf-submit-btn" type="submit" id="admin-submit-btn">Add to Watchlist</button>
      </form>
    </div>
    <div class="admin-panels">
    <div class="submit-form-card">
      <h2 class="submit-heading">Suggestions</h2>
      <p class="submit-sub">Every title a visitor has asked for, newest first. <strong>Use</strong> loads one into the form above - its name, type, genre and platform - so you only have to add the watch date and screentime.</p>
      <div class="admin-sugg-bar">
        <span id="admin-sugg-count" class="admin-zero-count" aria-live="polite">Reading the suggestion box…</span>
        <button class="try-btn" id="admin-sugg-refresh" type="button">Refresh</button>
      </div>
      <div id="admin-sugg-results" class="admin-sugg-results" aria-live="polite"></div>
    </div>
    <div class="submit-form-card">
      <h2 class="submit-heading">Edit a Title</h2>
      <p class="submit-sub">Search the tracker, then click <strong>Edit</strong> on a result to load that title into the form above. The editing bar then offers <strong>Delete this title</strong>, with a confirm step before anything is deleted.</p>
      <input id="admin-edit-search" class="sf-input" type="text" aria-label="Search by title" placeholder="Search by title…" autocomplete="off">
      <div id="admin-edit-status" class="admin-edit-status" aria-live="polite"></div>
      <div id="admin-edit-results" class="admin-edit-results" aria-live="polite"></div>
    </div>
    <div class="submit-form-card">
      <h2 class="submit-heading">Duplicate Checker</h2>
      <p class="submit-sub">Automatically scans the tracker for titles that look like the same thing was logged twice. Runs every time this page opens.</p>
      <div id="admin-dup-results" class="admin-dup-results" aria-live="polite"></div>
    </div>
    <div class="submit-form-card">
      <h2 class="submit-heading">Database Cleanup</h2>
      <p class="submit-sub">Finds stored rows with no usable watch date - rows the rest of the site never shows, whatever their screentime. Delete them to keep the database clean.</p>
      <button class="try-btn admin-clean-btn" id="admin-clean-scan" type="button">Scan for invalid rows</button>
      <div id="admin-clean-msg" aria-live="polite"></div>
      <div id="admin-clean-results" class="admin-clean-results" aria-live="polite"></div>
    </div>
    <div class="submit-form-card">
      <h2 class="submit-heading">Fill in zeros</h2>
      <p class="submit-sub">Titles sitting at 0 screentime get their episode count and runtime looked up again - past and upcoming alike. Use Fill on one row to do just that title, or the button below for all of them. Only empty numbers are filled - anything typed stays.</p>
      <div id="admin-zero-count" class="admin-zero-count" aria-live="polite"></div>
      <button class="try-btn admin-clean-btn" id="admin-zero-fill" type="button">Fill them in</button>
      <div id="admin-zero-results" class="admin-clean-results" aria-live="polite"></div>
    </div>
    <div class="submit-form-card">
      <h2 class="submit-heading">Missing fields</h2>
      <p class="submit-sub">Scans every title for empty genre, platform, year, season on shows, episodes, screentime and rating. <strong>Autofill and save all</strong> looks up TMDB for every missing value it can answer - a show's real season number from TMDB's seasons, the rating, and the runtime when TMDB has one - fills the rows and saves them straight away. Fill and Fill all only prepare values; Save changes writes them. Season numbers and runtime can still be entered by hand and saved on the row at once. Each row's <strong>Edit</strong> button opens that title in the Edit a Title form above.</p>
      <div class="admin-missing-bar">
        <button class="try-btn admin-clean-btn" id="admin-missing-scan" type="button">Scan for missing fields</button>
        <button class="try-btn admin-clean-btn" id="admin-missing-autofill" type="button" disabled>Autofill and save all</button>
        <button class="try-btn admin-clean-btn" id="admin-missing-fill-all" type="button" disabled>Fill all</button>
        <button class="try-btn admin-clean-btn" id="admin-missing-save" type="button" disabled>Save changes</button>
      </div>
      <div id="admin-missing-count" class="admin-zero-count" aria-live="polite">Click Scan to look for missing fields.</div>
      <div id="admin-missing-results" class="admin-clean-results" aria-live="polite"></div>
    </div></div></div><div class="submit-right"><div class="note-card"><div class="note-icon" aria-hidden="true">${ic('bulb')}</div><div class="note-body"><strong>Protected form</strong>The password is checked server-side and never leaves this site.</div></div><button class="try-btn" id="admin-lock" type="button">Lock Admin</button></div><div class="submit-form-card submit-wide"><h2 class="submit-heading">Release Calendar</h2><p class="submit-sub">The same releases as the Calendar tab - the + on a listing adds it straight to the watchlist, with its release day as the watch date.</p><div class="cal-embed">${calShellHTML()}</div></div></div>`;
  document.getElementById('admin-entry-form').addEventListener('submit', submitAdminEntry);
  ['genre', 'platform'].forEach(key => {
    const select = document.getElementById('admin-' + key);
    select.addEventListener('change', () => {
      syncAdminCustomField(key);
      if (select.value === 'Other') document.getElementById('admin-' + key + '-custom').focus();
    });
  });
  document.getElementById('admin-check-name').addEventListener('click', checkAdminName);
  document.getElementById('admin-autofill').addEventListener('click', autofillAdminEntry);
  const autofillResults = document.getElementById('admin-autofill-results');
  if (autofillResults) {
    autofillResults.addEventListener('click', event => {
      const pick = event.target.closest('.admin-autofill-pick');
      if (pick) applyAutofillPick(pick.dataset.media || '', pick.dataset.tmdbId || '');
    });
  }
  document.getElementById('admin-lock').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Locking…';
    try {
      await fetch('/.netlify/functions/admin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ logout: true })
      });
    } catch (error) { /* the client gate still locks the page */ }
    adminAuthenticated = false;
    try { sessionStorage.removeItem('ct_admin_session'); } catch (e) {}
    renderAdmin();
  });
  document.getElementById('admin-edit-search').addEventListener('input', event => renderAdminEditResults(event.target.value));
  document.getElementById('admin-edit-results').addEventListener('click', event => {
    const del = event.target.closest('.admin-del-btn');
    if (del) { deleteAdminEntry(Number(del.dataset.row), del); return; }
    const button = event.target.closest('.admin-edit-btn');
    if (button) startAdminEdit(Number(button.dataset.row));
  });
  document.getElementById('admin-cancel-edit').addEventListener('click', cancelAdminEdit);
  // Delete from the Edit a Title flow: the same verified single-row delete as
  // the search row's menu, behind the same confirm step (Slide to delete, or
  // the browser's confirm when the kit is not loaded). Nothing is deleted
  // until that step is completed.
  document.getElementById('admin-delete-edit').addEventListener('click', event => {
    if (adminEditRow === null) return;
    deleteAdminEntry(adminEditRow, event.currentTarget);
  });
  document.getElementById('admin-clean-scan').addEventListener('click', scanInvalidRows);
  document.getElementById('admin-clean-results').addEventListener('click', event => {
    const del = event.target.closest('.admin-clean-del');
    if (del) deleteInvalidRow(Number(del.dataset.row), del);
  });
  const dupResults = document.getElementById('admin-dup-results');
  dupResults.addEventListener('click', event => {
    const del = event.target.closest('.dup-del-btn');
    if (del) { deleteAdminEntry(Number(del.dataset.row), del); return; }
    const groupBtn = event.target.closest('.dup-group-btn');
    if (groupBtn) removeDupCopies(Number(groupBtn.dataset.group), groupBtn);
  });
  document.getElementById('admin-zero-fill').addEventListener('click', event => fillZeroEntries(event.currentTarget));
  document.getElementById('admin-zero-results').addEventListener('click', event => {
    const one = event.target.closest('.admin-zero-one');
    if (one) fillOneZero(one);
  });
  document.getElementById('admin-missing-scan').addEventListener('click', scanMissingFieldCard);
  document.getElementById('admin-missing-autofill').addEventListener('click', autofillAndSaveMissingFields);
  document.getElementById('admin-missing-fill-all').addEventListener('click', fillAllMissingFields);
  document.getElementById('admin-missing-save').addEventListener('click', saveMissingFieldChanges);
  document.getElementById('admin-missing-results').addEventListener('click', event => {
    const edit = event.target.closest('.admin-missing-edit');
    if (edit) { startAdminEdit(Number(edit.dataset.row)); return; }
    const manual = event.target.closest('.admin-missing-manual-save');
    if (manual) {
      const field = manual.dataset.field || '';
      const line = manual.closest('[data-missing-row]');
      const input = line ? line.querySelector('.admin-missing-manual-input[data-field="' + field + '"]') : null;
      saveMissingFieldManual(Number(manual.dataset.row), field, input ? input.value : '');
      return;
    }
    const one = event.target.closest('.admin-missing-one');
    if (one) fillOneMissingField(Number(one.dataset.row));
  });
  document.getElementById('admin-missing-results').addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    const input = event.target.closest('.admin-missing-manual-input');
    if (!input) return;
    const field = input.dataset.field || '';
    const line = input.closest('[data-missing-row]');
    const button = line ? line.querySelector('.admin-missing-manual-save[data-field="' + field + '"]') : null;
    if (!button) return;
    event.preventDefault();
    saveMissingFieldManual(Number(button.dataset.row), field, input.value);
  });
  const suggResults = document.getElementById('admin-sugg-results');
  suggResults.addEventListener('click', event => {
    const retry = event.target.closest('.admin-sugg-retry');
    if (retry) { refreshAdminSuggestions(retry); return; }
    const use = event.target.closest('.admin-sugg-use');
    if (use) useAdminSuggestion(use.dataset.suggId);
  });
  document.getElementById('admin-sugg-refresh').addEventListener('click', event => refreshAdminSuggestions(event.currentTarget));
  renderDuplicateScan();
  paintZeroCount(true);
  resetMissingFieldCard();
  // The suggestion box is read fresh: the admin is looking at what has arrived
  // since the last visit, and the endpoint caches for five minutes.
  const suggestionsRead = loadSuggestions(true);
  renderAdminSuggestions();
  suggestionsRead.then(renderAdminSuggestions);
  // The release calendar, embedded: the same shell the Calendar tab mounts,
  // with the one-click Add button on every listing.
  calInitShell(true);
}

// ── SUGGESTIONS (admin) ───────────────────────────────────────────────────
// The suggestion box from the reading end: every title a visitor asked for,
// newest first, with the one action that makes it useful - load it into the
// form above. The list is the same public read the Submit page makes
// (?sheet=Suggestions), so the admin sees exactly what visitors wrote and there
// is no second copy of the data and no new endpoint to keep in step.
let adminSuggPicked = null;

// A suggestion's Type is the Submit form's "Show"/"Movie"; the admin form's
// own list spells the same two kinds differently.
function adminTypeOf(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v) return '';
  return v === 'movie' || v === 'film' ? 'Movie' : 'Series/Show';
}

function renderAdminSuggestions() {
  const box = document.getElementById('admin-sugg-results');
  const count = document.getElementById('admin-sugg-count');
  if (!box || !count) return;
  const rows = (Array.isArray(suggData) ? suggData : []).slice().reverse();
  if (suggState === 'waiting' && !rows.length) {
    count.textContent = 'Reading the suggestion box…';
    box.innerHTML = '';
    return;
  }
  if (suggState === 'failed') {
    // A failed read is not an empty inbox - the rule the Submit sidebar follows.
    count.textContent = '';
    box.innerHTML = '<div class="admin-edit-empty">The suggestion box could not be read. ' +
      '<button class="try-btn admin-sugg-retry" type="button">Retry</button></div>';
    return;
  }
  count.textContent = rows.length + (rows.length === 1 ? ' suggestion' : ' suggestions');
  if (!rows.length) {
    box.innerHTML = '<div class="admin-edit-empty">No suggestions yet - the Submit tab is where a visitor asks for a title.</div>';
    return;
  }
  const logged = new Set((rawData || []).map(item => titleKey(item.name)));
  box.innerHTML = rows.map(row => {
    const id = String(row._row);
    const title = String(row.Title || '').trim();
    const bits = [row.Type, row.Genre, row.Platform, row.Date].map(v => String(v || '').trim()).filter(Boolean);
    const note = String(row.Note || '').trim();
    return '<div class="admin-sugg-item' + (adminSuggPicked === id ? ' is-picked' : '') + '">' +
      '<div class="admin-sugg-main">' +
        '<div class="admin-sugg-title">' + escapeHTML(title) + '</div>' +
        (bits.length ? '<div class="admin-sugg-meta">' + escapeHTML(bits.join(' · ')) + '</div>' : '') +
        (note ? '<div class="admin-sugg-note">"' + escapeHTML(note) + '"</div>' : '') +
      '</div>' +
      '<div class="admin-sugg-actions">' +
        (logged.has(titleKey(title)) ? '<span class="admin-sugg-tag">already logged</span>' : '') +
        '<button class="try-btn admin-sugg-use" type="button" data-sugg-id="' + escapeHTML(id) + '">Use</button>' +
      '</div>' +
    '</div>';
  }).join('');
}

// Choosing one is a fill, not a write: the add form stays the single path into
// the store, so the duplicate gate and the form's own validation still run.
function useAdminSuggestion(id) {
  const row = (Array.isArray(suggData) ? suggData : []).find(item => String(item._row) === String(id));
  if (!row) return;
  const title = String(row.Title || '').trim();
  if (!title) return;

  const setSelect = (selectId, value) => {
    const select = document.getElementById(selectId);
    if (!select) return;
    if (!value) { select.value = ''; return; }
    if (!Array.from(select.options).some(option => option.value === String(value))) {
      select.add(new Option(String(value), String(value)));
    }
    select.value = String(value);
  };

  cancelAdminEdit();                       // always create mode
  adminSuggPicked = String(id);
  document.getElementById('admin-name').value = title;
  setSelect('admin-type', adminTypeOf(row.Type));
  setSelect('admin-genre', row.Genre);
  setSelect('admin-platform', row.Platform);
  ['admin-season', 'admin-episodes', 'admin-screentime', 'admin-date'].forEach(field => {
    const input = document.getElementById(field);
    if (input) input.value = '';
  });
  resetAdminCustomFields();
  // The selects were enhanced into chips; a chip mirrors the native select on a
  // change event, which setting .value alone never sends.
  ['admin-type', 'admin-genre', 'admin-platform'].forEach(field => {
    const select = document.getElementById(field);
    if (select) select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  document.getElementById('admin-form-sub').textContent =
    'From the suggestion box: "' + title + '". Add the watch date and screentime, then save.';
  clearAdminEntryFeedback();
  document.getElementById('admin-entry-form').scrollIntoView({ block: 'start' });
  const date = document.getElementById('admin-date');
  if (date) setTimeout(() => date.focus({ preventScroll: true }), 320);
  renderAdminSuggestions();
}

function refreshAdminSuggestions(button) {
  const label = button ? button.textContent : '';
  if (button) { button.disabled = true; button.textContent = 'Refreshing…'; }
  const reading = loadSuggestions(true);
  renderAdminSuggestions();
  reading.then(() => {
    renderAdminSuggestions();
    if (button) { button.disabled = false; button.textContent = label || 'Refresh'; }
  });
}

function renderAdminEditResults(query) {
  const container = document.getElementById('admin-edit-results');
  const q = (query || '').trim().toLowerCase();
  if (!q) {
    container.innerHTML = '<div class="admin-edit-empty">Type to search your tracker…</div>';
    return;
  }
  // If the watchlist hasn't loaded yet, load it now so the search works.
  if (!rawData.length) {
    container.innerHTML = loadingLineHTML('Loading watchlist…');
    loadData(true).then(() => renderAdminEditResults(query));
    return;
  }
  const matches = rawData
    .filter(item => item.name.toLowerCase().includes(q))
    .slice(0, 10);
  if (!matches.length) {
    container.innerHTML = '<div class="admin-edit-empty">No titles match "' + escapeHTML(query.trim()) + '".</div>';
    return;
  }
  container.innerHTML = matches.map(item => {
    const meta = [escapeHTML(item.type), item.season ? 'S' + escapeHTML(item.season) : '', item.year].filter(Boolean).join(' · ');
    const name = escapeHTML(item.name);
    return '<div class="admin-edit-item" data-swipe-row data-swipe-label="Title actions">' +
      // The title is the one field this row shows, so it is the one field that
      // edits in place (see the attach below). It is written as plain text here
      // and replaced by the kit's trigger, so a page whose inline-table.js did
      // not arrive still lists every title instead of an empty line.
      '<div class="admin-edit-info"><div class="admin-edit-name"><span class="admin-name-edit" data-row="' + item.row + '">' + name + '</span></div>' +
      (meta ? '<div class="admin-edit-meta">' + meta + '</div>' : '') + '</div>' +
      '<div class="admin-edit-actions">' +
        // The pair that repeated down the column is now one " : " per row. The
        // two buttons stay for the swipe pane (the component hides the sources
        // and mirrors their labels); the menu is the pointer/keyboard path.
        '<button class="try-btn admin-edit-btn" type="button" data-row="' + item.row + '" data-swipe-action data-swipe-label="Edit">Edit</button>' +
        '<button class="try-btn admin-del-btn" type="button" data-row="' + item.row + '" data-swipe-action data-swipe-label="Delete" data-swipe-tone="danger">Delete</button>' +
        '<button class="im-trigger admin-menu-btn" type="button" data-row="' + item.row + '" aria-label="Actions for ' + name + '">:</button>' +
      '</div>' +
    '</div>';
  }).join('');
  // Renaming in the row: the same gate and the same transport the form uses.
  // The write is built by AdminWrite.mergeStored() from `item.stored`, so only
  // the title changes - the store's own genre, platform, season and date go
  // back exactly as they came, instead of the display-normalised row rewriting
  // them behind the reader's back.
  if (window.InlineTable) {
    const byRow = new Map(matches.map(item => [item.row, item]));
    Array.prototype.forEach.call(container.querySelectorAll('.admin-name-edit'), function (host) {
      const item = byRow.get(Number(host.dataset.row));
      if (!item) return;
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'admin-name-btn';
      trigger.textContent = item.name;
      host.textContent = '';
      host.appendChild(trigger);
      // No `row` here: the kit dims the row's other children while a cell is
      // being edited, and this host sits two levels down (row → info → name →
      // host) - passing the row would fade the editor itself along with the
      // buttons beside it.
      InlineTable.attach(host, {
        trigger: trigger,
        label: 'Rename ' + item.name,
        fields: [{ key: 'name', label: 'Title', value: item.name, maxLength: 160 }],
        onSave: values => saveAdminRename(item, values.name),
      });
    });
  }
  // Delete is not armed twice: the row already has slide-to-confirm behind it,
  // so the menu item opens that rather than adding a second gate.
  if (window.InlineMenu) {
    Array.prototype.forEach.call(container.querySelectorAll('.admin-menu-btn'), function (btn) {
      const rowNumber = Number(btn.dataset.row);
      InlineMenu.attach(btn, {
        label: btn.getAttribute('aria-label'),
        items: [
          { id: 'edit', label: 'Edit', onSelect: function () { startAdminEdit(rowNumber); } },
          { id: 'delete', label: 'Delete', destructive: true, onSelect: function () { deleteAdminEntry(rowNumber, null); } },
        ],
      });
    });
  }
}

// A rename from the search row. Two things make a second way into one record
// safe: the payload starts from what the store holds (so every column the row
// never showed is written back unchanged), and the duplicate gate is the form's
// own rule, called with this row excluded.
//
// Returns a Promise - the kit locks the field while it runs and keeps the draft
// if the write is refused, which is the same contract the form has: a failed
// write must never look like a saved one.
function saveAdminRename(item, rawName) {
  const name = String(rawName || '').trim();
  if (!name) { setAdminEditStatus('A title cannot be empty.', 'error'); return false; }
  const payload = Object.assign({ action: 'update', row: item.row }, AdminWrite.mergeStored(item.stored, { name: name }));
  const clash = adminDuplicateCheck(payload, item.row);
  if (clash.exact.length) {
    setAdminEditStatus('That title is already saved for this date and screentime - nothing was changed.', 'error');
    return false;
  }
  return AdminWrite.send(payload).then(async outcome => {
    if (outcome.expired) { expireAdminSession('Your admin session has ended.'); return false; }
    if (!outcome.ok) { setAdminEditStatus(outcome.error, 'error'); return false; }
    if (outcome.duplicate) {
      setAdminEditStatus('That rename would duplicate row #' + outcome.rowNumber + ' - nothing was changed.', 'error');
      return false;
    }
    // The store now holds the typed title; the list shows it the way the next
    // read would render it, so the row, the search and the Duplicate Checker
    // agree straight away instead of after a reload.
    item.stored = Object.assign({}, item.stored, { name: name });
    item.name = smartCaseName(name);
    // A rename is a write like the form save: keep the shared freshness window
    // and the cached watchlist snapshot in step, so /data cannot paint the old
    // title from the snapshot or the five-minute HTTP cache on the next visit.
    await loadData(true, true);
    setAdminEditStatus('Renamed to ' + item.name + '.', 'ok');
    const search = document.getElementById('admin-edit-search');
    renderAdminEditResults(search ? search.value : '');
    // The repaint replaces the trigger that had focus; hand it back to the row
    // that was just renamed, so a keyboard run does not start over from the top.
    setTimeout(() => {
      const again = document.querySelector('.admin-name-edit[data-row="' + item.row + '"] .admin-name-btn');
      if (again) again.focus({ preventScroll: true });
    }, 30);
    return true;
  }, error => {
    setAdminEditStatus((error && error.message) || 'Unable to rename that row.', 'error');
    return false;
  });
}

// One line of feedback under the search box. A rename has nowhere else to speak:
// the results list is aria-live as a whole, so its repaint would read out every
// row rather than the one that changed.
function setAdminEditStatus(text, tone) {
  const box = document.getElementById('admin-edit-status');
  if (!box) return;
  box.textContent = text || '';
  box.className = 'admin-edit-status' + (tone ? ' is-' + tone : '');
}

function clearAdminEntryFeedback() {
  const msg = document.getElementById('admin-entry-msg');
  if (msg) msg.textContent = '';
  ['admin-name', 'admin-type', 'admin-date'].forEach(id => {
    const field = document.getElementById(id);
    if (field) field.removeAttribute('aria-invalid');
  });
}

function startAdminEdit(rowNumber) {
  const item = rawData.find(item => item.row === rowNumber);
  if (!item) return;
  adminEditRow = rowNumber;

  const setSelect = (selectId, value) => {
    const select = document.getElementById(selectId);
    if (!value) { select.value = ''; return; }
    if (!Array.from(select.options).some(option => option.value === String(value))) {
      select.add(new Option(String(value), String(value)));
    }
    select.value = String(value);
  };

  document.getElementById('admin-name').value = item.name;
  setSelect('admin-type', item.type);
  document.getElementById('admin-season').value = item.season || '';
  setSelect('admin-genre', item.genre);
  setSelect('admin-platform', item.platform);
  document.getElementById('admin-episodes').value = item.episodes || 0;
  document.getElementById('admin-screentime').value = item.screentime || 0;
  document.getElementById('admin-date').value = AdminWrite.toISODate(item.watchDate);
  resetAdminCustomFields();

  document.getElementById('admin-form-heading').textContent = 'Edit a Title';
  document.getElementById('admin-form-sub').textContent = 'Editing row #' + rowNumber + '. Changes are saved to the watchlist. Delete this title asks you to confirm first.';
  document.getElementById('admin-edit-row').textContent = rowNumber;
  document.getElementById('admin-edit-bar').hidden = false;
  document.getElementById('admin-submit-btn').textContent = 'Update Title';
  clearAdminEntryFeedback();
  document.getElementById('admin-entry-form').scrollIntoView({ block: 'start' });
}

function cancelAdminEdit() {
  adminEditRow = null;
  document.getElementById('admin-entry-form').reset();
  resetAdminCustomFields();
  document.getElementById('admin-form-heading').textContent = 'Add a Title';
  document.getElementById('admin-form-sub').textContent = 'Saved through the protected admin service.';
  document.getElementById('admin-edit-bar').hidden = true;
  document.getElementById('admin-submit-btn').textContent = 'Add to Watchlist';
  clearAdminEntryFeedback();
}

async function deleteAdminEntry(rowNumber, button) {
  const item = rawData.find(r => r.row === rowNumber);
  const label = item ? item.name : 'this title';
  // A slide, not confirm(): deleting a row here also removes its hours from
  // every chart on the dashboard, so the gesture should be worth a moment. If
  // the kit is absent the question is still asked, in the browser's own words.
  const ok = window.SlideCommit
    ? await SlideCommit.ask({
      title: 'Delete "' + label + '"?',
      text: 'The title leaves the watchlist and every chart behind it. This cannot be undone.',
      label: 'Slide to delete',
      busy: 'Deleting…',
      done: 'Deleted',
      doneText: 'Row deleted.',
    })
    : window.confirm('Delete "' + label + '"? The title leaves the watchlist and every chart behind it. This cannot be undone.');
  if (!ok) return;
  const restoreLabel = button && button.textContent ? button.textContent.trim() : 'Delete';
  if (button) { button.disabled = true; sayLabel(button, 'Deleting…'); }
  // The element disappears if the user navigates mid-request; writing to a
  // stand-in object is then a harmless no-op instead of a TypeError.
  const msg = () => document.getElementById('admin-entry-msg') || { innerHTML: '' };
  try {
    const result = await requestAdminDelete(rowNumber);
    if (result === null) return; // session expired - the login screen is already up
    // Reload the whole page so the deletion is reflected everywhere.
    msg().innerHTML = `<div class="sf-success">Title deleted${result.rowNumber ? ' (#' + escapeHTML(result.rowNumber) + ')' : ''}. Reloading…</div>`;
    reloading = true;
    setTimeout(() => reloadFresh(), 900);
  } catch (error) {
    msg().innerHTML = `<div class="sf-error">${escapeHTML(error.message)}</div>`;
  } finally {
    if (button) { button.disabled = false; restLabel(button, restoreLabel); }
  }
}

// Posts a single-row delete to the admin service, through the same door every
// other admin write uses. Resolves with the parsed result, throws an Error on a
// failed request, and returns null when the admin session has expired (the login
// screen is already up - stop and wait).
async function requestAdminDelete(rowNumber) {
  const outcome = await AdminWrite.send({ action: 'delete', row: rowNumber });
  if (outcome.expired) {
    expireAdminSession('Your admin session has ended.');
    return null;
  }
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome.result;
}

// Server-side sessions can end (cookie cleared, secret rotated, 30-day cap), so
// an admin write may come back 401 even though sessionStorage still says
// "logged in". Drop the flag and put the login form back up instead of leaving
// the user stuck behind a dead session.
// After an admin write the reload must skip the edge's cached copy of the
// response so it hits the store directly and shows the write immediately.
// The ?fresh= marker is one-shot: loadData strips it after fetching.
function reloadFresh() {
  // Set the window before the page unloads, so any tab opened while the reload
  // is in flight also reads past the cached copy.
  markDataFresh();
  try {
    const qs = new URLSearchParams(location.search);
    qs.set('fresh', String(Date.now()));
    history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs.toString() : ''));
  } catch (e) {}
  window.location.reload();
}

// ── THE DUPLICATE GATE ────────────────────────────────────────────────────
// The two tiers (exact, exists) and the keys they compare are in admin-write.js,
// because the form and a search row both write an entry now and a rule kept in
// two places is a rule that eventually disagrees with itself. This is that rule
// bound to the rows this visit has read: the entry being edited is excluded, so
// a row is never its own duplicate.
const adminDuplicateCheck = (payload, excludeRow) => AdminWrite.findDuplicates(rawData, payload, excludeRow);

function adminDuplicateRow(item) {
  const bits = [];
  if (item.watchDate) bits.push('watched ' + dupFmtDate(item.watchDate));
  if (item.episodes) bits.push(item.episodes + ' eps');
  if (item.screentime) bits.push(item.screentime + ' mins');
  if (item.platform) bits.push(item.platform);
  return '<div class="admin-dup-line"><strong>Row ' + escapeHTML(String(item.row)) + '</strong>' +
    '<span>' + escapeHTML(bits.join(' · ') || 'existing title') + '</span></div>';
}

// The warning that stands in for the save: what already exists, and - only when
// the match is a same-title-different-date one - the deliberate override.
function renderAdminDuplicateWarning(payload, found) {
  const msg = document.getElementById('admin-entry-msg');
  if (!msg) return;
  const season = dupSeasonKey(payload.season);
  const kind = dupKind(payload.type) === 'movie' ? 'Movie' : 'Series/Show';
  const what = escapeHTML(String(payload.name || '').trim()) +
    ' <span class="admin-dup-kind">(' + escapeHTML(kind) + (season ? ' · Season ' + escapeHTML(season) : '') + ')</span>';
  const rows = found.exact.concat(found.exists).map(adminDuplicateRow).join('');
  // The "exists" tier is everything that is not an exact repeat, so name the two
  // cases it can be: a different date (a rewatch) or the same date saved with
  // different details (a second viewing) - never claim a date difference that
  // isn't there.
  const sameDate = !found.exact.length && dupDateKey(payload.watchDate) &&
    found.exists.every(item => dupDateKey(item.watchDate) === dupDateKey(payload.watchDate));
  const tail = found.exact.length
    ? 'This exact title - same watch date and screentime - is already saved. Find it in the search below to edit or delete it.'
    : (sameDate
      ? 'Already saved on this date with different details, so this may be a second viewing. Add it anyway to log it again.'
      : 'Logged on a different date, so this may be a rewatch. Add it anyway to log it again.');
  msg.innerHTML = '<div class="sf-error admin-dup-stop"><strong>Already in your watchlist - nothing was added.</strong>' +
    '<div class="admin-dup-what">' + what + '</div>' + rows +
    '<div class="admin-dup-tail">' + tail + '</div>' +
    (found.exact.length ? '' : '<button class="try-btn admin-dup-force" id="admin-dup-force" type="button">Add anyway</button>') +
    '</div>';
  const force = document.getElementById('admin-dup-force');
  if (force) force.addEventListener('click', () => {
    adminForceAdd = true;
    const form = document.getElementById('admin-entry-form');
    if (form) form.requestSubmit();
  });
}

// ── DUPLICATE CHECKER ────────────────────────────────────────────────────
// Entries are "the same thing" when their title (case/space insensitive), kind
// (movie vs show) and season agree. Within such a group, rows sharing the same
// watch date are near-certain double-logs; rows on different dates are only
// surfaced for review, because a genuine rewatch looks identical.
let dupScanGroups = [];

// The four keys the duplicate rule is written in. They live in admin-write.js so
// the checker, the add and the edit cannot each normalise a title, a season or a
// date slightly differently; these are the names this file reads them by.

function dupFmtDate(value) {
  const dt = Shared.parseDate(value);
  return dt ? dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : String(value || '-');
}

// Groups rows by name+kind+season, flags later rows that repeat an earlier
// row's watch date as duplicate copies, and returns the suspicious groups
// (those with more than one member), ordered by title.
function scanDuplicates(rows) {
  const byKey = new Map();
  rows.forEach(item => {
    const key = dupKind(item.type) + '|' + dupSeasonKey(item.season) + '|' + dupNormTitle(item.name);
    if (!byKey.has(key)) byKey.set(key, { name: item.name, seasonLabel: item.season || '', rows: [] });
    byKey.get(key).rows.push(item);
  });
  const groups = [];
  byKey.forEach(group => {
    if (group.rows.length < 2) return;
    group.rows.sort((a, b) => a.row - b.row);
    const firstRowOfDate = new Map();
    group.rows.forEach(item => {
      const dateKey = dupDateKey(item.watchDate);
      item._dupCopy = Boolean(dateKey) && firstRowOfDate.has(dateKey);
      item._dupOf = item._dupCopy ? firstRowOfDate.get(dateKey) : 0;
      if (dateKey && !firstRowOfDate.has(dateKey)) firstRowOfDate.set(dateKey, item.row);
    });
    groups.push(group);
  });
  return groups.sort((a, b) => dupNormTitle(a.name).localeCompare(dupNormTitle(b.name)));
}

function renderDuplicateScan() {
  const container = document.getElementById('admin-dup-results');
  if (!container) return;
  // If the watchlist hasn't loaded yet, load it now so the scan is accurate.
  if (!rawData.length) {
    container.innerHTML = loadingLineHTML('Loading watchlist…');
    loadData(true).then(renderDuplicateScan);
    return;
  }
  dupScanGroups = scanDuplicates(rawData);

  const renderGroup = (group, index) => {
    const hasCopies = group.rows.some(r => r._dupCopy);
    const copyCount = hasCopies ? group.rows.filter(r => r._dupCopy).length : 0;
    const season = group.seasonLabel ? ' · ' + escapeHTML(group.seasonLabel) : '';
    const head = '<div class="dup-group-head"><span class="dup-group-title">' + escapeHTML(group.name) + season + '</span>' +
      '<span class="dup-group-meta">' + escapeHTML(String(group.rows[0].type)) + ' · ' + group.rows.length + ' copies</span>' +
      (copyCount ? '<button class="try-btn dup-group-btn" type="button" data-group="' + index + '">Remove ' + copyCount + ' duplicate cop' + (copyCount > 1 ? 'ies' : 'y') + '</button>' : '') +
      '</div>';
    const rowHTML = group.rows.map(row => {
      const desc = dupFmtDate(row.watchDate) + ' · ' + (Number(row.screentime) || 0) + ' min · #' + row.row;
      const tag = row._dupCopy
        ? '<span class="dup-tag copy">duplicate of #' + row._dupOf + '</span>'
        : (hasCopies ? '<span class="dup-tag keep">keep</span>' : '');
      const del = row._dupCopy
        ? '<button class="try-btn admin-del-btn dup-del-btn" type="button" data-row="' + row.row + '" data-swipe-action data-swipe-label="Remove" data-swipe-tone="danger">Remove</button>'
        : '';
      return '<div class="dup-row" data-swipe-row data-swipe-full="off" data-swipe-label="Duplicate actions">' + tag + '<span>' + escapeHTML(desc) + '</span>' + del + '</div>';
    }).join('');
    return '<div class="dup-group">' + head + rowHTML + '</div>';
  };

  // Split the groups by whether they contain flagged copies, keeping the real
  // dupScanGroups index on each group's button for removeDupCopies.
  const hard = [], review = [];
  dupScanGroups.forEach((group, index) => {
    const html = renderGroup(group, index);
    (group.rows.some(r => r._dupCopy) ? hard : review).push(html);
  });

  if (!hard.length && !review.length) {
    container.innerHTML = '<div class="dup-clear">✓ No duplicates found. ' + rawData.length + ' titles scanned.</div>';
    return;
  }

  container.innerHTML =
    (hard.length ? '<div class="dup-sub">' + hard.length + ' group' + (hard.length > 1 ? 's' : '') + ' with duplicate copies</div>' : '') +
    hard.join('') +
    (review.length ? '<div class="dup-sub">Review: same title logged on different dates (a rewatch, or a wrong date)</div>' : '') +
    review.join('');
}

// Removes every flagged copy of one group, top row first so the row numbers of
// the remaining copies stay valid, then reloads so the watchlist is rescanned.
async function removeDupCopies(groupIndex, button) {
  const group = dupScanGroups[groupIndex];
  if (!group) return;
  const copies = group.rows.filter(row => row._dupCopy);
  if (!copies.length) return;
  const label = group.name + (group.seasonLabel ? ' · ' + group.seasonLabel : '');
  if (!window.confirm('Remove ' + copies.length + ' duplicate cop' + (copies.length > 1 ? 'ies' : 'y') + ' of "' + label + '"? The first copy is kept. This cannot be undone.')) return;
  const originalLabel = button ? button.textContent : '';
  if (button) { button.disabled = true; button.textContent = 'Removing…'; }
  // The element disappears if the user navigates mid-request; writing to a
  // stand-in object is then a harmless no-op instead of a TypeError.
  const msg = () => document.getElementById('admin-entry-msg') || { innerHTML: '' };
  try {
    for (const copy of copies.slice().sort((a, b) => b.row - a.row)) {
      const result = await requestAdminDelete(copy.row);
      if (result === null) return; // session expired - the login screen is already up
    }
    msg().innerHTML = '<div class="sf-success">Removed ' + copies.length + ' duplicate cop' + (copies.length > 1 ? 'ies' : 'y') + ' of "' + escapeHTML(label) + '". Reloading…</div>';
    reloading = true;
    setTimeout(() => reloadFresh(), 900);
  } catch (error) {
    msg().innerHTML = '<div class="sf-error">' + escapeHTML(error.message) + '. Some copies may already be removed. Reload the page to rescan.</div>';
  } finally {
    if (button) { button.disabled = false; button.textContent = originalLabel; }
  }
}

// ── DATABASE CLEANUP ──────────────────────────────────────────────────────
// The stored rows this page cannot otherwise reach: mapRows drops every row
// whose year reads as 0, so a row with no watch date and no watch time exists
// in the database but in no list, chart or search on the site. The scan reads
// the table itself (ids and timestamps included) and deleting here uses the
// same verified single-row delete as everywhere else. The row leaves the
// rendered list in place - nothing else on the page ever showed it, so no
// reload is needed.
async function scanInvalidRows() {
  const container = document.getElementById('admin-clean-results');
  const message = document.getElementById('admin-clean-msg');
  const button = document.getElementById('admin-clean-scan');
  if (!container || !button) return;
  button.disabled = true;
  button.textContent = 'Scanning…';
  message.textContent = '';
  try {
    const response = await fetch('/.netlify/functions/admin-entry', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ action: 'invalid' })
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401 && result.code === 'SESSION_INVALID') {
      expireAdminSession('Your admin session has ended.');
      return;
    }
    if (!response.ok) throw new Error(result.error || 'Unable to scan for invalid rows');
    adminCleanupRows = Array.isArray(result.rows) ? result.rows : [];
    renderInvalidRows();
  } catch (error) {
    message.innerHTML = '<div class="sf-error">' + escapeHTML(error.message) + '</div>';
    container.innerHTML = '';
  } finally {
    // Re-read: the session-expired path replaces the whole page.
    const stale = document.getElementById('admin-clean-scan');
    if (stale) { stale.disabled = false; stale.textContent = 'Scan for invalid rows'; }
  }
}

function renderInvalidRows() {
  const container = document.getElementById('admin-clean-results');
  if (!container) return;
  if (!adminCleanupRows.length) {
    container.innerHTML = '<div class="clean-clear">✓ No unreachable rows found - every stored title has a usable watch date.</div>';
    return;
  }
  const cell = value => escapeHTML(value === '' || value == null ? '-' : String(value));
  const added = value => value ? escapeHTML(String(value).slice(0, 19).replace('T', ' ')) : '-';
  const rows = adminCleanupRows.map(row =>
    '<tr>' +
      '<td class="clean-id">#' + escapeHTML(String(row.id)) + '</td>' +
      '<td class="clean-name">' + escapeHTML(row.name) + '</td>' +
      '<td>' + cell(row.season) + '</td>' +
      '<td>' + cell(row.type) + '</td>' +
      '<td>' + cell(row.genre) + '</td>' +
      '<td>' + cell(row.platform) + '</td>' +
      '<td>' + escapeHTML(String(row.episodes)) + '</td>' +
      '<td>' + escapeHTML(String(row.screentime)) + '</td>' +
      '<td class="clean-null">' + (row.watchDate ? escapeHTML(row.watchDate) : 'null') + '</td>' +
      '<td class="clean-added">' + added(row.createdAt) + '</td>' +
      '<td><button class="try-btn admin-del-btn admin-clean-del" type="button" data-row="' + escapeHTML(String(row.id)) + '">Delete</button></td>' +
    '</tr>'
  ).join('');
  container.innerHTML =
    '<div class="clean-sub">' + adminCleanupRows.length + ' unreachable row' + (adminCleanupRows.length === 1 ? '' : 's') + ' - no usable watch date</div>' +
    '<div class="clean-table-wrap"><table class="clean-table"><thead><tr>' +
      '<th>ID</th><th>Name</th><th>Season</th><th>Type</th><th>Genre</th><th>Platform</th>' +
      '<th>Eps</th><th>Mins</th><th>Watch date</th><th>Added (UTC)</th><th></th>' +
    '</tr></thead><tbody>' + rows + '</tbody></table></div>';
}

async function deleteInvalidRow(rowNumber, button) {
  const row = adminCleanupRows.find(item => item.id === rowNumber);
  const label = row ? '"' + row.name + '"' : 'this row';
  if (!window.confirm('Delete row #' + rowNumber + ' (' + label + ') from the database? This cannot be undone.')) return;
  const originalLabel = button ? button.textContent : '';
  if (button) { button.disabled = true; sayLabel(button, 'Deleting…'); }
  // The card can be replaced mid-request (session expiry rebuilds the page); a
  // missing message area is then a harmless no-op instead of a TypeError.
  const msg = () => document.getElementById('admin-clean-msg') || { innerHTML: '' };
  try {
    const result = await requestAdminDelete(rowNumber);
    if (result === null) return; // session expired - the login screen is already up
    adminCleanupRows = adminCleanupRows.filter(item => item.id !== rowNumber);
    renderInvalidRows();
    msg().innerHTML = '<div class="sf-success">Deleted row #' + escapeHTML(String(rowNumber)) +
      (row ? ' (' + escapeHTML(row.name) + ')' : '') + '. ' +
      (adminCleanupRows.length
        ? adminCleanupRows.length + ' unreachable row' + (adminCleanupRows.length === 1 ? '' : 's') + ' left.'
        : 'No unreachable rows left in this scan.') + '</div>';
  } catch (error) {
    msg().innerHTML = '<div class="sf-error">' + escapeHTML(error.message) + '</div>';
    if (button) { button.disabled = false; restLabel(button, originalLabel); }
  }
}

async function checkAdminName() {
  const input = document.getElementById('admin-name');
  const result = document.getElementById('admin-name-result');
  const button = document.getElementById('admin-check-name');
  const name = input.value.trim();
  if (!name) { result.textContent = 'Enter a title name first.'; input.focus(); return; }
  button.disabled = true;
  sayLabel(button, 'Checking…');
  result.textContent = '';
  try {
    if (!rawData.length) await loadData(true);
    if (loadFailed) throw new Error('watchlist unreachable');
    const query = name.toLowerCase();
    const matches = rawData.filter(item => item.name.toLowerCase().includes(query));
    if (!matches.length) {
      result.className = 'admin-name-result available';
      result.textContent = 'No matching title found. This title can be added.';
    } else {
      result.className = 'admin-name-result found';
      const details = matches.map((item, index) => {
        const season = item.season ? `Season ${escapeHTML(item.season)}` : '';
        const type = item.type ? escapeHTML(item.type) : '';
        const year = item.year ? escapeHTML(item.year) : '';
        const meta = [type, season, year].filter(Boolean).join(' · ');
        return `<div class="admin-match"><strong>Match ${index + 1}</strong><span>${meta || 'Existing title'}</span></div>`;
      }).join('');
      result.innerHTML = `<div>Found ${matches.length} matching entr${matches.length === 1 ? 'y' : 'ies'} in the watchlist.</div>${details}`;
    }
  } catch {
    result.className = 'admin-name-result found';
    result.textContent = 'Could not check the watchlist. Try again.';
  } finally {
    button.disabled = false;
    restLabel(button, 'Check watchlist');
  }
}

async function autofillAdminEntry() {
  const nameInput = document.getElementById('admin-name');
  const seasonInput = document.getElementById('admin-season');
  const result = document.getElementById('admin-name-result');
  const results = document.getElementById('admin-autofill-results');
  const button = document.getElementById('admin-autofill');
  const name = nameInput.value.trim();
  const season = seasonInput.value.trim();
  if (!name) { result.textContent = 'Enter a title name first.'; nameInput.focus(); return; }
  button.disabled = true;
  button.innerHTML = '<span class="autofill-spinner" aria-hidden="true"></span> Searching…';
  result.className = 'admin-name-result';
  result.textContent = 'Searching TMDB for "' + name + '"…';
  results.innerHTML = '';
  try {
    const typeSel = document.getElementById('admin-type');
    const query = new URLSearchParams({ title: name, action: 'search' });
    if (season) query.set('season', season);
    // The form knows the kind, so the list is filtered to it: a movie named
    // after a series (or the other way round) is the wrong row to offer.
    if (typeSel) query.set('type', typeSel.value === 'Movie' ? 'movie' : 'tv');
    const answer = await Shared.requestJSON('/.netlify/functions/tmdb-search?' + query.toString());
    const data = answer.data || {};
    if (!answer.ok) throw new Error(data.error || 'Could not find this title');
    const candidates = Array.isArray(data.results) ? data.results : [];
    if (!candidates.length) throw new Error('No matching title found for "' + name + '". Try a different spelling.');
    renderAutofillResults(candidates, name);
    result.textContent = candidates.length + (candidates.length === 1 ? ' match' : ' matches') + ' - pick the right one and its details are filled in. Nothing is saved yet.';
  } catch (error) {
    result.className = 'admin-name-result found';
    result.textContent = error.message || 'Autofill could not find this title. Please try again.';
  } finally {
    button.disabled = false;
    button.textContent = 'Autofill';
  }
}

// The matches Autofill found, newest verification first. Choosing one asks for
// ITS details by id - never by name again - so the fill describes the title the
// admin is looking at, not whichever one a re-search would rank first.
let autofillCandidates = [];

function renderAutofillResults(candidates, query) {
  autofillCandidates = candidates.slice();
  const box = document.getElementById('admin-autofill-results');
  if (!box) return;
  const yearOf = item => {
    const raw = String(item.year || '').trim();
    const y = raw.match(/\d{4}/);
    return y ? y[0] : '';
  };
  box.innerHTML = candidates.map(item => {
    const meta = [escapeHTML(String(item.type || '')), yearOf(item), escapeHTML(String(item.genre || ''))].filter(Boolean).join(' · ');
    return '<button class="try-btn admin-autofill-pick" type="button" data-media="' + escapeHTML(String(item.media_type || '')) + '" data-tmdb-id="' + escapeHTML(String(item.id || '')) + '">' +
      '<span class="admin-autofill-pick-main">' +
        '<span class="admin-autofill-pick-title">' + escapeHTML(String(item.title || '')) + '</span>' +
        (meta ? '<span class="admin-autofill-pick-meta">' + meta + '</span>' : '') +
      '</span>' +
      '<span class="admin-autofill-pick-go">Use</span>' +
    '</button>';
  }).join('');
  const first = box.querySelector('.admin-autofill-pick');
  if (first) first.focus({ preventScroll: true });
}

async function applyAutofillPick(mediaType, tmdbId) {
  const result = document.getElementById('admin-name-result');
  const results = document.getElementById('admin-autofill-results');
  const nameInput = document.getElementById('admin-name');
  const seasonInput = document.getElementById('admin-season');
  const button = document.getElementById('admin-autofill');
  const pick = autofillCandidates.find(item => String(item.id) === String(tmdbId) && item.media_type === mediaType);
  const name = (pick && pick.title) || nameInput.value.trim();
  const season = seasonInput ? seasonInput.value.trim() : '';
  if (!name || !tmdbId) return;
  button.disabled = true;
  button.innerHTML = '<span class="autofill-spinner" aria-hidden="true"></span> Fetching…';
  result.className = 'admin-name-result';
  result.textContent = 'Fetching details for "' + name + '"…';
  try {
    const query = new URLSearchParams({ title: name, action: 'details' });
    if (mediaType) query.set('media', mediaType);
    if (tmdbId) query.set('id', String(tmdbId));
    if (season) query.set('season', season);
    const answer = await Shared.requestJSON('/.netlify/functions/tmdb-search?' + query.toString());
    const data = answer.data || {};
    if (!answer.ok) throw new Error(data.error || 'Could not fetch this title');
    const kind = data.type === 'Movie' ? 'Movie' : 'Series/Show';
    // A season TMDB does not list yet answers with seasonOk: false, and then the
    // function's own fallbacks describe the WRONG thing: the whole series' episode
    // count (or a season count used as an episode count), and one episode's
    // runtime as the season's screentime. The fill-in-zeros path refuses that and
    // names the reason; this one used to write it into the form. Name, type and
    // genre are known either way, so those are still filled - the numbers are
    // left blank rather than wrong.
    const seasonKnown = kind === 'Movie' || data.seasonOk !== false;
    const fields = {
      'admin-name': data.name || name,
      'admin-type': kind,
      'admin-season': data.season || (kind === 'Movie' ? '' : season || '1'),
      'admin-genre': String(data.genre || 'Uncategorized').split(',')[0].trim()
    };
    // The lookup's provider can be a spelling the watchlist does not hold yet.
    // Fill it when TMDB names a real platform; "Unknown platform" means it had
    // none, so leave the field as the admin left it.
    const platform = String(data.platform || '').trim();
    const hasPlatform = Boolean(platform) && platform.toLowerCase() !== 'unknown platform';
    if (hasPlatform) fields['admin-platform'] = platform;
    if (seasonKnown) {
      fields['admin-episodes'] = data.episodes || (kind === 'Movie' ? 0 : 1);
      fields['admin-screentime'] = data.screentime || 0;
    }
    Object.entries(fields).forEach(([id, value]) => {
      const field = document.getElementById(id);
      if (!field || value === undefined) return;
      if (field.tagName === 'SELECT' && value && !Array.from(field.options).some(option => option.value === String(value))) {
        field.add(new Option(String(value), String(value)));
      }
      field.value = value;
      // The enhanced chips mirror the native select on a change event, which
      // setting .value alone never sends.
      if (field.tagName === 'SELECT') field.dispatchEvent(new Event('change', { bubbles: true }));
    });
    results.innerHTML = '';
    autofillCandidates = [];
    result.className = 'admin-name-result ' + (seasonKnown ? 'available' : 'found');
    const platformNote = hasPlatform
      ? 'Platform filled: ' + platform + '.'
      : 'TMDB gave no platform, so the field was left as it was.';
    result.textContent = seasonKnown
      ? 'Details filled from TMDB. Review them before saving. ' + platformNote
      : (hasPlatform ? 'Title, type, genre and platform' : 'Title, type and genre') +
        ' filled from TMDB. Episodes and screentime left blank - TMDB has no season ' +
        (data.season || season || '1') + ' listed for this show yet, and its fallback would count the whole series. Enter them yourself. ' + platformNote;
    const date = document.getElementById('admin-date');
    if (date) setTimeout(() => date.focus({ preventScroll: true }), 40);
  } catch (error) {
    result.className = 'admin-name-result found';
    result.textContent = error.message || 'Could not fetch this title. Please try again.';
  } finally {
    button.disabled = false;
    button.textContent = 'Autofill';
  }
}

// ── FILL IN ZEROS ─────────────────────────────────────────────────────────
// Quick-added future releases arrive with 0 episodes and 0 screentime, because
// at release-announcement time there is nothing to count yet. Once the watch
// date has arrived the numbers exist (TMDB lists the season's episodes and
// runtimes), so this re-fetches them and writes back ONLY what is still empty:
// episodes, screentime, and a blank genre. Anything typed stays, and a row the
// lookup cannot describe honestly is skipped, never guessed into.
// A season number typed as "S6" or "Season 6" is dug back out to digits - the
// lookup only understands a bare number and silently falls back to season 1.
function zeroSeasonParam(value) {
  const match = String(value || '').match(/\d{1,2}/);
  return match ? match[0] : '';
}
// The day count uses local midnights on both sides: a watch date is a calendar
// day, not a UTC instant. Rows dated in the future are attempted too - a season
// TMDB already lists (The Rookie S8 months before its January premiere) fills
// fine; one it does not list yet comes back as "not listed yet" to try again.
function zeroEntries() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const out = { zeros: 0, eligible: [], noDate: 0, list: [] };
  rawData.forEach(row => {
    if (Number(row.screentime) > 0) return;
    out.zeros++;
    const at = Shared.parseDate(row.watchDate);
    const state = !at ? 'nodate' : at.getTime() > today ? 'upcoming' : 'ready';
    out.list.push({ row, state });
    if (state === 'nodate') out.noDate++;
    else out.eligible.push(row);
  });
  return out;
}
function zeroPendingLine(entry, busy) {
  const when = entry.row.watchDate ? shortDate(entry.row.watchDate) : '';
  const date = when ? escapeHTML(when + (entry.row.year ? ' ' + entry.row.year : '')) : 'no date';
  const tag = entry.state === 'ready' ? 'ready' : entry.state === 'upcoming' ? 'upcoming' : 'left out';
  // A dated row gets its own Fill button, so one title can be filled without
  // touching the other zeros. A dateless row has nothing to look up, and a
  // bulk run paints its pending lines with the buttons already down.
  const fill = entry.state === 'nodate' ? '' :
    ' <button class="admin-zero-one" type="button" data-row="' + entry.row.row + '"' + (busy ? ' disabled' : '') + ' aria-label="Fill numbers for ' + escapeHTML(entry.row.name) + '">Fill</button>';
  return '<div class="admin-zero-line"><strong>' + escapeHTML(entry.row.name) + '</strong> - 0 eps · 0 mins · ' + date + ' · ' + tag + fill + '</div>';
}
function paintZeroCount(fresh) {
  const box = document.getElementById('admin-zero-count');
  const button = document.getElementById('admin-zero-fill');
  if (!box || !button) return;
  // If the watchlist hasn't loaded yet, load it now so the count is accurate.
  if (!rawData.length) {
    box.innerHTML = loadingLineHTML('Loading watchlist…');
    button.disabled = true;
    loadData(true).then(() => paintZeroCount(fresh));
    return;
  }
  const { zeros, eligible, list } = zeroEntries();
  box.textContent = zeros === 0
    ? 'Nothing at 0 screentime - every title has its numbers.'
    : zeros + (zeros === 1 ? ' title' : ' titles') + ' at 0 screentime · ' + eligible.length + ' can be tried';
  button.disabled = eligible.length === 0;
  button.textContent = eligible.length === 0 ? 'Fill them in' : 'Fill ' + eligible.length + (eligible.length === 1 ? ' title' : ' titles');
  // The pending list paints on a fresh card only: after a run the results box
  // holds per-row outcomes, and recounting must not paint over them.
  if (fresh) {
    const results = document.getElementById('admin-zero-results');
    // The arrow keeps map's index out of zeroPendingLine's busy argument.
    if (results) results.innerHTML = list.map(entry => zeroPendingLine(entry)).join('');
  }
}
// One row's refill: look the title up again and, when the answer describes the
// row honestly, save it as an update. Returns a short status for the summary.
async function lookupZeroEntry(row) {
  const wantMovie = String(row.type || '').toLowerCase() === 'movie';
  // A series row without a season number has no season to ask for, and the
  // lookup would silently answer season 1 - wrong numbers filed without a
  // word. Skipped until a season is on the row.
  if (!wantMovie && !zeroSeasonParam(row.season)) return { status: 'no-season-number' };
  const query = new URLSearchParams({ title: row.name, type: wantMovie ? 'movie' : 'tv' });
  if (!wantMovie) {
    const season = zeroSeasonParam(row.season);
    if (season) query.set('season', season);
  }
  let data;
  try {
    const answer = await Shared.requestJSON('/.netlify/functions/tmdb-search?' + query.toString());
    if (!answer.ok) return { status: 'lookup-failed' };
    data = answer.data || {};
  } catch (error) {
    return { status: 'lookup-failed' };
  }
  // A same-named film must never fill a series row or vice versa.
  if ((data.type === 'Movie') !== wantMovie) return { status: 'mismatch' };
  const patch = {};
  if (!wantMovie && !(Number(row.episodes) > 0)) {
    // Without the season payload the count falls back to the whole series
    // (see seasonOk), which must never land in a season row.
    if (!data.seasonOk) return { status: 'no-season' };
    if (Number(data.episodes) > 0) patch.episodes = Number(data.episodes);
  }
  if (!(Number(row.screentime) > 0) && Number(data.screentime) > 0) {
    if (!wantMovie && !data.seasonOk) return { status: 'no-season' };
    patch.screentime = Math.round(Number(data.screentime));
  }
  let genre = '';
  if (!row.genre && data.genre && data.genre !== 'Uncategorized' && data.genre !== 'Unknown') genre = String(data.genre).split(',')[0].trim();
  if (!Object.keys(patch).length && !genre) return { status: 'nothing-new' };
  const payload = {
    action: 'update',
    row: row.row,
    name: row.name,
    season: row.season || '',
    type: wantMovie ? 'Movie' : 'Series/Show',
    genre: genre || row.genre || '',
    platform: row.platform || '',
    episodes: patch.episodes !== undefined ? patch.episodes : Number(row.episodes) || 0,
    screentime: patch.screentime !== undefined ? patch.screentime : Number(row.screentime) || 0,
    watchDate: row.watchDate || '',
  };
  try {
    const response = await fetch('/.netlify/functions/admin-entry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(payload) });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401 && result.code === 'SESSION_INVALID') return { status: 'session' };
    if (!response.ok) return { status: 'save-failed' };
  } catch (error) {
    return { status: 'save-failed' };
  }
  return { status: 'filled', patch, genre };
}
function zeroLine(row, text, action) {
  return '<div class="admin-zero-line"><strong>' + escapeHTML(row.name) + '</strong> - ' + text + (action || '') + '</div>';
}
let zeroFillRunning = false;
// One busy state for both fill paths: the row buttons go down together, and the
// bulk button stays down until paintZeroCount() restores it from the count.
function setZeroBusy(on) {
  zeroFillRunning = on;
  document.querySelectorAll('.admin-zero-one').forEach(button => { button.disabled = on; });
  const bulk = document.getElementById('admin-zero-fill');
  if (bulk && on) bulk.disabled = true;
}
// The words one lookup's outcome gets in the results box, shared by the bulk
// run and a single row's Fill button.
function zeroOutcomeText(outcome) {
  if (outcome.status === 'filled') {
    const bits = [];
    if (outcome.patch.episodes) bits.push(outcome.patch.episodes + ' eps');
    if (outcome.patch.screentime) bits.push(outcome.patch.screentime + ' mins');
    if (outcome.genre) bits.push(outcome.genre);
    return '✓ ' + bits.join(' · ');
  }
  if (outcome.status === 'mismatch') return 'skipped - the lookup found the film version, not the series (or vice versa)';
  if (outcome.status === 'no-season') return 'skipped - that season is not listed yet';
  if (outcome.status === 'no-season-number') return 'skipped - add a season number to fill a series';
  if (outcome.status === 'nothing-new') return 'skipped - nothing new to fill';
  return 'could not be refilled right now';
}
async function fillZeroEntries(button) {
  if (zeroFillRunning) return;
  const box = document.getElementById('admin-zero-results');
  const started = zeroEntries();
  // Every dated zero is attempted, in list order; dateless rows stay as their
  // pending lines. Outcomes replace lines in place, so a row never moves while
  // the run paints around it.
  const jobs = started.list
    .map((entry, index) => ({ row: entry.row, index }))
    .filter((job, i) => started.list[i].state !== 'nodate');
  if (!jobs.length) return;
  setZeroBusy(true);
  const lines = started.list.map(entry => zeroPendingLine(entry, true));
  let next = 0;
  let filled = 0;
  let stopped = false;
  const paint = () => {
    if (box) box.innerHTML = '<div class="admin-zero-line">Filling ' + next + ' of ' + jobs.length + '…</div>' + lines.join('');
  };
  paint();
  // Three at a time: each lookup costs the function up to four upstream calls,
  // and a burst of fifty would come back as 429s.
  const worker = async () => {
    while (next < jobs.length && !stopped) {
      const job = jobs[next++];
      const outcome = await lookupZeroEntry(job.row);
      // The session died mid-run: the login screen replaces this page, so stop
      // quietly instead of writing into a DOM that is gone.
      if (outcome.status === 'session') {
        stopped = true;
        expireAdminSession('Your admin session has ended.');
        return;
      }
      if (outcome.status === 'filled') filled++;
      lines[job.index] = zeroLine(job.row, zeroOutcomeText(outcome));
      paint();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (stopped) { setZeroBusy(false); return; }
  const summary = 'Filled ' + filled + ' of ' + jobs.length + ' attempted' +
    (started.noDate ? ' · ' + started.noDate + ' left out (no usable date)' : '') + '.';
  if (box) box.innerHTML = '<div class="sf-success">' + escapeHTML(summary) + '</div>' + lines.join('');
  // Re-read past the CDN cache: the watchlist endpoint caches for five
  // minutes, and a plain re-read would keep showing the pre-fill zeros - the
  // filled rows would come straight back into this list.
  try { await loadData(true, true); } catch (e) {}
  paintZeroCount(false);
  setZeroBusy(false);
}

// One row on its own: the same lookup and save the bulk run uses, so a single
// title can be filled without touching the other zeros.
async function fillOneZero(button) {
  if (zeroFillRunning) return;
  const id = Number(button.dataset.row);
  const row = rawData.find(entry => entry.row === id);
  if (!row) return;
  setZeroBusy(true);
  button.textContent = 'Filling…';
  const outcome = await lookupZeroEntry(row);
  if (outcome.status === 'session') { setZeroBusy(false); expireAdminSession('Your admin session has ended.'); return; }
  const line = button.closest('.admin-zero-line');
  if (line) {
    if (outcome.status === 'filled') {
      line.outerHTML = zeroLine(row, zeroOutcomeText(outcome));
    } else {
      // A skip leaves the row at zero, so keep a button to try it again.
      line.outerHTML = zeroLine(row, zeroOutcomeText(outcome),
        ' <button class="admin-zero-one" type="button" data-row="' + id + '" aria-label="Try filling ' + escapeHTML(row.name) + ' again">Try again</button>');
    }
  }
  try { await loadData(true, true); } catch (e) {}
  paintZeroCount(false);
  setZeroBusy(false);
}

// ── MISSING FIELDS ────────────────────────────────────────────────────────
// Scans the rows the Admin page already holds for gaps, and prepares fills from
// the TMDB details lookup. Fill and Fill all only stage values in the card - no
// request is sent to the entry service until Save changes is clicked.
const MISSING_FIELD_LABELS = {
  genre: 'genre', platform: 'platform', year: 'year', season: 'season',
  episodes: 'episodes', screentime: 'screentime', rating: 'rating'
};
let missingFieldRows = [];
let missingFieldResults = new Map();
let missingFieldNotice = '';
let missingFieldBusy = false;
let missingFieldProgress = '';
let missingFieldManualDrafts = new Map();

function missingFieldGaps(row) {
  const movie = String(row.type || '').toLowerCase() === 'movie';
  const gaps = [];
  if (!String(row.genre || '').trim()) gaps.push('genre');
  if (!String(row.platform || '').trim()) gaps.push('platform');
  if (!(Number(row.year) > 0)) gaps.push('year');
  if (!movie && !String(row.season || '').trim()) gaps.push('season');
  if (!movie && !(Number(row.episodes) > 0)) gaps.push('episodes');
  if (!(Number(row.screentime) > 0)) gaps.push('screentime');
  if (!(Number(row.rating) > 0)) gaps.push('rating');
  return gaps;
}

function missingFieldEntries(rows) {
  const entries = [];
  (rows || []).forEach(row => {
    const gaps = missingFieldGaps(row);
    if (gaps.length) entries.push({ row, gaps });
  });
  return entries;
}

// What the lookup can try, and what this card cannot fill. A show without a
// season number has no safe season to ask TMDB for, so its season, episodes and
// screentime stay manual until the season is typed in. The details lookup has
// no release year or rating, so those are named as not fillable here.
function missingFieldPlan(row, gaps) {
  const movie = String(row.type || '').toLowerCase() === 'movie';
  const hasSeason = Boolean(zeroSeasonParam(row.season));
  const lookup = [];
  const manual = {};
  gaps.forEach(field => {
    if (field === 'year') manual.year = 'year: TMDB details do not include a release year';
    else if (field === 'rating') manual.rating = 'rating: use Autofill and save all, or Load all ratings on /data';
    else if (field === 'season') manual.season = 'season: enter the season number yourself';
    else if ((field === 'episodes' || field === 'screentime') && !movie && !hasSeason) manual[field] = field + ': add a season number first';
    else lookup.push(field);
  });
  return { lookup, manual };
}

function missingFieldTryable(entry) {
  return missingFieldPlan(entry.row, entry.gaps).lookup.length > 0;
}

// The gaps "Autofill and save all" will try: every missing field TMDB can
// answer. A year is never filled from TMDB (the tracker's year is the watch
// year, and the details lookup has no watch year).
function missingFieldAutoTryable(entry) {
  return entry.gaps.some(field => field !== 'year');
}

function missingFieldStaged() {
  return missingFieldRows
    .map(entry => ({ entry, outcome: missingFieldResults.get(entry.row.row) }))
    .filter(item => item.outcome && Object.keys(item.outcome.changes || {}).length > 0);
}

function resetMissingFieldCard() {
  missingFieldRows = [];
  missingFieldResults = new Map();
  missingFieldManualDrafts = new Map();
  missingFieldNotice = '';
  missingFieldBusy = false;
  missingFieldProgress = '';
  const count = document.getElementById('admin-missing-count');
  if (count) count.textContent = 'Click Scan to look for missing fields.';
  const scan = document.getElementById('admin-missing-scan');
  if (scan) scan.disabled = false;
  const autofill = document.getElementById('admin-missing-autofill');
  if (autofill) { autofill.disabled = true; autofill.textContent = 'Autofill and save all'; }
  const fillAll = document.getElementById('admin-missing-fill-all');
  if (fillAll) { fillAll.disabled = true; fillAll.textContent = 'Fill all'; }
  const save = document.getElementById('admin-missing-save');
  if (save) { save.disabled = true; save.textContent = 'Save changes'; }
  const results = document.getElementById('admin-missing-results');
  if (results) results.innerHTML = '';
}

function missingFieldLineHTML(entry) {
  const { row, gaps } = entry;
  const plan = missingFieldPlan(row, gaps);
  const outcome = missingFieldResults.get(row.row);
  const labels = gaps.map(key => MISSING_FIELD_LABELS[key] || key).join(', ');
  const meta = ['#' + row.row, row.type, row.season ? 'Season ' + row.season : ''].filter(Boolean).join(' · ');
  const changes = (outcome && outcome.changes) || {};
  const changeKeys = Object.keys(changes);
  const buttonLabel = outcome ? (changeKeys.length ? 'Fill again' : 'Try again') : 'Fill';
  const disabled = missingFieldBusy ? ' disabled' : '';
  const button = '<button class="admin-missing-one" type="button" data-row="' + escapeHTML(String(row.row)) + '"' +
    (missingFieldBusy || !plan.lookup.length ? ' disabled' : '') +
    ' aria-label="Fill missing fields for ' + escapeHTML(row.name) + '">' + buttonLabel + '</button>';
  // Edit loads the row into the Edit a Title form above, the same way the
  // search result's Edit button does. The row and its inputs stay in place.
  const editButton = '<button class="admin-missing-edit" type="button" data-row="' + escapeHTML(String(row.row)) + '"' +
    disabled + ' aria-label="Edit ' + escapeHTML(row.name) + '">Edit</button>';
  let detail = '';
  if (outcome) {
    if (changeKeys.length) {
      detail += '<div class="admin-missing-note admin-missing-ready">Ready to save (not written yet): ' +
        escapeHTML(changeKeys.map(key => key + ': ' + changes[key]).join(' · ')) + '</div>';
    }
    const reasons = Object.values(outcome.reasons || {});
    if (reasons.length) detail += '<div class="admin-missing-note">Not filled - ' + escapeHTML(reasons.join('; ')) + '</div>';
  } else {
    const reasons = Object.values(plan.manual || {});
    if (reasons.length) detail += '<div class="admin-missing-note">Not filled here - ' + escapeHTML(reasons.join('; ')) + '</div>';
  }
  if (gaps.includes('rating')) {
    detail += '<div class="admin-missing-note"><a class="admin-missing-link" href="/data">Open /data → Load all ratings</a></div>';
  }
  let manual = '';
  if (gaps.includes('season')) {
    const draft = missingFieldManualDrafts.get(row.row + ':season') || {};
    manual += '<div class="admin-missing-manual">' +
      '<input class="admin-missing-manual-input" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="3" placeholder="Season number" aria-label="Season number for ' + escapeHTML(row.name) + '" data-field="season" value="' + escapeHTML(String(draft.value || '')) + '"' + disabled + '>' +
      '<button class="admin-missing-manual-save" type="button" data-row="' + escapeHTML(String(row.row)) + '" data-field="season" aria-label="Save season number for ' + escapeHTML(row.name) + '"' + disabled + '>Save season</button>' +
      '</div>' +
      (draft.error ? '<div class="admin-missing-note admin-missing-manual-error">' + escapeHTML(draft.error) + '</div>' : '');
  }
  if (gaps.includes('screentime')) {
    const draft = missingFieldManualDrafts.get(row.row + ':screentime') || {};
    manual += '<div class="admin-missing-manual">' +
      '<input class="admin-missing-manual-input" type="number" min="1" max="100000" inputmode="numeric" placeholder="Runtime in minutes" aria-label="Runtime in minutes for ' + escapeHTML(row.name) + '" data-field="screentime" value="' + escapeHTML(String(draft.value || '')) + '"' + disabled + '>' +
      '<button class="admin-missing-manual-save" type="button" data-row="' + escapeHTML(String(row.row)) + '" data-field="screentime" aria-label="Save runtime for ' + escapeHTML(row.name) + '"' + disabled + '>Save runtime</button>' +
      '</div>' +
      (draft.error ? '<div class="admin-missing-note admin-missing-manual-error">' + escapeHTML(draft.error) + '</div>' : '');
  }
  return '<div class="admin-zero-line admin-missing-line" data-missing-row="' + escapeHTML(String(row.row)) + '">' +
    '<strong>' + escapeHTML(row.name) + '</strong> <span class="admin-missing-meta">' + escapeHTML(meta) + '</span> - missing: ' + escapeHTML(labels) + button + editButton + detail + manual + '</div>';
}

function paintMissingFieldCard() {
  const count = document.getElementById('admin-missing-count');
  const scan = document.getElementById('admin-missing-scan');
  const autofill = document.getElementById('admin-missing-autofill');
  const fillAll = document.getElementById('admin-missing-fill-all');
  const save = document.getElementById('admin-missing-save');
  const results = document.getElementById('admin-missing-results');
  if (!count || !scan || !fillAll || !save || !results) return;
  const tryable = missingFieldRows.filter(missingFieldTryable).length;
  const autoTryable = missingFieldRows.filter(missingFieldAutoTryable).length;
  const staged = missingFieldStaged().length;
  // Two different counts, each named for the button it belongs to: Autofill
  // and save all tries every row with a gap it can answer (rating included),
  // while Fill and Fill all only ask the details lookup (rating, year and a
  // season without a number stay manual there).
  let summary = missingFieldRows.length === 0
    ? '✓ No missing fields in ' + rawData.length + ' titles scanned.'
    : missingFieldRows.length + (missingFieldRows.length === 1 ? ' title' : ' titles') + ' with missing fields · ' +
      autoTryable + ' can be tried with Autofill and save all · ' + tryable + ' can be filled with Fill';
  if (missingFieldNotice) summary = missingFieldNotice + ' ' + summary;
  if (missingFieldBusy && missingFieldProgress) summary += ' · ' + missingFieldProgress;
  count.textContent = summary;
  scan.disabled = missingFieldBusy;
  if (autofill) {
    autofill.disabled = missingFieldBusy || autoTryable === 0;
    autofill.textContent = missingFieldBusy ? 'Working…' : 'Autofill and save all' + (autoTryable ? ' (' + autoTryable + ')' : '');
  }
  fillAll.disabled = missingFieldBusy || tryable === 0;
  fillAll.textContent = missingFieldBusy ? (missingFieldProgress.indexOf('Saving') === 0 ? 'Saving…' : 'Filling…') : 'Fill all' + (tryable ? ' (' + tryable + ')' : '');
  save.disabled = missingFieldBusy || staged === 0;
  save.textContent = 'Save changes' + (staged ? ' (' + staged + ')' : '');
  results.innerHTML = missingFieldRows.map(missingFieldLineHTML).join('');
}

function scanMissingFieldCard() {
  if (missingFieldBusy) return;
  if (!rawData.length) {
    const count = document.getElementById('admin-missing-count');
    if (count) count.innerHTML = loadingLineHTML('Loading watchlist…');
    loadData(true).then(scanMissingFieldCard);
    return;
  }
  missingFieldRows = missingFieldEntries(rawData);
  missingFieldResults = new Map();
  missingFieldManualDrafts = new Map();
  missingFieldNotice = '';
  paintMissingFieldCard();
}

// A season number or runtime typed on one row. These two are facts TMDB cannot
// always supply (an unlisted season, or a title with no runtime at all), so the
// admin enters them by hand and the row is saved at once through the same write
// path the form uses. Empty or out-of-range values are refused, never stored.
function missingFieldManualValue(field, rawValue) {
  const text = String(rawValue == null ? '' : rawValue).trim();
  if (field === 'season') {
    const match = text.match(/^(?:s(?:eason)?\s*)?(\d{1,3})$/i);
    const number = match ? Number(match[1]) : NaN;
    if (!match || !Number.isInteger(number) || number < 1 || number > 99) {
      return { error: 'Enter a season number from 1 to 99.' };
    }
    return { value: String(number) };
  }
  const number = Number(text);
  if (!text || !Number.isFinite(number) || !Number.isInteger(number) || number < 1 || number > 100000) {
    return { error: 'Enter runtime in whole minutes, from 1 to 100000.' };
  }
  return { value: number };
}

async function saveMissingFieldManual(rowId, field, rawValue) {
  if (missingFieldBusy) return;
  if (field !== 'season' && field !== 'screentime') return;
  const entry = missingFieldRows.find(item => item.row.row === rowId);
  if (!entry) return;
  const row = entry.row;
  const key = rowId + ':' + field;
  const parsed = missingFieldManualValue(field, rawValue);
  if (parsed.error) {
    missingFieldManualDrafts.set(key, { value: String(rawValue == null ? '' : rawValue), error: parsed.error });
    missingFieldNotice = '';
    paintMissingFieldCard();
    return;
  }
  const stored = row.stored || {
    name: row.name, season: row.season, type: row.type, genre: row.genre, platform: row.platform,
    episodes: row.episodes, screentime: row.screentime, watchDate: row.watchDate
  };
  const changes = field === 'season' ? { season: parsed.value } : { screentime: parsed.value };
  const payload = Object.assign({ action: 'update', row: rowId }, AdminWrite.mergeStored(stored, changes));
  const clash = AdminWrite.findDuplicates(rawData, payload, rowId);
  if (clash.exact.length) {
    const label = field === 'season' ? 'season' : 'runtime';
    missingFieldManualDrafts.set(key, {
      value: String(rawValue == null ? '' : rawValue),
      error: 'That ' + label + ' would duplicate row #' + clash.exact[0].row + '. Nothing was saved.'
    });
    missingFieldNotice = '';
    paintMissingFieldCard();
    return;
  }
  missingFieldManualDrafts.set(key, { value: String(rawValue == null ? '' : rawValue), error: '' });
  missingFieldBusy = true;
  missingFieldNotice = '';
  missingFieldProgress = field === 'season' ? 'Saving season…' : 'Saving runtime…';
  paintMissingFieldCard();
  const outcome = await AdminWrite.send(payload);
  if (outcome.expired) {
    missingFieldBusy = false;
    missingFieldProgress = '';
    expireAdminSession('Your admin session has ended.');
    return;
  }
  if (!outcome.ok || outcome.duplicate) {
    missingFieldBusy = false;
    missingFieldProgress = '';
    const error = outcome.duplicate
      ? 'That ' + (field === 'season' ? 'season' : 'runtime') + ' would duplicate row #' + outcome.rowNumber + '. Nothing was saved.'
      : (outcome.error || 'Could not save this row.');
    missingFieldManualDrafts.set(key, { value: String(rawValue == null ? '' : rawValue), error });
    paintMissingFieldCard();
    return;
  }
  missingFieldManualDrafts.delete(key);
  try { await loadData(true, true); } catch (e) {}
  missingFieldBusy = false;
  missingFieldProgress = '';
  missingFieldResults.delete(rowId);
  missingFieldRows = missingFieldEntries(rawData);
  missingFieldNotice = '✓ Saved ' + (field === 'season' ? 'season ' + parsed.value : 'runtime ' + parsed.value + ' mins') + ' for ' + row.name + '.';
  paintMissingFieldCard();
}

async function missingFieldLookup(row, gaps) {
  const plan = missingFieldPlan(row, gaps);
  if (!plan.lookup.length) return { changes: {}, filled: [], reasons: plan.manual };
  const wantMovie = String(row.type || '').toLowerCase() === 'movie';
  const season = zeroSeasonParam(row.season);
  const query = new URLSearchParams({ title: row.name, type: wantMovie ? 'movie' : 'tv' });
  if (!wantMovie && season) query.set('season', season);
  let data;
  try {
    const answer = await Shared.requestJSON('/.netlify/functions/tmdb-search?' + query.toString());
    if (!answer.ok) throw new Error('lookup failed');
    data = answer.data || {};
  } catch (error) {
    const reasons = Object.assign({}, plan.manual);
    plan.lookup.forEach(field => { reasons[field] = field + ': TMDB lookup failed - try again'; });
    return { changes: {}, filled: [], reasons };
  }
  if ((data.type === 'Movie') !== wantMovie) {
    const reasons = Object.assign({}, plan.manual);
    plan.lookup.forEach(field => { reasons[field] = field + ': TMDB found the other kind (film or show)'; });
    return { changes: {}, filled: [], reasons };
  }
  const changes = {};
  const filled = [];
  const reasons = Object.assign({}, plan.manual);
  plan.lookup.forEach(field => {
    if (field === 'genre') {
      const genre = String(data.genre || '').split(',')[0].trim();
      if (genre && genre !== 'Uncategorized' && genre !== 'Unknown') { changes.genre = genre; filled.push('genre'); }
      else reasons.genre = 'genre: TMDB has no genre for this title';
    } else if (field === 'platform') {
      const platform = String(data.platform || '').trim();
      if (platform && platform.toLowerCase() !== 'unknown platform') { changes.platform = platform; filled.push('platform'); }
      else reasons.platform = 'platform: TMDB has no platform for this title';
    } else if (field === 'episodes') {
      if (!data.seasonOk) reasons.episodes = 'episodes: that season is not listed by TMDB yet';
      else if (Number(data.episodes) > 0) { changes.episodes = Number(data.episodes); filled.push('episodes'); }
      else reasons.episodes = 'episodes: TMDB lists no episode count for this season';
    } else if (field === 'screentime') {
      if (!data.seasonOk) reasons.screentime = 'screentime: that season is not listed by TMDB yet';
      else if (Number(data.screentime) > 0) { changes.screentime = Math.round(Number(data.screentime)); filled.push('screentime'); }
      else reasons.screentime = 'screentime: TMDB has no runtime for ' + (wantMovie ? 'this title' : 'this season');
    }
  });
  return { changes, filled, reasons };
}

async function fillOneMissingField(rowId) {
  if (missingFieldBusy) return;
  const entry = missingFieldRows.find(item => item.row.row === rowId);
  if (!entry) return;
  const plan = missingFieldPlan(entry.row, entry.gaps);
  missingFieldNotice = '';
  if (!plan.lookup.length) {
    missingFieldResults.set(rowId, { changes: {}, filled: [], reasons: plan.manual });
    paintMissingFieldCard();
    return;
  }
  missingFieldBusy = true;
  missingFieldProgress = 'Filling 1 row…';
  paintMissingFieldCard();
  const outcome = await missingFieldLookup(entry.row, entry.gaps);
  missingFieldBusy = false;
  missingFieldProgress = '';
  missingFieldResults.set(rowId, outcome);
  paintMissingFieldCard();
}

async function fillAllMissingFields() {
  if (missingFieldBusy) return;
  const jobs = missingFieldRows.filter(missingFieldTryable);
  if (!jobs.length) return;
  missingFieldBusy = true;
  missingFieldNotice = '';
  let done = 0;
  missingFieldProgress = 'Filling 0 of ' + jobs.length + '…';
  paintMissingFieldCard();
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const entry = jobs[next++];
      const outcome = await missingFieldLookup(entry.row, entry.gaps);
      missingFieldResults.set(entry.row.row, outcome);
      done++;
      missingFieldProgress = 'Filling ' + done + ' of ' + jobs.length + '…';
      paintMissingFieldCard();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  missingFieldBusy = false;
  missingFieldProgress = '';
  paintMissingFieldCard();
}

// One row's real values for the autofill-and-save run. The details lookup
// answers genre, platform, episodes, runtime and - for a show with no season
// number - the one real TMDB season whose episode count (and runtime, when
// seasons tie) matches the row. The light lookup answers the rating and stores
// it on the server, the same path Load all ratings uses. Anything TMDB cannot
// answer stays out of `changes` and keeps a plain reason.
async function missingFieldAutoLookup(row, gaps, state) {
  const wantMovie = String(row.type || '').toLowerCase() === 'movie';
  const changes = {};
  const filled = [];
  const reasons = {};
  if (gaps.includes('year')) reasons.year = 'year: TMDB details do not include a release year';
  const detailFields = gaps.filter(field => field !== 'rating' && field !== 'year');
  if (detailFields.length) {
    const season = zeroSeasonParam(row.season);
    const query = new URLSearchParams({ title: row.name, type: wantMovie ? 'movie' : 'tv' });
    if (!wantMovie && season) query.set('season', season);
    if (!wantMovie && !season) {
      if (Number(row.episodes) > 0) query.set('matchEpisodes', String(Number(row.episodes)));
      if (Number(row.screentime) > 0) query.set('matchScreentime', String(Math.round(Number(row.screentime))));
      // The watch date lets TMDB rule out a season that had not aired yet.
      const watched = AdminWrite.toISODate(row.watchDate);
      if (/^\d{4}-\d{2}-\d{2}$/.test(watched)) query.set('watched', watched);
    }
    let answer;
    try {
      answer = await Shared.requestJSON('/.netlify/functions/tmdb-search?' + query.toString());
    } catch (error) {
      answer = { ok: false, status: 0 };
    }
    if (!answer.ok) {
      const limited = answer.status === 429;
      if (limited) state.limited = true;
      detailFields.forEach(field => {
        reasons[field] = field + (limited ? ': TMDB lookup limit reached - try again later' : ': TMDB lookup failed - try again');
      });
    } else {
      const data = answer.data || {};
      if ((data.type === 'Movie') !== wantMovie) {
        detailFields.forEach(field => { reasons[field] = field + ': TMDB found the other kind (film or show)'; });
      } else {
        let resolvedSeason = season;
        if (!wantMovie && !season && gaps.includes('season')) {
          const seasons = Array.isArray(data.seasons) ? data.seasons : [];
          if (!seasons.length) {
            reasons.season = 'season: TMDB lists no seasons for this title';
          } else if (Number(data.resolvedSeason) > 0) {
            resolvedSeason = String(Number(data.resolvedSeason));
            changes.season = resolvedSeason;
            filled.push('season');
          } else if (!(Number(row.episodes) > 0)) {
            reasons.season = 'season: add the episode count first so TMDB can match one season';
          } else if (!seasons.some(item => Number(item.episodes) === Number(row.episodes))) {
            reasons.season = 'season: no TMDB season has ' + Number(row.episodes) + ' episodes';
          } else {
            reasons.season = 'season: TMDB has more than one season that fits this row - enter the season number yourself';
          }
        }
        const seasonKnown = wantMovie || Boolean(zeroSeasonParam(resolvedSeason || row.season));
        detailFields.forEach(field => {
          if (field === 'season') return;
          if (field === 'genre') {
            const genre = String(data.genre || '').split(',')[0].trim();
            if (genre && genre !== 'Uncategorized' && genre !== 'Unknown') { changes.genre = genre; filled.push('genre'); }
            else reasons.genre = 'genre: TMDB has no genre for this title';
          } else if (field === 'platform') {
            const platform = String(data.platform || '').trim();
            if (platform && platform.toLowerCase() !== 'unknown platform') { changes.platform = platform; filled.push('platform'); }
            else reasons.platform = 'platform: TMDB has no platform for this title';
          } else if (field === 'episodes') {
            if (!seasonKnown) reasons.episodes = 'episodes: a TMDB season number must be found first';
            else if (!data.seasonOk) reasons.episodes = 'episodes: that season is not listed by TMDB yet';
            else if (Number(data.episodes) > 0) { changes.episodes = Number(data.episodes); filled.push('episodes'); }
            else reasons.episodes = 'episodes: TMDB lists no episode count for this season';
          } else if (field === 'screentime') {
            if (!seasonKnown) reasons.screentime = 'screentime: a TMDB season number must be found first';
            else if (!data.seasonOk) reasons.screentime = 'screentime: that season is not listed by TMDB yet';
            else if (Number(data.screentime) > 0) { changes.screentime = Math.round(Number(data.screentime)); filled.push('screentime'); }
            else reasons.screentime = 'screentime: TMDB has no runtime for ' + (wantMovie ? 'this title' : 'this season');
          }
        });
      }
    }
  }
  if (gaps.includes('rating')) {
    // v=2: the server now searches the cleaned title, and a day-long edge cache
    // of an older answer would otherwise hide the rating for this row.
    const params = new URLSearchParams({ light: '1', row: String(Number(row.row)), title: row.name, type: wantMovie ? 'movie' : 'tv', v: '2' });
    let answer;
    try {
      answer = await Shared.requestJSON('/.netlify/functions/tmdb-search?' + params.toString());
    } catch (error) {
      answer = { ok: false, status: 0 };
    }
    if (!answer.ok) {
      const limited = answer.status === 429;
      if (limited) state.limited = true;
      reasons.rating = 'rating: ' + (limited ? 'TMDB lookup limit reached - try again later' : 'TMDB lookup failed - try again');
    } else {
      const rating = Number(answer.data && answer.data.rating);
      if (rating > 0) {
        // The light lookup stores the rating on the row itself. It is only a
        // saved field when the store confirmed the write; a rating that came
        // back without that confirmation is reported, never counted.
        if (answer.data.saved === true) { changes.rating = Math.max(0, Math.min(10, rating)); filled.push('rating'); }
        else reasons.rating = 'rating: TMDB found a rating, but the store did not save it - try again';
      } else reasons.rating = 'rating: TMDB has no rating for this title';
    }
  }
  return { changes, filled, reasons };
}

// The one-button path: look up every row, write each row's real TMDB values
// through AdminWrite.send as soon as they arrive (ratings are stored by the
// light lookup itself), then re-read and report real counts and the plain
// reasons for everything still missing. Rows are handled one at a time so the
// TMDB allowance is spent gently; a 429 stops the lookups and says so.
async function autofillAndSaveMissingFields() {
  if (missingFieldBusy) return;
  const jobs = missingFieldRows.filter(missingFieldAutoTryable);
  if (!jobs.length) return;
  missingFieldBusy = true;
  missingFieldNotice = '';
  missingFieldResults = new Map();
  missingFieldManualDrafts = new Map();
  const state = { limited: false };
  const outcomes = new Map();
  const errors = [];
  let savedRows = 0, savedFields = 0, done = 0;
  missingFieldProgress = 'Autofill 0 of ' + jobs.length + '…';
  paintMissingFieldCard();
  for (const entry of jobs) {
    const row = entry.row;
    let outcome;
    if (state.limited) {
      outcome = { changes: {}, filled: [], reasons: {} };
      entry.gaps.filter(field => field !== 'year').forEach(field => {
        outcome.reasons[field] = field + ': TMDB lookup limit reached - try again later';
      });
    } else {
      outcome = await missingFieldAutoLookup(row, entry.gaps, state);
    }
    const entryChanges = {};
    Object.keys(outcome.changes || {}).forEach(key => {
      if (key !== 'rating' && key !== 'year') entryChanges[key] = outcome.changes[key];
    });
    const ratingFilled = Number(outcome.changes && outcome.changes.rating) > 0;
    let rowFields = ratingFilled ? 1 : 0;
    let rowSaved = ratingFilled;
    if (Object.keys(entryChanges).length) {
      const stored = row.stored || {
        name: row.name, season: row.season, type: row.type, genre: row.genre, platform: row.platform,
        episodes: row.episodes, screentime: row.screentime, watchDate: row.watchDate
      };
      const payload = Object.assign({ action: 'update', row: row.row }, AdminWrite.mergeStored(stored, entryChanges));
      const result = await AdminWrite.send(payload);
      if (result.expired) {
        missingFieldBusy = false;
        missingFieldProgress = '';
        expireAdminSession('Your admin session has ended.');
        return;
      }
      if (!result.ok || result.duplicate) {
        const message = result.duplicate ? 'that change would duplicate row #' + result.rowNumber : (result.error || 'could not be saved');
        errors.push(row.name + ': ' + message);
        Object.keys(entryChanges).forEach(key => { outcome.reasons[key] = key + ': ' + message; });
      } else {
        rowSaved = true;
        rowFields += Object.keys(entryChanges).length;
      }
    }
    if (rowSaved) { savedRows++; savedFields += rowFields; }
    outcomes.set(row.row, { reasons: outcome.reasons || {} });
    done++;
    missingFieldProgress = 'Autofill ' + done + ' of ' + jobs.length + '…';
    paintMissingFieldCard();
  }
  try { await loadData(true, true); } catch (e) {}
  missingFieldRows = missingFieldEntries(rawData);
  const resultMap = new Map();
  missingFieldRows.forEach(entry => {
    const prev = outcomes.get(entry.row.row);
    const plan = missingFieldPlan(entry.row, entry.gaps);
    const reasons = {};
    entry.gaps.forEach(field => {
      const why = (prev && prev.reasons && prev.reasons[field]) || (plan.manual && plan.manual[field]);
      if (why) reasons[field] = why;
    });
    if (Object.keys(reasons).length) resultMap.set(entry.row.row, { changes: {}, filled: [], reasons });
  });
  missingFieldResults = resultMap;
  missingFieldBusy = false;
  missingFieldProgress = '';
  let notice = savedFields
    ? '✓ Filled and saved ' + savedFields + (savedFields === 1 ? ' field' : ' fields') + ' on ' + savedRows + (savedRows === 1 ? ' row' : ' rows') + '.'
    : 'Filled and saved 0 fields.';
  if (missingFieldRows.length) {
    notice += ' ' + missingFieldRows.length + (missingFieldRows.length === 1 ? ' title still has' : ' titles still have') + ' missing fields - see the reasons below.';
  } else {
    notice += ' No missing fields left.';
  }
  if (state.limited) notice += ' TMDB lookup limit reached - try again later.';
  if (errors.length) notice += ' ' + errors.length + (errors.length === 1 ? ' row' : ' rows') + ' not saved - ' + errors.join('; ') + '.';
  missingFieldNotice = notice;
  paintMissingFieldCard();
}

async function saveMissingFieldChanges() {
  if (missingFieldBusy) return;
  const jobs = missingFieldStaged();
  if (!jobs.length) return;
  missingFieldBusy = true;
  missingFieldNotice = '';
  let saved = 0;
  const errors = [];
  let done = 0;
  missingFieldProgress = 'Saving 0 of ' + jobs.length + '…';
  paintMissingFieldCard();
  for (const job of jobs) {
    const row = job.entry.row;
    const stored = row.stored || {
      name: row.name, season: row.season, type: row.type, genre: row.genre, platform: row.platform,
      episodes: row.episodes, screentime: row.screentime, watchDate: row.watchDate
    };
    const payload = Object.assign({ action: 'update', row: row.row }, AdminWrite.mergeStored(stored, job.outcome.changes));
    const outcome = await AdminWrite.send(payload);
    done++;
    if (outcome.expired) {
      missingFieldBusy = false;
      missingFieldProgress = '';
      expireAdminSession('Your admin session has ended.');
      return;
    }
    if (!outcome.ok) errors.push(row.name + ': ' + (outcome.error || 'could not be saved'));
    else if (outcome.duplicate) errors.push(row.name + ': that change would duplicate row #' + outcome.rowNumber);
    else saved++;
    missingFieldProgress = 'Saving ' + done + ' of ' + jobs.length + '…';
    paintMissingFieldCard();
  }
  try { await loadData(true, true); } catch (e) {}
  missingFieldBusy = false;
  missingFieldProgress = '';
  missingFieldResults = new Map();
  missingFieldRows = missingFieldEntries(rawData);
  missingFieldNotice = (saved ? '✓ Saved ' + saved + (saved === 1 ? ' row' : ' rows') + '.' : '') +
    (errors.length ? (saved ? ' ' : '') + errors.length + (errors.length === 1 ? ' row' : ' rows') + ' not saved - ' + errors.join('; ') : '');
  paintMissingFieldCard();
}

async function submitAdminEntry(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const msg = document.getElementById('admin-entry-msg');
  const button = form.querySelector('button[type="submit"]');
  const isUpdate = adminEditRow !== null;
  // Read the override once and clear it, so the next attempt checks again.
  const forced = adminForceAdd;
  adminForceAdd = false;
  const payload = Object.fromEntries(new FormData(form));
  ['genre', 'platform'].forEach(key => {
    const select = document.getElementById('admin-' + key);
    const custom = document.getElementById('admin-' + key + '-custom');
    if (select.value === 'Other' && custom.value.trim()) payload[key] = custom.value.trim();
  });
  // The duplicate check comes first and is the gate: a title already in the
  // list stops the add and says so, and only a row that is genuinely new (or an
  // explicit "Add anyway" rewatch) reaches the service.
  //
  // An empty rawData would make that check a silent no-op, so the watchlist is
  // read first - and a store that still cannot be read stops the save instead of
  // letting an unchecked entry through. (skipRerender keeps the repaint from
  // throwing away what is typed in the form.)
  const needsCheck = isUpdate || !forced;
  if (needsCheck && !rawData.length) await loadData(true);
  if (needsCheck && !rawData.length) {
    msg.innerHTML = '<div class="sf-error">Could not read the watchlist to check for duplicates, so nothing was saved. Check the connection and try again.</div>';
    return;
  }
  if (isUpdate) {
    payload.action = 'update';
    payload.row = adminEditRow;
    // An edit goes through the same rule the add does, excluding the row it is
    // editing. Only the exact tier stops it: the same title on another date is
    // a rewatch, which is a legitimate second row either way. The server guard
    // stays as the last-resort check (a concurrent add can still land first).
    const clash = adminDuplicateCheck(payload, adminEditRow);
    if (clash.exact.length) {
      msg.innerHTML = '<div class="sf-error admin-dup-stop"><strong>This edit would create a duplicate - nothing was changed.</strong>' +
        '<div class="admin-dup-what">' + escapeHTML(String(payload.name || '').trim()) + '</div>' +
        clash.exact.map(adminDuplicateRow).join('') +
        '<div class="admin-dup-tail">That row already has the same title, season, watch date and screentime. Change the date or the screentime, or edit that row instead.</div></div>';
      return;
    }
  } else if (!forced) {
    const duplicate = adminDuplicateCheck(payload);
    if (duplicate.exact.length || duplicate.exists.length) {
      renderAdminDuplicateWarning(payload, duplicate);
      return;
    }
  }
  button.disabled = true; button.textContent = 'Saving…'; clearAdminEntryFeedback();
  try {
    const outcome = await AdminWrite.send(payload);
    if (outcome.expired) {
      expireAdminSession('Your admin session has ended.');
      return;
    }
    if (!outcome.ok) throw new Error(outcome.error);
    // Leave edit mode, then reload the whole page so the entry shows up everywhere.
    const where = outcome.rowNumber ? ` (#${escapeHTML(String(outcome.rowNumber))})` : '';
    if (outcome.duplicate && isUpdate) {
      // The server refused the edit on the same rule the check above applies
      // (a concurrent add could have claimed the key first). Stay in edit mode
      // with the form intact so the values can be changed.
      msg.innerHTML = `<div class="sf-error">This edit would duplicate a saved title${where} - nothing was changed.</div>`;
      return;
    }
    document.getElementById('admin-entry-msg').innerHTML = outcome.duplicate
      ? `<div class="sf-success">That title was already saved${where}. Nothing was added again. Reloading…</div>`
      : `<div class="sf-success">Title ${isUpdate ? 'updated' : 'added'} successfully${where}. Reloading…</div>`;
    adminEditRow = null;
    reloading = true;
    setTimeout(() => reloadFresh(), 900);
  } catch (error) {
    msg.innerHTML = `<div class="sf-error">${escapeHTML(error.message)}</div>`;
  } finally { if (!reloading) { button.disabled = false; button.textContent = adminEditRow !== null ? 'Update Title' : 'Add to Watchlist'; } }
}

// ── WHAT THE SHELL CALLS ─────────────────────────────────────────────────
// The app and the other views reach this one through the global object: a module's
// declarations are private to it, and navigateTo calls a view by name.
Object.assign(window, {
  renderAdmin
});
