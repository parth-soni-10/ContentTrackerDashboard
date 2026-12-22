const { pickMatch, cleanLookupTitle, singularLookupTitle } = require('./lib/tmdb');
const { clientIp, lookupState, recordLookup } = require('./lib/throttle');
const db = require('./lib/db');

const json = (statusCode, body, headers = {}) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  body: JSON.stringify(body)
});

const clean = (value, max) => String(value || '').trim().slice(0, max);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// TMDB answers 429 when the shared key is over its rate limit, and a 5xx when
// one of its edges is briefly unhappy. Both are temporary, and this endpoint's
// answer is only a poster: one short retry costs less than a page of missing
// artwork. The timeout stops a hung connection from holding the whole lookup.
const UPSTREAM_TIMEOUT_MS = 5000;
const UPSTREAM_ATTEMPTS = 2;

async function fetchUpstream(url, { attempts = UPSTREAM_ATTEMPTS } = {}) {
  let last = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (response.ok) return response;
      last = response;
      if ((response.status !== 429 && response.status < 500) || attempt === attempts - 1) {
        return response;
      }
      const after = Number(response.headers.get('retry-after'));
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(2000, after * 1000) : 300 * (attempt + 1));
    } catch (error) {
      clearTimeout(timer);
      last = error;
      if (attempt === attempts - 1) return null;
      await sleep(300 * (attempt + 1));
    }
  }
  return last instanceof Response ? last : null;
}

// A temporary upstream failure is a 503, never a 502: the page can tell "the
// service is busy, ask again" from a request that was wrong, and the response
// is not cached.
const upstreamDown = () => json(503, {
  error: 'The media service is busy. Try again in a moment.'
}, { 'Retry-After': '20', 'Cache-Control': 'no-store' });

// Which of TMDB's results is the title the caller meant? The rule lives in
// lib/tmdb.js because the calendar's own searches ask it too: an exact name
// outranks a popular near-miss ("You" must not match "Because I Want You"),
// and a known kind outranks a popular wrong one. Only when neither says
// anything does popularity decide.

