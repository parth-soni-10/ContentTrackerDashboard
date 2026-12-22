// The two public endpoints that spend a third party's quota: tmdb-search and
// imdb-id. Both are world-callable with no session, and neither was limited -
// while a single INSERT on the same origin was. The ceiling is per tier because
// the page legitimately asks for one lookup per title it shows.
//
// The limiter is in-memory and per instance, so each test claims its own client
// IP: the window is keyed by IP, and sharing one across tests would make their
// order matter.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const search = require("../netlify/functions/tmdb-search.js");
const imdb = require("../netlify/functions/imdb-id.js");
const { MAX_FULL_LOOKUPS, MAX_LIGHT_LOOKUPS } = require("../netlify/functions/lib/throttle.js");
const { cleanLookupTitle, singularLookupTitle, pickMatch, normTitle } = require("../netlify/functions/lib/tmdb.js");

const answer = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  async json() {
    return body;
  },
});

/** One TMDB (and OMDb-free) upstream, answering by URL. */
function upstream() {
  const calls = [];
  const impl = async url => {
    const text = String(url);
    calls.push(text);
    if (text.includes("/search/multi")) {
      return answer({
        results: [
          { id: 438631, media_type: "movie", title: "Dune", vote_average: 7.8, poster_path: "/dune.jpg" },
        ],
      });
    }
    if (text.includes("/external_ids")) return answer({ imdb_id: "tt1160419" });
    if (text.includes("/watch/providers")) return answer({ results: { US: { flatrate: [{ provider_id: 8, provider_name: "Netflix" }] } } });
    if (/\/movie\/\d+\?/.test(text)) {
      return answer({ id: 438631, title: "Dune", runtime: 155, genres: [{ name: "Science Fiction" }] });
    }
    return answer({});
  };
  return { impl, calls };
}

const request = (query, ip) => ({
  httpMethod: "GET",
  headers: { "x-nf-client-connection-ip": ip },
  queryStringParameters: query,
});

async function withUpstream(run) {
  const { impl, calls } = upstream();
  const original = globalThis.fetch;
  const saved = process.env.TMDB_API_KEY;
  globalThis.fetch = impl;
  process.env.TMDB_API_KEY = "tmdb-test";
  delete process.env.OMDB_API_KEY;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = original;
    if (saved === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = saved;
  }
}

test("the full lookup path is bounded per client", async () => {
  await withUpstream(async calls => {
    const ip = "203.0.113.10";
    for (let i = 0; i < MAX_FULL_LOOKUPS; i++) {
      const response = await search.handler(request({ title: "Dune", type: "movie" }, ip));
      assert.equal(response.statusCode, 200, "the page's own autofill still works");
    }
    const spent = calls.length;
    const refused = await search.handler(request({ title: "Dune", type: "movie" }, ip));
    assert.equal(refused.statusCode, 429, "the ceiling is the ceiling");
    assert.ok(Number(refused.headers["Retry-After"]) > 0);
    assert.equal(calls.length, spent, "and a refused call costs no upstream request");

    // A different client is unaffected: this bounds a caller, not the service.
    const other = await search.handler(request({ title: "Dune", type: "movie" }, "203.0.113.11"));
    assert.equal(other.statusCode, 200);
  });
});

test("a light lookup is cached at the edge and has its own ceiling", async () => {
  await withUpstream(async () => {
    const ip = "203.0.113.20";
    for (let i = 0; i < MAX_FULL_LOOKUPS + 1; i++) {
      await search.handler(request({ title: "Dune", type: "movie" }, ip));
    }
    // The exclusive tier must not close the poster/rating path: one full pass of
    // budgets is not what "Load all ratings" spends.
    const light = await search.handler(request({ light: "1", title: "Dune", type: "movie" }, ip));
    assert.equal(light.statusCode, 200);
    assert.equal(light.headers["Cache-Control"], "public, max-age=86400", "a poster and an id do not change");

    // ...but the light path has a ceiling of its own.
    const rest = "203.0.113.21";
    for (let i = 0; i < MAX_LIGHT_LOOKUPS; i++) {
      const response = await search.handler(request({ light: "1", title: "Dune", type: "movie" }, rest));
      assert.equal(response.statusCode, 200);
    }
    const refused = await search.handler(request({ light: "1", title: "Dune", type: "movie" }, rest));
    assert.equal(refused.statusCode, 429);
  });
});

