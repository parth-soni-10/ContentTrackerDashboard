// Calendar view behaviour that does not need a browser.
//
// views/calendar.js runs in the page with the shell's helpers on the global
// object. These tests load the real file in a VM with small stubs for those
// helpers, so the checks exercise the view's own state and functions.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../views/calendar.js", import.meta.url), "utf8");
const APP = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const ADMIN = readFileSync(new URL("../views/admin.js", import.meta.url), "utf8");

const PROBE = `
globalThis.__calTest = {
  get state() { return calState; },
  get filters() { return calFilters; },
  set filters(value) { calFilters = value; },
  get defaults() { return CAL_FILTER_DEFAULTS; },
  get loadSeq() { return typeof calLoadSeq === "undefined" ? 0 : calLoadSeq; },
  setFetchWindow(fn) { calFetchWindow = fn; },
  setUpdateCalendar(fn) { updateCalendar = fn; },
  setLoadCalendar(fn) { loadCalendar = fn; },
  loadCalendar: function (...args) { return loadCalendar(...args); },
  calTick: function () { return calTick(); },
  calMonthBarHTML: function (...args) { return calMonthBarHTML(...args); },
  calDirectSearch: function (...args) { return calDirectSearch(...args); },
  calDirectHTML: function () { return calDirectHTML(); },
  calDropDrawer: function () { return calDropDrawer(); },
  calStopAuto: function () { return calStopAuto(); },
  calStartAuto: function () { return calStartAuto(); },
  windowKey: function (win) { return calWindowKey(win); },
  fetchWindow: function (...args) { return calFetchWindow(...args); },
  warm: function () { return calWarm(); },
  thumbHTML: function (item) { return calThumbHTML(item); },
  posterUrl: function (url) { return calPosterUrl(url); }
};
`;

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function loadCalendarView({ now = new Date(2026, 11, 15, 12), fetchImpl, setTimeoutImpl } = {}) {
  let fakeNow = now;
  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(fakeNow.getTime());
      else super(...args);
    }
    static now() {
      return fakeNow.getTime();
    }
  }
  const timeouts = [];
  const classes = new Set();
  const elements = new Map();
  const intervals = new Map();
  let nextInterval = 1;
  const document = {
    hidden: false,
    addEventListener() {},
    getElementById(id) { return elements.get(id) || null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    documentElement: {
      dataset: {},
      classList: {
        add(name) { classes.add(name); },
        remove(name) { classes.delete(name); },
        contains(name) { return classes.has(name); },
        toggle(name, force) {
          const on = force === undefined ? !classes.has(name) : Boolean(force);
          if (on) classes.add(name);
          else classes.delete(name);
          return on;
        },
      },
    },
    body: {
      dataset: {},
      appendChild(node) { if (node && node.id) elements.set(node.id, node); },
    },
  };
  const sandbox = {
    Date: FakeDate,
    URLSearchParams,
    MONTHS,
    rawData: [],
    calAdminAdd: false,
    Shared: {},
    bindViewFilters() {},
    escapeHTML(value) {
      return String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    },
    ic() { return ""; },
    providerMark() { return ""; },
    genreTokens() { return []; },
    dupNormTitle(value) { return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, ""); },
    titleKey(value) { return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, ""); },
    localStorage: { getItem() { return null; }, setItem() {} },
    document,
    console,
    fetch: fetchImpl || (async () => { throw new Error("unexpected fetch"); }),
    setTimeout: setTimeoutImpl || ((fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; }),
    clearTimeout() {},
    setInterval(fn, ms) {
      const id = nextInterval++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) { intervals.delete(id); },
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SOURCE + PROBE, sandbox, { filename: "views/calendar.js" });
  return {
    api: sandbox.__calTest,
    timeouts,
    window: sandbox,
    document,
    nodes: elements,
    classes,
    intervals,
    setNow(value) { fakeNow = value; },
  };
}

const directFilm = (over = {}) => ({
  media: "movie", id: "d1", title: "Found Film", episode: "", date: "2027-02-14",
  time: "", season: 0, number: 0, platform: "Netflix", platforms: ["Netflix"],
  streaming: true, kind: "Film", poster: null, rating: 7, weight: 20,
  genres: [], premiere: "", url: "", imdb: "", direct: true,
  ...over,
});

