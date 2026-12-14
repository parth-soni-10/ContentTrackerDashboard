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
  perhour: { title: 'Per Hour - Content Tracker', description: 'Value per hour for every logged title: its 0-10 rating multiplied by episode count (a film counts as one) and divided by runtime hours, with episodes per hour beside it and rows without a rating shown as unknown.' },
  suggestions: { title: 'Random Pick - Content Tracker', description: 'A random title from the watchlist, filterable by genre and type.' },
  submit: { title: 'Submit a Title - Content Tracker', description: 'Suggest a film or series that is not on the watchlist yet.' },
  admin: { title: 'Admin - Content Tracker', description: 'Protected admin panel for direct watchlist writes.' },
};

// ── KIT SCRIPTS ───────────────────────────────────────────────────────────
// The interactive widgets the page draws with - the custom select, the swipe
// rows, the chart, the stepper - are not part of the first screen, so the
// document does not download them for it. index.html carries only what the
// shell and the boot need; a view loads the widgets its own markup uses when
// its route opens, and a page never downloads the ones it does not show.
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
// they are the only kits every page loads, after the first paint.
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
  // Admin embeds the calendar, so it loads the calendar's own filter widgets too.
  admin: ['glide-select', 'swipe-row', 'slide-commit', 'stepper', 'inline-table', 'inline-menu', 'jelly-radio', 'rubber-segment', 'dynamic-button'],
};
function kitsForFirstPaint(page) {
  // An unknown view gets all of them: a wrong list must over-fetch, never draw
  // a view with a widget missing.
  const needed = KITS_BY_PAGE[page] || KIT_SOURCES.map(source => source.replace(/\.js$/, ''));
  return Promise.all(needed.map(name => loadScript(name + '.js')));
}
// What starts after the first paint is the observer pair, which every page uses.
// A view's own widgets were loaded by kitsForFirstPaint() before it drew, so the
// old idle pass over KIT_SOURCES - every chart, swiper and stepper on a page
// that showed none of them - is gone: those bytes belong to the page that draws
// the widget, not to every page the reader opens.
function loadAfterPaintKits() {
  const start = () => loadObserverKits();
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
// Set by the Admin page before it embeds the calendar, read by the calendar's
// own markup: one implementation, with its add buttons gated by this flag.
let calAdminAdd = false;
// Filled from storage by the calendar module when it loads. Declared here because
// the delegated filter dispatcher reads it from any page.
let calFilters = null;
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
// paint it. Each page loads its own list (KITS_BY_PAGE) and nothing else, so a
// navigation never waits for a widget the page does not draw.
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

// ── SUGGESTIONS READ AND RATING SCAN ─────────────────────────────────────
// Both used to live in a view, but two views call each: Submit and the Admin
// page read the same suggestion list, and Per Hour and Data share the rating
// scan. Keeping one copy on the shared side is what stops a page downloading
// another view just to call four functions.

let suggData = []; // loaded Suggestions rows

// A read that failed is not an empty inbox. suggData alone cannot say which of
// the two it is, so the distinction is kept beside it (the rule loadData
// follows with loadFailed).
let suggLoadFailed = false;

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

const { dupNormTitle, dupKind, dupSeasonKey, dupDateKey } = AdminWrite;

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


function shortDate(value) {
  const d = Shared.parseDate(value);
  return d ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '';
}

function expireAdminSession(reason) {
  adminAuthenticated = false;
  adminEditRow = null;
  reloading = false;
  try { sessionStorage.removeItem('ct_admin_session'); } catch (e) {}
  if (typeof window.renderAdmin === 'function') window.renderAdmin();
  const box = document.getElementById('admin-login-msg');
  if (box && reason) box.innerHTML = `<div class="sf-error">${escapeHTML(reason)} Please sign in again.</div>`;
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

// A row with no title or no year cannot be drawn: nothing labels it and no year
// holds it, so mapRows drops it. The drop is not new; saying nothing about it
// was. A short list then read as a complete one - the totals were smaller than
// the store's and the page still reported success - so the count is kept, the
// console names every dropped row, and the shell shows one line when there is
// at least one. What is kept and what is dropped does not change, and no figure
// changes: the same rows still count.
function noteDroppedRows(mapped) {
  const kept = mapped.filter(r => r.name && r.year > 0);
  const dropped = mapped.filter(r => !(r.name && r.year > 0));
  if (dropped.length) {
    console.warn('Watchlist rows not shown (no title or no year): ' + dropped.length, dropped.map(r => ({
      row: r.row, title: r.stored.name, year: r.year, watchDate: r.stored.watchDate
    })));
  }
  showDroppedNote(dropped.length);
  return kept;
}

// One line in the shell, outside #app so a view repaint cannot remove it. A list
// with nothing dropped stays quiet: the line is for a gap, not a status bar.
function showDroppedNote(count) {
  const el = document.getElementById('dropped-note');
  if (!el) return;
  if (!count) { el.hidden = true; el.textContent = ''; return; }
  el.textContent = count === 1
    ? '1 row is not shown: it has no title or no year. The browser console names it.'
    : count + ' rows are not shown: they have no title or no year. The browser console names them.';
  el.hidden = false;
}

function mapRows(json) {
  const mapped = (json || []).map(r => ({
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
    // admin-write.js's parser, the same one the duplicate keys and the payload
    // merge compare dates with: a second copy here is how a page and its writes
    // drift apart.
    watchDate:  AdminWrite.toISODate(r['Watch Date'] || r.watchDate || '') || (r['Watch Date'] || r.watchDate || ''),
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
  }));
  return noteDroppedRows(mapped);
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

// One module per view: the page downloads only the code it draws. The module
// publishes its render function on the global object as it loads, so the shell
// does not have to know which module holds which name.
const VIEW_RENDER = { readme: 'renderReadme', current: 'renderCurrentYear', alltime: 'renderAllTime', data: 'renderData', timeline: 'renderTimeline', calendar: 'renderCalendar', perhour: 'renderPerHour', suggestions: 'renderSuggestions', submit: 'renderSubmit', admin: 'renderAdmin' };
const viewLoads = {};
let navToken = 0;
// A page's module, named by the routing table in view-routes.js so the path is
// written once. A load that failed is not cached: the next navigation to that
// route asks again, the way ensureChartJS() retries its script.
function loadView(page) {
  const name = Object.prototype.hasOwnProperty.call(VIEW_RENDER, page) ? page : 'readme';
  if (!viewLoads[name]) {
    viewLoads[name] = import('./' + ViewRoutes.viewModule(name)).catch(error => {
      viewLoads[name] = null;
      throw error;
    });
  }
  return viewLoads[name];
}

let firstPaintDone = false;
function navigateTo(page) {
  document.body.dataset.page = page;
  destroyCharts();
  // The calendar keeps work outside the page container: its day drawer lives on
  // <body>, and its auto-update timers would otherwise keep polling from a page
  // nobody is looking at.
  if (page !== 'calendar') {
    const closeDrawer = viewFn('calDropDrawer');
    const stopAuto = viewFn('calStopAuto');
    if (closeDrawer) closeDrawer();
    if (stopAuto) stopAuto();
  }
  document.querySelectorAll('.nav-tab').forEach(t => {
    const active = t.dataset.page === page;
    t.classList.toggle('active', active);
    if (active) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  syncViewHead(page);
  window.dispatchEvent(new CustomEvent('ct:navigate', { detail: { page } }));
  // A newer navigation wins: a module that arrives late paints nothing over
  // the page the reader has already moved to.
  const token = ++navToken;
  loadView(page).then(() => {
    if (token !== navToken) return;
    const render = window[VIEW_RENDER[page]] || window.renderReadme;
    if (typeof render !== 'function') throw new Error('The ' + page + ' view did not load');
    render();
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
    else loadAfterPaintKits();
    firstPaintDone = true;
    document.documentElement.dataset.boot = 'ready';
  }).catch(error => {
    console.error('View failed to load:', page, error);
    if (token !== navToken) return;
    document.documentElement.dataset.boot = 'error';
    const app = document.getElementById('app');
    if (app) {
      // The old page must not stay under the new tab: the nav and the address
      // already say this page, so say it could not load and offer a way out.
      app.innerHTML = '<div class="page-header"><div class="ph-left"><h1>This page could not load</h1><p>Check your connection, then reload to try again.</p></div></div>';
    }
  });
}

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
      hours: Shared.hours(st),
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
// A view's function, looked up when it is needed: each view lives in a module
// that loads with its page, so naming one at parse time would be a ReferenceError
// before that module has run. Used by the delegated handlers and by the redraws
// the shell asks a loaded page for.
function viewFn(name) {
  const fn = window[name];
  return typeof fn === 'function' ? fn : null;
}

// Read the live bindings, so a reassignment of any filter object is picked up.
const filterByName = () => ({ curFilters, allFilters, datFilters, calFilters });

// The view that owns the section has already loaded (its page is on screen),
// so its redraw is on the global object by the time a filter fires.
function rebuildSection(which) {
  const name = { currentYear: 'updateCurrentYear', allTime: 'updateAllTime', dataTable: 'updateDataTable', suggCount: 'updateSuggCount', calendar: 'updateCalendar' }[which];
  const fn = name && viewFn(name);
  if (fn) fn();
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
    if (objName === 'calFilters') {
      const save = viewFn('calSaveFilters');
      if (save) save();
    }
    // A search that finds nothing in the month is looked up by name instead
    // (see calDirectSearch) - the month is built from TMDB's discover index,
    // and a title can exist without being in it.
    if (objName === 'calFilters' && key === 'search') {
      const search = viewFn('calDirectSearch');
      if (search) search(el.value);
    }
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
  const fn = viewFn(action);
  if (fn) fn.call(el, event);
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
