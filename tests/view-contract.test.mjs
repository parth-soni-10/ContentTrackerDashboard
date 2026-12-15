// Item 320: each view owns its filter object and gives it to the shell.
//
// A filter control's markup names only the key it edits (data-filter="platform")
// and the section to redraw (data-rebuild="dataTable"). The view hands its live
// filter object to the shell with bindViewFilters(), so no data-filter attribute
// turns a global variable name into a string lookup.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = name => readFileSync(join(root, name), "utf8");

const app = read("app.js");
const viewFilters = read("view-filters.js");
const shellHtml = read("index.html");
const views = readdirSync(join(root, "views")).filter(name => name.endsWith(".js"));

const FILTER_VIEWS = [
  { view: "current", section: "currentYear", object: "curFilters", defaults: /let curFilters = \{([^}]*)\}/ },
  { view: "alltime", section: "allTime", object: "allFilters", defaults: /let allFilters = \{([^}]*)\}/ },
  { view: "data", section: "dataTable", object: "datFilters", defaults: /let datFilters = \{([^}]*)\}/ },
  { view: "calendar", section: "calendar", object: "calFilters", defaults: /const CAL_FILTER_DEFAULTS = \{([^}]*)\}/ },
];

const keysOf = block => [...block.matchAll(/(\w+)\s*:/g)].map(match => match[1]);

test("the small view-filters script owns the registry and app.js no longer does", () => {
  assert.doesNotMatch(app, /\b(?:let|const|var)\s+(?:curFilters|allFilters|datFilters|calFilters)\b/, "the views own the filter objects");
  assert.doesNotMatch(app, /filterByName|VIEW_CONTRACT/, "the global name table is gone");
  assert.doesNotMatch(app, /function bindViewFilters|const VIEW_FILTERS|VIEW_FILTERS\[/, "app.js no longer holds the filter registry");
  assert.match(viewFilters, /function bindViewFilters\(section, readFilters, onChange\)/, "the small script accepts a view's filter object");
  assert.match(viewFilters, /const entry = VIEW_FILTERS\[el\.dataset\.rebuild\]/, "dispatch finds the owning view by its redraw section");
  assert.match(viewFilters, /const target = entry && entry\.readFilters\(\)/, "the small script reads the view's live object");
  assert.match(viewFilters, /target\[key\] = el\.value/, "the small script writes the key on the object the view gave it");
  const scripts = [...shellHtml.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"[^>]*>/g)].map(match => match[1]);
  assert.ok(scripts.includes("view-filters.js"), "the shell loads the small view-filters script");
  assert.ok(scripts.indexOf("view-filters.js") < scripts.indexOf("app.js"), "view-filters.js loads before app.js");
});

test("no data-filter attribute names a global object", () => {
  for (const file of ["app.js", ...views.map(name => "views/" + name)]) {
    assert.doesNotMatch(read(file), /data-filter="[^"]*\./, `${file} uses a bare filter key`);
  }
});

test("each filter view owns its object, registers it and uses only its keys", () => {
  for (const item of FILTER_VIEWS) {
    const source = read(`views/${item.view}.js`);
    const declared = item.defaults.exec(source);
    assert.ok(declared, `${item.view} declares its filter object`);
    const keys = new Set(keysOf(declared[1]));
    assert.match(
      source,
      new RegExp(`bindViewFilters\\('${item.section}',\\s*\\(\\)\\s*=>\\s*${item.object}`),
      `${item.view} gives ${item.object} to the shell for ${item.section}`,
    );
    for (const match of source.matchAll(/data-filter="(\w+)"/g)) {
      assert.ok(keys.has(match[1]), `${item.view} markup filter ${match[1]} is a key on ${item.object}`);
    }
    for (const match of source.matchAll(/phFilter\('[^']*',\s*'[^']*',\s*'(\w+)',\s*'(\w+)'/g)) {
      assert.ok(keys.has(match[1]), `${item.view} filter ${match[1]} is a key on ${item.object}`);
      assert.equal(match[2], item.section, `${item.view} filter redraws ${item.section}`);
    }
  }
  assert.ok(read("views/current.js").includes("phFilter('Platform', 'cf-plat', 'platform', 'currentYear'"), "the Current Year filter names its key");
  assert.ok(read("views/alltime.js").includes("phFilter('Year', 'af-year', 'year', 'allTime'"), "the All Time filter names its key");
});

test("every registered filter section has a redraw, and every data-rebuild is registered", () => {
  const map = /const name = \{([^}]*)\}\[which\]/.exec(viewFilters);
  assert.ok(map, "rebuildSection maps a section to its view redraw");
  const sections = new Set(keysOf(map[1]));
  const registered = new Set();
  for (const item of FILTER_VIEWS) {
    assert.ok(sections.has(item.section), `${item.section} has a redraw`);
    assert.ok(read(`views/${item.view}.js`).includes(`bindViewFilters('${item.section}'`), `${item.section} is registered`);
    registered.add(item.section);
  }
  for (const file of ["app.js", ...views.map(name => "views/" + name)]) {
    for (const match of read(file).matchAll(/data-rebuild="(\w+)"/g)) {
      assert.ok(registered.has(match[1]), `${file} redraws ${match[1]}, which a view registers a filter for`);
    }
  }
});

test("the delegated filter handler updates Data, All Time and Calendar keys", () => {
  const handlers = {};
  const sandbox = {
    dataPageNum: 7,
    document: { addEventListener(type, fn) { handlers[type] = fn; } },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(viewFilters, sandbox, { filename: "view-filters.js" });

  const dataFilters = { year: "all", platform: "all", type: "all", genre: "all", month: "all", search: "" };
  const allFilters = { year: "all", platform: "all", genre: "all" };
  const calFilters = { scope: "all", type: "all", platform: "all", search: "", forYou: false };
  const redraws = [];
  const calChanges = [];
  sandbox.updateDataTable = () => redraws.push("dataTable");
  sandbox.updateAllTime = () => redraws.push("allTime");
  sandbox.updateCalendar = () => redraws.push("calendar");
  sandbox.bindViewFilters("dataTable", () => dataFilters);
  sandbox.bindViewFilters("allTime", () => allFilters);
  sandbox.bindViewFilters("calendar", () => calFilters, (key, value) => calChanges.push([key, value]));

  const fire = (type, rebuild, key, value, reset = false) => {
    const el = {
      dataset: { rebuild, filter: key },
      value,
      hasAttribute(name) { return reset && name === "data-page-reset"; },
    };
    handlers[type]({ target: { closest(selector) { return selector === "[data-filter]" ? el : null; } } });
  };

  fire("change", "dataTable", "platform", "Netflix", true);
  assert.equal(dataFilters.platform, "Netflix");
  assert.equal(sandbox.dataPageNum, 1, "a data-page-reset filter resets the table page");
  fire("input", "dataTable", "search", "dune");
  assert.equal(dataFilters.search, "dune");
  fire("change", "allTime", "year", "2025");
  assert.equal(allFilters.year, "2025");
  fire("change", "calendar", "platform", "CBS");
  assert.equal(calFilters.platform, "CBS");
  fire("input", "calendar", "search", "severance");
  assert.equal(calFilters.search, "severance");
  assert.deepEqual(calChanges, [["platform", "CBS"], ["search", "severance"]], "the calendar's onChange still runs");
  assert.deepEqual(redraws, ["dataTable", "dataTable", "allTime", "calendar", "calendar"]);
});