test("a slow first calendar load cannot overwrite a newer one", async () => {
  const pending = [];
  const view = loadCalendarView();
  const { api } = view;
  api.setUpdateCalendar(() => {});
  api.setFetchWindow(win => new Promise(resolve => { pending.push({ win, resolve }); }));

  api.state.scope = "year";
  api.state.month = 0;
  const first = api.loadCalendar("fresh");
  api.state.scope = "next";
  const second = api.loadCalendar("fresh");
  assert.equal(pending.length, 2, "both loads are in flight");
  const oldKey = api.windowKey(pending[0].win);
  const newKey = api.windowKey(pending[1].win);
  assert.notEqual(oldKey, newKey, "the two loads ask for different windows");

  pending[1].resolve({
    movies: [{ id: 2, title: "Newer Film", date: pending[1].win.from, providers: [] }],
    episodes: [],
  });
  await second;
  assert.equal(api.state.key, newKey);
  assert.equal(api.state.data.movies[0].title, "Newer Film");

  pending[0].resolve({
    movies: [{ id: 1, title: "Older Film", date: pending[0].win.from, providers: [] }],
    episodes: [],
  });
  await first;
  assert.equal(api.loadSeq, 2, "both loads advanced the sequence");
  assert.equal(api.state.key, newKey, "the newer window stays on screen");
  assert.equal(api.state.data.movies[0].title, "Newer Film", "the older response does not replace it");
  assert.equal(api.state.cache.has(oldKey), false, "the stale answer is not stored");
});

test("the active month tab survives a shorter month list", () => {
  const view = loadCalendarView({ now: new Date(2026, 10, 30, 12) });
  const { api } = view;
  api.state.scope = "year";
  api.state.dateKey = "2026-11-30";
  api.state.month = 1; // December in November's November-December list
  api.setLoadCalendar(() => Promise.resolve());

  view.setNow(new Date(2026, 11, 1, 0, 5)); // December now has a one-month list
  api.calTick();
  const bar = api.calMonthBarHTML({}, true);
  assert.equal((bar.match(/class="cal-month-tab active"/g) || []).length, 1, "one month tab is active after the list shrank");
  assert.match(bar, /class="cal-month-tab active"[^>]*data-index="0"[^>]*>Dec<\/button>/, "the active tab is December");
});

test("a failed direct search clears the strip and repaints", async () => {
  const view = loadCalendarView();
  const { api } = view;
  let updates = 0;
  api.setUpdateCalendar(() => { updates++; });
  api.state.key = "2026-12-01|2026-12-31|all";
  api.state.data = { days: {}, daily: new Set() };
  api.state.direct = directFilm({ id: "d0", title: "Old Film" });
  api.filters = { scope: "all", type: "all", platform: "all", search: "Nope", forYou: false };
  api.calDirectSearch("Nope");
  assert.equal(view.timeouts.length, 1, "the lookup is scheduled");
  await view.timeouts[0].fn();
  assert.equal(api.state.direct, null, "the failed lookup clears the strip");
  assert.ok(updates > 0, "the cleared strip is repainted");
});

test("a failed direct search does not clear a newer query's result", async () => {
  const view = loadCalendarView();
  const { api } = view;
  let updates = 0;
  api.setUpdateCalendar(() => { updates++; });
  api.state.key = "2026-12-01|2026-12-31|all";
  api.state.data = { days: {}, daily: new Set() };
  api.state.direct = directFilm({ title: "New Film" });
  api.filters = { scope: "all", type: "all", platform: "all", search: "New Query", forYou: false };
  api.calDirectSearch("Old Query");
  await view.timeouts[0].fn();
  assert.notEqual(api.state.direct, null, "the newer query keeps its result");
  assert.equal(updates, 0, "the strip was not cleared or repainted");
});

test("a direct result outside the active filters is not shown", () => {
  const view = loadCalendarView();
  const { api } = view;
  api.state.key = "2026-12-01|2026-12-31|all";
  api.state.data = { days: {}, daily: new Set() };
  api.state.direct = directFilm({ platform: "Hulu", platforms: ["Hulu"] });
  api.filters = { scope: "all", type: "all", platform: "Netflix", search: "", forYou: false };
  assert.equal(api.calDirectHTML(), "", "the strip is hidden when the active platform excludes it");
  api.filters = { scope: "all", type: "all", platform: "all", search: "", forYou: false };
  assert.match(api.calDirectHTML(), /Found Film/, "the strip shows when the filters include it");
});

function openCalendarWork(view) {
  const drawer = {
    id: "cal-drawer",
    remove() { view.nodes.delete("cal-drawer"); },
  };
  view.nodes.set("cal-drawer", drawer);
  view.api.state.openDay = "2026-12-15";
  view.classes.add("cal-lock");
  view.api.calStartAuto();
  assert.equal(view.intervals.size, 2, "the calendar timers are running");
}

