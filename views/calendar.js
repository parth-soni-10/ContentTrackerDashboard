/* The Release Calendar view.
 *
 * Loaded by app.js with import('./views/calendar.js') when the route opens,
 * so another page never downloads this view's code. It reads the shared state
 * and helpers (rawData, escapeHTML, ic and the rest) from app.js's global scope.
 * The names the shell calls are published on window at the end: a module's
 * top-level declarations are private, and the shell asks a loaded view by name.
 */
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
const CAL_DATA_VERSION = 3;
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
  const fallback = { ...CAL_FILTER_DEFAULTS };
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
bindViewFilters('calendar', () => calFilters, (key, value) => {
  // The calendar keeps its filters across visits, so a change has to reach the
  // device it was made on.
  calSaveFilters();
  // A search that finds nothing in the month is looked up by name instead
  // (see calDirectSearch) - the month is built from TMDB's discover index, and
  // a title can exist without being in it.
  if (key === 'search') calDirectSearch(value);
});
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
let calLoadSeq = 0;
// True while the calendar is painted inside the Admin page: every listing then
// carries one extra button that adds it straight to the watchlist. Only one
// page exists at a time, so this is set on each calendar-bearing render and
// read at paint time - never toggled per item.
// calAdded remembers this visit's quick adds by normalised title, so a repaint
// (which rebuilds calTracked from the not-yet-reloaded watchlist) keeps the
// done state and the ✓ marker instead of forgetting the click.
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
// One film item shape for both the month payload and a title found by name.
// The direct-search result is the same item with a `d` id, streaming forced on
// and the `direct` marker, so a field added to the month film is never missing
// from the strip beside it.
function calFilmItem(movie, { direct = false, streaming } = {}) {
  const providers = Array.isArray(movie.providers) ? movie.providers.filter(Boolean) : [];
  // A cinema release is a platform here (the Sheet's "Theater"), but it is not
  // a service a film *arrives on*: treating it as one would rank a film that
  // is only in cinemas alongside the week's streaming drops.
  const isStreaming = streaming === undefined ? providers.some(name => name !== CAL_THEATER) : streaming;
  const item = {
    media: 'movie', id: (direct ? 'd' : 'm') + movie.id, title: movie.title, episode: '',
    date: movie.date, time: '', season: 0, number: 0,
    platform: providers[0] || '', platforms: providers, streaming: isStreaming,
    kind: 'Film', poster: movie.poster || null, rating: Number(movie.rating) || 0,
    weight: Math.max(0, Math.min(100, Number(movie.popularity) || 0)),
    genres: Array.isArray(movie.genres) ? movie.genres.filter(Boolean).slice(0, 3) : [],
    premiere: '', url: movie.id ? 'https://www.themoviedb.org/movie/' + movie.id : '',
    // A film's IMDb page is not in TMDB's list response (see imdb-id.js), so it
    // is resolved when the title is clicked - `id` carries the TMDB id the
    // lookup needs.
    imdb: ''
  };
  if (direct) item.direct = true;
  return item;
}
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
    const film = calFilmItem(movie);
    movies.push(film);
    film.platforms.forEach(name => bump(name, film.streaming && name !== CAL_THEATER));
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
// One window is several requests, never one giant one: a movies request per
// region pair plus the episodes in pieces - the schedule response on its own,
// then the past in ranges of CAL_BACKFILL_CHUNK days. Each stays inside the free
// plan's 50-subrequest cap, where the old single union (~250 upstream calls in
// one invocation) blew past it and arrived as "Too many subrequests" warnings.
// Each piece carries its own cache headers, so a returning browser reuses a
// part for 15 minutes instead of asking again.
//
// Measured reductions: before, a December window made 30 requests (24 single
// region sweeps + one schedule + five backfill ranges) and decoded 788 KB. Now
// non-US regions go in pairs (the server's union merges them, 12 requests), the
// backfill is 14 days a request (two requests for 27 past days), and episodes
// no longer carry their unused TVmaze URL. December 2026 is 16 requests.
// The slow episode requests still start first, and all 16 parts start at once.
// A 14-day chunk keeps each server invocation under the 50-subrequest cap while
// two parallel invocations finish faster than one 18-day invocation.
const CAL_PART_BATCH = 16;    // requests in flight at once (all parts of a month)
const CAL_REGION_BATCH = 2;   // non-US regions per union request
const CAL_BACKFILL_CHUNK = 14; // past days per episodes request (28 subrequests)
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
  // The episode pieces go first so the slow half of the window starts at once,
  // not after the region sweeps have had their turn.
  const queries = [];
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
  const movieRegions = calRegion === CAL_REGION_ALL ? CAL_REGIONS.map(region => region[0]) : [calRegion];
  // US stays its own request because its response also carries the US-dated
  // release feed. Other regions go in pairs: the function's union merges them
  // into one response under the subrequest cap, halving the request count and
  // dropping duplicate copies of a film that lists in both countries.
  const nonUs = movieRegions.filter(code => code !== 'US');
  if (movieRegions.includes('US')) queries.push(new URLSearchParams({ ...base, region: 'US', include: 'movies' }));
  for (let at = 0; at < nonUs.length; at += CAL_REGION_BATCH) {
    const group = nonUs.slice(at, at + CAL_REGION_BATCH);
    if (group.length === 1) {
      queries.push(new URLSearchParams({ ...base, region: group[0], include: 'movies' }));
    } else {
      queries.push(new URLSearchParams({ ...base, region: 'all', regions: group.join(','), include: 'movies' }));
    }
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
      // The same item builder the month uses, extended with the direct marker:
      // found-by-name films render and add like any other listing.
      const item = found ? calFilmItem(found, { direct: true, streaming: true }) : null;
      // A stale answer must not replace a newer one: the search box may have
      // moved on while this was in flight.
      if (String(calFilters.search || '').trim().toLowerCase() !== text.toLowerCase()) return;
      calState.direct = item;
      updateCalendar();
    } catch (error) {
      if (String(calFilters.search || '').trim().toLowerCase() !== text.toLowerCase()) return;
      if (calState.direct) {
        calState.direct = null;
        updateCalendar();
      }
    }
  }, 450);
}
function calDirectHTML() {
  const item = calState.direct;
  // In the window, it is already in the grid on its own day (see calFilteredDays),
  // so the strip would be a second copy of one release.
  if (!item || calDirectOnScreen()) return '';
  if (!calMatches(item, calFilters)) return '';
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

// One window fetch in flight per window key, so the shell's first load joins
// the request boot started instead of asking for the same month twice.
const calInflight = new Map();
async function calLoadEntry(win, mode) {
  return {
    data: calIndex(await calFetchWindow(win, mode === 'fresh'), win),
    loadedAt: Date.now(),
    updatedAt: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  };
}
// Started from bootData() on the calendar route, before the watchlist, the goal
// and the calendar's widget scripts the shell would otherwise wait behind.
// Measured live: the 13 calendar requests began at 1123 ms only after those
// finished, while the server's slowest part took 2.3-4.3 s on a cold edge. The
// answer lands in the same window cache the shell reads, so nothing is fetched
// twice and the painted data is unchanged.
function calWarmFor(win) {
  const key = calWindowKey(win);
  const running = calInflight.get(key);
  if (running) return running;
  const request = calLoadEntry(win, '').then(entry => {
    const cached = calState.cache.get(key);
    if (!cached || cached.loadedAt < entry.loadedAt) calState.cache.set(key, entry);
    calPruneCache(calISO(new Date()));
    return entry;
  });
  calInflight.set(key, request);
  // A caller that has not awaited it yet must not see an unhandled rejection;
  // loadCalendar() still receives the error through the same promise.
  request.catch(() => {}).finally(() => { if (calInflight.get(key) === request) calInflight.delete(key); });
  return request;
}
function calWarm() {
  return calWarmFor(calScopeWindow());
}
async function loadCalendar(mode) {
  const seq = ++calLoadSeq;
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
    const entry = hard ? await calLoadEntry(win, mode) : await calWarmFor(win);
    if (seq !== calLoadSeq) return;
    calState.cache.set(key, entry);
    calPruneCache(calISO(new Date()));
    calAdopt(entry, key);
    // A remembered search runs the same way a typed one does: the month may
    // not hold what the search is for.
    if (calFilters.search) calDirectSearch(calFilters.search);
  } catch (error) {
    if (seq !== calLoadSeq) return;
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
  calState.month = 0;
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
const calPosterWatches = new WeakMap();
function calPosters(scope) {
  if (!scope) return;
  const imgs = Array.from(scope.querySelectorAll('img.cal-thumb[data-src]'));
  if (!imgs.length) return;
  // The src is set after the error handler is attached, so a poster that fails
  // (or that the CSP refuses) degrades to the same placeholder the rest of the
  // app shows instead of a broken-image icon.
  const show = img => {
    if (!img.dataset || !img.dataset.src) return;
    img.onerror = () => posterFallback(img);
    img.src = img.dataset.src;
    delete img.dataset.src;
  };
  // Only tiles in the viewport get a src now; the old 300px margin prefetched
  // a screenful below it (27 posters / 206 KB at 1280x900 vs 14). A browser
  // without IntersectionObserver keeps the old all-at-once path.
  if (!('IntersectionObserver' in window)) { imgs.forEach(show); return; }
  const previous = calPosterWatches.get(scope);
  if (previous) previous.disconnect();
  const watch = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      watch.unobserve(entry.target);
      show(entry.target);
    });
  }, { rootMargin: '0px 0px' });
  calPosterWatches.set(scope, watch);
  imgs.forEach(img => watch.observe(img));
}
// The calendar's posters are 26-34 CSS px wide (the day drawer keeps the same
// 34px box), so the payload URLs were 5-7x the pixels needed: TMDB w185 is
// 20 KB and TVmaze medium_portrait is 17 KB. Serving w92 and small_portrait
// cuts the poster bytes by about two thirds on the measured December window
// (1.18 MB of desktop images -> ~0.4 MB) without changing the box.
function calPosterUrl(url) {
  const raw = String(url || '');
  if (raw.indexOf('image.tmdb.org/t/p/w185/') !== -1) return raw.replace('/t/p/w185/', '/t/p/w92/');
  if (raw.indexOf('static.tvmaze.com/uploads/images/medium_portrait/') !== -1) return raw.replace('/medium_portrait/', '/small_portrait/');
  return raw;
}
function calThumbHTML(item) {
  if (item.poster) return '<img class="cal-thumb" alt="" loading="lazy" width="26" height="38" src="/poster-placeholder.svg" data-src="' + escapeHTML(calPosterUrl(item.poster)) + '">';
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
// watchlist, with no form in between. Tiles get a compact + (a 145px cell has
// no room for a label), drawer rows get "+ Add". Done state survives repaints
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
  return '<button ' + calAddAttrs(item, date, 'cal-add', '+') + '</button>';
}
function calRowAddHTML(item, date) {
  if (!calAdminAdd) return '';
  const key = dupNormTitle(item.title);
  if (key && calAdded.has(key)) {
    const where = calAddTitle(item, true);
    return '<button class="cal-row-add done" type="button" disabled title="' + escapeHTML(where) + '">✓ Added</button>';
  }
  return '<button ' + calAddAttrs(item, date, 'cal-row-add', '+ Add') + '</button>';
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
  const idle = button.classList.contains('cal-row-add') ? '+ Add' : '+';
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
  const forYou = item.forYou ? '<span class="cal-tag foryou" title="' + escapeHTML(calTasteTitle(item)) + '">For you</span>' : '';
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
  return '<span class="cal-updated" title="The calendar refreshes itself every ' + Math.round(CAL_AUTO_MS / 60000) +
    ' minutes while this tab is open">updated ' + escapeHTML(calState.updated) + '</span>';
}
// Two lines: the filter in force, then the counts. The phone clamps the summary
// to two lines (item 54), and one long filter used to push the counts below the
// clamp - they were only in the title, which a phone cannot show. The counts
// get their own line and are never shortened; the filter sentence truncates,
// and the clock stays with it because a time is a number too. The separator is
// its own element so the desktop line reads as one sentence and takes no row on
// a phone.
function calSummaryHTML(context, counts, updated) {
  return '<span class="cal-sum-line cal-sum-filter">' +
      '<span class="cal-sum-context">' + context + '</span>' +
      (updated ? '<span class="cal-sum-upd-sep"> · </span>' + updated : '') +
    '</span>' +
    '<span class="cal-sum-sep"> · </span>' +
    '<span class="cal-sum-line cal-sum-counts">' + counts + '</span>';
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
      ' aria-controls="cal-main" id="cal-scope-' + scope + '"' +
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
      ' aria-label="' + escapeHTML(month.short + ' ' + month.year) + '" aria-controls="cal-main" id="cal-month-' + index + '" data-act="calendarAction" data-cal="month" data-index="' + index + '">' +
      escapeHTML(month.short) + '</button>';
  }).join('');
  const month = months[Math.min(calState.month, months.length - 1)] || months[0];
  const monthDays = Object.keys(days).filter(date => date >= month.first && date <= month.last);
  const counts = calDayCounts(monthDays.flatMap(date => days[date]));
  const summary = !shell && calState.status === 'ready'
    ? calSummaryHTML(
        [calFilterFlagHTML(), 'in ' + escapeHTML(month.label), calCoverageHTML()].filter(Boolean).join(' · '),
        calCountParts(counts, true).join(' · '),
        calUpdatedHTML())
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
    ? calSummaryHTML(
        [calFilterFlagHTML(), 'dated so far in ' + win.year, calCoverageHTML(), calFeedWindowHTML()].filter(Boolean).join(' · '),
        calCountParts(counts, true).join(' · '),
        calUpdatedHTML())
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
      '<div class="cal-year-head"><h2>' + escapeHTML(MONTHS[month]) + '</h2>' +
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

  const waiting = calState.status === 'loading' && !calState.data;
  main.classList.toggle('cal-waiting', waiting);
  if (waiting) {
    main.innerHTML = loadingLineHTML(calLoadLabel());
    return;
  }
  if (calState.status === 'error' && !calState.data) {
    main.innerHTML = '<div class="note-card note-card-wide"><div class="note-icon" aria-hidden="true">' + ic('alert') + '</div>' +
      '<div class="note-body"><strong>Couldn\'t load the release calendar.</strong>' + escapeHTML(calState.error) + '</div></div>' +
      '<div class="cal-retry"><button class="try-btn" type="button" data-act="calendarAction" data-cal="retry">Try again</button></div>';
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

  // The tab strip is rebuilt on every filter change, so keep the keyboard focus
  // on the scope or month tab the reader was using before the rebuild.
  const focusedEl = document.activeElement;
  const focusedCal = focusedEl && typeof focusedEl.closest === 'function' ? focusedEl.closest('[data-cal]') : null;
  const focusKey = focusedCal && (focusedCal.dataset.cal === 'scope' || focusedCal.dataset.cal === 'month')
    ? { cal: focusedCal.dataset.cal, scope: focusedCal.dataset.scope || '', index: focusedCal.dataset.index || '' }
    : null;
  const bar = document.getElementById('cal-months');
  if (bar) bar.innerHTML = calScopeBarHTML() + (calState.scope === 'year' ? calMonthBarHTML(days) : calYearSummaryHTML(days));
  if (bar && focusKey) {
    const selector = focusKey.cal === 'month'
      ? '.cal-month-tab[data-index="' + focusKey.index + '"]'
      : '.cal-scope-tab[data-scope="' + focusKey.scope + '"]';
    const target = bar.querySelector(selector);
    if (target) target.focus({ preventScroll: true });
  }
  // The phone's two lines are the filter and the counts; the title keeps the
  // full line reachable.
  const summary = document.getElementById('cal-summary');
  if (summary) summary.title = summary.textContent.trim();
  const live = document.getElementById('cal-live');
  if (live) live.textContent = summary ? summary.textContent.replace(/\s+/g, ' ').trim() : '';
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

  // Aggregated source warnings are the one upstream signal worth showing: when
  // a source is rate limited or a request failed, the month may be partial.
  // Raw per-item upstream errors stay hidden: the function falls back and
  // Refresh asks again. `calState.notice` is the result of a reader action.
  const warningList = Array.isArray(data.warnings) ? data.warnings : [];
  const warnings = warningList.length
    ? '<div class="cal-warnings" role="status"><strong>Some release data may be partial.</strong><ul>' +
      warningList.map(text => '<li>' + escapeHTML(text) + '</li>').join('') + '</ul></div>'
    : '';
  const notice = calState.notice ? '<div class="cal-notice">' + escapeHTML(calState.notice) + '</div>' : '';
  if (calState.scope === 'next') {
    main.innerHTML = warnings + notice + calDirectHTML() + calYearHTML(days);
  } else {
    const monthDays = Object.keys(days).filter(date => date >= month.first && date <= month.last);
    const none = monthDays.length ? '' : '<div class="cal-none">Nothing matches these filters in ' + escapeHTML(month.label) + ' - try “Everything” or a different platform.</div>';
    main.innerHTML = warnings + notice + calDirectHTML() + none + calGridHTML(month, days, today) + calAgendaHTML(month, days);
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
  const forYou = item.forYou ? '<span class="cal-tag foryou" title="' + escapeHTML(calTasteTitle(item)) + '">For you</span>' : '';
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

// The calendar's own markup - filters, month strip and grid - without the page
// around it, so the Admin page can embed the same calendar rather than a copy.
function calShellHTML() {
  const regionOptions = '<option value="' + CAL_REGION_ALL + '">All regions</option>' +
    CAL_REGIONS.map(region => '<option value="' + region[0] + '">' + escapeHTML(region[1]) + '</option>').join('');
  return '<div class="data-filters cal-filters">' +
      '<div class="df-select"><select id="cal-scope" aria-label="Show" data-glide data-glide-menu-width="200" data-filter="scope" data-rebuild="calendar">' +
        '<option value="new">New &amp; notable</option>' +
        '<option value="episodes" title="Every episode releasing. Left out: films, news and talk shows, and anything that airs every day">Episode releases</option>' +
        '<option value="all">Everything</option></select></div>' +
      '<div class="df-select"><select id="cal-type" aria-label="Type" data-glide data-glide-menu-width="180" data-filter="type" data-rebuild="calendar">' +
        '<option value="all">Films &amp; TV</option><option value="movie">Films only</option><option value="episode">TV only</option></select></div>' +
      '<div class="df-select"><select id="cal-plat" aria-label="Platform" data-glide data-glide-menu-width="220" data-filter="platform" data-rebuild="calendar">' +
        '<option value="all">All platforms</option></select></div>' +
      '<div class="df-select"><select id="cal-region" aria-label="Film release region" data-glide data-glide-menu-width="220">' + regionOptions + '</select></div>' +
      '<div class="df-search">' +
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="6.5" cy="6.5" r="5" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5L14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>' +
        '<input id="cal-search" type="text" aria-label="Search titles" placeholder="Search titles…" data-filter="search" data-rebuild="calendar">' +
      '</div>' +
      '<button class="tool-btn cal-fy' + (calFilters.forYou ? ' active' : '') + '" id="cal-fy" type="button" data-act="calendarAction" data-cal="foryou" aria-pressed="' + String(Boolean(calFilters.forYou)) + '" title="Rank this month by the genres you watch most">For you</button>' +
      '<button class="tool-btn" type="button" data-act="calendarAction" data-cal="refresh" title="Fetch the calendar again, bypassing the cache">Refresh</button>' +
    '</div>' +
    // Paint the scopes and month strip with the shell, before the data arrives.
    // They are the same markup updateCalendar() writes, so the bar occupies its
    // final height from the first frame; inserting it after the fetch moved the
    // whole calendar down and cost 0.39 CLS on a phone.
    '<div id="cal-months">' + calScopeBarHTML() +
      (calState.scope === 'year' ? calMonthBarHTML({}, true) : calYearSummaryHTML({}, true)) + '</div>' +
    '<div class="cal-main" id="cal-main" role="tabpanel" aria-label="Release calendar"></div>' +
    '<div class="sr-only" id="cal-live" role="status" aria-live="polite" aria-atomic="true"></div>' +
    '<div class="footer cal-credits">Release data: <a href="https://www.tvmaze.com" target="_blank" rel="noopener">TVmaze</a> (CC BY-SA), <a href="https://www.themoviedb.org" target="_blank" rel="noopener">TMDB</a> and the <a href="https://www.watchmode.com" target="_blank" rel="noopener">Watchmode</a> service feed.</div>';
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
      '<div class="ph-left"><h1>Release calendar</h1><p>Film and episode release dates.</p></div>' +
      '<div class="ph-right">' +
        '<div class="dh-pill">' + ic('film') + ' <strong id="cal-mcount">-</strong> films</div>' +
        '<div class="dh-pill">' + ic('tv') + ' <strong id="cal-ecount">-</strong> episodes</div>' +
      '</div>' +
    '</div>' +
    calShellHTML();

  calInitShell(false);
}

// ── WHAT THE SHELL CALLS ─────────────────────────────────────────────────
// The app and the other views reach this one through the global object: a module's
// declarations are private to it, and navigateTo calls a view by name.
Object.assign(window, {
  renderCalendar, updateCalendar, calDropDrawer, calStopAuto, calDirectSearch, calShellHTML, calInitShell, calendarAction, calWarm
});
