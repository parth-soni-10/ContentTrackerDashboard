// The one place the media APIs are asked "which of these results is the title
// the caller meant?".
//
// It lives in a lib file because two functions ask it - the poster/rating
// lookup (tmdb-search.js) and the calendar's own searches (calendar.js) - and
// two copies of a matcher is how they drift apart.
//
// The rule, in one place: an exact name outranks popularity, and a known kind
// outranks a popular wrong kind. Only when neither says anything does
// popularity decide. That is what stops "You" from matching "Because I Want
// You" (a popular near-miss) and a series from matching a same-named film.
const TMDB_BASE = 'https://api.themoviedb.org/3';

// A title reduced to its letters and digits: "You, Me, Us" and "You Me Us"
// are one title, and a punctuation difference never hides a match. "&" is read
// as "and" so TMDB's "HIS & HERS" and a stored "His and Hers" are one title.
const normTitle = value => String(value || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]/g, '');

const titleOf = item => String((item && (item.title || item.name)) || '');
const yearOf = item => {
  const match = String((item && (item.release_date || item.first_air_date)) || '').match(/^\d{4}/);
  return match ? match[0] : '';
};

// A stored title often carries what was typed beside the name: the season
// ("Anyone But You Season 1"), the release year ("Suicide Squad (2021)"), a
// nickname in brackets ("Big Bang Theory (BBT)") or "All Seasons". TMDB's search
// matches whole words, so that query answers nothing. The lookup asks for the
// clean name and keeps the year, when one was given, to tell two same-named
// titles apart.
function cleanLookupTitle(raw, season = '') {
  const original = String(raw || '').replace(/\s+/g, ' ').trim();
  let text = original;
  let year = '';
  const yearMatch = text.match(/\((19|20)\d{2}\)\s*$/);
  if (yearMatch) {
    year = yearMatch[0].replace(/[()]/g, '').trim();
    text = text.slice(0, yearMatch.index).trim();
  }
  text = text.replace(/\s*\([^)]*\)\s*$/g, '').trim();
  text = text.replace(/\s*\ball\s+seasons\s*$/i, '').trim();
  text = text.replace(/\s*[-:]?\s*\b(?:season|series)\s*\d+(?:\s*[-]\s*\d+)?\s*$/i, '').trim();
  if (Number(season) > 0) {
    const trailing = new RegExp('\\s+' + Number(season) + '\\s*$');
    const stripped = text.replace(trailing, '').trim();
    if (stripped && stripped !== text) text = stripped;
  }
  return { title: text || original, year };
}

// TMDB's search is a word match, so a stored plural ("Squid Games") answers
// nothing while the show TMDB holds ("Squid Game") is found at once. Used only
// after a search came back empty, never on a title that already matched.
function singularLookupTitle(title) {
  const text = String(title || '').trim();
  const parts = text.split(/\s+/);
  const last = parts[parts.length - 1] || '';
  if (last.length < 4 || !/s$/.test(last) || /(ss|us|is)$/i.test(last)) return '';
  parts[parts.length - 1] = last.slice(0, -1);
  const next = parts.join(' ').trim();
  return next && next !== text ? next : '';
}

// `type` is the caller's own kind: 'movie', 'tv', or '' when it is unknown.
// `year` is a release year taken from the stored title, when it had one.
function pickMatch(candidates, title, type, year = '') {
  const want = normTitle(title);
  const media = /movie/i.test(type || '') ? 'movie' : /tv|series|show/i.test(type || '') ? 'tv' : '';
  const ranked = list => list.slice().sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  const pool = media ? candidates.filter(item => item.media_type === media) : candidates;
  const exactIn = list => list.filter(item => want && normTitle(titleOf(item)) === want);
  // A year written in the stored title ("Suicide Squad (2021)") names which
  // title of that name was meant, even when TMDB spells it with a word in front
  // ("The Suicide Squad", 2021). It still has to share the query's letters.
  if (year) {
    const inYear = pool.filter(item => yearOf(item) === String(year));
    const named = inYear.filter(item => {
      const name = normTitle(titleOf(item));
      return want && (name.includes(want) || want.includes(name));
    });
    const exactYear = exactIn(named);
    if (exactYear.length) return ranked(exactYear)[0];
    if (named.length) return ranked(named)[0];
  }
  const exactPool = exactIn(pool);
  if (exactPool.length) return ranked(exactPool)[0];
  // An exact name of the other kind is still the title the caller named: the
  // caller reports "the other kind" instead of picking a different, loosely
  // named title of the requested kind.
  const exactAny = exactIn(candidates);
  if (exactAny.length) return ranked(exactAny)[0];
  if (pool.length) return ranked(pool)[0];
  return ranked(candidates)[0] || null;
}

module.exports = { TMDB_BASE, normTitle, cleanLookupTitle, singularLookupTitle, pickMatch };