function loadNavigateTo(view) {
  const start = APP.indexOf("function navigateTo(page)");
  const end = APP.indexOf("// ── SHARED PAGE-CHROME HELPERS", start);
  assert.ok(start > 0 && end > start, "app.js still defines navigateTo before the page-chrome helpers");
  const app = { innerHTML: "", focus() {} };
  const document = {
    body: { dataset: {} },
    documentElement: { dataset: {}, classList: view.document.documentElement.classList },
    getElementById(id) { return id === "app" ? app : view.nodes.get(id) || null; },
    querySelectorAll() { return []; },
  };
  const window = view.window;
  window.renderCalendar = () => {};
  window.dispatchEvent = () => {};
  const CustomEvent = class {
    constructor(type, init) { this.type = type; this.detail = init && init.detail; }
  };
  const source = "let navToken = 0; let firstPaintDone = false; const VIEW_RENDER = { calendar: 'renderCalendar' };\n" +
    APP.slice(start, end) + "\nreturn navigateTo;";
  return new Function(
    "document", "destroyCharts", "viewFn", "syncViewHead", "window", "CustomEvent", "loadView", "centerActiveTab", "loadAfterPaintKits",
    source,
  )(
    document,
    () => {},
    name => (typeof window[name] === "function" ? window[name] : null),
    () => {},
    window,
    CustomEvent,
    () => Promise.resolve(),
    () => {},
    () => {},
  );
}

function loadRenderAdmin(view) {
  const start = ADMIN.indexOf("function renderAdmin()");
  const end = ADMIN.indexOf("// The custom genre/platform inputs", start);
  assert.ok(start > 0 && end > start, "admin.js still defines renderAdmin before the form helpers");
  const app = { innerHTML: "" };
  const loginForm = { addEventListener() {} };
  const document = {
    getElementById(id) {
      if (id === "app") return app;
      if (id === "admin-login-form") return loginForm;
      return view.nodes.get(id) || null;
    },
  };
  const sessionStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
  const source = "let adminAuthenticated = false; let calAdminAdd = false;\n" +
    ADMIN.slice(start, end) + "\nreturn renderAdmin;";
  return new Function(
    "document", "sessionStorage", "ic", "escapeHTML", "fetch", "calDropDrawer", "calStopAuto", "renderAdminForm",
    source,
  )(
    document,
    sessionStorage,
    () => "",
    value => String(value ?? ""),
    async () => { throw new Error("unexpected fetch"); },
    view.window.calDropDrawer,
    view.window.calStopAuto,
    () => { throw new Error("the admin form must not render while locked"); },
  );
}

test("Admin to Calendar leaves no open drawer, scroll lock or timers", async () => {
  const view = loadCalendarView();
  openCalendarWork(view);
  const navigateTo = loadNavigateTo(view);
  navigateTo("calendar");
  await Promise.resolve();
  assert.equal(view.nodes.has("cal-drawer"), false, "the embedded drawer is removed");
  assert.equal(view.classes.has("cal-lock"), false, "the scroll lock is removed");
  assert.equal(view.api.state.openDay, "", "the open day is cleared");
  assert.equal(view.intervals.size, 0, "the calendar timers are stopped before Calendar starts them again");
});

test("Lock Admin stops the calendar timers and closes the embedded drawer", () => {
  const view = loadCalendarView();
  openCalendarWork(view);
  const renderAdmin = loadRenderAdmin(view);
  renderAdmin();
  assert.equal(view.nodes.has("cal-drawer"), false, "the embedded drawer is removed");
  assert.equal(view.classes.has("cal-lock"), false, "the scroll lock is removed");
  assert.equal(view.intervals.size, 0, "the calendar timers are stopped");
});

test("a calendar request started at boot is shared, not repeated, when the shell loads", async () => {
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const view = loadCalendarView({
    now: new Date(2027, 0, 1, 12),
    fetchImpl: async () => {
      calls++;
      await gate;
      return { ok: true, json: async () => ({ movies: [], episodes: [], warnings: [] }) };
    },
  });
  const { api } = view;
  api.setUpdateCalendar(() => {});
  const warm = api.warm();
  const started = calls;
  assert.ok(started > 0, "boot starts the month's requests at once");
  const shell = api.loadCalendar("");
  assert.equal(calls, started, "the shell joins the in-flight request instead of fetching again");
  release();
  await Promise.all([warm, shell]);
  assert.equal(calls, started, "the month is fetched once, not twice");
  assert.equal(api.state.status, "ready", "the shell paints the shared answer");
  assert.ok(api.state.data, "the warm answer is on screen");
});