async function omdbLookup(title, type) {
  if (!process.env.OMDB_API_KEY) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = new URL('https://www.omdbapi.com/');
    url.searchParams.set('apikey', process.env.OMDB_API_KEY);
    url.searchParams.set('t', title);
    url.searchParams.set('type', type === 'Movie' ? 'movie' : 'series');
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    const data = await response.json();
    return data.Response === 'True' ? data : null;
  } catch (error) {
    // OMDb supplies the rating, never the poster. A failure here must leave the
    // lookup able to answer with TMDB's own score and artwork.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// One TMDB multi search: the movie and TV candidates for a query. A null list
// means the upstream did not answer.
async function searchTmdb(query) {
  const searchUrl = new URL('https://api.themoviedb.org/3/search/multi');
  searchUrl.search = new URLSearchParams({ api_key: process.env.TMDB_API_KEY, query, include_adult: 'false', page: '1' });
  const response = await fetchUpstream(searchUrl);
  if (!response || !response.ok) return { response, candidates: null };
  const search = await response.json().catch(() => ({}));
  return {
    response,
    candidates: (search.results || []).filter(item => item.media_type === 'movie' || item.media_type === 'tv')
  };
}

// The stored title first; when TMDB answers nothing and the title only differs
// by a trailing plural ("Squid Games" / "Squid Game"), that spelling gets one
// more ask. The second call only happens on an empty first answer.
async function searchCandidates(title) {
  const first = await searchTmdb(title);
  if (!first.candidates || first.candidates.length) return first;
  const singular = singularLookupTitle(title);
  if (!singular) return first;
  const second = await searchTmdb(singular);
  if (!second.candidates) return second;
  return second.candidates.length ? second : first;
}

exports.handler = async event => {
  if (event.httpMethod !== 'GET') return json(405, { error: 'Method not allowed' });
  if (!process.env.TMDB_API_KEY) return json(500, { error: 'TMDB is not configured' });

  const params = event.queryStringParameters || {};
  const title = clean(params.title, 160);
  const season = clean(params.season, 10);
  const type = clean(params.type, 20);
  const action = clean(params.action, 20);
  const wantId = clean(params.id, 20);
  const wantMedia = clean(params.media, 20);
  const clampedRow = clean(params.row, 20);
  const rowId = /^\d+$/.test(clampedRow) ? Number(clampedRow) : 0;
  if (!title) return json(400, { error: 'Title is required' });

  // A pick by id names the exact title, so it stands on its own validity rather
  // than the search it came from; anything malformed is a bad request here too.
  const pickById = action === 'details' && /^\d+$/.test(wantId) && /^(movie|tv)$/.test(wantMedia);
  if (action === 'details' && !pickById) return json(400, { error: 'A valid TMDB id and media type are required' });

  // This endpoint is world-callable and spends other people's quota - a TMDB
  // search plus external_ids here, and up to details, providers and an OMDb call
  // on the full path - while the one thing it does that anyone can reach is a
  // single INSERT, and that one is limited. So is this: the light tier allows a
  // whole ratings pass, the full tier (five upstream calls a request) is tighter.
  // Checked after validation, so a malformed call costs nothing.
  const light = params.light === '1';
  const tier = light ? 'light' : 'full';
  const ip = clientIp(event);
  const limit = lookupState(ip, tier);
  if (limit.limited) {
    return json(429, {
      error: `Too many lookups from this connection. Try again in ${limit.retryAfter} seconds.`
    }, { 'Retry-After': String(limit.retryAfter) });
  }
  recordLookup(ip, tier);

  // Lightweight poster + rating lookup - one TMDB search, no details/providers.
  if (light) {
    try {
      // When the page names a watchlist row, that row is the authority on what
      // is being looked up. The title in the query only says what the page last
      // painted; a stale or re-cased one must not put a different title's rating
      // on the row. The row also lets the fetched rating be written down with it.
      let row = null;
      if (rowId) {
        try { row = await db.entryForRating(rowId); } catch (error) { /* no store: still answer the poster */ }
      }
      const lookupTitle = row ? row.name : title;
      const lookupType = row ? row.type : type;
      // The row stores what was typed - "Anyone But You Season 1", "Suicide
      // Squad (2021)", "Big Bang Theory (BBT)" - and TMDB's word search answers
      // nothing for those. The query is the clean name; the row keeps its own.
      const lookup = cleanLookupTitle(lookupTitle, row ? row.season : '');
      const found = await searchCandidates(lookup.title);
      if (!found.response || !found.response.ok) {
        console.error('TMDB search failed:', lookup.title, found.response ? found.response.status : 'network');
        return upstreamDown();
      }
      const match = pickMatch(found.candidates, lookup.title, lookupType, lookup.year);
      // OMDb carries the IMDb stars; TMDB's own score is the fallback. Both are
      // 0-10, so clamp to that scale and the star display stays consistent.
      // The IMDb id comes from the SAME TMDB match that produced the poster
      // (external_ids), so the Data-table link lands on the exact title page
      // for what's shown; OMDB's imdbID is the backup when TMDB has none.
      let rating = null;
      let imdbId = null;
      if (match) {
        const extUrl = new URL('https://api.themoviedb.org/3/' + (match.media_type === 'movie' ? 'movie' : 'tv') + '/' + match.id + '/external_ids');
        extUrl.searchParams.set('api_key', process.env.TMDB_API_KEY);
        // The two answers are independent, so ask for both at once: a slow OMDb
        // no longer adds its full timeout after TMDB has already answered.
        const [extResult, omdb] = await Promise.all([
          fetchUpstream(extUrl, { attempts: 1 })
            .then(response => (response && response.ok ? response.json() : null))
            .catch(() => null),
          process.env.OMDB_API_KEY
            ? omdbLookup(match.name || match.title, match.media_type === 'movie' ? 'Movie' : 'Series')
            : Promise.resolve(null),
        ]);
        imdbId = extResult?.imdb_id || null;
        const imdb = Number(omdb?.imdbRating);
        if (Number.isFinite(imdb) && imdb > 0) rating = imdb;
        if (!imdbId && omdb?.imdbID) imdbId = omdb.imdbID;
        if (rating == null) {
          const tmdbScore = Number(match.vote_average);
          if (Number.isFinite(tmdbScore) && tmdbScore > 0) rating = tmdbScore;
        }
        if (rating != null) rating = Math.max(0, Math.min(10, rating));
      }
      // Store only a rating the lookup actually found. A miss leaves the row
      // unknown; it must not overwrite a rating stored earlier with nothing.
      // The write fails soft: a missing table or a D1 hiccup still returns the
      // poster and rating the page asked for.
      let saved = false;
      if (row && rating != null) {
        try { saved = (await db.setEntryRatingByName(row.name, row.type, rating)) > 0; } catch (error) {
          console.error('Saving a watchlist rating failed:', error.message);
        }
      }
      // A poster and an IMDb id never change, and a rating changes by a tenth at
      // most - so the answer is cacheable for a day, which is what makes the
      // ceiling above about *distinct titles* rather than about clicks. A
      // row-aware answer says whether the rating reached the store, so the page
      // never reports a fill the store did not take.
      return json(200, {
        poster: match && match.poster_path ? 'https://image.tmdb.org/t/p/w185' + match.poster_path : null,
        rating,
        imdbId,
        ...(row ? { saved } : {})
      }, { 'Cache-Control': 'public, max-age=86400' });
    } catch (error) {
      console.error('Light lookup failed:', title, error.message);
      return upstreamDown();
    }
  }

  // Searching lists the matches for the admin to choose between; a plain call
  // (and the details call below) resolves one title. The list is ranked with
  // the same rule the single pick uses - exact name first, then the requested
  // kind, then popularity - so the first row is the one the old behaviour
  // would have filled, and the rest are what it used to hide.
  if (action === 'search' && !pickById) {
    try {
      const searchUrl = new URL('https://api.themoviedb.org/3/search/multi');
      searchUrl.search = new URLSearchParams({ api_key: process.env.TMDB_API_KEY, query: title, include_adult: 'false', page: '1' });
      const searchResponse = await fetchUpstream(searchUrl);
      if (!searchResponse || !searchResponse.ok) {
        console.error('TMDB search failed:', title, searchResponse ? searchResponse.status : 'network');
        return upstreamDown();
      }
      const search = await searchResponse.json();
      const candidates = (search.results || []).filter(item => item.media_type === 'movie' || item.media_type === 'tv');
      const want = String(title).toLowerCase().replace(/[^a-z0-9]/g, '');
      const media = /movie/i.test(type || '') ? 'movie' : /tv|series|show/i.test(type || '') ? 'tv' : '';
      const norm = item => String(item.title || item.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const yearOf = item => {
        const raw = String(item.release_date || item.first_air_date || '').trim();
        const m = raw.match(/^\d{4}/);
        return m ? m[0] : '';
      };
      const ranked = candidates.slice().sort((a, b) => {
        const ea = norm(a) === want && want ? 0 : 1;
        const eb = norm(b) === want && want ? 0 : 1;
        if (ea !== eb) return ea - eb;
        const ma = media && a.media_type !== media ? 1 : 0;
        const mb = media && b.media_type !== media ? 1 : 0;
        if (ma !== mb) return ma - mb;
        return (b.popularity || 0) - (a.popularity || 0);
      });
      const results = ranked.slice(0, 8).map(item => ({
        id: item.id,
        media_type: item.media_type,
        title: item.title || item.name || '',
        type: item.media_type === 'movie' ? 'Movie' : 'Series/Show',
        year: yearOf(item),
        genre: Array.isArray(item.genre_ids) ? item.genre_ids.slice(0, 1).join(', ') : '',
        popularity: item.popularity || 0
      }));
      return json(200, { results }, { 'Cache-Control': 'public, max-age=300' });
    } catch (error) {
      console.error('Search action failed:', title, error.message);
      return json(503, { error: 'Unable to reach the autofill service. Please try again.' }, { 'Retry-After': '20' });
    }
  }

  try {
    let match = null;
    if (pickById) {
      // The chosen row, by id and kind. The title only travels along so a stale
      // id still reads sensibly; the details below come from this record.
      match = { id: Number(wantId), media_type: wantMedia, title, name: title };
    } else {
      const lookup = cleanLookupTitle(title, season);
      const found = await searchCandidates(lookup.title);
      if (!found.response || !found.response.ok) {
        console.error('TMDB search failed:', lookup.title, found.response ? found.response.status : 'network');
        return upstreamDown();
      }
      match = pickMatch(found.candidates, lookup.title, type, lookup.year);
    }
    if (!match) return json(404, { error: 'No matching title found' });

    const isMovie = match.media_type === 'movie';
    const detailsUrl = new URL(`https://api.themoviedb.org/3/${isMovie ? 'movie' : 'tv'}/${match.id}`);
    detailsUrl.searchParams.set('api_key', process.env.TMDB_API_KEY);
    const providersUrl = new URL(`https://api.themoviedb.org/3/${isMovie ? 'movie' : 'tv'}/${match.id}/watch/providers`);
    providersUrl.searchParams.set('api_key', process.env.TMDB_API_KEY);
    const hasSeasonParam = /^\d{1,2}$/.test(season);
    const wantedSeason = hasSeasonParam ? Number(season) : 1;
    const matchEpisodes = /^\d{1,4}$/.test(clean(params.matchEpisodes, 4)) ? Number(clean(params.matchEpisodes, 4)) : 0;
    const matchScreentime = /^\d{1,6}$/.test(clean(params.matchScreentime, 6)) ? Number(clean(params.matchScreentime, 6)) : 0;
    // The row's watch date, when the caller sends it: a season that had not
    // aired yet on that date cannot be the season that was watched.
    const watched = /^\d{4}-\d{2}-\d{2}$/.test(clean(params.watched, 10)) ? clean(params.watched, 10) : '';
    // A row with no season number still has to name one real TMDB season. The
    // caller passes the row's own episode count (and runtime, to split a tie),
    // and the answer below says whether TMDB matched exactly one season.
    const wantsSeasonMatch = !isMovie && !hasSeasonParam && matchEpisodes > 0;
    const seasonUrlFor = number => {
      const url = new URL(`https://api.themoviedb.org/3/tv/${match.id}/season/${number}`);
      url.searchParams.set('api_key', process.env.TMDB_API_KEY);
      return url;
    };

    // The details are required; the providers, the season and OMDb are
    // optional extras. Start all four together so a slow optional source no
    // longer adds its timeout after the details have answered - the sequential
    // path could reach 35 s and hit the function's wall clock.
    const readJson = response => (response && response.ok ? response.json().catch(() => null) : Promise.resolve(null));
    const seasonList = body => (body?.seasons || [])
      .filter(item => Number(item.season_number) >= 1)
      .map(item => ({ number: Number(item.season_number), episodes: Number(item.episode_count) || 0, airDate: item.air_date || '' }));
    const seasonRuntime = (body, detailsBody) => body?.episodes?.reduce(
      (total, episode) => total + (episode.runtime || detailsBody.episode_run_time?.[0] || 0), 0) || 0;
    const omdbPromise = omdbLookup(match.title || match.name, isMovie ? 'Movie' : 'Series');
    const detailsPromise = fetchUpstream(detailsUrl);
    const providersPromise = fetchUpstream(providersUrl, { attempts: 1 });
    let details;
    let providers;
    let seasonDetails = null;
    let omdb;
    let showSeasons;
    let resolvedSeason = null;

    if (wantsSeasonMatch) {
      // The season list only arrives with the show details, so this path reads
      // details first and then asks for the one season TMDB names.
      const [detailsResponse, providersResponse, omdbResult] = await Promise.all([
        detailsPromise,
        providersPromise,
        omdbPromise,
      ]);
      if (!detailsResponse || !detailsResponse.ok) {
        console.error('TMDB details failed:', title, detailsResponse ? detailsResponse.status : 'network');
        return upstreamDown();
      }
      const [detailsBody, providersBody] = await Promise.all([readJson(detailsResponse), readJson(providersResponse)]);
      if (!detailsBody) return upstreamDown();
      details = detailsBody;
      providers = providersBody;
      omdb = omdbResult;
      showSeasons = seasonList(details);
      const candidates = showSeasons.filter(item => item.episodes === matchEpisodes);
      // Two seasons can share an episode count (an aired one and one still to
      // come). Only seasons that had aired on the row's watch date can be the
      // season watched, so the watch date can settle the tie on its own.
      const airedByWatch = watched
        ? candidates.filter(item => !item.airDate || item.airDate <= watched)
        : candidates;
      const possible = airedByWatch.length ? airedByWatch : candidates;
      if (possible.length === 1) {
        resolvedSeason = possible[0].number;
      } else if (possible.length > 1 && matchScreentime > 0) {
        const checked = possible.slice(0, 8);
        const bodies = await Promise.all(checked.map(item =>
          fetchUpstream(seasonUrlFor(item.number), { attempts: 1 }).then(readJson).catch(() => null)));
        const fits = checked.filter((item, index) => bodies[index] && seasonRuntime(bodies[index], details) === matchScreentime);
        if (fits.length === 1) {
          resolvedSeason = fits[0].number;
          seasonDetails = bodies[checked.indexOf(fits[0])] || null;
        }
      }
      if (resolvedSeason && !seasonDetails) {
        seasonDetails = await readJson(await fetchUpstream(seasonUrlFor(resolvedSeason), { attempts: 1 }));
      }
    } else {
      const seasonUrl = !isMovie ? seasonUrlFor(wantedSeason) : null;
      const [detailsResponse, providersResponse, seasonResponse, omdbResult] = await Promise.all([
        detailsPromise,
        providersPromise,
        seasonUrl ? fetchUpstream(seasonUrl, { attempts: 1 }) : Promise.resolve(null),
        omdbPromise,
      ]);
      if (!detailsResponse || !detailsResponse.ok) {
        console.error('TMDB details failed:', title, detailsResponse ? detailsResponse.status : 'network');
        return upstreamDown();
      }
      const [detailsBody, providersBody, seasonBody] = await Promise.all([
        readJson(detailsResponse),
        readJson(providersResponse),
        readJson(seasonResponse),
      ]);
      if (!detailsBody) return upstreamDown();
      details = detailsBody;
      providers = providersBody;
      seasonDetails = seasonBody;
      omdb = omdbResult;
      showSeasons = seasonList(details);
    }
    const regions = Object.values(providers?.results || {});
    const providerGroups = ['flatrate', 'free', 'ads', 'rent', 'buy'];
    const availableProviders = regions.flatMap(region => providerGroups.flatMap(group => region[group] || []));
    const uniqueProviders = [...new Map(availableProviders.map(provider => [provider.provider_id, provider])).values()];
    const platform = uniqueProviders[0]?.provider_name || details.networks?.[0]?.name || 'Unknown platform';
    const genre = details.genres?.[0]?.name || 'Uncategorized';
    const omdbGenre = omdb?.Genre && omdb.Genre !== 'N/A' ? omdb.Genre : '';
    const omdbRuntime = parseInt(String(omdb?.Runtime || '').replace(/[^0-9]/g, ''), 10) || 0;
    const mergedGenre = genre !== 'Uncategorized' ? genre : omdbGenre || genre;

    // Series default to season 1 when the caller didn't name one, so the episode
    // count / runtime describe ONE season (what an entry means), not the whole
    // series across every season.
    let usedSeason = '';
    if (wantsSeasonMatch) usedSeason = resolvedSeason ? String(resolvedSeason) : '';
    else if (seasonDetails) usedSeason = String(wantedSeason);

    const runtime = isMovie
      ? details.runtime
      : seasonRuntime(seasonDetails, details);
    const mergedRuntime = runtime || omdbRuntime;
    const unresolvedMatch = wantsSeasonMatch && !resolvedSeason;
    const episodeCount = isMovie
      ? 0
      : seasonDetails?.episodes?.length || details.number_of_episodes || parseInt(omdb?.totalSeasons, 10) || 1;

    return json(200, {
      name: isMovie ? details.title : details.name,
      type: isMovie ? 'Movie' : 'Series/Show',
      genre: mergedGenre,
      platform,
      season: isMovie ? '' : (wantsSeasonMatch ? usedSeason : (usedSeason || season)),
      // Whether the numbers below describe the asked-for season: without the
      // season payload the episode count falls back to the whole series, which
      // must never be written into a season row.
      seasonOk: isMovie ? true : (wantsSeasonMatch ? Boolean(resolvedSeason && seasonDetails) : Boolean(seasonDetails)),
      episodes: unresolvedMatch ? 0 : episodeCount,
      screentime: unresolvedMatch ? 0 : (mergedRuntime || (isMovie ? details.runtime || 0 : (details.episode_run_time?.[0] || omdbRuntime || 0) * episodeCount)),
      // The real TMDB seasons (specials excluded) and the one the row's own
      // numbers matched, when they match exactly one.
      seasons: showSeasons,
      resolvedSeason,
      source: 'TMDB'
    });
  } catch (error) {
    console.error('Autofill lookup failed:', error);
    return json(503, { error: 'Unable to reach the autofill service. Please try again.' }, { 'Retry-After': '20' });
  }
};
