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