test("a running month makes only 15 calendar requests (13 films + 2 episode parts)", async () => {
  // Measured live on 2 January 2027 for the open January window: 15 parts,
  // 60,355 B transferred and 322,849 B decoded. This pins the request count so
  // a single-region fan-out or extra backfill range cannot creep back in.
  const urls = [];
  const view = loadCalendarView({
    now: new Date(2027, 0, 2, 12),
    fetchImpl: async url => {
      urls.push(String(url));
      return { ok: true, json: async () => ({ movies: [], episodes: [] }) };
    },
  });
  const data = await view.api.fetchWindow({ from: "2027-01-01", to: "2027-01-31" }, false);
  assert.ok(data && Array.isArray(data.movies), "the window merges into one payload");
  const parsed = urls.map(item => new URL(item, "https://example.test"));
  assert.equal(parsed.length, 15, `a running month must make 15 requests, got ${parsed.length}`);
  const episodeRequests = parsed.filter(u => u.searchParams.get("include") === "episodes");
  assert.equal(episodeRequests.length, 2, "one schedule request plus the one past day (1 January)");
  const movieRequests = parsed.filter(u => u.searchParams.get("include") === "movies");
  assert.equal(movieRequests.length, 13, "US alone plus twelve non-US batches");
  assert.ok(parsed.every(u => u.searchParams.get("data") === "3"), "the payload version is bumped");
});

test("the calendar requests are bounded and grouped", async () => {
  // Measured on the live site: a December window made 30 requests (24 single
  // region sweeps + one schedule + five backfill ranges) and decoded 788 KB.
  // The guard: a 31-day all-regions window is at most 17 requests, the slow
  // episode parts start first, US is never paired (its feed is US-dated),
  // non-US regions go in pairs and backfill uses 14-day ranges.
  const urls = [];
  const view = loadCalendarView({
    now: new Date(2026, 11, 31, 12),
    fetchImpl: async url => {
      urls.push(String(url));
      return { ok: true, json: async () => ({ movies: [], episodes: [] }) };
    },
  });
  const data = await view.api.fetchWindow({ from: "2026-12-01", to: "2026-12-31" }, false);
  assert.ok(data && Array.isArray(data.movies), "the window merges into one payload");
  const parsed = urls.map(item => new URL(item, "https://example.test"));
  assert.ok(parsed.length <= 17, `a month window makes ${parsed.length} requests, budget is 17`);
  assert.equal(parsed.filter(u => u.searchParams.get("include") === "episodes").length, 4,
    "one schedule request plus three 14-day backfill ranges cover a 30-day past");
  const movieRequests = parsed.filter(u => u.searchParams.get("include") === "movies");
  assert.equal(movieRequests.length, 13, "US alone plus twelve non-US batches");
  assert.equal(movieRequests.filter(u => u.searchParams.get("region") === "US").length, 1,
    "US is requested once on its own");
  for (const u of movieRequests.filter(u => u.searchParams.get("region") === "all")) {
    const regions = u.searchParams.get("regions").split(",");
    assert.equal(regions.length, 2, "each union request carries two regions");
    assert.ok(!regions.includes("US"), "US never shares a union request");
  }
  assert.ok(parsed.every(u => u.searchParams.get("data") === "3"), "the payload version is bumped");
});

test("the calendar asks for thumbnail-sized posters", () => {
  const view = loadCalendarView();
  assert.equal(
    view.api.posterUrl("https://image.tmdb.org/t/p/w185/abc.jpg"),
    "https://image.tmdb.org/t/p/w92/abc.jpg",
    "TMDB posters use the 92px file for the 26-34px thumbnail",
  );
  assert.equal(
    view.api.posterUrl("https://static.tvmaze.com/uploads/images/medium_portrait/642/1605873.jpg"),
    "https://static.tvmaze.com/uploads/images/small_portrait/642/1605873.jpg",
    "TVmaze posters use small_portrait (5.9 KB vs 17.4 KB)",
  );
  assert.equal(view.api.posterUrl("https://example.test/other.jpg"), "https://example.test/other.jpg");
  const movie = view.api.thumbHTML({ media: "movie", title: "Dune", poster: "https://image.tmdb.org/t/p/w185/dune.jpg" });
  assert.match(movie, /data-src="https:\/\/image\.tmdb\.org\/t\/p\/w92\/dune\.jpg"/);
  const episode = view.api.thumbHTML({ media: "episode", title: "Show", poster: "https://static.tvmaze.com/uploads/images/medium_portrait/1/2.jpg" });
  assert.match(episode, /data-src="https:\/\/static\.tvmaze\.com\/uploads\/images\/small_portrait\/1\/2\.jpg"/);
});

test("changing a filter on a fresh device does not change CAL_FILTER_DEFAULTS", () => {
  const view = loadCalendarView();
  const { api } = view;
  assert.notEqual(api.filters, api.defaults, "a fresh device gets its own filter object");
  api.filters.scope = "episodes";
  api.filters.type = "movie";
  api.filters.platform = "Netflix";
  api.filters.search = "Dune";
  api.filters.forYou = true;
  assert.equal(api.defaults.scope, "all");
  assert.equal(api.defaults.type, "all");
  assert.equal(api.defaults.platform, "all");
  assert.equal(api.defaults.search, "");
  assert.equal(api.defaults.forYou, false);
});
