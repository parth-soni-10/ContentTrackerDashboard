// ── CONFIG ────────────────────────────────────────────────────────────────
const WATCHLIST_URL = '/.netlify/functions/watchlist';
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const ViewRoutes = window.ViewRoutes;
const Shared = window.Shared;
const VIEW_PAGES = new Set(ViewRoutes.PAGES);
// Kept in step with VIEW_META in functions/_documents.js. The server writes
// these values into a direct load; this copy updates them when the reader
// navigates between views without a page request.
const PAGE_META = {
  readme: { title: 'Content Tracker - media watchlist & analytics dashboard', description: 'Content Tracker is a personal media watchlist and analytics dashboard: films and series tracked by genre, platform, screentime and watch date, with year-over-year viewing trends.' },
  current: { title: 'Current Year - Content Tracker', description: "This year's viewing at a glance: titles, hours, platforms, genres and the monthly trend." },
  alltime: { title: 'All Time - Content Tracker', description: 'The complete viewing history: hours, titles, platforms and genres across every year.' },
  data: { title: 'Data - Content Tracker', description: 'The full watchlist as a searchable, sortable table with filters and CSV export.' },
  timeline: { title: 'Timeline - Content Tracker', description: 'The watchlist month by month, grouped by year, with each title and its watch date.' },
  calendar: { title: 'Release Calendar - Content Tracker', description: 'Upcoming film releases and TV episodes on tracked streaming services, day by day.' },
  perhour: { title: 'Per Hour - Content Tracker', description: 'Value per hour for every logged title: its 0-10 rating multiplied by episode count and divided by runtime hours, with episodes per hour beside it and rows without a rating shown as unknown.' },
  suggestions: { title: 'Random Pick - Content Tracker', description: 'A random title from the watchlist, filterable by genre and type.' },
  submit: { title: 'Submit a Title - Content Tracker', description: 'Suggest a film or series that is not on the watchlist yet.' },
  admin: { title: 'Admin - Content Tracker', description: 'Protected admin panel for direct watchlist writes.' },
};


// ── KIT SCRIPTS ───────────────────────────────────────────────────────────
// The interactive widgets the page draws with - the custom select, the swipe
// rows, the chart, the stepper - are not part of the first screen, so the
// document does not download them for it. index.html carries only what the
// shell and the boot need; the rest start here, as the shell is already on
// screen, and a view's first paint waits for the ones it shows.
const KIT_SOURCES = [
  'stepper.js',
  'glide-select.js',
  'dynamic-button.js',
  'inline-table.js',
  'inline-menu.js',
  'time-undo.js',
  'timeline-calendar.js',
  'analytics-chart.js',
  'rubber-segment.js',
  'jelly-radio.js',
  'swipe-row.js',
  'slide-commit.js',
];
const kitLoads = new Map();
function loadScript(src) {
  if (kitLoads.has(src)) return kitLoads.get(src);
  const promise = new Promise(resolve => {
    const el = document.createElement('script');
    el.src = src;
    // Dynamically inserted scripts are async by default; a failed one resolves
    // the promise too, because every kit is optional by design (app.js writes
    // plain text where the kit is absent) and its absence is never a hang.
    el.onload = el.onerror = () => resolve();
    document.head.appendChild(el);
  });
  kitLoads.set(src, promise);
  return promise;
}
// state-machine.js must exist before app-states.js reads it, so this pair is
// the one sequential load. Both are observers and neither draws anything, so
// they wait for the first paint with the rest of the kits.
function loadObserverKits() {
  loadScript('state-machine.js').then(() => loadScript('app-states.js'));
}
// What each view's own markup needs before it can be drawn: a kit the render
// calls (TimeUndo.mount, SlideCommit.ask) must be there, and the ones that scan
// the page for their own data attributes have to find the markup already in the
// document. Everything else arrives afterwards - the readme's goal card needs
// one script, not twelve, and no view is held for a widget it does not show.
const KITS_BY_PAGE = {
  readme: ['stepper'],
  current: ['analytics-chart', 'glide-select'],
  alltime: ['analytics-chart', 'glide-select'],
  data: ['glide-select', 'time-undo', 'dynamic-button'],
  timeline: ['timeline-calendar', 'analytics-chart'],
  calendar: ['glide-select', 'rubber-segment', 'jelly-radio', 'dynamic-button'],
  perhour: ['glide-select'],
  suggestions: ['glide-select', 'dynamic-button'],
  submit: ['glide-select'],
  admin: ['glide-select', 'swipe-row', 'slide-commit', 'stepper', 'inline-table', 'inline-menu', 'dynamic-button'],
};
function kitsForFirstPaint(page) {
  // An unknown view gets all of them: a wrong list must over-fetch, never draw
  // a view with a widget missing.
  const needed = KITS_BY_PAGE[page] || KIT_SOURCES.map(source => source.replace(/\.js$/, ''));
  return Promise.all(needed.map(name => loadScript(name + '.js')));
}
// Everything the first screen does not show is loaded after it, in the browser's
// own idle time: a view the reader has not opened yet must not take bandwidth
// from the one they are on.
function loadRemainingKits() {
  const start = () => {
    KIT_SOURCES.forEach(loadScript);
    loadObserverKits();
  };
  if ('requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 2000 });
  else setTimeout(start, 200);
}

// ── STATE ─────────────────────────────────────────────────────────────────
let rawData = [];
let charts = {};
let curFilters = { platform: 'all', genre: 'all' };
let allFilters = { year: 'all', platform: 'all', genre: 'all' };
let datFilters = { year: 'all', platform: 'all', type: 'all', genre: 'all', month: 'all', search: '' };
let dataSort = { key: 'watchDate', dir: 'desc' };
let perHourSort = 'value-desc';
let dataFiltered = [];
let dataPageNum = 1;
const PER_PAGE = 25;
let dataPerPage = PER_PAGE;   // user-selectable rows per page (25 / 50 / 100 / all)
let suggLastPick = null;
let adminAuthenticated = false;
let adminEditRow = null;
let adminForceAdd = false;   // set by the duplicate warning's "Add anyway"
let adminCleanupRows = [];   // last Database Cleanup scan (rows with no date and no watch time)
let reloading = false;
let loadFailed = false;
let loadRetried = false;
// Shared yearly watch goal (stored server-side so every device sees the same
// target and lock state). goalError carries a transient save-failure message.
let goalState = { hrs: 0, year: '' };
let goalError = '';
// A goal this device remembers from an earlier visit. It is only ever offered as
// a prefill for the Set input - never written back to the shared store on a read
// (see loadGoal).
let localGoalHint = null;
let goalReady = Promise.resolve();

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// One icon set. The sprite lives at the top of index.html, so every mark is
// the same 24px line drawing in currentColor rather than an emoji whose shape
// and colour depend on the reader's font.
function ic(name) {
  return '<svg class="i" aria-hidden="true" focusable="false"><use href="#i-' + name + '"></use></svg>';
}

// ── LABELS A BUTTON SAYS WHILE IT WORKS ───────────────────────────────────
// Every button here that goes busy says a second label - "Loading…",
// "Deleting…", "Checking…" - and comes back to its own. dynamic-button.js is
// what makes that swap readable: the working label cross-fades in and the
// button travels to its width instead of jumping there in one frame. The kit is
// optional by design, so both paths live here once and the page reads the same
// with the script absent (the label is written the way it always was).
function sayLabel(button, label) {
  if (!button) return;
  if (window.DynamicButton) window.DynamicButton.say(button, label);
  else button.textContent = label;
}

function restLabel(button, label) {
  if (!button) return;
  if (window.DynamicButton) window.DynamicButton.restore(button);
  else button.textContent = label;
}

// Converts a sheet display date like "29-Aug-26" into the yyyy-mm-dd format
// expected by <input type="date">. The parser itself is in admin-write.js: the
// duplicate keys and the payload merge compare dates with the same one, and a
// second copy here is exactly how the page and its writes drift apart.
function toISOFromDisplay(value) {
  return AdminWrite.toISODate(value);
}

// A watch date, and its sort key. Both are shared.js's: a stored date has one
// reading (local midnight, so the day never shifts by a timezone) and one
// caller here.
const parseLocalDate = Shared.parseDate;
const watchDateTimestamp = Shared.dateStamp;

// Canonical platform labels so duplicate spellings merge into one bar/group.
const PLATFORM_MAP = {
  'apple tv': 'Apple TV+',
  'apple tv+': 'Apple TV+',
  'amazon prime': 'Amazon Prime Video',
  'amazon prime video': 'Amazon Prime Video',
  'disney plus': 'Disney+',
  'disney+': 'Disney+'
};
function normalizePlatform(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return PLATFORM_MAP[text.toLowerCase()] || text;
}

// Display-level cleanup only - the store keeps whatever was typed. These maps
// merge near-duplicate labels that had crept into the Genre/Type columns (e.g.
// "Sci-Fi" vs "Science Fiction" vs "Sci-Fi & Fantasy"), so the filters, the
// genre treemap and "top genre" finally agree with each other.
const GENRE_MAP = {
  'science fiction':   'Sci-Fi',
  'sci-fi & fantasy':  'Sci-Fi',
  'sitcom':            'Comedy',
  'action/horror':     'Action'
};
function normalizeGenre(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return GENRE_MAP[text.toLowerCase()] || text;
}
// Genres are free text and sometimes combine two ("Action/Horror",
// "Sci-Fi & Fantasy"). Tokenising is the one way the watchlist and the
// calendar's own spelling can be compared without inventing a taxonomy.
const GENRE_ALIASES = {
  'science fiction': 'sci-fi',
  'science-fiction': 'sci-fi',
  'sci fi': 'sci-fi',
  'sports': 'sport',
  'children': 'family',
  'kids': 'family',
  'superhero': 'action',
  'tragic': 'drama'
};
function genreTokens(value) {
  const out = [];
  String(value || '').split(/[\/,&]+/).forEach(part => {
    const key = GENRE_ALIASES[part.trim().toLowerCase()] || part.trim().toLowerCase();
    if (key && out.indexOf(key) === -1) out.push(key);
  });
  return out;
}
const TYPE_MAP = { 'series/show': 'Series', 'series': 'Series', 'show': 'Series', 'shows': 'Series', 'movie': 'Movie' };
function normalizeType(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return TYPE_MAP[text.toLowerCase()] || text;
}
// A few titles were typed entirely in lowercase ("nobod", "challengers"), which
// reads as a typo in a list of Film names. Capitalise those for display without
// rewriting the stored value; anything already carrying a capital is left untouched.
const SMALL_WORDS = new Set(['a','an','and','as','at','but','by','for','from','in','nor','of','on','or','the','to','vs','with']);
function smartCaseName(value) {
  const text = String(value || '');
  if (!text || /[A-Z]/.test(text)) return text;
  return text.split(' ').map((word, i) => {
    if (!word || (i > 0 && SMALL_WORDS.has(word))) return word;
    return word.replace(/[a-z]/, ch => ch.toUpperCase());
  }).join(' ');
}

function initTheme() {
  const btn = document.getElementById('theme-toggle');
  if (!btn) return;
  const apply = () => {
    const dark = document.documentElement.classList.contains('dark');
    btn.setAttribute('aria-checked', String(dark));
    btn.querySelector('.icon-sun')?.classList.toggle('show', dark);
    btn.querySelector('.icon-moon')?.classList.toggle('show', !dark);
  };
  btn.addEventListener('click', () => {
    const dark = document.documentElement.classList.toggle('dark');
    try { localStorage.setItem('ct-theme', dark ? 'dark' : 'light'); } catch (e) {}
    apply();
    // Charts resolve their colours from the theme at init and Chart.js can't
    // re-read CSS variables, so rebuild the two pages that own a chart. Form
    // pages are left alone so nothing typed is lost to a surprise re-render.
    const page = currentPage();
    if (page === 'current' || page === 'alltime') navigateTo(page);
  });
  apply();
}

// Poster + public rating + IMDb id - cached per title to avoid hammering TMDB/OMDB.
// Versioned so a schema change (adding imdbId) triggers one refetch pass, then caches forever.
// v3 re-verifies every poster: v2 cached the top popularity hit, which is how
// "You" matched "Because I Want You" - the lookup now prefers an exact name in
// the right kind, so every title gets one checked pass.
// `miss` remembers titles the lookup came back without a rating for: those
// never get an imdbId, so without it every re-render re-queried TMDB *and*
// OMDb for the same handful of titles.
const MEDIA_STORE = (() => {
  try {
    const c = JSON.parse(localStorage.getItem('ct-media-cache') || '{}');
    if (c && c.v === 3) return { v: 3, items: c.items || {}, miss: c.miss || {}, fail: c.fail || {} };
  } catch (e) { /* unreadable or corrupt storage - start from empty */ }
  return { v: 3, items: {}, miss: {}, fail: {} };
})();
const MEDIA_CACHE = MEDIA_STORE.items;
const MEDIA_MISS  = MEDIA_STORE.miss;
const MEDIA_FAIL  = MEDIA_STORE.fail;
function saveMediaCache() { try { localStorage.setItem('ct-media-cache', JSON.stringify({ v: 3, items: MEDIA_CACHE, miss: MEDIA_MISS, fail: MEDIA_FAIL })); } catch (e) {} }
// Give a title the media API couldn't find a week off before trying again; the
// key is the sheet spelling, so fixing a typo looks the new spelling up at once.
const MEDIA_MISS_TTL = 7 * 24 * 60 * 60 * 1000;
function mediaMissed(key) {
  const at = MEDIA_MISS[key];
  if (!at) return false;
  if (Date.now() - at > MEDIA_MISS_TTL) { delete MEDIA_MISS[key]; saveMediaCache(); return false; }
  return true;
}
function noteMedia(key, meta) {
  // The API's answer for a given title is stable, so a successful lookup that
  // brought no rating means there is nothing more to learn - remember that
  // (poster or not) instead of asking again on every re-render. A later success
  // clears the marker, so a title that gains a rating stops being a miss.
  const rated = Number(meta.rating) > 0;
  if (!rated && !MEDIA_MISS[key]) { MEDIA_MISS[key] = Date.now(); saveMediaCache(); }
  else if (rated && MEDIA_MISS[key]) { delete MEDIA_MISS[key]; saveMediaCache(); }
}
// A lookup that could not be answered (TMDB 5xx, a timeout, our own rate limit)
// is not "no such title": it is worth asking again, but not on every re-render.
// Remember it for ten minutes - long enough that a failed page stops hammering
// the function, short enough that the next visit repairs the poster.
const MEDIA_FAIL_TTL = 10 * 60 * 1000;
function mediaFailed(key) {
  const at = MEDIA_FAIL[key];
  if (!at) return false;
  if (Date.now() - at > MEDIA_FAIL_TTL) { delete MEDIA_FAIL[key]; saveMediaCache(); return false; }
  return true;
}
function noteMediaFailure(key) {
  MEDIA_FAIL[key] = Date.now();
  saveMediaCache();
}
function clearMediaFailure(key) {
  if (!MEDIA_FAIL[key]) return;
  delete MEDIA_FAIL[key];
  saveMediaCache();
}
// A broken or missing image can't render the 🎬 itself, so swap it for a span
// that keeps the same box and classes but can.
function posterFallback(el) {
  if (!el) return;
  if (el.tagName === 'IMG') {
    const box = document.createElement('span');
    box.className = el.className + ' placeholder';
    box.innerHTML = ic('film');
    el.replaceWith(box);
    return;
  }
  el.classList.add('placeholder');
  el.innerHTML = ic('film');
}
// Read-only star display for a 0-10 rating (IMDb/TMDB scale), plus the number.
function ratingStars(value) {
  const v = Number(value);
  if (!isFinite(v) || v <= 0) return '<span class="rt-na">-</span>';
  const filled = Math.max(0, Math.min(5, Math.round(v / 2)));
  let stars = '';
  for (let i = 1; i <= 5; i++) stars += '<span class="rt-star' + (i <= filled ? ' on' : '') + '">★</span>';
  return '<span class="rt-stars">' + stars + '</span><span class="rt-num">' + (Math.round(v * 10) / 10) + '</span>';
}
// Titles are free text, so a key goes into a selector escaped: an unescaped
// quote or backslash in a title throws out of querySelectorAll, and on a
// poster-pool worker that kills every title still queued behind it.
function escKey(key) {
  try {
    if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(key);
  } catch (e) {}
  return String(key || '').replace(/["\\]/g, '');
}
function applyRating(key, rating) {
  // A lookup that found no rating is not a rating of 0. Do not clear a stored
  // rating (or a row that never had one) because a second lookup missed: the
  // server keeps the last found value and the value view must agree with it.
  const value = Number(rating);
  if (!(value > 0)) return;
  const nodes = document.querySelectorAll('[data-rk="' + escKey(key) + '"]');
  for (const el of nodes) el.innerHTML = ratingStars(value);
  rawData.forEach(r => { if (String(r.name || '').trim().toLowerCase() === key) r.rating = value; });
}
// Swap a whole name cell (poster + title) from plain text to a link to its
// EXACT IMDb page. No generic search pages - the link only appears once a
// real imdbID arrives.
function applyImdbLink(key, imdbId) {
  if (!imdbId) return;
  const nodes = document.querySelectorAll('[data-tk="' + escKey(key) + '"]');
  for (const el of nodes) {
    if (el.tagName === 'SPAN') {
      const a = document.createElement('a');
      a.className = 'name-link';
      a.target = '_blank';
      a.rel = 'noopener';
      a.href = 'https://www.imdb.com/title/' + imdbId + '/';
      a.dataset.tk = el.dataset.tk;
      // MOVE the existing children (poster <img> + title text) into the link
      // rather than cloning them, so lookups still in flight for other rows
      // of the same title update the same live img element.
      while (el.firstChild) a.appendChild(el.firstChild);
      el.replaceWith(a);
    } else {
      el.href = 'https://www.imdb.com/title/' + imdbId + '/';
    }
  }
}
// One in-flight lookup per title, shared by every row of that title on the
// page (e.g. Daredevil S1-S3), so a season set costs one API call, not three.
// `type` is the row's own kind ('movie' or 'tv') so the match is verified
// against it instead of trusting bare popularity.
const mediaLookups = {};
async function lookupMedia(key, title, type, rowId, force) {
  const cached = MEDIA_CACHE[key];
  if (cached && cached.imdbId && !force) return cached;
  // No rating came back for this title before: reuse whatever is cached (the
  // poster, if any) instead of spending another TMDB + OMDb call on it. Without
  // this, every re-render of the table fired those lookups off again. A forced
  // lookup is the opposite case: the page is filling the server store and must
  // ask even when this browser remembers the answer.
  if (!force && mediaMissed(key)) return cached || { poster: null, rating: null, imdbId: null };
  // A failed request is remembered for a short while (see MEDIA_FAIL_TTL), so
  // one bad minute does not become a lookup on every paint; the next visit
  // after the window retries the title.
  if (!force && mediaFailed(key)) return cached || { poster: null, rating: null, imdbId: null };
  const run = (async () => {
      const params = { title, light: '1' };
      if (type === 'movie' || type === 'tv') params.type = type;
      // The row id tells the function which stored row this lookup is for, so
      // it can save the rating with the watchlist instead of only in this tab.
      if (Number(rowId) > 0) params.row = String(Number(rowId));
      const url = '/.netlify/functions/tmdb-search?' + new URLSearchParams(params);
      // The function already retries a transient TMDB failure. This second,
      // short backoff covers the edge case where its own retries are used up -
      // still far cheaper than rendering the rest of the page without artwork.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const res = await fetch(url, { credentials: 'same-origin' });
          if (res.ok) {
            const data = await res.json();
            const meta = { poster: data?.poster || null, rating: Number(data?.rating) || null, imdbId: data?.imdbId || null };
            noteMedia(key, meta);
            clearMediaFailure(key);
            MEDIA_CACHE[key] = meta;
            saveMediaCache();
            return meta;
          }
          // A definite answer (404, bad request) will not change by asking again;
          // our own 429 and any 5xx are worth backing off for.
          if (res.status !== 429 && res.status < 500) break;
        } catch (e) { /* network error - retry below */ }
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 600 * (attempt + 1)));
      }
      noteMediaFailure(key);
      return MEDIA_CACHE[key] || { poster: null, rating: null, imdbId: null };
  })();
  // Forced calls do not share the per-title request: a poster lookup that was
  // already in flight has no row id, so sharing its answer would leave this row
  // unstored. A poster on the same title simply makes a second call.
  if (force) return run;
  if (!mediaLookups[key]) mediaLookups[key] = run.finally(() => { delete mediaLookups[key]; });
  return mediaLookups[key];
}
async function loadPoster(title, imgEl) {
  const key = String(title || '').trim().toLowerCase();
  if (!key || !imgEl) { posterFallback(imgEl); return; }
  const type = imgEl.dataset && (imgEl.dataset.type === 'movie' || imgEl.dataset.type === 'tv') ? imgEl.dataset.type : '';
  const rowId = imgEl.dataset && Number(imgEl.dataset.row) > 0 ? Number(imgEl.dataset.row) : 0;
  const cached = MEDIA_CACHE[key];
  if (cached && cached.imdbId) {
    // The paint calls throw on a hostile title exactly like the fetch path's
    // do, so they get the same catch - an unwatched throw here kills the pool
    // worker and every poster queued behind it.
    try {
      applyPoster(imgEl, cached.poster);
      applyRating(key, cached.rating);
      applyImdbLink(key, cached.imdbId);
    } catch (e) { posterFallback(imgEl); }
    return;
  }
  try {
    const meta = await lookupMedia(key, title, type, rowId);
    applyPoster(imgEl, meta.poster);
    applyRating(key, meta.rating);
    applyImdbLink(key, meta.imdbId);
  } catch (e) { posterFallback(imgEl); }
}
function applyPoster(el, url) {
  if (!el) return;
  el.textContent = '';
  if (!url) { posterFallback(el); return; }
  el.onerror = () => { el.removeAttribute('srcset'); posterFallback(el); };
  // TMDB serves the same poster at several widths. The slots this page paints
  // are 26-84 CSS pixels wide, so a 185 px file was 2-7x the pixels needed on
  // the thumbnails. srcset lets a 1x screen take the 92 px file and a 2x screen
  // keep the 185 px one, and sizes tells the browser the truth about the box.
  const small = url.replace('/t/p/w185/', '/t/p/w92/');
  if (small !== url) {
    const slot = el.classList.contains('cal-thumb') ? 34
      : el.classList.contains('rw-poster') ? 48 : 42;
    el.srcset = small + ' 92w, ' + url + ' 185w';
    el.sizes = slot + 'px';
  } else {
    el.removeAttribute('srcset');
    el.removeAttribute('sizes');
  }
  el.src = url;
}
// Loads the visible posters with a small concurrency pool - a full page
// (~25 titles) resolves in a few waves instead of one long serial chain,
// while staying gentle on the media APIs.
async function loadVisiblePosters(container) {
  const imgs = container ? Array.from(container.querySelectorAll('img[data-poster]')) : [];
  const CONCURRENCY = 6;
  let next = 0;
  const worker = async () => {
    while (next < imgs.length) {
      const img = imgs[next++];
      await loadPoster(img.dataset.poster, img);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, imgs.length) }, () => worker()));
  // Those lookups also bring ratings in, so keep the coverage readout honest.
  updateRatingStatus();
}

// Old links used /#data and /#current. They are still readable, but the page
// they name now has an address of its own, so convert the fragment once at
// boot or on a late hashchange rather than keeping two routing schemes.
function legacyHashPage() {
  return ViewRoutes.hashPage(window.location.hash);
}

function currentPage() {
  return ViewRoutes.pageFor(window.location.pathname, window.location.hash);
}

function adoptLegacyHash() {
  const page = legacyHashPage();
  if (!page) return null;
  const here = window.location.pathname.replace(/\/+$/, '') || '/';
  if (here !== '/' && here !== '/index.html') return null;
  const target = ViewRoutes.pagePath(page) + window.location.search;
  try { history.replaceState(null, '', target); } catch (e) {}
  return page;
}

function syncViewHead(page) {
  const meta = PAGE_META[page] || PAGE_META.readme;
  const path = ViewRoutes.pagePath(page);
  const url = window.location.origin + path;
  document.title = meta.title;
  const set = (selector, attribute, value) => {
    const el = document.querySelector(selector);
    if (el) el.setAttribute(attribute, value);
  };
  set('meta[name="description"]', 'content', meta.description);
  set('link[rel="canonical"]', 'href', url);
  set('meta[property="og:title"]', 'content', meta.title);
  set('meta[property="og:description"]', 'content', meta.description);
  set('meta[property="og:url"]', 'content', url);
  set('meta[name="twitter:title"]', 'content', meta.title);
  set('meta[name="twitter:description"]', 'content', meta.description);
  set('link[rel="alternate"][type="text/markdown"]', 'href', page === 'readme' ? '/index.md' : path + '.md');
  set('link[rel="alternate"][type="text/markdown"]', 'title', page === 'readme' ? 'Content Tracker as Markdown' : meta.title + ' as Markdown');
}