test("the IMDb id lookup is bounded too", async () => {
  await withUpstream(async calls => {
    const ip = "203.0.113.30";
    for (let i = 0; i < MAX_LIGHT_LOOKUPS; i++) {
      const response = await imdb.handler(request({ id: "438631" }, ip));
      assert.equal(response.statusCode, 200);
    }
    const spent = calls.length;
    const refused = await imdb.handler(request({ id: "438631" }, ip));
    assert.equal(refused.statusCode, 429, "a script varying the id cannot spend TMDB without limit");
    assert.equal(refused.headers["Cache-Control"], "no-store", "a refusal is never cached");
    assert.equal(calls.length, spent);
  });
});

test("a light lookup for a watchlist row still answers without a store bound", async () => {
  // The row-aware path reads the entry so it can save the rating with the row.
  // With no D1 binding (a local test, or a store that is briefly unavailable),
  // that read fails soft and the poster/rating answer is still returned.
  await withUpstream(async () => {
    const response = await search.handler(request({
      light: "1",
      title: "Dune",
      type: "movie",
      row: "7",
    }, "203.0.113.25"));
    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).rating, 7.8);
  });
});

test("the IMDb id lookup aborts a hung upstream after five seconds", async t => {
  const saved = process.env.TMDB_API_KEY;
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  process.env.TMDB_API_KEY = "tmdb-test";
  let signal;
  globalThis.fetch = async (url, options = {}) => {
    signal = options.signal;
    return new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")));
    });
  };
  console.error = () => {};
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const pending = imdb.handler(request({ id: "438631" }, "203.0.113.50"));
    assert.ok(signal, "the upstream fetch gets an AbortSignal");
    assert.equal(signal.aborted, false);
    t.mock.timers.tick(5000);
    const response = await pending;
    assert.equal(signal.aborted, true);
    assert.equal(response.statusCode, 502);
    assert.equal(response.headers["Cache-Control"], "no-store");
    assert.deepEqual(JSON.parse(response.body), { error: "Could not look this title up", imdb: null });
  } finally {
    t.mock.timers.reset();
    globalThis.fetch = originalFetch;
    console.error = originalError;
    if (saved === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = saved;
  }
});

test("a call that names no title is refused before it costs anything", async () => {
  await withUpstream(async calls => {
    const ip = "203.0.113.40";
    for (let i = 0; i < MAX_FULL_LOOKUPS + 5; i++) {
      const response = await search.handler(request({}, ip));
      assert.equal(response.statusCode, 400);
    }
    assert.equal(calls.length, 0, "a malformed request does not spend the allowance");
    const still = await search.handler(request({ title: "Dune", type: "movie" }, ip));
    assert.equal(still.statusCode, 200, "and does not use it up either");
  });
});

