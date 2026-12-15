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

const PROBE = `
globalThis.__calTest = {
  get state() { return calState; },
  get filters() { return calFilters; },
  set filters(value) { calFilters = value; },
  get loadSeq() { return typeof calLoadSeq === "undefined" ? 0 : calLoadSeq; },
  setFetchWindow(fn) { calFetchWindow = fn; },
  setUpdateCalendar(fn) { updateCalendar = fn; },
  setLoadCalendar(fn) { loadCalendar = fn; },
  loadCalendar: function (...args) { return loadCalendar(...args); },
  calTick: function () { return calTick(); },
  calMonthBarHTML: function (...args) { return calMonthBarHTML(...args); },
  calDirectSearch: function (...args) { return calDirectSearch(...args); },
  calDirectHTML: function () { return calDirectHTML(); },
  windowKey: function (win) { return calWindowKey(win); }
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
    document: {
      hidden: false,
      addEventListener() {},
      getElementById() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      documentElement: { classList: { add() {}, remove() {} } },
      body: { appendChild() {} },
    },
    console,
    fetch: fetchImpl || (async () => { throw new Error("unexpected fetch"); }),
    setTimeout: setTimeoutImpl || ((fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; }),
    clearTimeout() {},
    setInterval() { return 0; },
    clearInterval() {},
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SOURCE + PROBE, sandbox, { filename: "views/calendar.js" });
  return {
    api: sandbox.__calTest,
    timeouts,
    setNow(value) { fakeNow = value; },
  };
}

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
  api.state.direct = {
    media: "movie", id: "d0", title: "Old Film", episode: "", date: "2027-02-14",
    time: "", season: 0, number: 0, platform: "Netflix", platforms: ["Netflix"],
    streaming: true, kind: "Film", poster: null, rating: 7, weight: 20,
    genres: [], premiere: "", url: "", imdb: "", direct: true,
  };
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
  api.state.direct = {
    media: "movie", id: "d1", title: "New Film", episode: "", date: "2027-02-14",
    time: "", season: 0, number: 0, platform: "Netflix", platforms: ["Netflix"],
    streaming: true, kind: "Film", poster: null, rating: 7, weight: 20,
    genres: [], premiere: "", url: "", imdb: "", direct: true,
  };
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
  api.state.direct = {
    media: "movie", id: "d1", title: "Found Film", episode: "", date: "2027-02-14",
    time: "", season: 0, number: 0, platform: "Hulu", platforms: ["Hulu"],
    streaming: true, kind: "Film", poster: null, rating: 7, weight: 20,
    genres: [], premiere: "", url: "", imdb: "", direct: true,
  };
  api.filters = { scope: "all", type: "all", platform: "Netflix", search: "", forYou: false };
  assert.equal(api.calDirectHTML(), "", "the strip is hidden when the active platform excludes it");
  api.filters = { scope: "all", type: "all", platform: "all", search: "", forYou: false };
  assert.match(api.calDirectHTML(), /Found Film/, "the strip shows when the filters include it");
});