function goToPage(page) {
  const path = ViewRoutes.pagePath(page);
  const here = window.location.pathname.replace(/\/+$/, '') || '/';
  const search = here === path && page === 'data' ? window.location.search : '';
  const target = path + search;
  try {
    if (window.location.pathname + window.location.search + window.location.hash !== target) {
      history.pushState(null, '', target);
    }
  } catch (e) {}
  showPage(page);
}

// A view's own widgets are part of the view: wait for the few it needs, then
// paint it. The rest of the kits are already loading in the background, so this
// is a no-op on every navigation after the first.
function showPage(page) {
  kitsForFirstPaint(page).then(() => navigateTo(page));
}

function bindNavigation() {
  // Delegated so links rendered later (the Readme's "What's inside" cards)
  // navigate in place too. Modified clicks are left to the browser: every tab
  // now has a real href, so opening one in a new tab lands on the same view.
  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-page]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const page = link.dataset.page;
    if (!VIEW_PAGES.has(page)) return;
    event.preventDefault();
    goToPage(page);
  });
}

// ── DATA LOADING ──────────────────────────────────────────────────────────
// loadData(skipRerender): normally it re-renders the current page after a
// data refresh. Pass true when you're on a stateful page (the admin form)
// and want to refresh rawData WITHOUT tearing down the DOM and losing form
// state / messages.
// Painted when the very first data fetch fails, so a transient upstream hiccup
// (the data service can be slow to wake) doesn't masquerade as an empty
// dashboard. Retry button + one automatic retry attempt.
function renderDataError() {
  document.documentElement.dataset.boot = 'error';
  document.getElementById('app').innerHTML =
    '<div class="page-header"><div class="ph-left"><h1>Couldn\'t load your watchlist</h1><p>The watchlist service didn\'t respond.</p></div></div>' +
    '<div class="note-card note-card-wide"><div class="note-icon" aria-hidden="true">' + ic('alert') + '</div><div class="note-body"><strong>The data service is unreachable right now.</strong> This is usually temporary. Give it a moment and try again.</div></div>' +
    '<div class="submit-page"><button class="try-btn btn-wide" id="data-retry" type="button">↻ Retry</button></div>';
  const btn = document.getElementById('data-retry');
  if (btn) {
    btn.addEventListener('click', () => {
      btn.disabled = true;
      // Nothing restores this one: loadData() replaces the screen it lives on,
      // so the busy label is the last thing this button ever says.
      sayLabel(btn, 'Loading…');
      loadData();
    });
  }
}

// POST the yearly goal to the shared store; returns the server-confirmed
// { hrs, year } or null on failure.
//
// A failure has two shapes and the reader needs to be told which one it is. The
// endpoint is admin-gated - it writes shared state that locks for the year, so
// it takes the same session as the admin writes - and a 401 means "sign in",
// not "the network is down". That reason is left in goalError for the caller to
// show; anything else is a plain failure and the card keeps working on this
// device.
async function setSharedGoal(hrs, year) {
  try {
    const res = await fetch('/.netlify/functions/goal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ hrs, year })
    });
    if (res.status === 401) {
      goalError = 'Sign in on the Admin page to set the shared goal.';
      return null;
    }
    const data = res.ok ? await res.json().catch(() => ({})) : null;
    if (data && data.status === 'ok' && data.goal) {
      return { hrs: Number(data.goal.hrs) || 0, year: String(data.goal.year || '') };
    }
  } catch (e) { /* fall through */ }
  return null;
}

// Fetch the shared goal. **Reading never writes.**
//
// This used to publish a device's remembered goal back into the store on a page
// load. The badge on that is not "a visitor sees the goal they already had" - the
// owner's browser holds a 30-day session, so the write lands. And the year's
// lock is held against the *stored* year, so on 1 January it no longer applies:
// the first visit from any device carrying an old ct-goal would define the new
// year's goal by itself, for every device. A remembered value is offered as a
// prefill (localGoalHint) instead; only the Set button, a real click behind the
// admin gate, writes it.
//
// If the server can't answer (offline / not configured), fall back to whatever
// this browser last saved locally so the card still reads sensibly - still
// without sending anything.
async function loadGoal() {
  let serverReachable = false;
  try {
    const res = await fetch(WATCHLIST_URL + '?goal=1', { redirect: 'follow', mode: 'cors', cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data.hrs !== 'undefined') {
        goalState = { hrs: Number(data.hrs) || 0, year: String(data.year || '') };
        serverReachable = true;
      }
    }
  } catch (e) { /* fall through to the local fallback */ }
  let localHrs = 0, localYear = '';
  try {
    localHrs = parseFloat(localStorage.getItem('ct-goal') || '0') || 0;
    localYear = String(localStorage.getItem('ct-goal-year') || '');
  } catch (e) {}
  if (serverReachable) {
    // The store is the truth even when it holds no goal. A remembered value is
    // only ever a suggestion for the Set input.
    localGoalHint = (!goalState.hrs && localHrs > 0) ? { hrs: localHrs, year: localYear } : null;
  } else if (!goalState.hrs && localHrs > 0) {
    goalState = { hrs: localHrs, year: localYear };
  }
}

// ── FAST FIRST PAINT ────────────────────────────────────────────────────
// The last successfully fetched sheet JSON (plus the shared goal) is kept in
// localStorage, so a repeat visit can paint the dashboard instantly from the
// snapshot while the network copy is fetched underneath - the page feels
// immediate even when the backend is cold, then silently corrects itself if
// the data actually changed.
const SNAP_KEY = 'ct-data-snap-v1';

// A write needs more than one cache-busted read. The post-write page reload
// carries ?fresh=, but that marker is stripped once the fetch starts; the base
// URL can still be cached in this or another tab for max-age=300 (+ the
// stale-while-revalidate=300 behind it). A later refresh could then paint that
// older list over the newer snapshot. This window is shared by every tab, and
// 11 minutes outlives both cache lifetimes with a margin.
const DATA_FRESH_KEY = 'ct-data-fresh-until';
const DATA_FRESH_MS = 11 * 60 * 1000;

function markDataFresh() {
  try { localStorage.setItem(DATA_FRESH_KEY, String(Date.now() + DATA_FRESH_MS)); } catch (e) {}
}
function dataFreshUntil() {
  try { return parseInt(localStorage.getItem(DATA_FRESH_KEY), 10) || 0; } catch (e) { return 0; }
}

function mapRows(json) {
  return (json || []).map(r => ({
    name:       smartCaseName(r.Name || r.name || ''),
    season:     r.Season     || r.season     || '',
    type:       normalizeType(r.Type || r.type || ''),
    genre:      normalizeGenre(r['Details/Genre'] || r.Genre || r.genre || ''),
    platform:   normalizePlatform(r.Platform   || r.platform   || ''),
    episodes:   parseInt(r['Episode Count'] || r['Episode Count '] || r.episodes || 0) || 0,
    screentime: parseFloat(r.Screentime || r.screentime || 0) || 0,
    // The server now stores the fetched rating with the row. 0 means the store
    // has no rating; it is not a title worth nothing.
    rating:     Number(r.Rating || r.rating || 0) || 0,
    // Unify stored date formats into ISO (dd-MMM-yy stays as-is when unparsable).
    watchDate:  toISOFromDisplay(r['Watch Date'] || r.watchDate || '') || (r['Watch Date'] || r.watchDate || ''),
    month:      r.Month      || r.month      || '',
    row:        Number(r._row || r.row || 0),
    year:       parseInt(r.Year || r.year || 0) || 0,
    // What the store actually holds, before smartCaseName/normalizeGenre/
    // normalizePlatform tidy it for display. A partial edit (a search row renames
    // and nothing else) is merged onto these, so saving a title cannot re-case it
    // or merge a genre spelling in a column nobody touched. The service writes
    // every column, so the payload has to carry all of them - see
    // AdminWrite.mergeStored().
    stored: {
      name:       r.Name       || r.name       || '',
      season:     r.Season     || r.season     || '',
      type:       r.Type       || r.type       || '',
      genre:      r['Details/Genre'] || r.Genre || r.genre || '',
      platform:   r.Platform   || r.platform   || '',
      episodes:   r['Episode Count'] || r['Episode Count '] || r.episodes || 0,
      screentime: r.Screentime || r.screentime || 0,
      watchDate:  r['Watch Date'] || r.watchDate || ''
    }
  })).filter(r => r.name && r.year > 0);
}

// Cheap signature of the current dataset (rows + goal) used to tell whether a
// network refresh actually changed anything worth repainting.
//
// Every field a page renders goes in. The old hash mixed in the name's *length*
// and the screentime only, so an edit that changed a genre, a platform, the type
// or an episode count kept the signature - the silent refresh fetched the new
// rows, decided nothing had changed, and left the old paint on screen until the
// next navigation. Screentime and date were in it, which is why the fill-in-zeros
// write did repaint and this looked fine in testing.
function dataSignature(rows, goal) {
  goal = goal || goalState;
  let hash = 5381;
  const text = rows.map(r => [r.row, r.name, r.season, r.type, r.genre, r.platform,
    r.episodes, r.screentime, r.rating, r.watchDate, r.month, r.year].join('\u0001')).join('\u0002');
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  // The goal card also changes when a remembered value arrives to prefill it, and
  // that read resolves after the snapshot paint - so the hint is part of what the
  // page shows, and part of what decides a repaint.
  const hint = localGoalHint ? localGoalHint.hrs + '/' + localGoalHint.year : '';
  return hash + ':' + rows.length + ':' + goal.hrs + ':' + goal.year + ':' + hint;
}

function saveDataSnapshot(json) {
  try {
    localStorage.setItem(SNAP_KEY, JSON.stringify({ ts: Date.now(), rows: json, goal: goalState }));
  } catch (e) { /* full/unavailable storage - the snapshot is an optimization only */ }
}

function readDataSnapshot() {
  try {
    const snap = JSON.parse(localStorage.getItem(SNAP_KEY));
    return (snap && Array.isArray(snap.rows) && snap.rows.length) ? snap : null;
  } catch (e) { return null; }
}

// Boot: when a snapshot exists (and this isn't a post-write ?fresh= reload),
// paint it immediately, then refresh from the network underneath - repainting
// only when the data actually changed, and never on stateful pages (admin /
// submit forms) where a surprise re-render would lose what you typed.
async function bootData() {
  const snap = readDataSnapshot();
  if (new URLSearchParams(location.search).get('fresh') || !snap) {
    await loadData(false);
    return;
  }
  const before = mapRows(snap.rows);
  rawData = before;
  if (snap.goal && snap.goal.year) goalState = { hrs: Number(snap.goal.hrs) || 0, year: String(snap.goal.year || '') };
  const beforeSig = dataSignature(before, goalState);
  loadFailed = false;
  const page = () => currentPage();
  // A cached paint still draws the view's own widgets, so it waits for them the
  // same way the live one does (see kitsForFirstPaint).
  await kitsForFirstPaint(page());
  const repaintIfChanged = () => {
    if (!loadFailed && dataSignature(rawData) !== beforeSig && page() !== 'admin' && page() !== 'submit') {
      navigateTo(page());
    }
  };
  navigateTo(page()); // instant first paint from the snapshot
  await loadData(true);      // silent refresh underneath
  if (loadFailed) {
    if (!loadRetried) {
      loadRetried = true;
      setTimeout(async () => { await loadData(true); repaintIfChanged(); }, 3500);
    }
    return;
  }
  repaintIfChanged();
}

async function loadData(skipRerender, bust) {
  try {
    goalReady = loadGoal();
    const controller = new AbortController();
    // The CDN normally answers in a blink; give a slow upstream room to
    // finish rather than aborting early, so the fetch surfaces the
    // function's own timeout error instead of a misleading client-side abort.
    const timeout = setTimeout(() => controller.abort(), 45000);
    // A write gets more than one cache-busted read. The reload after an admin
    // write carries ?fresh=, but that marker is stripped once the fetch starts;
    // this or another tab can still hold the base URL's cached copy. Every read
    // in the freshness window therefore asks for a new URL and bypasses the
    // HTTP cache too, so the older list cannot overwrite the newer snapshot.
    const fresh = new URLSearchParams(location.search).get('fresh');
    const recentlyWritten = dataFreshUntil() > Date.now();
    if (fresh || bust) markDataFresh();
    const bypassCache = Boolean(fresh) || Boolean(bust) || recentlyWritten;
    const url = fresh
      ? WATCHLIST_URL + '?fresh=' + encodeURIComponent(fresh)
      : bypassCache ? WATCHLIST_URL + '?fresh=' + Date.now() : WATCHLIST_URL;
    const res = await fetch(url, {
      redirect: 'follow', mode: 'cors', signal: controller.signal,
      cache: bypassCache ? 'no-store' : 'default'
    });
    clearTimeout(timeout);
    if (fresh) {
      try {
        const qs = new URLSearchParams(location.search);
        qs.delete('fresh');
        // location.pathname keeps the marker from lingering when it was the
        // only query param (a fragment-only URL keeps the old query string).
        history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs.toString() : ''));
      } catch (e) {}
    }
    if (!res.ok) throw new Error('Data service returned ' + res.status);
    const json = await res.json();
    rawData = mapRows(json);
    loadFailed = false;
    // The goal read is fast (Script Properties, no sheet), so waiting for it
    // here means the readme renders with the synced goal on the first paint.
    await goalReady;
    // Keep a snapshot so the next visit can paint instantly from cache while
    // this fetch refreshes underneath (see bootData).
    saveDataSnapshot(json);
  } catch (e) {
    console.warn('Data load failed:', e);
    // Keep the rows already loaded (the snapshot painted on this visit, or an
    // earlier successful fetch) - a failed background refresh must not blank
    // the dashboard. Only loadFailed flips; that's what the retry logic uses.
    loadFailed = true;
  }
  if (skipRerender) {
    return;
  }
  if (loadFailed && !rawData.length) {
    renderDataError();
    if (!loadRetried) {
      loadRetried = true;
      setTimeout(() => { if (loadFailed) loadData(); }, 3500);
    }
    return;
  }
  // The shell is on screen already; this paint only replaces it. Waiting for
  // the view's own widgets here is what keeps the custom select from appearing
  // after the native one it replaced.
  await kitsForFirstPaint(currentPage());
  navigateTo(currentPage());
}

// ── UTILS ─────────────────────────────────────────────────────────────────
// The real calendar year. Future-dated entries never rebrand it (the This
// Year filters compare against this value), and after 1 January the dashboard
// - and the yearly goal lock - roll over even before the first new entry.
const maxYear = () => new Date().getFullYear();
// One number formatter and one hours formatter, from shared.js.
const fmtHours = Shared.hours;
const fmtCount = Shared.number;

// ── PROVIDER MARKS ────────────────────────────────────────────────────────
// A small flat brand mark beside a platform name. Paths are the CC0 Simple
// Icons glyphs; the three wordmark services (Disney+, HBO Max, Hulu) use a
// short monogram instead, because a full wordmark turns to mush at 12px.
// Every mark is a tinted square, so bars, stat cards and table cells share it.
const PROVIDER_MARKS = {
  netflix:   { markup: '<path d="m5.398 0 8.348 23.602c2.346.059 4.856.398 4.856.398L10.113 0H5.398zm8.489 0v9.172l4.715 13.33V0h-4.715zM5.398 1.5V24c1.873-.225 2.81-.312 4.715-.398V14.83L5.398 1.5z"/>' },
  prime:     { markup: '<path d="M3.6 13.4c4.5 3.3 11.9 3.1 16.8-.7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M17.9 12.4l2.7-.4-.5 2.7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' },
  apple:     { markup: '<path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/>' },
  disney:    { text: 'D+', cls: 'pm-serif' },
  max:       { text: 'HBO', cls: 'pm-word' },
  peacock:   { markup: '<g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 12.6V5.6"/><path d="M9.2 12.8 7.4 6.6"/><path d="M14.8 12.8l1.8-6.2"/><path d="M6.6 13.4 4.8 8.4"/><path d="M17.4 13.4l1.8-5"/><path d="M6.4 14.4h11.2"/></g>' },
  hulu:      { text: 'hulu', cls: 'pm-word' },
  theater:   { icon: 'film' },
  paramount: { markup: '<path d="M3 19.5 8.4 5.8l3.3 7.2 2.3-3.8 7 10.3H3Z"/>' },
  youtube:   { markup: '<path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>' },
  crunchy:   { markup: '<path d="M2.909 13.436C2.914 7.61 7.642 2.893 13.468 2.898c5.576.005 10.137 4.339 10.51 9.819q.021-.351.022-.706C24.007 5.385 18.64.006 12.012 0S.007 5.36 0 11.988 5.36 23.994 11.988 24q.412 0 .815-.027c-5.526-.338-9.9-4.928-9.894-10.538Zm16.284.155a4.1 4.1 0 0 1-4.095-4.103 4.1 4.1 0 0 1 2.712-3.855 8.95 8.95 0 0 0-4.187-1.037 9.007 9.007 0 1 0 8.997 9.016q-.001-.847-.15-1.651a4.1 4.1 0 0 1-3.278 1.63Z"/>' },
  mubi:      { text: 'MUBI', cls: 'pm-word' }
};
function providerKey(name) {
  const t = String(name || '').toLowerCase();
  if (!t) return 'other';
  if (t.includes('netflix')) return 'netflix';
  // Channel add-ons name Amazon too; their own service is the more useful mark.
  if (t.includes('lionsgate')) return 'lionsgate';
  if (t.includes('universal')) return 'universal';
  if (t.includes('prime') || t.includes('amazon')) return 'prime';
  if (t.includes('apple')) return 'apple';
  if (t.includes('disney')) return 'disney';
  if (t.includes('hbo') || /^max\b/.test(t)) return 'max';
  if (t.includes('peacock')) return 'peacock';
  if (t.includes('hulu')) return 'hulu';
  if (t.includes('theater') || t.includes('cinema')) return 'theater';
  if (t.includes('paramount')) return 'paramount';
  if (t.includes('youtube')) return 'youtube';
  if (t.includes('crunchyroll')) return 'crunchy';
  if (t.includes('mubi')) return 'mubi';
  if (t.includes('sony')) return 'sony';
  if (t.includes('eurosport')) return 'eurosport';
  if (t.includes('cbs')) return 'cbs';
  if (t.includes('sky')) return 'sky';
  if (t.includes('jio')) return 'jio';
  if (t.includes('osn')) return 'osn';
  if (t.includes('angel')) return 'angel';
  return 'other';
}
function providerMark(name) {
  const key = providerKey(name);
  const mark = PROVIDER_MARKS[key];
  if (mark) {
    const inner = mark.icon ? ic(mark.icon) : (mark.text ? escapeHTML(mark.text) : `<svg viewBox="0 0 24 24" aria-hidden="true">${mark.markup}</svg>`);
    return `<span class="pm pm-${key}${mark.cls ? ' ' + mark.cls : ''}" aria-hidden="true">${inner}</span>`;
  }
  const letter = (String(name || '').trim().charAt(0) || '?').toUpperCase();
  return `<span class="pm pm-${key}" aria-hidden="true">${escapeHTML(letter)}</span>`;
}

function uniqueVals(key) {
  return [...new Set(rawData.map(r => r[key]).filter(Boolean))].sort();
}