test("a show with no season number matches one real TMDB season by episodes and runtime", async () => {
  const savedKey = process.env.TMDB_API_KEY;
  const savedOmdb = process.env.OMDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TMDB_API_KEY = "tmdb-test";
  delete process.env.OMDB_API_KEY;
  const episodes = (count, runtime) => Array.from({ length: count }, () => ({ runtime }));
  globalThis.fetch = async url => {
    const text = String(url);
    if (text.includes("/search/multi")) {
      return answer({ results: [{ id: 999, media_type: "tv", name: "The Bear", vote_average: 8.1, popularity: 100 }] });
    }
    if (text.includes("/watch/providers")) return answer({ results: {} });
    if (/\/tv\/999\/season\/1\?/.test(text)) return answer({ episodes: episodes(8, 30) });
    if (/\/tv\/999\/season\/2\?/.test(text)) return answer({ episodes: episodes(8, 50) });
    if (/\/tv\/999\?/.test(text)) {
      return answer({
        id: 999,
        name: "The Bear",
        genres: [{ name: "Comedy" }],
        networks: [{ name: "Hulu" }],
        episode_run_time: [30],
        number_of_episodes: 16,
        seasons: [
          { season_number: 0, episode_count: 3, air_date: "2022-01-01" },
          { season_number: 1, episode_count: 8, air_date: "2022-06-23" },
          { season_number: 2, episode_count: 8, air_date: "2023-06-22" },
        ],
      });
    }
    return answer({});
  };
  try {
    const response = await search.handler(request({
      title: "The Bear", type: "tv", matchEpisodes: "8", matchScreentime: "400",
    }, "203.0.113.60"));
    assert.equal(response.statusCode, 200);
    const body = JSON.parse(response.body);
    assert.equal(body.resolvedSeason, 2, "the season whose runtime matches the row is chosen");
    assert.equal(body.season, "2");
    assert.equal(body.seasonOk, true);
    assert.equal(body.episodes, 8);
    assert.equal(body.screentime, 400);
    assert.deepEqual(body.seasons, [
      { number: 1, episodes: 8, airDate: "2022-06-23" },
      { number: 2, episodes: 8, airDate: "2023-06-22" },
    ], "specials are left out of the real season list");

    const none = await search.handler(request({
      title: "The Bear", type: "tv", matchEpisodes: "10",
    }, "203.0.113.61"));
    assert.equal(none.statusCode, 200);
    const noneBody = JSON.parse(none.body);
    assert.equal(noneBody.resolvedSeason, null, "no season matches that episode count");
    assert.equal(noneBody.seasonOk, false);
    assert.equal(noneBody.episodes, 0);
    assert.equal(noneBody.screentime, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (savedKey === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = savedKey;
    if (savedOmdb === undefined) delete process.env.OMDB_API_KEY;
    else process.env.OMDB_API_KEY = savedOmdb;
  }
});

test("a stored title is cleaned for the lookup and keeps the year it names", () => {
  assert.deepEqual(cleanLookupTitle("Anyone But You Season 1"), { title: "Anyone But You", year: "" });
  assert.deepEqual(cleanLookupTitle("Suicide Squad (2021)"), { title: "Suicide Squad", year: "2021" });
  assert.deepEqual(cleanLookupTitle("Big Bang Theory (BBT)"), { title: "Big Bang Theory", year: "" });
  assert.deepEqual(cleanLookupTitle("Homeland All Seasons"), { title: "Homeland", year: "" });
  assert.deepEqual(cleanLookupTitle("Squid Games 2", "2"), { title: "Squid Games", year: "" }, "the row's own season number is a marker, not part of the name");
  assert.deepEqual(cleanLookupTitle("Dune"), { title: "Dune", year: "" }, "a clean title is left alone");
  assert.equal(singularLookupTitle("Squid Games"), "Squid Game");
  assert.equal(singularLookupTitle("Dune"), "", "a title that already matches asks nothing more");
  assert.equal(normTitle("HIS & HERS"), normTitle("His and Hers"), "an ampersand and 'and' are one title");
});

test("the year picks that year's film, and an exact name of the other kind is not swapped", () => {
  const candidates = [
    { id: 1, media_type: "movie", title: "Suicide Squad", release_date: "2016-08-03", popularity: 8.8 },
    { id: 2, media_type: "movie", title: "The Suicide Squad", release_date: "2021-07-28", popularity: 13.7 },
  ];
  assert.equal(pickMatch(candidates, "Suicide Squad", "movie").id, 1, "without a year the exact 2016 title wins");
  assert.equal(pickMatch(candidates, "Suicide Squad", "movie", "2021").id, 2, "the stored (2021) names The Suicide Squad");
  const mixed = [
    { id: 3, media_type: "tv", name: "Black Doves", popularity: 23 },
    { id: 4, media_type: "movie", title: "White Doves in the Black Town", popularity: 1 },
  ];
  assert.equal(pickMatch(mixed, "Black Doves", "movie").id, 3, "a different film is not picked over the exact title of the other kind");
});

test("a light lookup retries a plural only when the first search answers nothing", async () => {
  const originalFetch = globalThis.fetch;
  const savedKey = process.env.TMDB_API_KEY;
  const savedOmdb = process.env.OMDB_API_KEY;
  const queries = [];
  globalThis.fetch = async url => {
    const text = String(url);
    if (text.includes("/search/multi")) {
      const query = new URL(text).searchParams.get("query");
      queries.push(query);
      const results = query === "Squid Game"
        ? [{ id: 4, media_type: "tv", name: "Squid Game", vote_average: 7.9, popularity: 63 }]
        : query === "Dune"
          ? [{ id: 1, media_type: "movie", title: "Dune", vote_average: 7.8, popularity: 60 }]
          : [];
      return answer({ results });
    }
    return answer({});
  };
  process.env.TMDB_API_KEY = "tmdb-test";
  delete process.env.OMDB_API_KEY;
  try {
    const plural = await search.handler(request({ light: "1", title: "Squid Games", type: "tv" }, "203.0.113.70"));
    assert.equal(plural.statusCode, 200);
    assert.equal(JSON.parse(plural.body).rating, 7.9);
    assert.deepEqual(queries, ["Squid Games", "Squid Game"]);
    queries.length = 0;
    const matched = await search.handler(request({ light: "1", title: "Dune", type: "movie" }, "203.0.113.71"));
    assert.equal(JSON.parse(matched.body).rating, 7.8);
    assert.deepEqual(queries, ["Dune"], "a title that matched is never searched twice");
  } finally {
    globalThis.fetch = originalFetch;
    if (savedKey === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = savedKey;
    if (savedOmdb === undefined) delete process.env.OMDB_API_KEY;
    else process.env.OMDB_API_KEY = savedOmdb;
  }
});

test("the watch date settles a season tie when only one season had aired", async () => {
  const savedKey = process.env.TMDB_API_KEY;
  const savedOmdb = process.env.OMDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TMDB_API_KEY = "tmdb-test";
  delete process.env.OMDB_API_KEY;
  const episodes = (count, runtime) => Array.from({ length: count }, () => ({ runtime }));
  globalThis.fetch = async url => {
    const text = String(url);
    if (text.includes("/search/multi")) {
      return answer({ results: [{ id: 186, media_type: "tv", name: "Criminal Record", vote_average: 7.1, popularity: 20 }] });
    }
    if (text.includes("/watch/providers")) return answer({ results: {} });
    if (/\/tv\/186\/season\/1\?/.test(text)) return answer({ episodes: episodes(8, 48) });
    if (/\/tv\/186\/season\/2\?/.test(text)) return answer({ episodes: episodes(8, 50) });
    if (/\/tv\/186\?/.test(text)) {
      return answer({
        id: 186,
        name: "Criminal Record",
        genres: [{ name: "Crime" }],
        networks: [{ name: "Apple TV" }],
        episode_run_time: [48],
        seasons: [
          { season_number: 1, episode_count: 8, air_date: "2024-01-10" },
          { season_number: 2, episode_count: 8, air_date: "2026-04-22" },
        ],
      });
    }
    return answer({});
  };
  try {
    const watched = await search.handler(request({
      title: "Criminal Record", type: "tv", matchEpisodes: "8", matchScreentime: "392", watched: "2025-04-04",
    }, "203.0.113.80"));
    assert.equal(watched.statusCode, 200);
    const body = JSON.parse(watched.body);
    assert.equal(body.resolvedSeason, 1, "season 2 had not aired on the watch date");
    assert.equal(body.season, "1");
    assert.equal(body.seasonOk, true);
    assert.equal(body.episodes, 8);
    assert.equal(body.screentime, 384);

    const noDate = await search.handler(request({
      title: "Criminal Record", type: "tv", matchEpisodes: "8", matchScreentime: "392",
    }, "203.0.113.81"));
    const noDateBody = JSON.parse(noDate.body);
    assert.equal(noDateBody.resolvedSeason, null, "with no watch date and no runtime match the tie stays open");
    assert.equal(noDateBody.seasonOk, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (savedKey === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = savedKey;
    if (savedOmdb === undefined) delete process.env.OMDB_API_KEY;
    else process.env.OMDB_API_KEY = savedOmdb;
  }
});
