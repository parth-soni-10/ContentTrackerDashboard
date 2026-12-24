// Empty states say why a list is empty.
//
// The Data view, the Timeline view and the calendar archive all used to show a
// filter message or a source failure when the real cause was an empty list.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import { renderArchiveBody, withoutDailyStrips } from "../functions/_calendar-archive.js";

const DATA = readFileSync(new URL("../views/data.js", import.meta.url), "utf8");
const TIMELINE = readFileSync(new URL("../views/timeline.js", import.meta.url), "utf8");
const SUBMIT = readFileSync(new URL("../views/submit.js", import.meta.url), "utf8");
const ADMIN = readFileSync(new URL("../views/admin.js", import.meta.url), "utf8");
const APP = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function loadDataView(rawData) {
  const elements = new Map([
    ["dat-table", { innerHTML: "", textContent: "" }],
    ["dat-pag", { innerHTML: "", textContent: "" }],
  ]);
  const node = id => elements.get(id) || null;
  const sandbox = {
    rawData,
    dataFiltered: [],
    dataPageNum: 1,
    dataPerPage: 25,
    MONTHS,
    Shared: {},
    URLSearchParams,
    currentPage() { return "data"; },
    history: { replaceState() {} },
    bindViewFilters() {},
    escapeHTML: value => String(value ?? ""),
    ic() { return "<svg></svg>"; },
    filterData(rows, filters) {
      const query = String(filters.search || "").trim().toLowerCase();
      return rows.filter(row => !query || String(row.name || "").toLowerCase().includes(query));
    },
    compareData() { return 0; },
    syncDataURL() {},
    updateDataItemList() {},
    providerMark() { return ""; },
    document: {
      getElementById: node,
      querySelectorAll() { return []; },
    },
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(DATA, sandbox, { filename: "views/data.js" });
  return { sandbox, elements };
}

test("the Data table says when the watchlist is empty", () => {
  const { sandbox } = loadDataView([]);
  sandbox.updateDataTable();
  const html = sandbox.document.getElementById("dat-table").innerHTML;
  assert.match(html, /No titles in the watchlist yet/);
  assert.doesNotMatch(html, /No titles match your filters/);
});

test("the Data table says when filters hide every title", () => {
  const { sandbox } = loadDataView([
    { name: "Arrival", type: "Movie", year: 2026, month: "February", platform: "Netflix", genre: "Science Fiction", watchDate: "2026-02-14" },
  ]);
  vm.runInContext("datFilters.search = 'zzz';", sandbox);
  sandbox.updateDataTable();
  const html = sandbox.document.getElementById("dat-table").innerHTML;
  assert.match(html, /No titles match your filters/);
  assert.doesNotMatch(html, /No titles in the watchlist yet/);
});

test("the Timeline says when there are no dated titles", () => {
  const app = { innerHTML: "" };
  const filtered = [];
  const sandbox = {
    rawData: [],
    MONTHS,
    Shared: { dateStamp() { return 0; } },
    bindViewFilters() {},
    escapeHTML: value => String(value ?? ""),
    ic(name) { filtered.push(name); return '<svg data-icon="' + name + '"></svg>'; },
    shortDate() { return ""; },
    document: {
      getElementById(id) { return id === "app" ? app : null; },
      querySelectorAll() { return []; },
    },
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(TIMELINE, sandbox, { filename: "views/timeline.js" });
  sandbox.renderTimeline();
  assert.ok(app.innerHTML.includes('<div class="empty-state"><span><svg data-icon="calendar"></svg></span>No dated titles yet</div>'),
    "the Timeline shows its own empty state and calendar icon");
  assert.deepEqual(filtered, ["calendar"], "the empty state uses the calendar icon");
});

const month = { key: "2027-01", label: "January 2027", year: 2027, month: 1, daily: false };
const dailyMonth = { ...month, daily: true };

test("a daily archive with no strips explains why it is empty", () => {
  const html = renderArchiveBody(dailyMonth, [], new Date(), { dailyShows: 0, dailyEpisodes: 0 }, { dailyPage: true });
  assert.ok(html.includes("<h2>No daily-strip episodes recorded</h2>"));
  assert.ok(html.includes("<p>No show in this month airs on more than a third of its days.</p>"));
  assert.doesNotMatch(html, /sources returned nothing/);
});

test("a normal empty month keeps the source-failure wording", () => {
  const html = renderArchiveBody(month, [], new Date(), {}, { dailyPage: false });
  assert.ok(html.includes("<h2>No releases recorded</h2>"));
  assert.ok(html.includes("<p>The sources returned nothing for this month.</p>"));
  assert.doesNotMatch(html, /No daily-strip episodes recorded/);
});

function loadSubmitView() {
  const elements = new Map([["submit-sidebar-content", { innerHTML: "" }]]);
  const sandbox = {
    suggState: "waiting",
    suggData: [],
    escapeHTML: value => String(value ?? ""),
    ic: () => "<svg></svg>",
    loadingLineHTML: label => '<div class="loading-line" role="status"><span aria-hidden="true"></span><span>' + String(label) + '</span></div>',
    document: {
      getElementById(id) { return elements.get(id) || null; },
      addEventListener() {},
    },
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SUBMIT, sandbox, { filename: "views/submit.js" });
  return {
    render(state, rows = []) {
      sandbox.suggState = state;
      sandbox.suggData = rows;
      vm.runInContext("renderSubmitSidebar();", sandbox);
      return elements.get("submit-sidebar-content").innerHTML;
    },
  };
}

function loadAdminView() {
  const results = { innerHTML: "" };
  const count = { textContent: "" };
  const elements = new Map([["admin-sugg-results", results], ["admin-sugg-count", count]]);
  const sandbox = {
    suggState: "waiting",
    suggData: [],
    rawData: [],
    escapeHTML: value => String(value ?? ""),
    titleKey: value => String(value || "").toLowerCase(),
    document: {
      getElementById(id) { return elements.get(id) || null; },
    },
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(ADMIN.replace(/^import\s+['"][^'"]+['"];?\s*$/m, ""), sandbox, { filename: "views/admin.js" });
  return {
    render(state, rows = []) {
      sandbox.suggState = state;
      sandbox.suggData = rows;
      vm.runInContext("renderAdminSuggestions();", sandbox);
      return { count: count.textContent, box: results.innerHTML };
    },
  };
}

test("the Submit suggestions panel keeps its words and buttons in every read state", () => {
  const view = loadSubmitView();
  const waiting = view.render("waiting");
  assert.ok(waiting.includes('<div class="loading-line" role="status"><span aria-hidden="true"></span><span>Loading suggestions…</span></div>'));
  assert.doesNotMatch(waiting, /<button|sr-empty/);

  const failed = view.render("failed");
  assert.ok(failed.includes('<div class="submit-side-title">Recent suggestions</div>'));
  assert.ok(failed.includes("Could not load suggestions."));
  assert.ok(failed.includes('<button class="try-btn" type="button" data-act="suggRetry">Try again</button>'));
  assert.doesNotMatch(failed, /No suggestions yet/);

  const empty = view.render("empty", []);
  assert.ok(empty.includes("No suggestions yet."));
  assert.ok(empty.includes('<span class="sr-stat-l">Total suggestions</span><span class="sr-stat-r">0</span>'));
  assert.ok(empty.includes("Top genre") && empty.includes("Top platform"));
  assert.doesNotMatch(empty, /<button|Couldn't load the suggestions/);

  const loaded = view.render("loaded", [{ Title: "Dune", Type: "Movie", Genre: "Sci-Fi", Platform: "Netflix" }]);
  assert.ok(loaded.includes('<div class="sr-name">Dune</div>'));
  assert.ok(loaded.includes('<div class="sr-meta">Movie · Sci-Fi · Netflix</div>'));
  assert.ok(loaded.includes('<span class="sr-stat-l">Total suggestions</span><span class="sr-stat-r">1</span>'));
  assert.ok(loaded.includes('<span class="sr-stat-l">Top genre</span><span class="sr-stat-r">Sci-Fi</span>'));
  assert.ok(loaded.includes('<span class="sr-stat-l">Top platform</span><span class="sr-stat-r">Netflix</span>'));
  assert.doesNotMatch(loaded, /No suggestions yet|<button/);
});

test("the Admin suggestions panel keeps its words and buttons in every read state", () => {
  const view = loadAdminView();
  const waiting = view.render("waiting", []);
  assert.equal(waiting.count, "Reading the suggestion box…");
  assert.equal(waiting.box, "");

  const failed = view.render("failed", []);
  assert.equal(failed.count, "");
  assert.equal(failed.box, '<div class="admin-edit-empty">The suggestion box could not be read. <button class="try-btn admin-sugg-retry" type="button">Retry</button></div>');

  const empty = view.render("empty", []);
  assert.equal(empty.count, "0 suggestions");
  assert.equal(empty.box, '<div class="admin-edit-empty">No suggestions yet - the Submit tab is where a visitor asks for a title.</div>');

  const row = { _row: 7, Title: "Dune", Type: "Movie", Genre: "Sci-Fi", Platform: "Netflix", Date: "15-Dec-26", Note: "watch it" };
  const loaded = view.render("loaded", [row]);
  assert.equal(loaded.count, "1 suggestion");
  assert.ok(loaded.box.includes('<div class="admin-sugg-title">Dune</div>'));
  assert.ok(loaded.box.includes('<div class="admin-sugg-meta">Movie · Sci-Fi · Netflix · 15-Dec-26</div>'));
  assert.ok(loaded.box.includes('<div class="admin-sugg-note">"watch it"</div>'));
  assert.ok(loaded.box.includes('<button class="try-btn admin-sugg-use" type="button" data-sugg-id="7">Use</button>'));
  assert.doesNotMatch(loaded.box, /already logged|could not be read|No suggestions yet/);

  const waitingWithRows = view.render("waiting", [row]);
  assert.equal(waitingWithRows.count, "1 suggestion");
  assert.ok(waitingWithRows.box.includes('<div class="admin-sugg-title">Dune</div>'), "a refresh with rows already on screen keeps them visible");
});

test("the suggestions read keeps one state, not two flags", () => {
  assert.match(APP, /let suggState = Shared\.readState\(\{ loading: true, failed: false, rows: suggData \}\);/);
  assert.ok((APP.match(/Shared\.readState\(/g) || []).length >= 4, "the suggestions read computes its state with Shared.readState");
  assert.doesNotMatch(APP, /\bsuggLoadFailed\b/);
  assert.doesNotMatch(ADMIN, /\badminSuggReading\b/);
  assert.match(SUBMIT, /suggState ===/);
  assert.match(ADMIN, /suggState ===/);
});

test("January 2027 has 231 releases and an empty daily page that says so", () => {
  const snapshot = JSON.parse(readFileSync(new URL("../data/calendar/2027-01.json", import.meta.url), "utf8"));
  const all = snapshot.items.map(item => ({
    title: String(item.title || ""),
    date: String(item.date || ""),
    platforms: Array.isArray(item.platforms) ? item.platforms.filter(Boolean) : [],
    rating: Number(item.rating) || 0,
    url: String(item.url || ""),
  })).filter(item => item.title && item.date);
  const { items, dailyItems, dailyShows, dailyEpisodes } = withoutDailyStrips(all);
  assert.equal(items.length, 231, "the month page has 231 releases");
  assert.equal(dailyItems.length, 0, "the daily page has no daily-strip episodes");

  const monthHtml = renderArchiveBody(month, items, new Date(), { dailyShows, dailyEpisodes }, { dailyPage: false });
  assert.match(monthHtml, /<strong>231<\/strong> <span class="static-unit">releases<\/span>/);
  const dailyHtml = renderArchiveBody(dailyMonth, dailyItems, new Date(), { dailyShows, dailyEpisodes }, { dailyPage: true });
  assert.ok(dailyHtml.includes("No daily-strip episodes recorded"));
  assert.ok(dailyHtml.includes("No show in this month airs on more than a third of its days."));
  assert.doesNotMatch(dailyHtml, /The sources returned nothing/);
});