// A title, or a search box's text, reduced to its letters and digits. A comma
// or a colon is not what anyone remembers about a title, so it cannot be what
// decides a search misses the row that is sitting right there: "you me us" has
// to find "You, Me, Us", and the calendar's own filter asks the same question.
function titleKey(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function filterData(d, f) {
  const query = titleKey(f.search);
  return d.filter(r =>
    (!f.year     || f.year     === 'all' || r.year     == f.year) &&
    (!f.platform || f.platform === 'all' || r.platform === f.platform) &&
    (!f.genre    || f.genre    === 'all' || r.genre    === f.genre) &&
    (!f.type     || f.type     === 'all' || r.type     === f.type) &&
    (!f.month    || f.month    === 'all' || r.month    === f.month) &&
    (!query      || titleKey(r.name).includes(query))
  );
}

function countBy(arr, key) {
  const m = {};
  arr.forEach(r => { const v = r[key] || 'Unknown'; m[v] = (m[v] || 0) + 1; });
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}

function countByMonth(arr) {
  const m = {};
  MONTHS.forEach(mo => m[mo] = 0);
  arr.forEach(r => { if (m[r.month] !== undefined) m[r.month]++; });
  return m;
}

function destroyCharts() {
  Object.values(charts).forEach(c => { try { c.destroy(); } catch (e) {} });
  charts = {};
}

/* The phone nav is a horizontal scroller: a deep link (/calendar) or a reload
   can leave the active tab past the right edge, half under the 16px fade - the
   page is open but the tab that says so is cut off. Only a tab that is actually
   cut, by the edge or by the fade, is moved (switching between two visible tabs
   should not shift the strip). */
function syncNavFade() {
  const strip = document.querySelector('.nav-tabs');
  if (!strip) return;
  const scrolled = strip.scrollLeft > 1;
  strip.classList.toggle('scrolled', scrolled);
  if (!scrolled) return strip.style.removeProperty('--nav-fade-left');
  // End the left mask where the first whole tab starts: everything before it
  // is the previous tab's tail, everything after is a tab nobody should lose
  // opacity over. A fixed stop would dim a tab at narrow widths.
  const s = strip.getBoundingClientRect();
  const first = [...strip.querySelectorAll('.nav-tab')].find(tab =>
    tab.getBoundingClientRect().left >= s.left - 0.5);
  if (!first) return strip.style.removeProperty('--nav-fade-left');
  const stop = Math.max(0, Math.min(s.width, first.getBoundingClientRect().left - s.left));
  strip.style.setProperty('--nav-fade-left', stop.toFixed(1) + 'px');
}

function centerActiveTab() {
  const strip = document.querySelector('.nav-tabs');
  if (!strip) return;
  const active = strip.querySelector('.nav-tab.active');
  // A route can leave a small scroll offset behind (a focused tab, a font
  // swap, a click that briefly squeezed the strip). Once the whole strip fits
  // there is nothing to keep in view, so put the first tab back under the
  // brand instead of leaving "Readme" clipped to "me".
  if (!active || strip.scrollWidth <= strip.clientWidth + 1) {
    if (strip.scrollLeft) strip.scrollTo({ left: 0, behavior: 'auto' });
    return syncNavFade();
  }
  const s = strip.getBoundingClientRect();
  const a = active.getBoundingClientRect();
  const fade = 16;
  if (a.left >= s.left - 1 && a.right <= s.right - fade) return syncNavFade();
  const target = strip.scrollLeft + (a.left - s.left) - (s.width - a.width) / 2;
  // Instant, not smooth: this is a correction, and a smooth scroll is skipped
  // outright in a background tab, which would leave the tab cut anyway.
  strip.scrollTo({ left: Math.max(0, target), behavior: 'auto' });
  syncNavFade();
}

const navStrip = document.querySelector('.nav-tabs');
if (navStrip) {
  navStrip.addEventListener('scroll', syncNavFade, { passive: true });
  window.addEventListener('resize', centerActiveTab, { passive: true });
}
// The strip is measured, not fixed: a scrollbar appearing, a window resize or
// late-loading content all change its width after the first paint. Re-centre
// when the page box changes, and once the real font has replaced the fallback.
const navApp = document.getElementById('app');
if (navApp && window.ResizeObserver) {
  new ResizeObserver(() => centerActiveTab()).observe(navApp);
}
if (document.fonts && document.fonts.ready) document.fonts.ready.then(centerActiveTab);

let firstPaintDone = false;
function navigateTo(page) {
  document.body.dataset.page = page;
  destroyCharts();
  // The calendar keeps work outside the page container: its day drawer lives on
  // <body>, and its auto-update timers would otherwise keep polling from a page
  // nobody is looking at.
  if (page !== 'calendar') { calDropDrawer(); calStopAuto(); }
  document.querySelectorAll('.nav-tab').forEach(t => {
    const active = t.dataset.page === page;
    t.classList.toggle('active', active);
    if (active) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  syncViewHead(page);
  window.dispatchEvent(new CustomEvent('ct:navigate', { detail: { page } }));
  document.getElementById('app').innerHTML = '';
  const pages = { readme: renderReadme, current: renderCurrentYear, alltime: renderAllTime, data: renderData, timeline: renderTimeline, calendar: renderCalendar, perhour: renderPerHour, suggestions: renderSuggestions, submit: renderSubmit, admin: renderAdmin };
  (pages[page] || renderReadme)();
  // The filter selects are painted with the page, after glide-select's load
  // pass. Enhance them explicitly so a snapshot repaint cannot leave native
  // selects behind - their widest option makes the filter row wider than the
  // designed chips and wraps the search at tablet widths.
  if (window.GlideSelect && window.GlideSelect.autoInit) window.GlideSelect.autoInit(document.getElementById('app'));
  // Measure the nav after the new page has painted: a page tall enough to
  // bring up the vertical scrollbar narrows the strip, and centring before the
  // paint would leave the active tab under the fade at tablet widths.
  centerActiveTab();
  document.getElementById('app').focus({ preventScroll: true });
  // The first paint is the shell being filled in, not a navigation. Scrolling
  // to the top there would yank a reader who had started on the static page.
  if (firstPaintDone) window.scrollTo({ top: 0, behavior: 'smooth' });
  else loadRemainingKits();
  firstPaintDone = true;
  document.documentElement.dataset.boot = 'ready';
}

// ── ADMIN ─────────────────────────────────────────────────────────────────
function renderAdmin() {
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
        const response = await fetch('/.netlify/functions/admin-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ password }) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Unable to sign in');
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
    <div class="submit-page"><div class="submit-left"><div class="submit-form-card">
      <h2 class="submit-heading" id="admin-form-heading">Add a Title</h2><p class="submit-sub" id="admin-form-sub">Saved through the protected admin service.</p>
      <form id="admin-entry-form">
        <div class="sf-field"><label class="sf-lbl" for="admin-name">Name <span class="sf-req">*</span></label><div class="admin-name-row"><input id="admin-name" name="name" class="sf-input" maxlength="160" required><button id="admin-check-name" class="try-btn admin-check-btn" type="button">Check watchlist</button><button id="admin-autofill" class="try-btn admin-autofill-btn" type="button">Autofill</button></div><div id="admin-name-result" class="admin-name-result" aria-live="polite"></div><div id="admin-autofill-results" class="admin-autofill-results" aria-live="polite"></div></div>
        <div class="sf-row"><div class="sf-field"><label class="sf-lbl" for="admin-type">Type <span class="sf-req">*</span></label><select id="admin-type" name="type" class="sf-input" data-glide data-glide-menu-width="200"><option>Movie</option><option>Series/Show</option></select></div><div class="sf-field"><label class="sf-lbl" for="admin-season">Season</label><input id="admin-season" name="season" class="sf-input" maxlength="20"></div></div>
        <div class="sf-row"><div class="sf-field"><label class="sf-lbl" for="admin-genre">Genre</label><select id="admin-genre" name="genre" class="sf-input" data-glide data-glide-menu-width="240" data-glide-placeholder="Select genre"><option value="">Select genre</option>${genreOpts}<option value="Other">Other</option></select><input id="admin-genre-custom" class="sf-input sf-custom-value" type="text" maxlength="80" placeholder="Enter a genre" aria-label="Custom genre" hidden></div><div class="sf-field"><label class="sf-lbl" for="admin-platform">Platform</label><select id="admin-platform" name="platform" class="sf-input" data-glide data-glide-menu-width="240" data-glide-placeholder="Select platform"><option value="">Select platform</option>${platOpts}<option value="Other">Other</option></select><input id="admin-platform-custom" class="sf-input sf-custom-value" type="text" maxlength="160" placeholder="Enter a platform" aria-label="Custom platform" hidden></div></div>
        <div class="sf-row"><div class="sf-field"><label class="sf-lbl" for="admin-episodes">Episodes</label><input id="admin-episodes" name="episodes" class="sf-input" type="number" min="0" max="9999" inputmode="numeric"></div><div class="sf-field"><label class="sf-lbl" for="admin-screentime">Screentime (mins)</label><input id="admin-screentime" name="screentime" class="sf-input" type="number" min="0" max="100000" inputmode="numeric"></div></div>
        <div class="sf-field"><label class="sf-lbl" for="admin-date">Watch Date <span class="sf-req">*</span></label><input id="admin-date" name="watchDate" class="sf-input" type="date" required></div>
        <div id="admin-edit-bar" class="admin-edit-bar" hidden><span>Editing row <strong id="admin-edit-row"></strong></span><button class="try-btn admin-edit-cancel" id="admin-cancel-edit" type="button">Cancel edit</button></div>
        <div id="admin-entry-msg" aria-live="polite"></div><button class="sf-submit-btn" type="submit" id="admin-submit-btn">Add to Watchlist</button>
      </form>
    </div>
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
      <p class="submit-sub">Search the tracker, then click <strong>Edit</strong> to load a title into the form above.</p>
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
    </div></div><div class="submit-right"><div class="note-card"><div class="note-icon" aria-hidden="true">${ic('bulb')}</div><div class="note-body"><strong>Protected form</strong>The password is checked server-side and never leaves this site.</div></div><button class="try-btn" id="admin-lock" type="button">Lock Admin</button></div><div class="submit-form-card submit-wide"><h2 class="submit-heading">Release Calendar</h2><p class="submit-sub">The same releases as the Calendar tab - the + on a listing adds it straight to the watchlist, with its release day as the watch date.</p><div class="cal-embed">${calShellHTML()}</div></div></div>`;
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
  // The suggestion box is read fresh: the admin is looking at what has arrived
  // since the last visit, and the endpoint caches for five minutes.
  adminSuggReading = true;
  renderAdminSuggestions();
  loadSuggestions(true).then(() => {
    adminSuggReading = false;
    renderAdminSuggestions();
  });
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
let adminSuggReading = false;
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
  if (adminSuggReading && !rows.length) {
    count.textContent = 'Reading the suggestion box…';
    box.innerHTML = '';
    return;
  }
  if (suggLoadFailed) {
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
  document.getElementById('admin-entry-msg').textContent = '';
  document.getElementById('admin-entry-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  const date = document.getElementById('admin-date');
  if (date) setTimeout(() => date.focus({ preventScroll: true }), 320);
  renderAdminSuggestions();
}

function refreshAdminSuggestions(button) {
  const label = button ? button.textContent : '';
  if (button) { button.disabled = true; button.textContent = 'Refreshing…'; }
  adminSuggReading = true;
  renderAdminSuggestions();
  loadSuggestions(true).then(() => {
    adminSuggReading = false;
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
    container.innerHTML = '<div class="admin-edit-empty">Loading watchlist…</div>';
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
  return AdminWrite.send(payload).then(outcome => {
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
  document.getElementById('admin-date').value = toISOFromDisplay(item.watchDate);
  resetAdminCustomFields();

  document.getElementById('admin-form-heading').textContent = 'Edit a Title';
  document.getElementById('admin-form-sub').textContent = 'Editing row #' + rowNumber + '. Changes are saved to the watchlist.';
  document.getElementById('admin-edit-row').textContent = rowNumber;
  document.getElementById('admin-edit-bar').hidden = false;
  document.getElementById('admin-submit-btn').textContent = 'Update Title';
  document.getElementById('admin-entry-msg').textContent = '';
  document.getElementById('admin-entry-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function cancelAdminEdit() {
  adminEditRow = null;
  document.getElementById('admin-entry-form').reset();
  resetAdminCustomFields();
  document.getElementById('admin-form-heading').textContent = 'Add a Title';
  document.getElementById('admin-form-sub').textContent = 'Saved through the protected admin service.';
  document.getElementById('admin-edit-bar').hidden = true;
  document.getElementById('admin-submit-btn').textContent = 'Add to Watchlist';
  document.getElementById('admin-entry-msg').textContent = '';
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
    if (button) { button.disabled = false; restLabel(button, 'Delete'); }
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

function expireAdminSession(reason) {
  adminAuthenticated = false;
  adminEditRow = null;
  reloading = false;
  try { sessionStorage.removeItem('ct_admin_session'); } catch (e) {}
  renderAdmin();
  const box = document.getElementById('admin-login-msg');
  if (box && reason) box.innerHTML = `<div class="sf-error">${escapeHTML(reason)} Please sign in again.</div>`;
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
const { dupNormTitle, dupKind, dupSeasonKey, dupDateKey } = AdminWrite;

function dupFmtDate(value) {
  const dt = parseLocalDate(value);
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
    container.innerHTML = '<div class="dup-clear">Loading watchlist…</div>';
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
    // The platform is deliberately not filled: the lookup's pick is the first
    // provider found in any region, which is the wrong region as often as not,
    // and the form already offers the watchlist's own spellings.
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
    result.textContent = seasonKnown
      ? 'Details filled from TMDB. Review them before saving. Platform left as it was.'
      : 'Title, type and genre filled from TMDB. Episodes and screentime left blank - TMDB has no season ' +
        (data.season || season || '1') + ' listed for this show yet, and its fallback would count the whole series. Enter them yourself; platform left as it was.';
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
    const at = parseLocalDate(row.watchDate);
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
    box.textContent = 'Loading watchlist…';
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
  button.disabled = true; button.textContent = 'Saving…'; msg.textContent = '';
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
  const dayList = [...new Set(rawData.map(r => r.watchDate ? watchDateTimestamp(r.watchDate) : 0).filter(t => t > 0))].sort((a, b) => a - b);
  let streak = 0, curStreak = 0, prevDay = 0;
  dayList.forEach(t => { curStreak = (!prevDay || t - prevDay <= 90000000) ? curStreak + 1 : 1; prevDay = t; if (curStreak > streak) streak = curStreak; });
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
      pr = pr.filter(r => { const dt = parseLocalDate(r.watchDate); return !!dt && dt.getDate() <= cutoff; });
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
    : (paceDiff >= 0 ? 'On track' : 'Behind') + ' by ' + Math.abs(paceDiff) + ' hrs · on pace for ' + projectedHrs + ' hrs/yr (last year ' + fmtHours(prevST) + ').';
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
    var dt = parseLocalDate(clean);
    return dt ? dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '';
  };
  // "Recently watched" means actually watched - future-dated entries are
  // planned, so they don't appear here (they still show in Data/Timeline).
  const recent = rawData
    .filter(r => r.watchDate && watchDateTimestamp(r.watchDate) <= Date.now())
    .sort((a, b) => watchDateTimestamp(b.watchDate) - watchDateTimestamp(a.watchDate))
    .slice(0, 7);
  const isMovieRow = r => String((r && r.type) || '').toLowerCase() === 'movie';
  const seasonOf = r => isMovieRow(r) ? '' : ' S' + (r.season || '1');
  // Honest hero stamp: the newest date actually watched (future-dated rows are
  // planned, so they don't count), not whatever today happens to be.
  const lastWatchedTs = rawData.reduce((max, r) => {
    const t = r.watchDate ? watchDateTimestamp(r.watchDate) : 0;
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
  const heroLatest = latest
    ? `<div class="readme-latest" title="Newest watch logged in the watchlist">
        ${latestPoster}
        <div class="ru-copy">
          <span class="ru-kicker">Last watched · ${lastWatched}</span>
          <span class="ru-title">${escapeHTML(latest.name)}${escapeHTML(latestSeason)}</span>
          <span class="ru-meta">${latestType}${latest.genre ? ' · ' + escapeHTML(latest.genre) : ''}</span>
        </div>
      </div>`
    : `<div class="readme-updated" title="Newest watch date logged in the watchlist"><strong>${lastWatched}</strong>Last watched</div>`;

  document.getElementById('app').innerHTML = `
    <div class="readme-hero">
      <div class="readme-top">
        <div>
          <h1><em>Content Tracker</em>Every hour, kept honestly.</h1>
          <p class="readme-desc">Track and analyse my media consumption across streaming platforms. See genre trends, platform habits, and how my viewing changes over time.</p>
        </div>
        ${heroLatest}
      </div>
      <div class="readme-stats">
        <div class="readme-stat">
          <div class="rs-label">Total Titles</div>
          <div class="rs-val">${total}</div>
          <div class="rs-sub"><span class="rs-count">${shows} shows</span> · <span class="rs-count rs-count-alt">${movies} movies</span></div>
        </div>
        <div class="readme-stat">
          <div class="rs-label">All Time Screentime</div>
          <div class="rs-val">${fmtCount(Math.round(allST / 60))}<small> hrs</small></div>
          <div class="rs-sub">≈ <span class="rs-count rs-count-alt">${fmtCount(Math.round(allST / 60 / 24))} days</span> of screen time</div>
        </div>
        <div class="readme-stat">
          <div class="rs-label">This Year (${cy})</div>
          <div class="rs-val">${Math.round(cyrST / 60)}<small> hrs</small></div>
          <div class="rs-sub"><span class="rs-accent">${cyrData.length} titles</span> watched in <span class="rs-year">${cy}</span></div>
        </div>
        <div class="readme-stat">
          <div class="rs-label">Top Platform</div>
          <div class="rs-val">${topPlat && topPlat[0] !== '-' ? providerMark(topPlat[0]) : ''}${topPlat ? escapeHTML(topPlat[0]) : '-'}</div>
          <div class="rs-sub">${topPlat ? '<span class="rs-count">' + topPlat[1] + ' titles</span> all time' : ''}</div>
        </div>
      </div>
    </div>
    <div class="readme-main">
      <div>
        <div class="cards-label">What's inside</div>
        <div class="cards-grid slim">
          <a class="info-card slim" href="/current" data-page="current" title="This year's stats - shows vs movies, platform breakdown, genre split and monthly viewing trend."><div class="ic-icon">${ic('calendar')}</div><div class="ic-body"><h2>Current Year</h2></div></a>
          <a class="info-card slim" href="/alltime" data-page="alltime" title="Complete viewing history across all years. Filter by year, platform or genre to spot long-term patterns."><div class="ic-icon">${ic('trend')}</div><div class="ic-body"><h2>All Time</h2></div></a>
          <a class="info-card slim" href="/data" data-page="data" title="Full list of every title logged. Search by name, filter by type, genre, platform or month."><div class="ic-icon">${ic('table')}</div><div class="ic-body"><h2>Data</h2></div></a>
          <a class="info-card slim" href="/suggestions" data-page="suggestions" title="Can't decide what to watch? Spin for a random pick from your own list, filtered by genre or type."><div class="ic-icon">${ic('dice')}</div><div class="ic-body"><h2>Random Pick</h2></div></a>
        </div>
        <div class="rw-section">
          <div class="cards-label rw-head"><span>Recently Watched</span><a href="/data" data-page="data">View all <span aria-hidden="true">→</span></a></div>
          <div class="rw-strip" id="rw-strip">${recentHTML}</div>
        </div>
        <div class="recap-card">
          <div class="recap-head"><span class="recap-kicker">Your Year in Screens</span><span class="recap-year">${cy}</span></div>
          <div class="recap-grid">
            <div class="recap-cell"><div class="recap-val">${cyrData.length}</div><div class="recap-lbl">titles</div></div>
            <div class="recap-cell"><div class="recap-val">${fmtCount(Math.round(cyrST / 60))}</div><div class="recap-lbl">hours</div></div>
            <div class="recap-cell"><div class="recap-val recap-name">${escapeHTML(String(cyTopGenre[0]))}</div><div class="recap-lbl">top genre</div></div>
            <div class="recap-cell"><div class="recap-val recap-name">${cyTopPlat[0] !== '-' ? providerMark(cyTopPlat[0]) : ''}${escapeHTML(String(cyTopPlat[0]))}</div><div class="recap-lbl">top platform</div></div>
            <div class="recap-cell"><div class="recap-val">${escapeHTML(String(cyBestMo[0]))}</div><div class="recap-lbl">best month</div></div>
            <div class="recap-cell"><div class="recap-val">${streak}</div><div class="recap-lbl">day streak</div></div>
          </div>
          <div class="recap-bar"><div class="recap-fill" data-w="${stShowsPct}"></div></div>
          <div class="recap-foot"><span class="recap-movies">${100 - stShowsPct}% movies</span><span class="recap-foot-sep">·</span><span class="recap-shows">${stShowsPct}% shows</span><span class="recap-foot-note">(by time)</span></div>
        </div>
        <div class="yoy-card">
          <div class="yoy-title">Year on Year</div>
          <div class="yoy-row">
            <div><div class="yoy-label">${yoyRange || 'This year'} so far</div><div class="yoy-val">${fmtHours(yoyCurST)}</div></div>
            <span class="${diffBadgeClass}" title="${yoyTip}">${diffBadge}</span>
          </div>
          <div class="yoy-bar-track"><div class="yoy-bar-fill" data-w="${yoyBarWidth}"></div></div>
          <div class="yoy-note">vs ${fmtHours(yoyPrevST)} in the same months of ${cy - 1}</div>
          <div class="yoy-note">full ${cy - 1}: ${fmtHours(prevST)}</div>
        </div>
      </div>
      <div class="readme-sidebar">
        <div class="fact-card">
          <div class="fact-title">Quick Facts</div>
          <div class="fact-row"><div class="fact-l">Top Genre</div><div class="fact-r">${topGenre ? escapeHTML(topGenre[0]) : '-'}</div></div>
          <div class="fact-row"><div class="fact-l">Best Month</div><div class="fact-r">${bestMo ? bestMo[0] : '-'}</div></div>
          <div class="fact-row"><div class="fact-l">Avg / Month</div><div class="fact-r">${avgMo} titles</div></div>
          <div class="fact-row"><div class="fact-l">Shows (of titles)</div><div class="fact-r">${total ? (shows / total * 100).toFixed(1) : 0}%</div></div>
          <div class="fact-row"><div class="fact-l">Movies (of titles)</div><div class="fact-r">${total ? (movies / total * 100).toFixed(1) : 0}%</div></div>
        </div>
        <div class="fact-card">
          <div class="fact-title">Insights</div>
          <div class="ins-row"><div class="ins-l">Longest binge streak</div><div class="ins-r">${streak} day${streak === 1 ? '' : 's'}</div></div>
          <div class="ins-row"><div class="ins-l">Screen-time split</div><div class="ins-r">${stShowsPct}%<span class="ins-sub"> shows / ${100 - stShowsPct}% movies</span></div></div>
          <div class="ins-row"><div class="ins-l">Most time per title</div><div class="ins-r">${escapeHTML(String(bingePlat[0]))}<span class="ins-sub"> ${fmtHours(bingePlat[1])}/title</span></div></div>
          ${yoyMonth ? `<div class="ins-row"><div class="ins-l">${escapeHTML(yoyMonth.name)}${yoyMonth.monthRunning ? ' so far' : ' ytd'}</div><div class="ins-r">${yoyMonth.curTitles}<span class="ins-sub"> vs ${yoyMonth.prevTitles} ${yoyMonth.monthRunning ? 'by this day last yr' : 'last yr'}</span></div></div>` : ''}
          <div class="ins-row"><div class="ins-l">Deepest franchise</div><div class="ins-r">${escapeHTML(String(deepFranchise[0]) || '-')}<span class="ins-sub"> ${fmtHours(deepFranchise[1])} · ${deepCount}×</span></div></div>
          <div class="ins-cta"><a href="/suggestions" data-page="suggestions">Open Random Pick <span aria-hidden="true">→</span></a></div>
        </div>
        <div class="fact-card">
          <div class="goal-top"><div class="fact-title fact-title-flush">Watch Goal · ${cy}</div><div class="goal-count"><strong>${fmtHours(cyrST)}</strong> / ${goalHrs} hrs</div></div>
          <div class="goal-track"><div class="goal-fill" data-w="${goalPct}"></div></div>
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
  const heroPoster = document.querySelector('.readme-latest');
  if (heroPoster) loadVisiblePosters(heroPoster);
}

// ── PLATFORM BARS HELPER ──────────────────────────────────────────────────
function buildPlatBars(platCounts) {
  const maxVal = platCounts[0] ? platCounts[0][1] : 1;
  return platCounts.map(([name, count]) => {
    const key = providerKey(name);
    const pct = (count / maxVal * 100).toFixed(0);
    return `<div class="plat-row">
      <div class="plat-name">${providerMark(name)}<span class="plat-label" title="${escapeHTML(name)}">${escapeHTML(name)}</span></div>
      <div class="plat-track"><div class="plat-fill pm-${key}" data-w="${pct}"></div></div>
      <div class="plat-count">${count}</div>
    </div>`;
  }).join('');
}

// ── TREEMAP HELPER ────────────────────────────────────────────────────────
// One row of cells, each as wide as its share of the genre counts. The width
// is a data attribute painted through CSSOM (style-src forbids a style= in the
// markup), which is why paintTreemapWidths() runs after every render. One
// palette only: the paper cell and an ink rule say "part of the whole", not
// "selected".
function buildTreemap(genCounts, totalGen) {
  const counts = genCounts.filter(g => g[1] > 0).slice(0, 5);
  if (!counts.length) return '<div class="tm-empty">No genre data for this view</div>';
  return counts.map(g => {
    const pct = totalGen ? (g[1] / totalGen * 100) : 0;
    return `<div class="tm-cell" data-share="${pct.toFixed(2)}">
      <span class="tm-name">${escapeHTML(g[0])}</span>
      <span class="tm-pct">${pct.toFixed(1)}% · ${g[1]}</span>
      <span class="tm-bar" aria-hidden="true"></span>
    </div>`;
  }).join('');
}
function paintTreemapWidths() {
  document.querySelectorAll('.treemap .tm-cell').forEach(cell => {
    const share = Number(cell.dataset.share) || 0;
    // CSS owns the width (`flex-basis: calc(var(--share) - gap)`), so the
    // padding and the 1px rules cannot make the small cells relatively wider.
    cell.style.setProperty('--share', String(share));
    const bar = cell.querySelector('.tm-bar');
    if (bar) bar.style.width = share + '%';
  });
}

// ── CURRENT YEAR ──────────────────────────────────────────────────────────
// ── SHARED PAGE-CHROME HELPERS ────────────────────────────────────────────
// Build <option> tags from a list; the 'all' sentinel gets the given label.
function optTags(items, allLabel) {
  return items.map(v => `<option value="${escapeHTML(v)}">${v === 'all' ? allLabel : escapeHTML(v)}</option>`).join('');
}
// Build a page-header filter control (label + select).
// `target` is "<object>.<key>" and `rebuild` names the section to redraw;
// both are read by the delegated dispatcher at the end of this file.
function phFilter(label, id, target, rebuild, optionsHtml) {
  return `<div class="ph-filter"><label class="ph-filter-label" for="${id}">${label}</label>`
       + `<select id="${id}" data-glide data-glide-size="sm" data-glide-menu-width="190" data-filter="${target}" data-rebuild="${rebuild}">${optionsHtml}</select></div>`;
}

// Re-select a persisted filter value in a rebuilt <select>; if that option
// no longer exists (its rows were deleted), drop the filter back to 'all'.
function syncFilterSelect(id, value) {
  const el = document.getElementById(id);
  if (!el) return value;
  if (Array.from(el.options).some(option => option.value === value)) { el.value = value; return value; }
  return 'all';
}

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
      ${phFilter('Platform', 'cf-plat', 'curFilters.platform', 'currentYear', platOptions)}
      ${phFilter('Genre', 'cf-genre', 'curFilters.genre', 'currentYear', genreOptions)}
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
  const yoyTip   = 'Same months compared with ' + (cy - 1) + ' (' + (yoyRange || 'no months yet') + '), not year-to-date against a full year. Full ' + (cy - 1) + ': ' + fmtHours(prevFullST) + '.';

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
        <div class="kpi-val">${fmtHours(st)}</div>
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
      ${phFilter('Year', 'af-year', 'allFilters.year', 'allTime', yearOptions)}
      ${phFilter('Platform', 'af-plat', 'allFilters.platform', 'allTime', platOptions)}
      ${phFilter('Genre', 'af-genre', 'allFilters.genre', 'allTime', genreOptions)}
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
        <div class="kpi-val">${fmtCount(Math.round(st / 60))}<small> hrs</small></div>
        <div class="kpi-sub">≈ ${fmtCount(Math.round(st / 60 / 24))} days of screen time</div>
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
      <div class="ph-left"><h1>All Shows &amp; Movies</h1><p>Your complete watchlist · sorted by watch date</p></div>
      <div class="ph-right">
        <div class="dh-pill">${ic('tv')} <strong id="dh-shows">-</strong> shows</div>
        <div class="dh-pill">${ic('film')} <strong id="dh-movies">-</strong> movies</div>
        <div class="dh-pill">Total <strong id="dh-total">-</strong></div>
      </div>
    </div>
    <div class="data-filters data-filters--data">
      <div class="df-select"><select id="df-year" aria-label="Year" data-glide data-glide-menu-width="150"  data-filter="datFilters.year" data-rebuild="dataTable" data-page-reset>${yearOpts}</select></div>
      <div class="df-select"><select id="df-plat" aria-label="Platform" data-glide data-glide-menu-width="180"  data-filter="datFilters.platform" data-rebuild="dataTable" data-page-reset>${platOpts}</select></div>
      <div class="df-select"><select id="df-type" aria-label="Type" data-glide data-glide-menu-width="150"  data-filter="datFilters.type" data-rebuild="dataTable" data-page-reset>${typeOpts}</select></div>
      <div class="df-select"><select id="df-genre" aria-label="Genre" data-glide data-glide-menu-width="180" data-filter="datFilters.genre" data-rebuild="dataTable" data-page-reset>${genreOpts}</select></div>
      <div class="df-select"><select id="df-month" aria-label="Month" data-glide data-glide-menu-width="150" data-filter="datFilters.month" data-rebuild="dataTable" data-page-reset>${monthOpts}</select></div>
      <div class="df-divider"></div>
      <div class="df-search">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="6.5" cy="6.5" r="5" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5L14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        <input id="df-search" type="text" aria-label="Search by name" placeholder="Search by name…" data-filter="datFilters.search" data-rebuild="dataTable" data-page-reset>
      </div>
    </div>
    <div class="data-main">
      <div class="data-header-row">
        <div class="data-count" id="dat-count"></div>
        <div class="data-tools">
          <label class="tool-select" title="How many rows to show at once">Rows
            <select id="data-per" aria-label="Rows per page" data-glide data-glide-size="sm" data-glide-menu-width="110">
              <option value="25">25</option>
              <option value="50">50</option>
              <option value="100">100</option>
              <option value="9999">All</option>
            </select>
          </label>
          <span class="rating-status" id="rat-status"></span>
          <button class="tool-btn" id="rat-load" type="button" title="Fetch the public rating for every title still missing one, so sorting and the CSV export cover the whole list">⭐ Load all ratings</button>
          <button class="tool-btn" id="data-export" type="button" title="Download the filtered list as CSV">⬇ CSV</button>
          <button class="data-reset tu-btn" id="data-reset" type="button">Reset filters</button>
        </div>
      </div>
      <p class="table-hint" aria-hidden="false">Swipe sideways to see every column <span aria-hidden="true">→</span></p>
      <div id="dat-table"></div>
      <div class="pagination" id="dat-pag"></div>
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
    if (!th) return;
    sortDataBy(th.dataset.sort);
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
      const t = watchDateTimestamp(r.watchDate);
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
  return '<th class="sortable" data-sort="' + key + '" tabindex="0" aria-sort="' + state + '" title="Sort by ' + label.toLowerCase() + '">' + label +
    (active ? '<span class="sort-arrow">' + arrow + '</span>' : '') + '</th>';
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

  if (!d.length) {
    el('dat-table').innerHTML = '<div class="empty-state"><span>' + ic('search') + '</span>No titles match your filters</div>';
    el('dat-pag').innerHTML = '';
    return;
  }

  const fmtDate = function(s) {
    if (!s) return '-';
    var clean = String(s).trim();
    if (/^\d{1,2}\s+[A-Za-z]{3}\s+\d{4}$/.test(clean)) return clean;
    var dt = parseLocalDate(clean);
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
      '<span class="title-cell">' + name + '<span class="season-note">' + escapeHTML(seasonStr) + '</span>' + epsMobile + '</span>' +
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

  var prevDisabled = dataPageNum <= 1 ? 'disabled' : '';
  var nextDisabled = dataPageNum >= totalPages ? 'disabled' : '';

  el('dat-pag').innerHTML =
    '<div class="pag-info">Showing ' + (start + 1) + '–' + Math.min(end, d.length) + ' of ' + d.length +
      '<span class="pag-page"> · page ' + dataPageNum + ' of ' + totalPages + '</span></div>' +
    '<div class="pag-btns">' +
      '<button class="pag-btn" data-page-step="prev" ' + prevDisabled + '>← Prev</button>' +
      '<button class="pag-btn" data-page-step="next" ' + nextDisabled + '>Next →</button>' +
    '</div>';

  updateRatingStatus();
}

// ── RATINGS ───────────────────────────────────────────────────────────────
// Public ratings arrive with the on-demand TMDB/OMDb lookup and are stored with
// the entry on the server, so a fresh browser sees the same rating. The
// per-device cache is only a display shortcut now. This shows honest server
// coverage and fills the rest in one pass, one lookup per title and kind.
function cachedRating(name) {
  const cached = MEDIA_CACHE[String(name || '').trim().toLowerCase()];
  return (cached && Number(cached.rating) > 0) ? Number(cached.rating) : 0;
}
function ratingCoverage() {
  let have = 0, dead = 0;
  rawData.forEach(r => {
    // The server row is the source. A rating in this browser's cache is only a
    // display shortcut, so it must not make the stored coverage look complete.
    if (Number(r.rating) > 0) have++;
    // A title the media API has already answered for, without a rating, can't
    // gain one by asking again - count it as unavailable rather than letting it
    // hold the coverage short forever.
    else if (mediaMissed(String(r.name || '').trim().toLowerCase())) dead++;
  });
  return { have: have, dead: dead, total: rawData.length, missing: rawData.length - have - dead };
}
let ratingScan = { running: false, done: 0, total: 0 };
function updateRatingStatus() {
  const status = document.getElementById('rat-status');
  const btn    = document.getElementById('rat-load');
  if (!status && !btn) return;
  const cov = ratingCoverage();
  if (status) {
    status.textContent = ratingScan.running
      ? '⏳ Ratings ' + cov.have + '/' + cov.total + ' stored · fetching ' + ratingScan.done + '/' + ratingScan.total + ' titles'
      : 'Ratings ' + cov.have + '/' + cov.total + ' stored' + (cov.dead ? ' · ' + cov.dead + ' unavailable' : '');
    status.classList.toggle('complete', cov.missing === 0);
  }
  if (btn) {
    btn.disabled = ratingScan.running || cov.missing === 0;
    btn.textContent = ratingScan.running
      ? '⏳ Loading…'
      : (cov.missing === 0 ? '⭐ Ratings complete' : '⭐ Load all ratings (' + cov.missing + ')');
  }
}

// One lookup per title and kind fills every row of that title on the server.
// A row without an id cannot be stored, so it is not put in the pass.
function missingRatingRows(rows) {
  const seen = new Set();
  const pending = [];
  (rows || []).forEach(row => {
    const key = String((row && row.name) || '').trim().toLowerCase();
    const kind = String((row && row.type) || '').toLowerCase() === 'movie' ? 'movie' : 'tv';
    if (!key || !(Number(row && row.row) > 0) || Number(row && row.rating) > 0) return;
    if (mediaMissed(key) || seen.has(key + '|' + kind)) return;
    seen.add(key + '|' + kind);
    pending.push(row);
  });
  return pending;
}

// The shared scan. The server writes the rating to every row of the title and
// kind, so a season set fills in one lookup; paint that set locally as well.
// The local cache's rating is ignored here: only the server row is authoritative.
async function scanRatings(pending, onProgress) {
  let next = 0, done = 0;
  const worker = async () => {
    while (next < pending.length) {
      const row = pending[next++];
      const key = String(row.name || '').trim().toLowerCase();
      const kind = String(row.type || '').toLowerCase() === 'movie' ? 'movie' : 'tv';
      try {
        const meta = await lookupMedia(key, row.name, kind, row.row, true);
        const rating = Number(meta && meta.rating);
        if (rating > 0) {
          rawData.forEach(other => {
            if (String(other.name || '').trim().toLowerCase() === key &&
                (String(other.type || '').toLowerCase() === 'movie') === (kind === 'movie')) {
              other.rating = rating;
            }
          });
        }
      } catch (e) { /* a failed title stays unknown; the next visit retries */ }
      done++;
      if (onProgress) onProgress(done, pending.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, pending.length) }, () => worker()));
  return done;
}

async function loadAllRatings() {
  if (ratingScan.running) return;
  const pending = missingRatingRows(rawData);
  if (!pending.length) { updateRatingStatus(); return; }
  ratingScan = { running: true, done: 0, total: pending.length };
  updateRatingStatus();
  await scanRatings(pending, (done, total) => {
    ratingScan.done = done;
    if (done % 4 === 0 || done === total) updateRatingStatus();
  });
  ratingScan.running = false;
  updateRatingStatus();
  // Repaint the visible page so the new stars show up straight away.
  if (document.getElementById('dat-table')) updateDataTable();
}

// ── PER HOUR ──────────────────────────────────────────────────────────────
// Two figures from numbers the store holds, now that the fetched rating is
// saved with the row:
//   episodes per hour = Episode Count ÷ (Screentime ÷ 60), content density;
//   value score       = Rating × Episode Count;
//   value per hour    = value score ÷ (Screentime ÷ 60).
// A rating of 0 or no rating has no value figure; a film's 0 episodes scores 0.
// A row with no runtime can still show its score, just not a per-hour figure.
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
      fmtCount(Math.round(summary.hours)) + ' hrs logged';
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
          The value score is the public 0-10 rating multiplied by the episode count. Value per hour divides that score by the runtime in hours. A long season of good episodes scores higher than one short good clip.
          The rating is now stored with the watchlist, not only in this browser. A rating of 0 means the site could not find one, not a score of zero.
          <div class="ph-formula">Value score = Rating × Episode Count · Value per hour = Value score ÷ (Screentime ÷ 60)</div>
          <div class="ph-note-gap" aria-hidden="true"></div>
          <span class="ph-em">A film has 0 episodes,</span> so its value score is 0; the formula counts it at the bottom. A row with no rating or no runtime has no value per hour, and shows "—"; a row with no runtime can still show its score. Episodes per hour stays beside the value figure: it measures content density, not value.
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

// ── TIMELINE ──────────────────────────────────────────────────────────────
function shortDate(value) {
  const d = parseLocalDate(value);
  return d ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '';
}

function renderTimeline() {
  const dated = rawData.filter(r => r.watchDate).slice().sort((a, b) => watchDateTimestamp(b.watchDate) - watchDateTimestamp(a.watchDate));
  const byKey = {};
  dated.forEach(r => { const k = (r.year || '?') + '|' + (r.month || ''); (byKey[k] = byKey[k] || []).push(r); });
  const keys = Object.keys(byKey);
  keys.sort((a, b) => {
    const [ya, ma] = a.split('|');
    const [yb, mb] = b.split('|');
    if (ya !== yb) return Number(yb || 0) - Number(ya || 0);
    return MONTHS.indexOf(mb || '') - MONTHS.indexOf(ma || '');
  });
  // 370 entries in one scroll was the worst page to actually use: long months
  // now start collapsed, the month headers stick, and a jump bar skips years.
  const COLLAPSE_AFTER = 5;
  const yearSeen = {};
  const sections = keys.map(k => {
    const [year, month] = k.split('|');
    const items = byKey[k].map((r, i) => {
      const season = (r.season ? ' <span class="tl-season">S' + escapeHTML(r.season) + '</span>' : '');
      const type = r.type && r.type.toLowerCase() === 'movie' ? 'Movie' : 'Show';
      const typeKey = type === 'Movie' ? 'movie' : 'show';
      const extra = i >= COLLAPSE_AFTER ? ' tl-extra' : '';
      return '<div class="tl-item tl-item-' + typeKey + extra + '">' +
        '<span class="tl-name">' + escapeHTML(r.name) + season + '</span>' +
        '<span class="tl-meta"><span class="tl-type tl-type-' + typeKey + '">' + escapeHTML(type) + '</span> · ' + escapeHTML(r.genre || '') + '</span>' +
        '<span class="tl-date">' + escapeHTML(shortDate(r.watchDate)) + '</span>' +
      '</div>';
    }).join('');
    // The first section of each year carries the anchor the jump bar targets.
    const anchor = yearSeen[year] ? '' : ' id="tl-y' + escapeHTML(String(year)) + '"';
    yearSeen[year] = true;
    const hiddenCount = byKey[k].length - COLLAPSE_AFTER;
    const moreBtn = hiddenCount > 0
      ? '<button class="tl-more" type="button" aria-expanded="false">Show ' + hiddenCount + ' more</button>'
      : '';
    // timeline-calendar.js reads the label and count from here, so the pinned
    // bar keeps naming the month once the heading itself has scrolled away.
    const label = (month || 'N/A') + ' ' + String(year);
    return '<div class="tl-section"' + anchor + ' data-tl-label="' + escapeHTML(label) + '" data-tl-count="' + byKey[k].length + '">' +
      '<div class="tl-head">' + escapeHTML(month || 'N/A') + ' ' + escapeHTML(String(year)) + '<span class="tl-count">' + byKey[k].length + '</span></div>' +
      '<div class="tl-list">' + items + moreBtn + '</div>' +
    '</div>';
  }).join('');

  const years = [...new Set(keys.map(k => k.split('|')[0]))];
  const jumpBar = years.length > 1
    ? '<div class="tl-jump"><span class="tl-jump-label">Jump to</span>' +
        years.map(y => '<button class="tl-jump-btn" type="button" data-year="' + escapeHTML(String(y)) + '">' + escapeHTML(String(y)) + '</button>').join('') +
      '</div>'
    : '';

  document.getElementById('app').innerHTML =
    '<div class="page-header"><div class="ph-left"><h1>Timeline</h1><p>Your watch history, month by month</p></div></div>' +
    '<div class="timeline' + (jumpBar ? ' has-jump' : '') + '" data-timeline-calendar>' +
      '<div class="tl-trend" id="tlTrend" data-ac-label="titles watched"></div>' +
      jumpBar +
      '<div data-tl-header data-tl-caption="Timeline" data-tl-noun="month"></div>' +
      sections +
    '</div>';

  bindTimelineNav();
  renderTimelineTrend(dated);
}

/* Watches per month, as the design system's analytics-chart. The rows already
   carry year and month for the pinned bar, so the counts come from the same
   grouping the page is built from - no second query and no second definition
   of "a watch month". */
function renderTimelineTrend(dated) {
  const host = document.getElementById('tlTrend');
  if (!host || !window.AnalyticsChart) return;
  const now = new Date();
  const points = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const name = MONTHS[d.getMonth()];
    points.push({
      label: name.slice(0, 3) + ' ' + String(d.getFullYear()).slice(2),
      value: dated.filter(r => Number(r.year) === d.getFullYear() && r.month === name).length,
    });
  }
  AnalyticsChart.render(host, points, { label: 'titles watched' });
}

// Jump bar + month expanders for the timeline.
function bindTimelineNav() {
  document.querySelectorAll('.tl-jump-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = document.getElementById('tl-y' + btn.dataset.year);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
  document.querySelectorAll('.tl-more').forEach(btn => {
    btn.addEventListener('click', () => {
      const section = btn.closest('.tl-section');
      if (!section) return;
      const open = section.classList.toggle('expanded');
      btn.setAttribute('aria-expanded', String(open));
      const hidden = section.querySelectorAll('.tl-extra').length;
      btn.textContent = open ? 'Show less' : 'Show ' + hidden + ' more';
    });
  });
}

// ── RELEASE CALENDAR ──────────────────────────────────────────────────────
// A rolling release calendar. Films come from TMDB (the same key tmdb-search.js
// already uses, so there is nothing new to configure) and episodes from TVmaze,
// whose /schedule/full endpoint answers with the whole future schedule in one
// request - broadcast *and* streaming, every country.
//
// Rolling means nothing about it is fixed at build time:
//   * **This year** is month by month, from the current month to December. The
//     months come from the clock, so a finished month drops out of the strip and
//     a new one joins it at midnight with no deploy.
//   * **Next year** is one year-at-a-glance view: twelve sections, one per month,
//     of what is already dated. That is a genuinely different thing to fetch -
//     a year cannot be listed to the day (the function switches to a
//     popularity-ordered window for it, see moviePlan) - which is why the two
//     scopes are two windows rather than one long one.
//   * It refreshes itself: a 20-minute background poll, a refetch when the tab
//     comes back into view, and a midnight rollover that moves "today", drops
//     the month that just ended and rolls the two year tabs over on 1 January.
//     The function's own CDN cache (max-age 900) is what the background poll
//     mostly reads, and Refresh passes ?fresh= to ask for a URL the CDN has
//     never seen.
//
// One more thing worth knowing: "everything" is a real number here. Once daily
// news and talk shows count, TVmaze lists ~300 entries a day, so the default
// view is premieres + films and the day drawer is where the complete list lives.
const CALENDAR_URL = '/.netlify/functions/calendar';
// Bump this whenever the calendar's response shape changes in a way that must
// invalidate month responses already sitting in a browser or edge cache. It is
// part of every data URL, not a proof read after the fact: a cached response
// cannot be made to reveal that it is missing a new field.
const CAL_DATA_VERSION = 2;
const CAL_TTL_MS = 20 * 60 * 1000;    // how long a loaded window stays fresh
const CAL_AUTO_MS = 20 * 60 * 1000;   // and how often the open one is refetched
const CAL_CACHE_MAX = 4;              // windows kept in memory (this year + the year ahead)
const CAL_REGIONS = [
  ['US', 'United States'], ['GB', 'United Kingdom'], ['IN', 'India'], ['CA', 'Canada'],
  ['AU', 'Australia'], ['DE', 'Germany'], ['FR', 'France'], ['NL', 'Netherlands'],
  ['ES', 'Spain'], ['IT', 'Italy'], ['BR', 'Brazil'], ['MX', 'Mexico'], ['JP', 'Japan'],
  ['KR', 'South Korea'], ['SE', 'Sweden'], ['NO', 'Norway'], ['DK', 'Denmark'],
  ['PL', 'Poland'], ['PT', 'Portugal'], ['IE', 'Ireland'], ['NZ', 'New Zealand'],
  ['ZA', 'South Africa'], ['AE', 'United Arab Emirates'], ['SG', 'Singapore']
];
// A film releases country by country, so "every region" is not a region code the
// API has: it is the sentinel the picker offers, and the list above is what the
// page fans out over - one movies request per region - when it is chosen. This
// array is the one place that list is defined, so the dropdown and the calendar
// can never disagree about what "all" means.
const CAL_REGION_ALL = 'all';
const calRegionKnown = value => value === CAL_REGION_ALL || CAL_REGIONS.some(region => region[0] === value);
// Monday-first, matching the en-GB dates used everywhere else in the app.
const CAL_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
// No floor on the platform list. A threshold used to hide any platform with
// fewer than eight releases in the window, which is not a list of the quiet ones
// - the whole-year view is thin by nature - but of the ones you cannot ask for:
// CBS, Hulu, Netflix, Disney+ and HBO Max all fell off it there. Every platform
// with a release in the loaded window earns an option instead; the cap only
// bounds a runaway list.
const CAL_PLATFORM_CAP = 30;
const CAL_DAILY_KINDS = new Set(['news', 'talk show']);
// The floor for what counts as a strip that airs every day. The "Episode
// releases" scope leaves those out (see calIndex), and the number of days it
// takes is scaled by the length of the window, so the same rule holds for a
// month (a third of it) and for a year (where a fixed five would flag every
// weekly show the moment it appeared 52 times).
const CAL_DAILY_FLOOR = 5;
const CAL_PREVIEW = 3;  // entries a day cell shows before its "+N more"

// The filters are kept on the device, like the region below: the calendar then
// opens on the view that was actually asked for - "Episode releases" stays
// applied through a reload, a new tab or a later visit - instead of falling back
// to the default, which reads as missing data rather than as a filter.
const CAL_FILTERS_KEY = 'ct-cal-filters';
const CAL_SCOPES = ['new', 'episodes', 'all'];
const CAL_TYPES = ['all', 'movie', 'episode'];
// The widest view is the default: every release of both kinds, on every service
// the watchlist logs against. "New & notable" is still one select away for a
// month that reads better with the weekly run of shows thinned out.
const CAL_FILTER_DEFAULTS = { scope: 'all', type: 'all', platform: 'all', search: '', forYou: false };
// The shape of the stored filters, bumped when a default above changes. Storing
// only happens on a deliberate change, so an untouched device has nothing saved
// and needs no bump - but a device that once stored the *old* default would keep
// opening on it, which reads as the new default never having taken effect.
const CAL_FILTERS_VERSION = 2;
function calStoredFilters() {
  const fallback = CAL_FILTER_DEFAULTS;
  try {
    const saved = JSON.parse(localStorage.getItem(CAL_FILTERS_KEY) || 'null');
    if (!saved || typeof saved !== 'object' || saved.v !== CAL_FILTERS_VERSION) return fallback;
    return {
      scope: CAL_SCOPES.indexOf(saved.scope) === -1 ? fallback.scope : saved.scope,
      type: CAL_TYPES.indexOf(saved.type) === -1 ? fallback.type : saved.type,
      platform: typeof saved.platform === 'string' && saved.platform ? saved.platform.slice(0, 60) : 'all',
      search: typeof saved.search === 'string' ? saved.search.slice(0, 60) : '',
      forYou: saved.forYou === true
    };
  } catch (e) { return fallback; }
}
function calSaveFilters() {
  // An empty platform is what a rebuilt <select> reads back as, and it means
  // 'all' to calMatches - so store it that way rather than as a blank that a
  // later load would have to make sense of.
  try {
    localStorage.setItem(CAL_FILTERS_KEY, JSON.stringify({
      v: CAL_FILTERS_VERSION,
      scope: calFilters.scope,
      type: calFilters.type,
      platform: calFilters.platform || 'all',
      search: calFilters.search,
      forYou: Boolean(calFilters.forYou)
    }));
  } catch (e) { /* private mode */ }
}
let calFilters = calStoredFilters();
// Movies release on a per-country schedule, so the region decides what the film
// half of the calendar contains - and the default is every region at once: a
// release calendar that quietly dropped everything outside one country was the
// wrong default for a watchlist that is not itself in one country. A single
// region is still one choice away, and a remembered one wins over the default.
let calRegion = (() => {
  try {
    const saved = localStorage.getItem('ct-cal-region');
    if (calRegionKnown(saved)) return saved;
  } catch (e) { /* private mode - fall through to the default */ }
  return CAL_REGION_ALL;
})();
let calState = {
  cache: new Map(),   // window key -> { data, loadedAt, updatedAt } - one entry per built window
  key: '',            // the window key currently painted
  data: null,         // { days, movies, episodes, platforms, warnings, generatedAt }
  loadedAt: 0,
  updated: '',        // "14:32" - when the painted window was last fetched
  status: 'idle',     // idle | loading | ready | error
  error: '',
  notice: '',         // a background refresh that failed, while a window is on screen
  scope: 'year',      // 'year' = this year month by month | 'next' = next year at a glance
  month: 0,           // index into calYearMonths() for the 'year' scope
  dateKey: '',        // today, so the minute tick can notice midnight
  expanded: new Set(),// year-view months opened with "Show all"
  openDay: '',        // ISO date of the open day drawer, '' when closed
  dayAll: false,      // the drawer is showing the day's full list ignored by filters
  opener: null,       // element to hand focus back to when the drawer closes
  platformsKey: '',
  platformOptions: [],
  direct: null        // a title found by name, outside the window's own list
};
let calTracked = new Set();
let calTimers = [];
// True while the calendar is painted inside the Admin page: every listing then
// carries one extra button that adds it straight to the watchlist. Only one
// page exists at a time, so this is set on each calendar-bearing render and
// read at paint time - never toggled per item.
// calAdded remembers this visit's quick adds by normalised title, so a repaint
// (which rebuilds calTracked from the not-yet-reloaded watchlist) keeps the
// done state and the ✓ marker instead of forgetting the click.
let calAdminAdd = false;
let calAdded = new Set();

function calISO(date) {
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
}
// Whole days in an inclusive ISO range - the denominator for "is this a daily
// strip" and nothing else.
function calDayCount(from, to) {
  const start = Date.parse(from + 'T00:00:00Z');
  const end = Date.parse(to + 'T00:00:00Z');
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(1, Math.round((end - start) / 86400000) + 1) : 1;
}
function calMonthAt(year, month) {
  return {
    year: year,
    month: month,
    label: MONTHS[month] + ' ' + year,
    short: MONTHS[month].slice(0, 3),
    first: calISO(new Date(year, month, 1)),
    last: calISO(new Date(year, month + 1, 0))
  };
}
// Every month of this year that is still to come - the current one through
// December. A month that has *ended* is not offered at all: nobody plans around
// one. The month that is running is offered whole, its past days included, since
// they are part of the month you are looking at.
function calYearMonths(now) {
  now = now || new Date();
  const months = [];
  for (let month = now.getMonth(); month < 12; month++) months.push(calMonthAt(now.getFullYear(), month));
  return months;
}
function calNextYearWindow(now) {
  now = now || new Date();
  const year = now.getFullYear() + 1;
  return { year: year, from: calISO(new Date(year, 0, 1)), to: calISO(new Date(year, 11, 31)) };
}
// The one window the current view is asking for. A month is asked for whole -
// the current one included, so its past days carry the releases that were on
// them instead of being a row of blanks - and next year is asked for whole by
// definition. The days of the current month that are already behind us are not
// in the schedule response the function fetches first; it goes back for them
// itself (see backfillDays in calendar.js), which is why the page asks for the
// whole month and gets a whole month.
function calScopeWindow() {
  const now = new Date();
  if (calState.scope === 'next') return calNextYearWindow(now);
  const months = calYearMonths(now);
  const month = months[Math.min(calState.month, months.length - 1)] || months[0];
  return { month: month, from: month.first, to: month.last };
}
function calWindowKey(win) {
  return win.from + '|' + win.to + '|' + calRegion;
}
// One slot per grid cell: leading blanks so the 1st lands under its weekday,
// then every day of the month.
function calSlots(month) {
  const lead = (new Date(month.year, month.month, 1).getDay() + 6) % 7;
  const days = new Date(month.year, month.month + 1, 0).getDate();
  const slots = [];
  for (let i = 0; i < lead; i++) slots.push('');
  for (let day = 1; day <= days; day++) slots.push(month.first.slice(0, 8) + String(day).padStart(2, '0'));
  return slots;
}
// Within a day the most interesting things lead: a new series first, then a
// film, then a returning season, then the weekly run of shows already on. Daily
// news rounds out the tail - which is what "every single thing" honestly looks
// like once a schedule stops flattering itself.
function calRank(item) {
  if (item.media === 'movie') return item.platforms.length ? 2 : 3;
  if (item.premiere === 'series') return item.streaming ? 0 : 1;
  if (item.premiere === 'season') return item.streaming ? 4 : 5;
  if (item.streaming) return 6;
  return CAL_DAILY_KINDS.has(String(item.kind || '').toLowerCase()) ? 8 : 7;
}
// What "trendy" means, in one place: where an item sits among its own kind - a
// percentile, so "the most popular film of the window" and "the most popular show
// of the window" are worth the same - plus a nudge for a rating, for arriving on
// a streaming service and for being a premiere. The two sources' figures are NOT
// one scale: TMDB's popularity is an unbounded hotness number with a long tail
// (median 3 across a month of films) while TVmaze's show weight saturates - 38
// different shows share a 100 in a single October - so a raw score compares TVmaze
// against itself and buries a Friday's theatrical opening under a PBS cooking
// show. calRank is what the day drawer is built on, because a schedule reads as
// tiers; this is what the month's cells preview, because a picture reads as what
// people watch.
function calTrend(item) {
  // The rating is a nudge, not a vote: a film a month from release often has no
  // vote average at all (that is a 0 here), and a thin one would otherwise beat a
  // bigger opening on its own.
  return item.pct * 100 + item.rating * 0.5 + (item.streaming ? 5 : 0) + (item.premiere ? 10 : 0);
}
// Ranks each kind against itself and stores the result as `pct` on the item: the
// strongest film of the window and the strongest show of the window both come out
// at 1, a median one at 0.5. Equal figures share a rank, so a saturated weight
// cannot decide anything on its own.
function calPopularity(list) {
  const sorted = list.slice().sort((a, b) => a.weight - b.weight);
  // One film in the window is still the best film in the window.
  if (sorted.length === 1) { sorted[0].pct = 1; list.forEach(item => { item.trend = calTrend(item); }); return; }
  const last = Math.max(1, sorted.length - 1);
  let start = 0;
  while (start < sorted.length) {
    let end = start;
    while (end + 1 < sorted.length && sorted[end + 1].weight === sorted[start].weight) end++;
    const pct = ((start + end) / 2) / last;
    for (let i = start; i <= end; i++) sorted[i].pct = pct;
    start = end + 1;
  }
  list.forEach(item => {
    if (!Number.isFinite(item.pct)) item.pct = 0;
    item.trend = calTrend(item);
  });
}
const CAL_TIER_LABELS = ['Series premieres', '', 'Films', '', 'Season premieres', '', 'Streaming episodes', 'Broadcast episodes', 'News & talk'];
function calLabel(item) {
  if (item.media === 'movie') return 'Film';
  if (item.premiere === 'series') return 'Series premiere';
  if (item.premiere === 'season') return 'S' + (item.season || 1) + ' premiere';
  if (!item.number) return 'New episode';
  return 'S' + (item.season || 0) + 'E' + item.number;
}
function calTitle(item) { return item.title + ' ' + (item.episode || ''); }
// Titles the watchlist already knows about - a calendar entry you have logged
// is worth marking, and the sheet's "Homeland All Seasons" has to match the
// show the calendar lists bare.
function calTrackedTitles() {
  const set = new Set();
  rawData.forEach(row => {
    const name = dupNormTitle(row.name);
    if (!name) return;
    set.add(name);
    const bare = dupNormTitle(String(row.name || '').replace(/\s+(all seasons|season\s*\d+|s\s*\d+)$/i, ''));
    if (bare) set.add(bare);
  });
  return set;
}
// A release the watchlist already holds. Days lead with these: what you have is
// what you came to the calendar for, and the rest of the day is what is on.
function calInList(item) {
  return calTracked.has(dupNormTitle(item.title));
}
// The calendar's "For you" ranking is intentionally explainable: a release is
// scored by the genres in the watchlist, lifted against how common that genre is
// in the loaded window. A genre you watch often but that is rare in the month
// ranks above the month's wall-to-wall drama, which is what makes the ranking
// personal instead of just "everything is Drama".
function calTasteProfile() {
  const counts = new Map();
  rawData.forEach(row => {
    genreTokens(row.genre).forEach(key => counts.set(key, (counts.get(key) || 0) + 1));
  });
  return { counts: counts, total: rawData.length || 1 };
}
function calTasteBase(days) {
  const counts = new Map();
  let total = 0;
  Object.keys(days).forEach(date => {
    days[date].forEach(item => {
      const keys = genreTokens((item.genres || []).join('&'));
      if (!keys.length) return;
      total++;
      keys.forEach(key => counts.set(key, (counts.get(key) || 0) + 1));
    });
  });
  return { counts: counts, total: Math.max(1, total) };
}
function calTasteScore(item, profile, base) {
  let score = 0;
  const matches = [];
  genreTokens((item.genres || []).join('&')).forEach(key => {
    const watched = profile.counts.get(key) || 0;
    if (!watched) return;
    const share = watched / profile.total;
    const baseShare = (base.counts.get(key) || 0) / base.total;
    score += Math.min(4, share / Math.max(baseShare, 0.006));
    matches.push(key);
  });
  return { score: Math.round(score * 10) / 10, matches: matches };
}
function calAnnotateTaste(days) {
  const profile = calTasteProfile();
  const base = calTasteBase(days);
  Object.keys(days).forEach(date => {
    days[date].forEach(item => {
      const taste = calTasteScore(item, profile, base);
      item.taste = taste.score;
      item.tasteMatches = taste.matches;
      item.forYou = Boolean(calFilters.forYou) && taste.score >= 2;
    });
  });
}
function calTasteTitle(item) {
  const labels = (item.genres || []).filter(name => (item.tasteMatches || []).some(key => genreTokens(name).indexOf(key) !== -1));
  return labels.length ? 'Matches genres you watch: ' + labels.join(' · ') : 'Matches the genres you watch';
}
function calSafeUrl(url) {
  return /^https?:\/\//i.test(String(url || '')) ? String(url) : '';
}
// ── IMDb LINKS ───────────────────────────────────────────────────────────
// A calendar title links to its own IMDb page rather than to the API the row
// came from: IMDb is the page you were going to look at anyway. An episode
// arrives with its page already (the function carries it for free out of the
// payload it fetches), a film does not - TMDB's list endpoints have no `imdb_id`
// - so a film's page is resolved on the click, remembered on the device, and a
// title with no page to be had falls back to an IMDb search for its name. A
// click therefore never lands on TVmaze or TMDB.
const IMDB_CACHE_KEY = 'ct-imdb';
const IMDB_CACHE_MAX = 400;
function imdbLookupCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(IMDB_CACHE_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch (e) { return {}; }
}
function imdbLookupRemember(tmdbId, url) {
  try {
    const cache = imdbLookupCache();
    cache[tmdbId] = url || '';
    const keys = Object.keys(cache);
    if (keys.length > IMDB_CACHE_MAX) keys.slice(0, keys.length - IMDB_CACHE_MAX).forEach(key => delete cache[key]);
    localStorage.setItem(IMDB_CACHE_KEY, JSON.stringify(cache));
  } catch (e) { /* private mode - the click just resolves again next time */ }
}
function imdbTmdbId(item) {
  return item && item.media === 'movie' && /^m\d+$/.test(String(item.id)) ? String(item.id).slice(1) : '';
}
function imdbSearchUrl(item) {
  const year = item.media === 'movie' ? String(item.date || '').slice(0, 4) : '';
  return 'https://www.imdb.com/find/?q=' + encodeURIComponent([item.title, year].filter(Boolean).join(' ')) + '&s=tt';
}
// What the link should point at right now: its own page when that is known,
// otherwise a search a click can still improve on.
function calImdbHref(item) {
  if (item.imdb) return item.imdb;
  const tmdbId = imdbTmdbId(item);
  if (tmdbId) {
    const known = imdbLookupCache()[tmdbId];
    if (known) return known;
  }
  return imdbSearchUrl(item);
}
// True while a film's own page is still unknown - the case worth intercepting.
function calImdbPending(item) {
  if (item.imdb) return false;
  const tmdbId = imdbTmdbId(item);
  return Boolean(tmdbId) && !imdbLookupCache()[tmdbId];
}
// The attributes of a link to the release's own IMDb page - the one place they
// are built, so the drawer's title and its ↗, and the title on every tile, cannot
// drift apart. A film's page is not known until it is clicked (see calOpenImdb),
// so such an anchor carries the lookup instead of a final URL: its href is an
// IMDb search of the title, which is where the click lands if the exact page
// cannot be resolved.
function calImdbAttrs(item) {
  const pending = calImdbPending(item)
    ? ' data-act="calendarAction" data-cal="imdb" data-tmdb="' + escapeHTML(imdbTmdbId(item)) +
      '" data-title="' + escapeHTML(item.title) + '" data-date="' + escapeHTML(item.date || '') + '"'
    : '';
  return ' href="' + escapeHTML(calImdbHref(item)) + '" target="_blank" rel="noopener" title="Open on IMDb"' + pending;
}
// Opens IMDb for a title, resolving a film's page first when it is not known yet.
// The tab is opened *inside the click*, before the request goes out: a
// window.open that waits for a response is exactly what browsers block as a
// popup, and the wait here is one cached lookup.
async function calOpenImdb(item) {
  const fallback = imdbSearchUrl(item);
  if (item.imdb) { window.open(item.imdb, '_blank', 'noopener'); return; }
  const tmdbId = imdbTmdbId(item);
  if (!tmdbId) { window.open(fallback, '_blank', 'noopener'); return; }
  const known = imdbLookupCache()[tmdbId];
  if (known) { window.open(known, '_blank', 'noopener'); return; }
  const win = window.open('', '_blank');
  if (!win) { window.location.href = fallback; return; }   // popup blocked: use this tab
  try { win.opener = null; } catch (e) { /* very old browsers */ }
  let url = fallback;
  try {
    const answer = await Shared.requestJSON('/.netlify/functions/imdb-id?id=' + encodeURIComponent(tmdbId));
    const data = answer.data;
    if (answer.ok) {
      // A null answer is remembered too: a film the source has no IMDb id for
      // must not be looked up again on every single click.
      imdbLookupRemember(tmdbId, data && data.imdb ? data.imdb : '');
      if (data && data.imdb) url = data.imdb;
    }
  } catch (error) { /* the search page is the fallback */ }
  win.location.href = url;
}
// The cinema "platform" the calendar's own function labels a theatre release
// with (the Sheet's own wording for it), as opposed to a service a film
// arrives on.
const CAL_THEATER = 'Theater';
// Both sources are reshaped into one item shape so the grid, the agenda and the
// drawer can share a single renderer and a single filter.
function calIndex(payload, win) {
  const days = {};
  const platformCounts = new Map();
  const movies = [];
  const episodes = [];
  const bump = (name, streaming) => {
    if (!name) return;
    const row = platformCounts.get(name) || { name: name, streaming: false, count: 0 };
    row.count++;
    row.streaming = row.streaming || streaming;
    platformCounts.set(name, row);
  };

  (payload.movies || []).forEach(movie => {
    if (!movie.title || !movie.date) return;
    const providers = Array.isArray(movie.providers) ? movie.providers.filter(Boolean) : [];
    // A cinema release is a platform here (the Sheet's "Theater"), but it is not
    // a service a film *arrives on*: treating it as one would rank a film that
    // is only in cinemas alongside the week's streaming drops.
    const streaming = providers.some(name => name !== CAL_THEATER);
    const film = {
      media: 'movie', id: 'm' + movie.id, title: movie.title, episode: '',
      date: movie.date, time: '', season: 0, number: 0,
      platform: providers[0] || '', platforms: providers, streaming: streaming,
      kind: 'Film', poster: movie.poster || null, rating: Number(movie.rating) || 0,
      weight: Math.max(0, Math.min(100, Number(movie.popularity) || 0)),
      genres: Array.isArray(movie.genres) ? movie.genres.filter(Boolean).slice(0, 3) : [],
      premiere: '', url: movie.id ? 'https://www.themoviedb.org/movie/' + movie.id : '',
      // A film's IMDb page is not in TMDB's list response (see imdb-id.js), so it
      // is resolved when the title is clicked - `id` carries the TMDB id the
      // lookup needs.
      imdb: ''
    };
    movies.push(film);
    providers.forEach(name => bump(name, streaming && name !== CAL_THEATER));
  });

  (payload.episodes || []).forEach(episode => {
    if (!episode.title || !episode.date) return;
    const platform = episode.platform || '';
    const show = {
      media: 'episode', id: 'e' + episode.id, title: episode.title, episode: episode.episode || '',
      date: episode.date, time: episode.time || '', season: Number(episode.season) || 0, number: Number(episode.number) || 0,
      platform: platform, platforms: platform ? [platform] : [], streaming: Boolean(episode.streaming),
      kind: episode.kind || '', poster: episode.poster || null, rating: Number(episode.rating) || 0,
      weight: Number(episode.weight) || 0, genres: Array.isArray(episode.genres) ? episode.genres : [],
      premiere: episode.premiere || '', url: calSafeUrl(episode.url),
      // Carried by the calendar function for free; empty for the shows the source
      // has no IMDb id for, which then open an IMDb search instead.
      imdb: calSafeUrl(episode.imdb)
    };
    episodes.push(show);
    bump(platform, Boolean(episode.streaming));
  });

  // The strips that air every single day - a soap, a news bulletin, a talk show -
  // are what turns a month of episodes into an unreadable wall, so the "Episode
  // releases" scope leaves them out. Nothing here is hard-coded: a title whose
  // episodes land on more than a third of the window's days is running daily (a
  // weekly show can only reach a seventh of them), and a kind TVmaze already
  // calls news or talk is one from its first episode.
  const dailyDays = Math.max(CAL_DAILY_FLOOR, Math.round(calDayCount(win.from, win.to) / 3));
  const dailySeen = new Map();
  episodes.forEach(item => {
    const key = dupNormTitle(item.title);
    if (!key) return;
    const row = dailySeen.get(key) || { dates: new Set(), kind: false };
    row.dates.add(item.date);
    row.kind = row.kind || CAL_DAILY_KINDS.has(String(item.kind || '').toLowerCase());
    dailySeen.set(key, row);
  });
  const daily = new Set();
  dailySeen.forEach((row, key) => {
    if (row.kind || row.dates.size >= dailyDays) daily.add(key);
  });

  // Each source is ranked against itself before the two are mixed (see calTrend).
  calPopularity(movies);
  calPopularity(episodes);

  movies.concat(episodes).forEach(item => {
    (days[item.date] = days[item.date] || []).push(item);
  });
  Object.keys(days).forEach(date => {
    days[date].sort((a, b) => calRank(a) - calRank(b) || b.weight - a.weight || a.title.localeCompare(b.title));
  });

  return {
    days: days,
    movies: movies,
    episodes: episodes,
    daily: daily,
    // Streaming services first (that is what a release calendar is usually
    // asked about), then the busiest networks.
    platforms: [...platformCounts.values()].sort((a, b) => Number(b.streaming) - Number(a.streaming) || b.count - a.count || a.name.localeCompare(b.name)),
    warnings: Array.isArray(payload.warnings) ? payload.warnings : [],
    // Where the films came from. The service feed is the one source that can
    // see a film no provider filter reaches, so the count it contributed is
    // worth naming rather than leaving as an invisible extra.
    coverage: payload.coverage && typeof payload.coverage === 'object' ? payload.coverage : null,
    generatedAt: payload.generatedAt || ''
  };
}
// A strip that airs every day is not what "which episode of which show is on
// today" is asking about. A premiere still comes through, and so does anything
// searched for by name - typing the title *is* the request for it.
function calIsDaily(item) {
  const daily = calState.data && calState.data.daily;
  if (!daily || item.premiere) return false;
  if (String(calFilters.search || '').trim()) return false;
  return daily.has(dupNormTitle(item.title));
}
// `opts` overrides the Show select for a single caller: the day drawer asks for
// the whole day rather than for the month's noise dial (see calDayView).
function calMatches(item, opts) {
  const scope = (opts && opts.scope) || calFilters.scope;
  const type = (opts && opts.type) || calFilters.type;
  // An empty value counts as 'all': the platform <select> is rebuilt by the page
  // render, and for the moment before its options are repopulated a select can
  // read back as '' - which must not filter the calendar down to nothing. `opts`
  // can name a platform instead, which is how the platform list judges a
  // candidate without switching the live filter.
  const platform = (opts && opts.platform !== undefined) ? opts.platform : calFilters.platform;
  if (type !== 'all' && item.media !== type) return false;
  const onPlatform = Boolean(platform && platform !== 'all') && (item.platforms || []).indexOf(platform) !== -1;
  // Asking for a platform is asking for that platform's releases - the same call
  // a search makes, and the reason choosing Netflix must not answer with a CBS
  // month. Its own episodes come through even when they are not premieres; the
  // nightly strips still do not, which is what "Everything" is for.
  const askedFor = onPlatform && !calIsDaily(item);
  // The Show select is the noise dial. "New & notable" keeps premieres and films
  // and hides the weekly run of shows already on; "Episode releases" is its other
  // half - every episode of every show on its release day, with neither the films
  // nor the daily strips, which is the only shape in which a month reads as the
  // schedule it is; "Everything" is both sources raw.
  if (scope === 'episodes') {
    if (item.media !== 'episode' || calIsDaily(item)) return false;
  } else if (scope !== 'all' && !askedFor && item.media === 'episode' && !item.premiere) {
    return false;
  }
  if (platform && platform !== 'all' && !onPlatform) return false;
  const query = titleKey(calFilters.search);
  if (query && titleKey(calTitle(item)).indexOf(query) === -1) return false;
  return true;
}
// What a day you have opened is: the whole day, not the month's noise dial. The
// scope's rules exist so a *month* does not drown - a single day is a day you
// asked about, so they are off here and the drawer lists every show on it. What
// the scope implies about media still holds ("Episode releases" must not start
// listing films), and so do the type, platform and search filters, so the day
// still answers to the toolbar.
function calDayView() {
  const type = calFilters.scope === 'episodes' && calFilters.type === 'all' ? 'episode' : calFilters.type;
  return { scope: 'all', type: type };
}

// ── CALENDAR DATA ────────────────────────────────────────────────────────
// One window is on screen at a time and each one is remembered by key, so
// moving between this year's months (or out to next year and back) only fetches
// what it has never seen.
function calAdopt(entry, key) {
  calState.data = entry.data;
  calState.key = key;
  calState.loadedAt = entry.loadedAt;
  calState.updated = entry.updatedAt;
  calState.status = 'ready';
  calState.error = '';
  // The platform <select> belongs to the payload, so a new payload rebuilds it.
  calState.platformsKey = '';
}
// Drops windows the clock has made obsolete - a month that has ended can never
// be asked for again - and caps what is left, so browsing a year cannot grow the
// map without bound.
function calPruneCache(today) {
  calState.cache.forEach((entry, key) => {
    if (key.split('|')[1] < today) calState.cache.delete(key);
  });
  while (calState.cache.size > CAL_CACHE_MAX) {
    let oldestKey = '';
    let oldestAt = Infinity;
    calState.cache.forEach((entry, key) => {
      if (entry.loadedAt < oldestAt) { oldestAt = entry.loadedAt; oldestKey = key; }
    });
    if (!oldestKey) break;
    calState.cache.delete(oldestKey);
  }
}
// One window is several small requests, never one big one: a movies request per
// region plus the episodes in pieces - the schedule response on its own, then
// the past in ranges of CAL_BACKFILL_CHUNK days. Each stays inside the free
// plan's 50-subrequest cap, where the old single union (~250 upstream calls in
// one invocation) blew past it and arrived as "Too many subrequests" warnings.
// Every piece caches at the CDN on its own URL, so a warm load is edge hits,
// and past ranges cache for a day because a day that has aired never changes.
const CAL_PART_BATCH = 4;     // requests in flight at once
const CAL_BACKFILL_CHUNK = 10; // past days per episodes request (20 subrequests)
async function calFetchPart(query) {
  query.set('data', String(CAL_DATA_VERSION));
  const response = await fetch(CALENDAR_URL + '?' + query.toString(), { headers: { accept: 'application/json' }, credentials: 'same-origin' });
  if (!response.ok) throw new Error('Calendar service returned ' + response.status);
  return response.json();
}
// Days are added in UTC, the way the function counts them - a local-midnight
// parse would shift the range for anyone off UTC.
function calAddDays(iso, days) {
  const date = new Date(iso + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
// The same merge the function runs for a union (see mergeFilm there): one entry
// per film, dated by the earliest region, carrying at most three labels.
function calMergeMovies(parts) {
  const movies = new Map();
  for (const part of parts) {
    for (const item of (part && part.movies) || []) {
      if (!item || item.id == null || !item.date) continue;
      const existing = movies.get(item.id);
      if (!existing) {
        movies.set(item.id, {
          id: item.id,
          title: item.title,
          date: item.date,
          poster: item.poster || null,
          rating: Number(item.rating) || 0,
          popularity: Number(item.popularity) || 0,
          providers: Array.isArray(item.providers) ? item.providers.filter(Boolean).slice(0, 3) : [],
          theater: Boolean(item.theater),
          genres: Array.isArray(item.genres) ? item.genres.filter(Boolean).slice(0, 3) : [],
        });
        continue;
      }
      // Every region's copy of a film carries the same genres, but a merge must
      // not discard them from the first copy it kept. This is the point where a
      // fresh API response used to turn back into `genres: []`.
      if (!Array.isArray(existing.genres)) existing.genres = [];
      for (const genre of Array.isArray(item.genres) ? item.genres : []) {
        if (genre && existing.genres.length < 3 && !existing.genres.includes(genre)) existing.genres.push(genre);
      }
      if (item.theater) {
        if (!existing.theater || item.date < existing.date) {
          existing.date = item.date;
          existing.theater = true;
        }
      } else if (!existing.theater && item.date < existing.date) {
        existing.date = item.date;
      }
      for (const provider of item.providers || []) {
        if (provider && existing.providers.length < 3 && !existing.providers.includes(provider)) existing.providers.push(provider);
      }
    }
  }
  return [...movies.values()]
    .filter(movie => movie.title && (movie.theater || movie.providers.length))
    .map(movie => (movie.theater && !movie.providers.includes(CAL_THEATER) ? { ...movie, providers: movie.providers.concat(CAL_THEATER) } : movie))
    .sort((a, b) => a.date.localeCompare(b.date) || b.popularity - a.popularity);
}
function calMergeEpisodes(parts) {
  const episodes = new Map();
  for (const part of parts) {
    for (const item of (part && part.episodes) || []) {
      if (!item || item.id == null || !item.date || episodes.has(item.id)) continue;
      episodes.set(item.id, item);
    }
  }
  return [...episodes.values()].sort((a, b) =>
    a.date.localeCompare(b.date) ||
    (Number(b.weight) || 0) - (Number(a.weight) || 0) ||
    String(a.title).localeCompare(String(b.title))
  );
}
async function calFetchWindow(win, fresh) {
  const base = { from: win.from, to: win.to };
  if (fresh) base.fresh = String(Date.now());
  const queries = [];
  const movieRegions = calRegion === CAL_REGION_ALL ? CAL_REGIONS.map(region => region[0]) : [calRegion];
  movieRegions.forEach(code => queries.push(new URLSearchParams({ ...base, region: code, include: 'movies' })));
  queries.push(new URLSearchParams({ ...base, region: 'US', include: 'episodes', backfill: 'none' }));
  // The past of the window in short ranges, oldest first. Days the big response
  // only reaches thinly are fetched here instead, which is what makes a running
  // month open whole.
  const today = calISO(new Date());
  const past = [];
  for (let date = win.from; date < win.to && date < today; date = calAddDays(date, 1)) past.push(date);
  for (let at = 0; at < past.length; at += CAL_BACKFILL_CHUNK) {
    const chunk = past.slice(at, at + CAL_BACKFILL_CHUNK);
    queries.push(new URLSearchParams({ ...base, region: 'US', include: 'episodes', backfill: chunk[0] + ',' + chunk[chunk.length - 1] }));
  }
  const parts = new Array(queries.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(CAL_PART_BATCH, queries.length) }, async () => {
    while (next < queries.length) {
      const index = next++;
      try {
        parts[index] = await calFetchPart(queries[index]);
      } catch (error) {
        parts[index] = null;
      }
    }
  }));
  const warnings = [];
  const seenWarnings = new Set();
  let landed = 0;
  for (const part of parts) {
    if (!part) continue;
    landed++;
    for (const warning of part.warnings || []) {
      if (!seenWarnings.has(warning)) { seenWarnings.add(warning); warnings.push(warning); }
    }
  }
  if (!landed) throw new Error('Unable to load the calendar');
  if (landed < parts.length) warnings.push('Calendar · ' + (parts.length - landed) + ' of ' + parts.length + ' data requests failed - showing what arrived');
  return {
    range: { from: win.from, to: win.to, region: calRegion },
    generatedAt: new Date().toISOString(),
    movies: calMergeMovies(parts),
    episodes: calMergeEpisodes(parts),
    warnings,
  };
}
// mode '' - paint the window from cache if it is still fresh, else fetch it.
//     'refresh' - always fetch (the background poll, the tab coming back).
//     'fresh' - always fetch, with ?fresh=, which is the only way to bypass the
//               edge cache's own 15-minute copy of the response.
// ── A TITLE FOUND BY NAME ─────────────────────────────────────────────────
// The calendar's own list comes from TMDB's discover index, and a title can be
// in TMDB without being in any discover list (a streaming release whose
// provider TMDB has not attached yet). So when the search box finds nothing
// local, the title is asked for by name directly - one lookup - and shown
// beside the month, with the same Add button the rest of the Admin calendar
// carries. Without this, a title that exists can simply never be found.
let calDirectTimer = null;
// The window the calendar has on screen, read back from the cache key the load
// was stored under ('from|to|region') - the same string the cache is keyed by,
// so the two cannot disagree about what is loaded.
function calLoadedRange() {
  const parts = String(calState.key || '').split('|');
  return parts.length >= 2 && parts[0] && parts[1] ? { from: parts[0], to: parts[1] } : null;
}
// A title found by name that belongs to the window on screen. It is painted on
// its day like any other listing; the strip beside the calendar is for the one
// that is outside the period being looked at.
function calDirectOnScreen() {
  const item = calState.direct;
  if (!item || !item.date) return null;
  const range = calLoadedRange();
  if (!range) return null;
  return item.date >= range.from && item.date <= range.to ? item : null;
}
function calDirectSearch(query) {
  const text = String(query || '').trim();
  clearTimeout(calDirectTimer);
  if (text.length < 2) {
    if (calState.direct) { calState.direct = null; updateCalendar(); }
    return;
  }
  calDirectTimer = setTimeout(async () => {
    // The answer already on screen is the answer: a second keystroke inside the
    // same title would otherwise buy the same lookup again.
    const shown = calState.direct;
    if (shown && titleKey(shown.title).indexOf(titleKey(text)) !== -1) return;
    // A local match means the month already has it: no second lookup, and no
    // strip repeating what the grid says.
    const local = calState.data && Object.keys(calState.data.days).some(date =>
      calState.data.days[date].some(item => titleKey(item.title).indexOf(titleKey(text)) !== -1));
    if (local) {
      if (calState.direct) { calState.direct = null; updateCalendar(); }
      return;
    }
    try {
      const query2 = new URLSearchParams({ title: text, include: 'search', region: calRegion, data: String(CAL_DATA_VERSION) });
      const response = await fetch(CALENDAR_URL + '?' + query2.toString(), { headers: { accept: 'application/json' }, credentials: 'same-origin' });
      const payload = response.ok ? await response.json() : null;
      const found = payload && payload.movies && payload.movies[0];
      // The same item shape the month is built from, so it renders and adds
      // like any other listing.
      const item = found ? {
        media: 'movie', id: 'd' + found.id, title: found.title, episode: '',
        date: found.date, time: '', season: 0, number: 0,
        platform: (found.providers || [])[0] || '', platforms: found.providers || [], streaming: true,
        kind: 'Film', poster: found.poster || null, rating: Number(found.rating) || 0,
        weight: Math.max(0, Math.min(100, Number(found.popularity) || 0)),
        genres: Array.isArray(found.genres) ? found.genres.filter(Boolean).slice(0, 3) : [],
        premiere: '', url: found.id ? 'https://www.themoviedb.org/movie/' + found.id : '',
        imdb: '', direct: true
      } : null;
      // A stale answer must not replace a newer one: the search box may have
      // moved on while this was in flight.
      if (String(calFilters.search || '').trim().toLowerCase() !== text.toLowerCase()) return;
      calState.direct = item;
      updateCalendar();
    } catch (error) {
      calState.direct = null;
    }
  }, 450);
}
function calDirectHTML() {
  const item = calState.direct;
  // In the window, it is already in the grid on its own day (see calFilteredDays),
  // so the strip would be a second copy of one release.
  if (!item || calDirectOnScreen()) return '';
  const day = new Date(item.date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
  return '<div class="cal-direct">' +
    '<div class="cal-direct-label">Found by name &mdash; not in this month&rsquo;s list</div>' +
    '<div class="cal-direct-row">' + calThumbHTML(item) +
      '<div class="cal-direct-main"><div class="cal-direct-title">' + escapeHTML(item.title) + '</div>' +
        '<div class="cal-direct-meta">' + escapeHTML(day) + (item.platform ? ' &middot; ' + escapeHTML(item.platform) : '') + '</div>' +
      '</div>' +
      calAddHTML(item, item.date) +
    '</div>' +
  '</div>';
}

async function loadCalendar(mode) {
  const win = calScopeWindow();
  const key = calWindowKey(win);
  const cached = calState.cache.get(key);
  const hard = mode === 'refresh' || mode === 'fresh';
  if (!hard && cached && Date.now() - cached.loadedAt < CAL_TTL_MS) {
    calAdopt(cached, key);
    updateCalendar();
    return;
  }
  // A copy the page already has - stale, or the window still on screen - is
  // painted straight away and quietly replaced when the fetch lands, so moving
  // between months never flashes a loader for data that is right there.
  if (cached) calAdopt(cached, key);
  const painting = Boolean(calState.data && calState.key === key);
  if (!painting) {
    calState.data = null;
    calState.status = 'loading';
    calState.error = '';
  }
  calState.notice = '';
  updateCalendar();
  try {
    const entry = {
      data: calIndex(await calFetchWindow(win, mode === 'fresh'), win),
      loadedAt: Date.now(),
      updatedAt: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    };
    calState.cache.set(key, entry);
    calPruneCache(calISO(new Date()));
    calAdopt(entry, key);
    // A remembered search runs the same way a typed one does: the month may
    // not hold what the search is for.
    if (calFilters.search) calDirectSearch(calFilters.search);
  } catch (error) {
    // A refresh that fails keeps the window that is already on screen and says
    // so; only a failure with nothing to show is an error state.
    if (painting) {
      calState.notice = 'Could not refresh right now - showing the last load.';
    } else {
      calState.status = 'error';
      calState.error = error && error.message ? error.message : 'Unable to load the calendar';
    }
  }
  updateCalendar();
}

// ── AUTO-UPDATE ──────────────────────────────────────────────────────────
// A rolling calendar is the clock's, not a deploy's: this notices midnight (the
// "today" marker moves, the month that ended leaves the strip, 1 January rolls
// the two year tabs over) and refetches the open window on a timer. The timers
// are torn down when the tab is left.
function calStopAuto() {
  calTimers.forEach(clearInterval);
  calTimers = [];
}
function calTick() {
  const today = calISO(new Date());
  if (today === calState.dateKey) return false;
  calState.dateKey = today;
  calState.expanded.clear();
  loadCalendar('refresh');
  return true;
}
function calStartAuto() {
  calStopAuto();
  calState.dateKey = calISO(new Date());
  calTimers.push(setInterval(calTick, 60000));
  calTimers.push(setInterval(() => { if (!document.hidden) loadCalendar('refresh'); }, CAL_AUTO_MS));
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !document.getElementById('cal-main')) return;
  calTick();
  if (Date.now() - calState.loadedAt > CAL_AUTO_MS) loadCalendar('refresh');
});

// ── CALENDAR RENDER ──────────────────────────────────────────────────────
function calPosters(scope) {
  if (!scope) return;
  // The src is set after the error handler is attached, so a poster that fails
  // (or that the CSP refuses) degrades to the same placeholder the rest of the
  // app shows instead of a broken-image icon.
  scope.querySelectorAll('img.cal-thumb[data-src]').forEach(img => {
    img.onerror = () => posterFallback(img);
    img.src = img.dataset.src;
  });
}
function calThumbHTML(item) {
  if (item.poster) return '<img class="cal-thumb" alt="" loading="lazy" width="26" height="38" src="/poster-placeholder.svg" data-src="' + escapeHTML(item.poster) + '">';
  return '<span class="cal-thumb placeholder" aria-hidden="true">' + (item.media === 'movie' ? ic('film') : ic('tv')) + '</span>';
}
// A tile is a release: its poster, its title and its badges. **The title is the
// IMDb link** - the same destination the drawer's title has, so a title means one
// thing wherever it is - while the rest of the tile (the poster, the badges, the
// gaps between them) opens the day's complete list, which is what a cell of three
// entries needs a way into. The two cannot nest: a link inside a button is
// invalid markup, and a button inside a link would swallow the day. So the day's
// opener is a transparent button laid over the whole tile and the title is lifted
// above it - whichever one you aim at is the one that acts.
// The Admin embed's one extra button: a release added straight to the
// watchlist, with no form in between. Tiles get a compact ＋ (a 145px cell has
// no room for a label), drawer rows get "＋ Add". Done state survives repaints
// through calAdded; anything the watchlist already held answers from the
// server as a duplicate and lands in the same state.
function calAddTitle(item, added) {
  return added && calTracked.has(dupNormTitle(item.title)) ? 'Already in your watchlist' : 'Added to your watchlist';
}
function calAddAttrs(item, date, cls, label) {
  const key = dupNormTitle(item.title);
  if (key && calAdded.has(key)) {
    const where = calAddTitle(item, true);
    return 'class="' + cls + ' done" type="button" disabled title="' + escapeHTML(where) + '" aria-label="' + escapeHTML(where) + '">✓';
  }
  return 'class="' + cls + '" type="button" data-act="calendarAction" data-cal="add" data-date="' + date + '" data-id="' + escapeHTML(item.id) + '"' +
    ' title="Add to your watchlist" aria-label="Add ' + escapeHTML(item.title) + ' to your watchlist">' + label;
}
function calAddHTML(item, date) {
  if (!calAdminAdd) return '';
  return '<button ' + calAddAttrs(item, date, 'cal-add', '＋') + '</button>';
}
function calRowAddHTML(item, date) {
  if (!calAdminAdd) return '';
  const key = dupNormTitle(item.title);
  if (key && calAdded.has(key)) {
    const where = calAddTitle(item, true);
    return '<button class="cal-row-add done" type="button" disabled title="' + escapeHTML(where) + '">✓ Added</button>';
  }
  return '<button ' + calAddAttrs(item, date, 'cal-row-add', '＋ Add') + '</button>';
}
// The item behind an Add button, looked up by the day it was painted on: ids
// are unique within a day on both halves (films merge by id, episodes dedupe).
function calFindItem(id, date) {
  const direct = calState.direct;
  if (direct && direct.id === id) return direct;
  const day = calState.data && calState.data.days[date];
  if (!day) return null;
  return day.find(entry => entry.id === id) || null;
}
// A calendar listing as a watchlist row. The platform is already the
// watchlist's own spelling (the function filters on it), the release day is
// the watch date - a row without one is shown nowhere - and a season premiere
// carries its season number the way a logged series does.
function calQuickAddPayload(item, date) {
  const isMovie = item.media === 'movie';
  return {
    name: item.title,
    type: isMovie ? 'Movie' : 'Series/Show',
    season: !isMovie && Number(item.season) > 0 ? String(Number(item.season)) : '',
    genre: !isMovie && Array.isArray(item.genres) && item.genres.length ? item.genres[0] : '',
    platform: item.platform || '',
    watchDate: date,
  };
}
// The POST, read the way the page needs it: the status, and the endpoint's own
// JSON only when it really sent JSON. A 200 that is not that JSON - an edge
// page, a cached shell answering in the endpoint's place - used to be read as
// success, because the parse failure was swallowed; the tick appeared and
// nothing had been stored. The content type is the cheapest way to tell the
// two apart, and a body that will not parse is not a confirmation either.
async function calPostEntry(payload) {
  const response = await fetch('/.netlify/functions/admin-entry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(payload) });
  let result = null;
  if (String(response.headers.get('content-type') || '').indexOf('json') !== -1) {
    try { result = await response.json(); } catch (e) { result = null; }
  }
  return { response: response, result: result };
}
// What the endpoint counts as saved: a new row's id, or the id of the row the
// duplicate rule already had. Anything else is not a write, whatever the status.
const calEntrySaved = saved => Boolean(saved && saved.response && saved.response.ok && saved.result &&
  (Number(saved.result.rowNumber) > 0 || saved.result.duplicate === true));
// The row, in the list this visit has read back. This is what the ✓ stands for:
// a tick the store cannot back is how a listing ends up "saved" and nowhere.
function calRowSaved(payload) {
  const key = dupNormTitle(payload.name);
  return rawData.some(row => dupNormTitle(row.name) === key &&
    (!payload.watchDate || dupDateKey(row.watchDate) === dupDateKey(payload.watchDate)));
}
async function calQuickAdd(button) {
  const date = button.dataset.date || '';
  const item = calFindItem(button.dataset.id || '', date);
  if (!item) return;
  const idle = button.classList.contains('cal-row-add') ? '＋ Add' : '＋';
  const payload = calQuickAddPayload(item, date);
  button.disabled = true;
  button.textContent = '…';
  button.title = 'Adding to your watchlist…';
  try {
    if (!payload.watchDate) throw new Error('That listing has no release date to save');
    let saved = await calPostEntry(payload);
    if (saved.response.status === 401) {
      expireAdminSession('Your admin session has ended.');
      return;
    }
    // One retry: a single refused POST is usually the edge rather than the
    // store, and the server's duplicate rule makes asking twice harmless.
    if (!calEntrySaved(saved)) saved = await calPostEntry(payload);
    if (!calEntrySaved(saved)) throw new Error((saved.result && saved.result.error) || 'The title was not saved');
    // The server's own duplicate rule is the guard - an "already saved" answer
    // is a done state, not an error.
    calAdded.add(dupNormTitle(item.title));
    // Re-read past the CDN cache, then verify the row is in the fresh snapshot.
    // The loadData call is async but doesn't repaint; we wait for it to settle
    // before checking the local snapshot.
    await loadData(true, true);
    // Give the store a moment to propagate the write before checking local data.
    await new Promise(resolve => setTimeout(resolve, 400));
    if (!loadFailed && !calRowSaved(payload)) {
      // One more attempt: the store might need a moment more.
      await loadData(true, true);
      await new Promise(resolve => setTimeout(resolve, 600));
    }
    if (!loadFailed && !calRowSaved(payload)) {
      calAdded.delete(dupNormTitle(item.title));
      calState.notice = 'That add did not reach your watchlist - nothing was saved. Try again.';
      updateCalendar();
      return;
    }
    calState.notice = '';
    updateCalendar();
  } catch (error) {
    const message = (error && error.message) || 'Unable to save title';
    calState.notice = message;
    button.disabled = false;
    button.textContent = idle;
    button.title = message;
    updateCalendar();
  }
}
function calItemHTML(item, date) {
  const tag = item.media === 'episode' || item.platform
    ? '<span class="cal-tag' + (item.premiere ? ' new' : '') + '">' + escapeHTML(calLabel(item)) + '</span>'
    : '';
  const platform = item.platform ? '<span class="cal-plat">' + providerMark(item.platform) + escapeHTML(item.platform) + '</span>' : '';
  const seen = calTracked.has(dupNormTitle(item.title)) ? '<span class="cal-tag seen" title="Already in your watchlist">✓</span>' : '';
  const forYou = item.forYou ? '<span class="cal-tag foryou" title="' + escapeHTML(calTasteTitle(item)) + '">✦ For you</span>' : '';
  const day = new Date(date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return '<div class="cal-item">' +
      '<button class="cal-item-open" type="button" data-act="calendarAction" data-cal="day" data-date="' + date + '"' +
        ' title="' + escapeHTML(calTitle(item).trim()) + '"' +
        ' aria-label="' + escapeHTML('Everything on ' + day) + '"></button>' +
      calThumbHTML(item) +
      '<span class="cal-item-text"><a class="cal-item-title"' + calImdbAttrs(item) + '>' + escapeHTML(item.title) + '</a>' +
      '<span class="cal-item-meta">' + tag + forYou + seen + platform + '</span>' + calAddHTML(item, date) + '</span>' +
    '</div>';
}
// "1 episodes" is how a count reads when nobody pluralised it.
const calWord = (count, word) => word + (count === 1 ? '' : 's');
// Counts read as a list of what is actually in the view: a calendar filtered to
// episodes has no business announcing "0 films" beside its episodes. When every
// count is zero the zeros are shown anyway - the drawer's empty line wants a
// number to sit next to.
function calCountParts(counts, bold) {
  const part = (count, word) => (bold ? '<strong>' + count + '</strong>' : count) + ' ' + calWord(count, word);
  const parts = [];
  if (counts.films) parts.push(part(counts.films, 'film'));
  if (counts.episodes) parts.push(part(counts.episodes, 'episode'));
  if (counts.premieres) parts.push(part(counts.premieres, 'premiere'));
  return parts.length ? parts : [part(0, 'release')];
}
function calDayCounts(list) {
  let films = 0, premieres = 0;
  list.forEach(item => {
    if (item.media === 'movie') films++;
    if (item.premiere) premieres++;
  });
  return { films: films, episodes: list.length - films, premieres: premieres };
}
// Filtered items for every day in the window: the single source the grid, the
// agenda and the counts all read from, so they can never disagree.
//
// A title found by name joins it when its date is inside the window. That is
// what makes a film TMDB's discover lists cannot see - no watch provider in any
// region, so no provider-filtered query returns it - a release *in the month*
// rather than a footnote beside it: it lands on its own day, counts in the
// day's figure, opens the day's drawer and sorts with the rest of that day.
function calFilteredDays() {
  const days = {};
  if (!calState.data) return days;
  calAnnotateTaste(calState.data.days);
  const direct = calDirectOnScreen();
  const dates = Object.keys(calState.data.days);
  if (direct && dates.indexOf(direct.date) === -1) dates.push(direct.date);
  dates.forEach(date => {
    let list = calState.data.days[date] || [];
    if (direct && direct.date === date) {
      // One release, one tile: the month's own record of the film wins when it
      // is already there under a title that differs only in punctuation.
      const key = titleKey(direct.title);
      const known = list.some(entry => entry.media === 'movie' && titleKey(entry.title) === key);
      if (!known) list = list.concat([direct]);
    }
    const kept = list.filter(calMatches);
    if (kept.length) days[date] = kept;
  });
  return days;
}
// The notable few of a day, not its first few, and not one kind's first few: a
// film opening that Friday and a headline premiere are both what a day is worth
// opening for, and the two sources cannot be ranked against each other by score
// alone (see calTrend - TVmaze's weight saturates, TMDB's popularity does not).
// So the day's most popular film takes the first slot, its best premiere the
// second, and the rest of the cell is the strongest of what is left. A day whose
// films are all below the floor is a day with no film opening to speak of, and
// the cell fills with episodes instead. The counts and the "+N more" are about
// the whole day either way, and the drawer behind that button is the complete day.
const CAL_FILM_FLOOR = 5;  // TMDB popularity below which nobody is looking for the film yet
const calPreview = list => {
  // A title TMDB lists without anyone looking for it yet - the long tail of
  // undated-window filler - does not take a cell slot from a show, or a quiet
  // Saturday would preview three films nobody can watch. A day of *only* those
  // still shows them: something has to be in the cell.
  const known = list.filter(item => item.media !== 'movie' || item.weight >= CAL_FILM_FLOOR);
  const pool = known.length ? known : list;
  const out = [];
  const add = item => { if (item && out.indexOf(item) === -1) out.push(item); };
  // Anything already in the watchlist heads the cell, even a film below the
  // floor or a broadcast episode: it is the one title on this day the reader has
  // already said they care about. The strongest of them leads.
  list.filter(calInList)
    .sort((a, b) => (b.trend || 0) - (a.trend || 0) || b.rating - a.rating || a.title.localeCompare(b.title))
    .forEach(add);
  if (calFilters.forYou) {
    const byTaste = pool.slice().sort((a, b) =>
      (b.taste || 0) - (a.taste || 0) || b.trend - a.trend || b.rating - a.rating || a.title.localeCompare(b.title));
    const picks = byTaste.filter(item => (item.taste || 0) > 0).slice(0, CAL_PREVIEW);
    // Taste still decides the rest, but a tracked title is never pushed out of
    // the cell by it.
    if (picks.length) { picks.forEach(add); return out.slice(0, CAL_PREVIEW); }
  }
  const byTrend = pool.slice().sort((a, b) =>
    b.trend - a.trend || b.rating - a.rating || calRank(a) - calRank(b) || a.title.localeCompare(b.title));
  add(byTrend.filter(item => item.media === 'movie')
    .sort((a, b) => b.weight - a.weight || b.rating - a.rating)[0]);
  add(byTrend.filter(item => item.premiere)[0]);
  byTrend.forEach(add);
  return out.slice(0, CAL_PREVIEW);
};
function calGridHTML(month, days, today) {
  const slots = calSlots(month);
  let cells = '';
  slots.forEach(date => {
    if (!date) { cells += '<div class="cal-cell cal-blank" aria-hidden="true"></div>'; return; }
    const list = days[date] || [];
    const dayNum = Number(date.slice(8));
    const classes = ['cal-cell'];
    if (date < today) classes.push('past');
    if (date === today) classes.push('today');
    if (!list.length) classes.push('cal-empty');
    const shown = calPreview(list);
    const preview = shown.map(item => calItemHTML(item, date)).join('');
    // What the button counts is what the cell is *not* showing, which is the wide
    // end of the day rather than a fixed three (see calPreview: a cell can choose
    // to show fewer, and then more of the day is behind the button).
    const hidden = list.length - shown.length;
    const more = hidden > 0
      ? '<button class="cal-more" type="button" data-act="calendarAction" data-cal="day" data-date="' + date + '">+' + hidden + ' more</button>'
      : '';
    const head = '<div class="cal-cell-top"><span class="cal-daynum">' + dayNum + '</span>' +
      (date === today ? '<span class="cal-today-tag">today</span>' : '') +
      (list.length ? '<span class="cal-cell-count" title="' + list.length + ' releases">' + list.length + '</span>' : '') +
      '</div>';
    const label = date === today ? 'Today, ' + list.length + ' releases' : new Date(date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) + ', ' + list.length + ' releases';
    cells += '<div class="' + classes.join(' ') + '" role="group" aria-label="' + escapeHTML(label) + '">' +
      head + '<div class="cal-cell-body">' + preview + '</div>' + more + '</div>';
  });
  const head = '<div class="cal-grid-head">' + CAL_WEEKDAYS.map(day => '<span>' + day + '</span>').join('') + '</div>';
  return '<div class="cal-grid">' + head + '<div class="cal-grid-body">' + cells + '</div></div>';
}
// Phones get an agenda instead of a seven-column grid - a month of narrow cells
// is unreadable at 375px, and this view also naturally skips empty days.
function calAgendaHTML(month, days) {
  const dates = Object.keys(days).filter(date => date >= month.first && date <= month.last).sort();
  // Wrapped in .cal-agenda even when empty: that class is what keeps this
  // message off desktop, where the grid's own note (.cal-none) says the same
  // thing under a month that still shows its shape.
    if (!dates.length) return '<div class="cal-agenda"><div class="empty-state"><span>' + ic('search') + '</span>Nothing matches these filters in ' + escapeHTML(month.label) + '</div></div>';
  return '<div class="cal-agenda">' + dates.map(date => {
    const list = days[date];
    const shown = calPreview(list);
    const hidden = list.length - shown.length;
    return '<div class="cal-agenda-day">' +
      '<div class="cal-agenda-head">' + escapeHTML(new Date(date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })) +
        '<span class="cal-cell-count">' + list.length + '</span></div>' +
      shown.map(item => calItemHTML(item, date)).join('') +
      (hidden > 0 ? '<button class="cal-more" type="button" data-act="calendarAction" data-cal="day" data-date="' + date + '">+' + hidden + ' more</button>' : '') +
    '</div>';
  }).join('') + '</div>';
}
// "updated 14:32" is the visible half of the auto-update: the page fetches
// itself on a timer, so it should be possible to see when it last did.
function calUpdatedHTML() {
  if (!calState.updated || calState.status !== 'ready') return '';
  return ' · <span class="cal-updated" title="The calendar refreshes itself every ' + Math.round(CAL_AUTO_MS / 60000) +
    ' minutes while this tab is open">updated ' + escapeHTML(calState.updated) + '</span>';
}
function calSummaryHTML(parts) {
  return parts.filter(Boolean).join(' · ');
}
// Where the films in this window came from, when one of the sources is worth
// naming. The service feed (Watchmode) is the one that reaches a film no
// provider filter can, so a month that got films from it says so - otherwise
// the extra titles look like they came from nowhere.
function calCoverageHTML() {
  const data = calState.data;
  const coverage = data && data.coverage;
  if (!coverage) return '';
  const wm = coverage.watchmode;
  if (!wm || !wm.enabled || !wm.added) return '';
  const parts = ['<strong>' + wm.added + '</strong> ' + calWord(wm.added, 'film') + ' from the service feed'];
  if (wm.pending) parts.push(wm.pending + ' still waiting for their poster');
  if (wm.other) parts.push(wm.other + ' on services this calendar is not for');
  if (wm.noId) parts.push(wm.noId + ' with no catalogue id');
  if (wm.series) parts.push(wm.series + ' season drops');
  return parts.join(' · ');
}
// The weeks the service feed answered for, when they are not the weeks on
// screen. The feed dates a service's arrivals a few weeks out - it is the
// close months it knows - so a window beyond that (next year, seen from this
// year) is answered for the close weeks instead, and the page says which
// weeks those were rather than claiming a year of coverage it does not have.
function calFeedWindowHTML() {
  const data = calState.data;
  const coverage = data && data.coverage;
  const wm = coverage && coverage.watchmode;
  if (!wm || !wm.enabled || !wm.beyond || !wm.window) return '';
  const label = iso => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return 'the service feed answered for ' + label(wm.window.from) + ' – ' + label(wm.window.to);
}
// Which filters are in force, named in the summary line. The view opens on
// whatever was chosen last, so a month that is short because of a filter has to
// say so rather than looking like a month with nothing in it.
function calFilterFlagHTML() {
  const bits = [];
  if (calFilters.forYou) bits.push('For you');
  if (calFilters.scope === 'episodes') bits.push('Episode releases');
  else if (calFilters.scope === 'all') bits.push('Everything');
  if (calFilters.type === 'movie') bits.push('films only');
  else if (calFilters.type === 'episode') bits.push('TV only');
  // The platform is the loudest filter of all - one service can be a tenth of a
  // month - so the line that names the filters in force names it too.
  if (calFilters.platform && calFilters.platform !== 'all') bits.push('on ' + calFilters.platform);
  const query = String(calFilters.search || '').trim();
  if (query) bits.push('“' + query + '”');
  return bits.length
    ? '<span class="cal-flag" title="The filters this view is showing">' + escapeHTML(bits.join(' · ')) + '</span>'
    : '';
}

// The two scopes are the two shapes of the same question: this year one month at
// a time, next year as a whole. Their years come from the clock, so the labels
// roll over on 1 January without a deploy.
function calScopeBarHTML() {
  const now = new Date();
  const tab = (scope, year, note) => {
    const active = calState.scope === scope;
    return '<button class="cal-scope-tab' + (active ? ' active' : '') + '" type="button" role="tab" aria-selected="' + String(active) + '"' +
      ' data-act="calendarAction" data-cal="scope" data-scope="' + scope + '">' +
      '<span class="cal-scope-year">' + year + '</span><span class="cal-scope-note">' + note + '</span></button>';
  };
  // The two year scopes are a single-choice pair, so they take Rubber Segment:
  // the thumb crosses from one year to the next and lands on it. The month
  // strip below keeps Jelly Radio, so the calendar has one of each.
  return '<div class="cal-scopes" role="tablist" aria-label="Year"' +
    ' data-rubber-segment data-rs-key="cal-scopes" data-rs-size="md"' +
    ' data-rs-inset="0" data-rs-radius="10" data-rs-stretch="90" data-rs-squash="2">' +
    tab('year', String(now.getFullYear()), 'month by month') +
    tab('next', String(now.getFullYear() + 1), 'the year ahead') +
    '</div>';
}
// Month tabs are bare month names: they are all inside the year named by the
// scope tab above them, and twelve "October 2026"s do not fit a strip.
function calMonthBarHTML(days, shell) {
  const months = calYearMonths();
  const tabs = months.map((month, index) => {
    const active = index === calState.month;
    // The accessible name has to contain the visible word: "Dec" is not a word
    // in "December 2026", so a screen reader would hear a name the eye cannot
    // see (and Lighthouse flags the mismatch). "Dec 2026" is the same month in
    // the same words the tab actually shows.
    return '<button class="cal-month-tab' + (active ? ' active' : '') + '" type="button" role="tab" aria-selected="' + String(active) + '"' +
      ' aria-label="' + escapeHTML(month.short + ' ' + month.year) + '" data-act="calendarAction" data-cal="month" data-index="' + index + '">' +
      escapeHTML(month.short) + '</button>';
  }).join('');
  const month = months[Math.min(calState.month, months.length - 1)] || months[0];
  const monthDays = Object.keys(days).filter(date => date >= month.first && date <= month.last);
  const counts = calDayCounts(monthDays.flatMap(date => days[date]));
  const summary = !shell && calState.status === 'ready'
    ? calSummaryHTML([calFilterFlagHTML()].concat(calCountParts(counts, true), ['in ' + escapeHTML(month.label)], [calCoverageHTML()])) + calUpdatedHTML()
    : '';
  return '<div class="cal-month-bar"><div class="cal-month-tabs" role="tablist" aria-label="Month"' +
    ' data-jelly-radio data-jelly-bare data-jelly-size="sm" data-jelly-radius="999"' +
    ' data-jelly-swell="0.12" data-jelly-barge="3" data-jelly-shrink="0.04" data-jelly-stagger="14">' + tabs + '</div>' +
    '<div class="cal-month-sum" id="cal-summary">' + summary + '</div></div>';
}
function calYearSummaryHTML(days, shell) {
  const win = calNextYearWindow();
  const counts = calDayCounts(Object.keys(days).filter(date => date >= win.from && date <= win.to).flatMap(date => days[date]));
  const summary = !shell && calState.status === 'ready'
    ? calSummaryHTML([calFilterFlagHTML()].concat(calCountParts(counts, true), ['dated so far in ' + win.year], [calCoverageHTML()], [calFeedWindowHTML()])) + calUpdatedHTML()
    : '';
  return '<div class="cal-month-bar"><div class="cal-month-sum" id="cal-summary">' + summary + '</div></div>';
}

// ── NEXT YEAR, AT A GLANCE ───────────────────────────────────────────────
// One section per month of next year, in the order things arrive. Most of a year
// nobody has finished announcing is white space, so an empty month says so
// rather than rendering nothing, and a month with more than a handful of entries
// opens in place ("Show all") because the payload already holds them.
const CAL_YEAR_PREVIEW = 4;
function calYearRowHTML(item, date) {
  const label = new Date(date + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return '<div class="cal-year-row"><span class="cal-year-date">' + escapeHTML(label) + '</span>' + calItemHTML(item, date) + '</div>';
}
function calYearHTML(days) {
  const win = calNextYearWindow();
  const sections = [];
  for (let month = 0; month < 12; month++) {
    const info = calMonthAt(win.year, month);
    const pick = source => Object.keys(source)
      .filter(date => date >= info.first && date <= info.last)
      .sort()
      .flatMap(date => source[date].map(item => ({ item: item, date: date })));
    const list = pick(days);
    const unfiltered = pick(calState.data.days);
    const counts = calDayCounts(list.map(entry => entry.item));
    const open = calState.expanded.has(month);
    const shown = open ? list : list.slice(0, CAL_YEAR_PREVIEW);
    const hidden = list.length - shown.length;
    // "nothing announced yet" is a claim about the year, so it may only be made
    // when the month really has nothing - a month hidden by the filters says so
    // instead, the same way the month view's .cal-none does.
    const meta = list.length
      ? calCountParts(counts, false).join(' · ')
      : (unfiltered.length ? 'nothing matches these filters' : 'nothing announced yet');
    const toggle = (label, text) => '<button class="cal-more" type="button" data-act="calendarAction" data-cal="expand" data-month="' + month + '">' + label + '</button>';
    sections.push('<section class="cal-year-month' + (list.length ? '' : ' empty') + '">' +
      '<div class="cal-year-head"><h3>' + escapeHTML(MONTHS[month]) + '</h3>' +
        '<span class="cal-year-meta">' + escapeHTML(meta) + '</span></div>' +
      (shown.length ? '<div class="cal-year-items">' + shown.map(entry => calYearRowHTML(entry.item, entry.date)).join('') + '</div>' : '') +
      (hidden > 0 ? toggle('Show all ' + list.length, 'more') : '') +
      (open && list.length > CAL_YEAR_PREVIEW ? toggle('Show less', 'less') : '') +
    '</section>');
  }
  return '<div class="cal-year">' + sections.join('') + '</div>';
}
function calLoadLabel() {
  if (calState.scope === 'next') return 'Fetching everything dated for ' + calNextYearWindow().year + '…';
  const months = calYearMonths();
  const month = months[Math.min(calState.month, months.length - 1)] || months[0];
  return 'Fetching ' + month.label + '…';
}
// "Episode releases" and "Films only" cannot both hold, and the pair would paint
// an empty month that reads as a data problem. The film option is disabled while
// the episode scope is on, and a choice left over from before falls back.
function calSyncTypeSelect() {
  const select = document.getElementById('cal-type');
  if (!select) return;
  const films = select.querySelector('option[value="movie"]');
  const episodesScope = calFilters.scope === 'episodes';
  if (films) films.disabled = episodesScope;
  if (episodesScope && calFilters.type === 'movie') {
    calFilters.type = 'all';
    select.value = 'all';
  }
}
function updateCalendar() {
  const main = document.getElementById('cal-main');
  if (!main) return;
  calSyncTypeSelect();

  if (calState.status === 'loading' && !calState.data) {
    main.innerHTML = '<div class="cal-loading"><div class="loader-bar"><div class="loader-fill"></div></div>' +
      '<p>' + escapeHTML(calLoadLabel()) + '</p></div>';
    return;
  }
  if (calState.status === 'error' && !calState.data) {
    main.innerHTML = '<div class="note-card note-card-wide"><div class="note-icon" aria-hidden="true">' + ic('alert') + '</div>' +
      '<div class="note-body"><strong>Couldn\'t load the release calendar.</strong>' + escapeHTML(calState.error) + '</div></div>' +
      '<div class="cal-retry"><button class="try-btn" type="button" data-act="calendarAction" data-cal="retry">↻ Try again</button></div>';
    return;
  }

  calTracked = calTrackedTitles();
  // Quick adds are not in the watchlist snapshot yet (nothing reloads around a
  // one-click add), so their keys are folded back in after every rebuild.
  calAdded.forEach(key => { if (key) calTracked.add(key); });
  const data = calState.data;
  if (!data) return;
  const today = calISO(new Date());
  const months = calYearMonths();
  const month = months[Math.min(calState.month, months.length - 1)] || months[0];
  // The platform filter's options come from the loaded window: every platform
  // with a release in it (see the note on CAL_PLATFORM_CAP), which is what keeps
  // the services you watch choosable in a thin month or a year at a glance. Each
  // candidate is judged as though it were the chosen one - `platform:` in `opts`
  // - so an option can never paint an empty calendar, and a platform that is
  // merely unrepresented in this window stays offered (it is in `data.platforms`),
  // so a remembered filter is not silently reset by a month that lacks it.
  //
  // This has to run *before* anything is painted, because the platform in force
  // decides what the paint contains. A stored platform the window does not carry
  // at all - a service whose releases are gone - otherwise left an empty month
  // whose select and summary line still named it; dropping it first is what keeps
  // the select, the summary and the grid from ever disagreeing.
  const offered = new Set();
  Object.keys(data.days).forEach(date => {
    data.days[date].forEach(item => {
      (item.platforms || (item.platform ? [item.platform] : [])).forEach(name => {
        if (calMatches(item, { platform: name })) offered.add(name);
      });
    });
  });
  const options = data.platforms
    .filter(platform => platform.name && (offered.has(platform.name) || platform.name === calFilters.platform))
    .slice(0, CAL_PLATFORM_CAP);
  const settled = options.some(platform => platform.name === calFilters.platform) ? calFilters.platform : 'all';
  const platformKey = options.map(platform => platform.name).join('|');
  if (platformKey !== calState.platformsKey) {
    calState.platformsKey = platformKey;
    const select = document.getElementById('cal-plat');
    if (select) {
      select.innerHTML = '<option value="all">All platforms</option>' + options
        .map(platform => '<option value="' + escapeHTML(platform.name) + '">' + escapeHTML(platform.name) + ' · ' + platform.count + '</option>').join('');
      select.value = settled;
    }
  }
  if (calFilters.platform !== settled) {
    calFilters.platform = settled;
    const select = document.getElementById('cal-plat');
    if (select) select.value = settled;
  }

  const days = calFilteredDays();

  const bar = document.getElementById('cal-months');
  if (bar) bar.innerHTML = calScopeBarHTML() + (calState.scope === 'year' ? calMonthBarHTML(days) : calYearSummaryHTML(days));
  // The phone clamps the summary to two lines so a long filter cannot grow the
  // bar when the data lands; the title keeps the full line reachable.
  const summary = document.getElementById('cal-summary');
  if (summary) summary.title = summary.textContent.trim();
  // When the month strip has to scroll (phones), the selected month is the one
  // that matters - and after a rebuild it can be sitting off-screen behind the
  // strip's own scroll position.
  const tabs = document.querySelector('.cal-month-tabs');
  const activeTab = tabs && tabs.querySelector('.cal-month-tab.active');
  if (tabs && activeTab && tabs.scrollWidth > tabs.clientWidth + 4) activeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });

  // The two pills follow the view: the selected month this year, the whole of
  // next year. The summary line above them says which period it is.
  const period = calState.scope === 'year'
    ? { from: month.first, to: month.last }
    : { from: calNextYearWindow().from, to: calNextYearWindow().to };
  const counts = calDayCounts(Object.keys(days).filter(date => date >= period.from && date <= period.to).flatMap(date => days[date]));
  const mCount = document.getElementById('cal-mcount');
  const eCount = document.getElementById('cal-ecount');
  if (mCount) mCount.textContent = counts.films;
  if (eCount) eCount.textContent = counts.episodes;

  // Nothing about the upstream is shown here. A calendar's reader cannot act on
  // "TMDB film · HTTP 404", and a source that dropped one film is not the
  // reader's problem: the function falls back (the release feed's own title,
  // date and service stand in for a record TMDB does not have), what did arrive
  // is painted, and Refresh asks again. The one thing worth a line is the result
  // of something the reader just did, which is `calState.notice`.
  const notice = calState.notice ? '<div class="cal-notice">' + escapeHTML(calState.notice) + '</div>' : '';
  if (calState.scope === 'next') {
    main.innerHTML = notice + calDirectHTML() + calYearHTML(days);
  } else {
    const monthDays = Object.keys(days).filter(date => date >= month.first && date <= month.last);
    const none = monthDays.length ? '' : '<div class="cal-none">Nothing matches these filters in ' + escapeHTML(month.label) + ' - try “Everything” or a different platform.</div>';
    main.innerHTML = notice + calDirectHTML() + calGridHTML(month, days, today) + calAgendaHTML(month, days) + none;
  }
  calPosters(main);
  paintCalDrawer();
}

// ── DAY DRAWER ───────────────────────────────────────────────────────────
// The complete list for one day. The grid can only ever show three entries a
// cell, so this is where "every single thing" is actually readable.
function calRowHTML(item, date) {
  // Both links - the title and the ↗ affordance - go to IMDb, so a release has
  // one destination and no way to land on a source API by accident (the
  // attributes are built by calImdbAttrs, the same ones a tile's title uses).
  const imdb = calImdbAttrs(item);
  const meta = [];
  if (item.media === 'episode') meta.push(escapeHTML(calLabel(item)));
  if (item.platform) meta.push(escapeHTML(item.platform));
  if (item.time) meta.push(escapeHTML(item.time));
  if (item.kind) meta.push(escapeHTML(item.kind));
  const genres = item.genres.length ? '<span class="cal-row-genres">' + escapeHTML(item.genres.join(' · ')) + '</span>' : '';
  const rating = item.rating > 0 ? '<span class="cal-row-rating">' + ratingStars(item.rating) + '</span>' : '';
  const seen = calTracked.has(dupNormTitle(item.title)) ? '<span class="cal-tag seen" title="Already in your watchlist">✓ in your list</span>' : '';
  const forYou = item.forYou ? '<span class="cal-tag foryou" title="' + escapeHTML(calTasteTitle(item)) + '">✦ For you</span>' : '';
  return '<div class="cal-row">' + calThumbHTML(item) +
    '<div class="cal-row-main">' +
      '<div class="cal-row-title">' +
        '<a class="cal-row-imdb"' + imdb + '>' + escapeHTML(item.title) + '</a>' + seen + forYou +
      '</div>' +
      (item.episode ? '<div class="cal-row-ep">' + escapeHTML(item.episode) + '</div>' : '') +
      '<div class="cal-row-meta"><span>' + meta.join(' · ') + '</span>' + genres + rating + '</div>' +
    '</div>' +
    calRowAddHTML(item, date) +
    '<a class="cal-row-link"' + imdb + '>↗</a>' +
  '</div>';
}
function calDrawerRowsHTML(list, date) {
  // The drawer is read top-down, so the day leads with what is already in the
  // watchlist: those rows sit under their own heading, and the schedule's own
  // tiers follow. Inside a tier the taste ranking still decides, as before.
  const pinned = new Set();
  list.forEach(item => { if (calInList(item)) pinned.add(item); });
  const tierOf = item => pinned.has(item) ? -1 : calRank(item);
  let lastTier = -2;
  const ordered = list.slice().sort((a, b) =>
    tierOf(a) - tierOf(b) ||
    (calFilters.forYou ? (b.taste || 0) - (a.taste || 0) : 0) ||
    calRank(a) - calRank(b) || (b.weight || 0) - (a.weight || 0) || a.title.localeCompare(b.title));
  return ordered.map(item => {
    const tier = tierOf(item);
    const label = tier === -1 ? 'In your list' + (pinned.size > 1 ? ' · ' + pinned.size : '') : CAL_TIER_LABELS[tier];
    const heading = tier !== lastTier && label
      ? '<div class="cal-row-head' + (tier === -1 ? ' mine' : '') + '">' + escapeHTML(label) + '</div>' : '';
    lastTier = tier;
    return heading + calRowHTML(item, date);
  }).join('');
}
function paintCalDrawer() {
  const existing = document.getElementById('cal-drawer');
  if (existing) existing.remove();
  const date = calState.openDay;
  if (!date || !calState.data) {
    document.documentElement.classList.remove('cal-lock');
    return;
  }
  const all = calState.data.days[date] || [];
  // The day itself, not the month's noise dial (see calDayView), so opening a
  // date really does show every show on it; "Show all" still lifts the platform,
  // type and search filters for that one day.
  const visible = calState.dayAll ? all : all.filter(item => calMatches(item, calDayView()));
  const counts = calDayCounts(visible);
  const hidden = all.length - visible.length;
  const title = new Date(date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const summary = calCountParts(counts, false).join(' · ');
  const wrap = document.createElement('div');
  wrap.id = 'cal-drawer';
  wrap.className = 'cal-drawer';
  wrap.innerHTML =
    '<div class="cal-drawer-scrim" data-act="calendarAction" data-cal="close"></div>' +
    '<div class="cal-drawer-panel" role="dialog" aria-modal="true" aria-labelledby="cal-drawer-title" tabindex="-1">' +
      '<div class="cal-drawer-top">' +
        '<div><div class="cal-drawer-title" id="cal-drawer-title">' + escapeHTML(title) + '</div>' +
        '<div class="cal-drawer-sub">' + escapeHTML(summary) + '</div></div>' +
        '<button class="cal-drawer-close" type="button" data-act="calendarAction" data-cal="close" aria-label="Close">✕</button>' +
      '</div>' +
      (hidden > 0 ? '<div class="cal-drawer-note">' + hidden + ' more release' + (hidden === 1 ? '' : 's') + ' here hidden by your filters.' +
        '<button class="cal-drawer-showall" type="button" data-act="calendarAction" data-cal="showall">Show all ' + all.length + '</button></div>' : '') +
      '<div class="cal-drawer-body">' + (visible.length ? calDrawerRowsHTML(visible, date) : '<div class="cal-row-empty">Nothing here matches the current filters.</div>') + '</div>' +
    '</div>';
  document.body.appendChild(wrap);
  document.documentElement.classList.add('cal-lock');
  calPosters(wrap);
  const panel = wrap.querySelector('.cal-drawer-panel');
  if (panel) panel.focus();
}
// The drawer is appended to <body>, so navigating away has to take it with it.
function calDropDrawer() {
  const el = document.getElementById('cal-drawer');
  if (el) el.remove();
  document.documentElement.classList.remove('cal-lock');
  calState.openDay = '';
  calState.dayAll = false;
}
function calOpenDay(date, opener) {
  calState.openDay = date;
  calState.dayAll = false;
  calState.opener = opener || null;
  paintCalDrawer();
}
function calTrapFocus(event) {
  const panel = document.querySelector('#cal-drawer .cal-drawer-panel');
  if (!panel) return;
  const focusables = [...panel.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter(el => el.getClientRects().length > 0);
  if (!focusables.length) {
    event.preventDefault();
    panel.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  const outside = !panel.contains(active);
  if (event.shiftKey) {
    if (outside || active === first || active === panel) {
      event.preventDefault();
      last.focus();
    }
  } else if (outside || active === last || active === panel) {
    event.preventDefault();
    first.focus();
  }
}
function calCloseDay() {
  const opener = calState.opener;
  calState.opener = null;
  calDropDrawer();
  paintCalDrawer();
  // The grid is not rebuilt while the drawer is open, so the button that opened
  // it is still in the document and can take focus back.
  if (opener && document.contains(opener) && typeof opener.focus === 'function') {
    const restore = () => {
      if (document.contains(opener) && document.activeElement !== opener) opener.focus();
    };
    restore();
    // The clicked close button is removed with the drawer. Run once more after
    // the browser's focus fixup so the opener wins on every click path.
    setTimeout(restore, 0);
  }
}
// data-act="calendarAction" entry point, dispatched through ACTIONS so the
// markup stays free of inline handlers (see the CSP note at the end of app.js).
function calendarAction(event) {
  const el = this;
  const what = el.dataset.cal;
  if (what === 'day') { calOpenDay(el.dataset.date, el); return; }
  if (what === 'add') { calQuickAdd(el); return; }
  if (what === 'imdb') {
    // Only a title whose own page is still unknown gets here: the handler opens
    // the tab inside this click and points it at the resolved page, so the
    // anchor's own navigation is suppressed rather than racing it.
    event.preventDefault();
    calOpenImdb({
      media: 'movie', id: 'm' + el.dataset.tmdb, title: el.dataset.title || '',
      date: el.dataset.date || '', imdb: ''
    });
    return;
  }
  if (what === 'close') { calCloseDay(); return; }
  if (what === 'showall') { calState.dayAll = true; paintCalDrawer(); return; }
  if (what === 'scope') {
    const scope = el.dataset.scope === 'next' ? 'next' : 'year';
    if (scope === calState.scope) return;
    calState.scope = scope;
    calState.expanded.clear();
    loadCalendar('');
    return;
  }
  if (what === 'month') {
    const index = Number(el.dataset.index) || 0;
    if (index === calState.month) return;
    calState.month = index;
    loadCalendar('');
    return;
  }
  if (what === 'expand') {
    const month = Number(el.dataset.month);
    if (calState.expanded.has(month)) calState.expanded.delete(month);
    else calState.expanded.add(month);
    updateCalendar();
    return;
  }
  if (what === 'foryou') {
    calFilters.forYou = !calFilters.forYou;
    calSaveFilters();
    const btn = document.getElementById('cal-fy');
    if (btn) {
      btn.classList.toggle('active', calFilters.forYou);
      btn.setAttribute('aria-pressed', String(Boolean(calFilters.forYou)));
    }
    updateCalendar();
    return;
  }
  if (what === 'refresh' || what === 'retry') { loadCalendar('fresh'); return; }
}
document.addEventListener('keydown', event => {
  if (!calState.openDay) return;
  if (event.key === 'Escape') { calCloseDay(); return; }
  if (event.key === 'Tab') calTrapFocus(event);
});
document.addEventListener('submit', event => {
  if (!event.target || event.target.id !== 'suggestion-form') return;
  event.preventDefault();
  submitSuggestion();
});

// The calendar's own markup - filters, month strip and grid - without the page
// around it, so the Admin page can embed the same calendar rather than a copy.
function calShellHTML() {
  const regionOptions = '<option value="' + CAL_REGION_ALL + '">All regions</option>' +
    CAL_REGIONS.map(region => '<option value="' + region[0] + '">' + escapeHTML(region[1]) + '</option>').join('');
  return '<div class="data-filters cal-filters">' +
      '<div class="df-select"><select id="cal-scope" aria-label="Show" data-glide data-glide-menu-width="200" data-filter="calFilters.scope" data-rebuild="calendar">' +
        '<option value="new">New &amp; notable</option>' +
        '<option value="episodes" title="Every episode releasing. Left out: films, news and talk shows, and anything that airs every day">Episode releases</option>' +
        '<option value="all">Everything</option></select></div>' +
      '<div class="df-select"><select id="cal-type" aria-label="Type" data-glide data-glide-menu-width="180" data-filter="calFilters.type" data-rebuild="calendar">' +
        '<option value="all">Films &amp; TV</option><option value="movie">Films only</option><option value="episode">TV only</option></select></div>' +
      '<div class="df-select"><select id="cal-plat" aria-label="Platform" data-glide data-glide-menu-width="220" data-filter="calFilters.platform" data-rebuild="calendar">' +
        '<option value="all">All platforms</option></select></div>' +
      '<div class="df-select"><select id="cal-region" aria-label="Film release region" data-glide data-glide-menu-width="220">' + regionOptions + '</select></div>' +
      '<div class="df-divider"></div>' +
      '<div class="df-search">' +
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="6.5" cy="6.5" r="5" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5L14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>' +
        '<input id="cal-search" type="text" aria-label="Search titles" placeholder="Search titles…" data-filter="calFilters.search" data-rebuild="calendar">' +
      '</div>' +
      '<button class="tool-btn cal-fy' + (calFilters.forYou ? ' active' : '') + '" id="cal-fy" type="button" data-act="calendarAction" data-cal="foryou" aria-pressed="' + String(Boolean(calFilters.forYou)) + '" title="Rank this month by the genres you watch most">✦ For you</button>' +
      '<button class="tool-btn" type="button" data-act="calendarAction" data-cal="refresh" title="Fetch the calendar again, bypassing the cache">↻ Refresh</button>' +
    '</div>' +
    // Paint the scopes and month strip with the shell, before the data arrives.
    // They are the same markup updateCalendar() writes, so the bar occupies its
    // final height from the first frame; inserting it after the fetch moved the
    // whole calendar down and cost 0.39 CLS on a phone.
    '<div id="cal-months">' + calScopeBarHTML() +
      (calState.scope === 'year' ? calMonthBarHTML({}, true) : calYearSummaryHTML({}, true)) + '</div>' +
    '<div class="cal-main" id="cal-main"></div>' +
    '<div class="footer cal-credits">Release data: <a href="https://www.tvmaze.com" target="_blank" rel="noopener">TVmaze</a> (CC BY-SA) and <a href="https://www.themoviedb.org" target="_blank" rel="noopener">TMDB</a></div>';
}
// The selects are rebuilt by the page render, so a filter kept across a tab
// switch has to be put back into them - on the calendar page and in the Admin
// embed alike. `admin` decides whether listings carry the one-click Add button.
function calInitShell(admin) {
  calAdminAdd = Boolean(admin);
  const keep = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
  keep('cal-scope', calFilters.scope);
  keep('cal-type', calFilters.type);
  keep('cal-plat', calFilters.platform);
  const fy = document.getElementById('cal-fy');
  if (fy) {
    fy.classList.toggle('active', Boolean(calFilters.forYou));
    fy.setAttribute('aria-pressed', String(Boolean(calFilters.forYou)));
  }
  const search = document.getElementById('cal-search');
  if (search) search.value = calFilters.search;
  const region = document.getElementById('cal-region');
  if (region) {
    region.value = calRegion;
    region.addEventListener('change', () => {
      calRegion = region.value;
      try { localStorage.setItem('ct-cal-region', calRegion); } catch (e) {}
      // A region is a different window key, so this is a first load for it - and
      // the CDN may already hold the same region from another device, which
      // ?fresh= is what gets past.
      loadCalendar('fresh');
    });
  }
  // This render has just written a fresh platform <select> holding only its
  // "All platforms" option, so the options cache must be dropped or
  // updateCalendar() would decide the list is already current and leave the
  // dropdown empty for the rest of the visit.
  calState.platformsKey = '';
  calStartAuto();
  loadCalendar('');
}

function renderCalendar() {
  calState.opener = null;
  document.getElementById('app').innerHTML =
    '<div class="page-header">' +
      '<div class="ph-left"><h1>Release Calendar</h1><p>Rolling: this year month by month, next year at a glance · films from TMDB and the Watchmode service feed, episodes from TVmaze</p></div>' +
      '<div class="ph-right">' +
        '<div class="dh-pill">' + ic('film') + ' <strong id="cal-mcount">-</strong> films</div>' +
        '<div class="dh-pill">' + ic('tv') + ' <strong id="cal-ecount">-</strong> episodes</div>' +
      '</div>' +
    '</div>' +
    calShellHTML();

  calInitShell(false);
}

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
    <span class="rm-badge time">${escapeHTML(fmtHours(item.screentime))}</span>`;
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

// ── CHART.JS, ON DEMAND ───────────────────────────────────────────────────
// The vendored library is 205 KB raw (~71 KB Brotli) and only Current Year and
// All Time draw with it. Loading it in the shell made Data, Timeline, Calendar,
// Random Pick, Submit and the Admin page download it for nothing, so it is
// fetched the first time a chart is about to be drawn. The view's figures
// appear immediately; the canvas fills in a moment later. A failure leaves the
// canvas empty rather than breaking the page - the numbers are already text.
let chartLoading = null;
function ensureChartJS() {
  if (window.Chart) return Promise.resolve(window.Chart);
  if (!chartLoading) {
    chartLoading = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = 'vendor/chart.umd.js';
      el.defer = true;
      el.onload = () => (window.Chart
        ? resolve(window.Chart)
        : reject(new Error('Chart.js loaded without defining Chart')));
      el.onerror = () => reject(new Error('Chart.js could not be loaded'));
      document.head.appendChild(el);
    }).catch(error => {
      // A later render may try again; a failed load is not cached as permanent.
      chartLoading = null;
      throw error;
    });
  }
  return chartLoading;
}

// ── LINE CHART ────────────────────────────────────────────────────────────
// Chart.js can't read CSS variables, so resolve the design tokens here instead
// of hard-coding light-theme colours. initLineChart runs on every render (and
// on theme toggle), so the chart always matches the active theme.
function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}
function hexToRgba(hex, alpha) {
  const h = String(hex).replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const n = parseInt(full, 16);
  if (!isFinite(n)) return 'rgba(45,106,79,' + alpha + ')';
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
}
function initLineChart(canvasId, labels, data, colorVar) {
  const el = document.getElementById(canvasId);
  if (!el) return;
  if (charts[canvasId]) { try { charts[canvasId].destroy(); } catch (e) {} delete charts[canvasId]; }
  ensureChartJS()
    .then(() => { if (el.isConnected) drawLineChart(el, canvasId, labels, data, colorVar); })
    .catch(() => {});
}

function drawLineChart(el, canvasId, labels, data, colorVar) {
  const lineColor = cssVar(colorVar || '--green', '#1f6049');
  const gridColor = cssVar('--border', '#d6ddd2');
  const tickColor = cssVar('--text-soft', '#5c675d');
  const pointFill = cssVar('--surface', '#ffffff');
  charts[canvasId] = new Chart(el, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        data,
        fill: false,
        tension: .25,
        borderColor: lineColor,
        borderWidth: 1.5,
        pointRadius: 0,
        pointBackgroundColor: pointFill,
        pointBorderColor: lineColor,
        pointBorderWidth: 2,
        backgroundColor: ctx => {
          const g = ctx.chart.ctx.createLinearGradient(0, 0, 0, ctx.chart.height);
          g.addColorStop(0, hexToRgba(lineColor, 0));
          g.addColorStop(1, hexToRgba(lineColor, 0));
          return g;
        }
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: pointFill,
          titleColor: cssVar('--text', '#17201a'),
          bodyColor: cssVar('--text-soft', '#5c675d'),
          padding: 10,
          cornerRadius: 4,
          displayColors: false,
          callbacks: { label: ctx => `${ctx.raw} title${ctx.raw !== 1 ? 's' : ''}` }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { family: 'Inter', size: 11 }, color: tickColor, padding: 6 } },
        y: { grid: { color: gridColor, lineWidth: 1 }, ticks: { font: { family: 'Inter', size: 11 }, color: tickColor, padding: 6, maxTicksLimit: 4 }, beginAtZero: true }
      }
    }
  });
}

// A point on the Taste Map is a title, not a cluster: clicking it is a request
// to find that title in Data, so the map hands over the exact search the table
// already understands rather than opening a second detail view.
function goToDataTitle(name) {
  const title = String(name || '').trim();
  if (!title) return;
  try { history.replaceState(null, '', '/data?search=' + encodeURIComponent(title)); } catch (e) {}
  dataPageNum = 1;
  navigateTo('data');
}

// The All Time map uses the fields the store actually has: watch year and
// genre position each title, screentime sizes it, and the type colours it. It
// is deliberately not a semantic similarity map - there are no plot vectors in
// the store - but it makes phases and clusters in the viewing history visible.
function initTasteMap(canvasId, rows) {
  const el = document.getElementById(canvasId);
  if (!el || !rows.length) return;
  if (charts[canvasId]) { try { charts[canvasId].destroy(); } catch (e) {} delete charts[canvasId]; }
  ensureChartJS()
    .then(() => { if (el.isConnected) drawTasteMap(el, canvasId, rows); })
    .catch(() => {});
}

function drawTasteMap(el, canvasId, rows) {

  const genreCounts = countBy(rows, 'genre').filter(entry => entry[0] && entry[0] !== '-');
  const topGenres = genreCounts.slice(0, 8).map(entry => entry[0]);
  const hasOther = rows.some(row => topGenres.indexOf(row.genre) === -1);
  const labels = topGenres.concat(hasOther ? ['Other'] : []);
  const maxST = Math.max(1, ...rows.map(row => Number(row.screentime) || 0));
  const showColor = cssVar('--green', '#1f6049');
  const movieColor = cssVar('--gold', '#8a5b18');

  const points = rows.map(row => {
    const month = MONTHS.indexOf(row.month);
    const year = Number(row.year) || 0;
    const isMovie = String(row.type || '').toLowerCase() === 'movie';
    const st = Math.max(0, Number(row.screentime) || 0);
    const color = isMovie ? movieColor : showColor;
    return {
      x: year + ((month >= 0 ? month : 0) + .5) / 12,
      y: topGenres.indexOf(row.genre) === -1 ? 'Other' : row.genre,
      r: 3.5 + Math.sqrt(st / maxST) * 8.5,
      name: row.name,
      season: row.season || '',
      genre: row.genre || '-',
      platform: row.platform || '',
      when: row.month ? row.month.slice(0, 3) + ' ' + row.year : String(row.year),
      hours: fmtHours(st),
      kind: isMovie ? 'Movie' : 'Series',
      backgroundColor: hexToRgba(color, .5),
      borderColor: color
    };
  });

  const minYear = Math.min(...rows.map(row => row.year));
  const maxYear = Math.max(...rows.map(row => row.year));
  charts[canvasId] = new Chart(el, {
    type: 'bubble',
    data: {
      datasets: [{
        data: points,
        backgroundColor: points.map(point => point.backgroundColor),
        borderColor: points.map(point => point.borderColor),
        borderWidth: 1
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      layout: { padding: 4 },
      interaction: { mode: 'point', intersect: true },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: cssVar('--surface', '#ffffff'),
          titleColor: cssVar('--text', '#17201a'),
          bodyColor: cssVar('--text-soft', '#5c675d'),
          borderColor: cssVar('--border', '#d6ddd2'),
          borderWidth: 1,
          padding: 10,
          cornerRadius: 4,
          displayColors: false,
          callbacks: {
            title: items => {
              const point = items[0].raw;
              return point.name + (point.season ? ' · S' + point.season : '');
            },
            label: item => {
              const point = item.raw;
              return [point.kind + ' · ' + point.genre, point.platform || 'No platform', point.when + ' · ' + point.hours];
            }
          }
        }
      },
      scales: {
        x: {
          min: minYear - .4,
          max: maxYear + .9,
          grid: { color: cssVar('--border', '#d6ddd2') },
          ticks: {
            color: cssVar('--text-soft', '#5c675d'),
            font: { family: 'Inter', size: 11 },
            stepSize: 1,
            callback: value => Math.abs(value - Math.round(value)) < .01 ? String(Math.round(value)) : ''
          }
        },
        y: {
          type: 'category',
          labels,
          offset: true,
          grid: { display: false },
          ticks: { color: cssVar('--text-soft', '#5c675d'), font: { family: 'Inter', size: 10 }, padding: 4 }
        }
      },
      onClick: (event, elements, chart) => {
        const point = elements && elements[0] ? chart.data.datasets[0].data[elements[0].index] : null;
        if (point) goToDataTitle(point.name);
      },
      onHover: (event, elements) => {
        const target = event.native ? event.native.target : null;
        if (target) target.style.cursor = elements.length ? 'pointer' : 'default';
      }
    }
  });
}

// ── SUBMIT SUGGESTIONS ───────────────────────────────────────────────────
let suggData = []; // loaded Suggestions rows
// A read that failed is not an empty inbox. suggData alone cannot say which of
// the two it is, and the sidebar renders a joke about nobody submitting anything
// - so the distinction is kept here, the way loadData keeps loadFailed.
let suggLoadFailed = false;

// `bust` reads past the CDN's (and the browser's) five-minute copy. A submit
// just wrote to the store, so the cached list is the one from before it.
async function loadSuggestions(bust) {
  const url = WATCHLIST_URL + '?sheet=Suggestions' + (bust ? '&fresh=' + Date.now() : '');
  try {
    const res = await fetch(url, { redirect: 'follow', mode: 'cors', cache: bust ? 'no-store' : 'default' });
    if (!res.ok) throw new Error('Suggestion list returned ' + res.status);
    const json = await res.json();
    // Keep only rows shaped like suggestions (a Title column), so an
    // unexpected response can never render as fake suggestions.
    if (!Array.isArray(json)) throw new Error('Unexpected suggestion list');
    suggData = json.filter(r => r.Title !== undefined);
    suggLoadFailed = false;
  } catch (e) {
    suggData = [];
    suggLoadFailed = true;
  }
}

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
        <form class="submit-form-card" id="suggestion-form" novalidate>
            <h2 class="submit-heading">New Suggestion</h2>
          <p class="submit-sub">Fill in the details below - all submissions are saved straight to the list.</p>

          <div class="sf-field">
            <label class="sf-lbl" for="sf-title">Title <span class="sf-req">*</span></label>
            <input id="sf-title" type="text" class="sf-input" placeholder="e.g. Severance, Dune: Part Two…" required aria-required="true" maxlength="120">
          </div>

          <div class="sf-row">
            <div class="sf-field">
              <label class="sf-lbl" for="sf-type">Type <span class="sf-req">*</span></label>
              <select id="sf-type" class="sf-input" required aria-required="true" data-glide data-glide-menu-width="180">
                <option value="Show">Show</option>
                <option value="Movie">Movie</option>
              </select>
            </div>
            <div class="sf-field">
              <label class="sf-lbl" for="sf-genre">Genre</label>
              <select id="sf-genre" class="sf-input" data-glide data-glide-menu-width="220" data-glide-placeholder="Select genre">
                <option value="">- Select -</option>
                ${genreOpts}
              </select>
            </div>
          </div>

          <div class="sf-field">
            <label class="sf-lbl" for="sf-plat">Platform</label>
            <select id="sf-plat" class="sf-input" data-glide data-glide-menu-width="220" data-glide-placeholder="Select platform">
              <option value="">- Select -</option>
              ${platOpts}
              <option value="Other">Other</option>
            </select>
          </div>

          <div class="sf-field">
            <label class="sf-lbl" for="sf-why">Why watch it?</label>
            <textarea id="sf-why" class="sf-input sf-ta" placeholder="What makes this worth watching? Keep it short…" maxlength="200" data-chars="sf-chars"></textarea>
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
  if (suggLoadFailed) {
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

  if (!title) {
    msg.innerHTML = '<div class="sf-error">Please enter a title.</div>';
    document.getElementById('sf-title').focus();
    return;
  }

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
    const landed = !suggLoadFailed && suggData.some(r => String(r.Title || '').trim().toLowerCase() === title.toLowerCase());
    msg.innerHTML = landed
      ? '<div class="sf-success">✓ Suggestion submitted! It\'s now in the suggestions list.</div>'
      : '<div class="sf-success">✓ Suggestion saved.' + (suggLoadFailed
        ? ' The list below could not be refreshed - reload the page to see it.</div>'
        : ' It is not in the list just read back, which may be a moment behind - reload to check.</div>');
  } catch (e) {
    msg.innerHTML = '<div class="sf-error">Something went wrong. Please try again.</div>';
  }

  btn.disabled = false;
  btn.innerHTML = '<span>' + ic('plus') + '</span> Submit Suggestion';
}

// ── INIT ──────────────────────────────────────────────────────────────────

/* ── Delegated markup handlers ────────────────────────────────────────────
   The generated markup used to carry inline on* attributes and one style=
   attribute. Either one forces 'unsafe-inline' into the deployed policy, and
   with 'unsafe-inline' in script-src the policy stops restricting script
   execution at all - so the header set could not contain a compromised response,
   which is the only thing it exists for. Every handler is now a data attribute
   read by the three listeners below, and the label's styling is a class
   (.ph-filter-label in styles.css).

   The pagination controls carry data-page-step, not data-page: the nav tabs
   already use data-page for the page they point at, and a shared name meant one
   document-level listener stepped the Data table's page counter on every tab
   click - you would return to Data on page 1 with nothing to explain it.

   Two details are load-bearing:
     * filter objects are looked up by NAME on each dispatch rather than captured
       in a table at load time. datFilters is reassigned wholesale by the Data
       tab's reset, so a captured reference would silently stop applying filters
       after a reset - and that failure would read as a broken table, not as a
       detached object.
     * the call mirrors the inline handler it replaced, argument for argument: an
       on* attribute received whatever its string passed, and its `this` was the
       element, so the event is passed first and `this` is bound to the element.
       suggSpin reads clientX/clientY off that event to place its ripple.
     * data-act and data-change both name a function in ACTIONS; which attribute an
       element carries is what decides the event it fires on. */
const ACTIONS = { suggSpin, suggTryAgain, suggSimilar, suggRetry, submitSuggestion, updateSuggCount, calendarAction };

// Read the live bindings, so a reassignment of any filter object is picked up.
const filterByName = () => ({ curFilters, allFilters, datFilters, calFilters });

function rebuildSection(which) {
  if (which === 'currentYear') updateCurrentYear();
  else if (which === 'allTime') updateAllTime();
  else if (which === 'dataTable') updateDataTable();
  else if (which === 'suggCount') updateSuggCount();
  else if (which === 'calendar') updateCalendar();
}

function applyDelegated(el, event, attr) {
  if (attr === 'data-filter') {
    const [objName, key] = String(el.dataset.filter).split('.');
    const target = filterByName()[objName];
    if (!target || !(key in target)) return;
    target[key] = el.value;
    if (el.hasAttribute('data-page-reset')) dataPageNum = 1;
    rebuildSection(el.dataset.rebuild);
    // The calendar keeps its filters across visits, so a change has to reach the
    // device it was made on.
    if (objName === 'calFilters') calSaveFilters();
    // A search that finds nothing in the month is looked up by name instead
    // (see calDirectSearch) - the month is built from TMDB's discover index,
    // and a title can exist without being in it.
    if (objName === 'calFilters' && key === 'search') calDirectSearch(el.value);
    return;
  }
  if (attr === 'data-page-step') {
    const forward = el.dataset.pageStep === 'next';
    dataPageNum += forward ? 1 : -1;
    updateDataTable();
    // Stepping to another page replaces the whole table and the pagination
    // bar, so the reader is left at the bottom of a page of rows they have
    // already read - and the button they pressed is gone, taking the focus
    // with it. Put the focus back on the same step (the other one takes it
    // when that one is now disabled) and bring the top of the table into
    // view, which is where the rows they have not read yet begin. The focus
    // is restored with preventScroll so it cannot undo that scroll.
    const same = document.querySelector('#dat-pag [data-page-step="' + (forward ? 'next' : 'prev') + '"]');
    const other = document.querySelector('#dat-pag [data-page-step="' + (forward ? 'prev' : 'next') + '"]');
    const target = same && !same.disabled ? same : (other && !other.disabled ? other : null);
    if (target) target.focus({ preventScroll: true });
    // The scroll behaviour is left to the stylesheet (html { scroll-behavior:
    // smooth }), which flips to auto under prefers-reduced-motion. Passing
    // 'smooth' here would override that and animate for a reader who asked
    // not to be moved. Chromium ignores the table's scroll-margin once the
    // table is its own horizontal scrollport (measured: it parks the top at 0
    // with a 91px margin), so the nav offset is applied here instead.
    const table = document.getElementById('dat-table');
    if (table) {
      const navH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-h')) || 0;
      const top = table.getBoundingClientRect().top + window.scrollY - navH - 12;
      window.scrollTo({ top: Math.max(0, top) });
    }
    return;
  }
  if (attr === 'data-chars') {
    const out = document.getElementById(el.dataset.chars);
    if (out) out.textContent = el.value.length;
    return;
  }
  const action = el.dataset.act || el.dataset.change;
  const fn = ACTIONS[action];
  if (typeof fn === 'function') fn.call(el, event);
}

// One attribute list per event type, so a control only ever fires on the event
// its inline handler used to. Without this a <select> would also be dispatched
// from the click that precedes its change.
const DELEGATED = {
  click: ['data-act', 'data-page-step'],
  change: ['data-filter', 'data-change'],
  input: ['data-filter', 'data-chars'],
};

function onDelegated(event) {
  for (const attr of DELEGATED[event.type] || []) {
    const el = event.target.closest ? event.target.closest('[' + attr + ']') : null;
    if (el) { applyDelegated(el, event, attr); return; }
  }
}
document.addEventListener('click', onDelegated);
document.addEventListener('change', onDelegated);
document.addEventListener('input', onDelegated);

/* ── Bar widths ───────────────────────────────────────────────────────────
   The four progress fills carry a data-w percentage instead of a style=
   attribute. style-src is 'self', so the attribute would be refused and the bar
   would paint at zero; a custom property written through CSSOM is not covered
   by style-src, so the same value survives the policy. The value is clamped
   because an invalid custom property makes width revert to auto, i.e. the bar
   would fill its whole track - the opposite of what it means.

   An observer rather than a paint call at each render: the bars are emitted from
   several template strings, and the Data / All-time tables repaint on their own
   after a filter change, so a hand-kept list of call sites would rot the first
   time someone adds a bar. Observer callbacks run before paint, so no flash. */
function setBarWidth(bar) {
  const pct = Number(bar.dataset.w);
  bar.style.setProperty('--w', (Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0) + '%');
}

function paintWidths(scope) {
  for (const bar of scope.querySelectorAll('[data-w]')) setBarWidth(bar);
}

new MutationObserver(records => {
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (node.nodeType !== 1) continue;
      if (node.hasAttribute('data-w')) setBarWidth(node);
      paintWidths(node);
    }
  }
}).observe(document.body, { childList: true, subtree: true });

// The nav changes height when its tab strip wraps (phones) or its labels
// change width, and the sticky table head, timeline jump bar and month headers
// all park under it. Measure it instead of keeping a breakpoint guess: a
// guessed 68px left the first row hidden under a two-row phone nav.
function syncNavHeight() {
  const bar = document.querySelector('nav');
  if (!bar) return;
  document.documentElement.style.setProperty('--nav-h', Math.round(bar.getBoundingClientRect().height) + 'px');
}
window.addEventListener('resize', syncNavHeight, { passive: true });
if ('ResizeObserver' in window) new ResizeObserver(syncNavHeight).observe(document.querySelector('nav'));

adoptLegacyHash();
document.body.dataset.page = currentPage();
bindNavigation();
syncNavHeight();
initTheme();
window.addEventListener('popstate', () => showPage(adoptLegacyHash() || currentPage()));
window.addEventListener('hashchange', () => {
  const page = adoptLegacyHash();
  if (page) showPage(page);
});
bootData();
