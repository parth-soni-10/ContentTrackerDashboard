// Random Pick view states: the initial empty card, a filtered no-match pool,
// the spinning/loading state, the result card and the reduced-motion path.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../views/suggestions.js", import.meta.url), "utf8");

class FakeClassList {
  constructor(initial = []) { this.set = new Set(initial); }
  add(...names) { names.forEach(name => this.set.add(name)); }
  remove(...names) { names.forEach(name => this.set.delete(name)); }
  toggle(name, force) {
    if (force === undefined) force = !this.set.has(name);
    if (force) this.set.add(name); else this.set.delete(name);
    return force;
  }
  contains(name) { return this.set.has(name); }
}

class FakeElement {
  constructor(id, classes = []) {
    this.id = id;
    this.classList = new FakeClassList(classes);
    this.className = classes.join(" ");
    this.innerHTML = "";
    this.textContent = "";
    this.value = "";
    this.disabled = false;
    this.hidden = false;
    this.attrs = {};
    this.children = [];
    this.listeners = {};
    this.options = [];
    this.dataset = {};
    this.style = {};
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatchEvent(event) {
    for (const fn of this.listeners[event.type] || []) fn(event);
    return true;
  }
  querySelector(selector) {
    if (selector === ".spin-label") return this._spinLabel || null;
    if (selector === ".result-name") return this._name || null;
    return null;
  }
  querySelectorAll() { return []; }
  insertBefore() {}
  appendChild(child) { this.children.push(child); return child; }
  remove() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 40 }; }
}

function loadView({ rows, reduced = false, elements = {} } = {}) {
  const app = new FakeElement("app");
  const count = new FakeElement("sugg-count");
  const spin = new FakeElement("sugg-spin");
  spin._spinLabel = new FakeElement();
  spin._spinLabel.textContent = "Spin for a suggestion";
  const tryBtn = new FakeElement("sugg-try");
  const similar = new FakeElement("sugg-similar");
  const card = new FakeElement("sugg-card", ["result-card", "is-empty"]);
  const name = new FakeElement("sugg-name", ["result-name", "empty"]);
  card._name = name;
  const meta = new FakeElement("sugg-meta");
  const note = new FakeElement("sugg-similar-note");
  note.hidden = true;
  const prompt = new FakeElement("sugg-prompt-text");
  const live = new FakeElement("sugg-live");
  const genre = new FakeElement("sg-genre");
  const type = new FakeElement("sg-type");
  genre.value = "all";
  type.value = "all";
  const optionValues = ["all", "Movie", "Series"];
  genre.options = optionValues.map(value => ({ value }));
  type.options = optionValues.map(value => ({ value }));
  const map = new Map([
    ["app", app], ["sugg-count", count], ["sugg-spin", spin], ["sugg-try", tryBtn],
    ["sugg-similar", similar], ["sugg-card", card], ["sugg-name", name],
    ["sugg-meta", meta], ["sugg-similar-note", note], ["sugg-prompt-text", prompt],
    ["sugg-live", live], ["sg-genre", genre], ["sg-type", type],
    ...Object.entries(elements),
  ]);
  const intervals = [];
  const changes = [];
  genre.addEventListener("change", () => changes.push(["genre", genre.value]));
  type.addEventListener("change", () => changes.push(["type", type.value]));
  const sandbox = {
    rawData: rows,
    suggLastPick: null,
    Shared: { hours: value => `${Math.round(Number(value) / 60)}h` },
    escapeHTML: value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    ic: name => `<svg data-icon="${name}"></svg>`,
    genreTokens: value => String(value || "").toLowerCase().split(/[,/]/).map(part => part.trim()).filter(Boolean),
    loadPoster() {},
    cssVar: () => "#1f6049",
    Event,
    matchMedia: () => ({ matches: reduced }),
    setInterval: fn => { intervals.push(fn); return intervals.length; },
    clearInterval() {},
    document: {
      getElementById: id => map.get(id) || null,
      createElement: () => new FakeElement("created"),
    },
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "views/suggestions.js" });
  return { sandbox, app, count, spin, tryBtn, similar, card, name, meta, note, prompt, live, genre, type, intervals, changes };
}

const ROWS = [
  { name: "Arrival", type: "Movie", genre: "Science Fiction", platform: "Netflix", screentime: 138 },
  { name: "Severance", type: "Series", genre: "Thriller & Mystery", platform: "Apple TV+", screentime: 540 },
];

test("the Random Pick markup has the playful heading, nudge, mood buttons and submit link", () => {
  const view = loadView({ rows: ROWS });
  view.sandbox.renderSuggestions();
  const html = view.app.innerHTML;
  assert.match(html, /<h1>What should I watch\?<\/h1>/);
  assert.match(html, /suggest a missing title/);
  assert.match(html, /href="\/submit"/);
  assert.match(html, /Tonight's nudge/);
  assert.match(html, /One spin, no second-guessing\./);
  assert.match(html, /Your next watch is hiding in the list/);
  assert.match(html, /data-act="suggMood"/);
  assert.match(html, /Surprise me/);
  assert.match(html, /Movie night/);
  assert.match(html, /Series night/);
  assert.match(html, /How the pick works/);
  assert.match(html, /Pick a mood/);
  assert.match(html, /id="sugg-live" role="status" aria-live="polite"/);
  assert.equal(view.count.innerHTML, "<strong>2</strong> titles in the hat");
  assert.equal(view.spin.disabled, false);
  assert.equal(view.tryBtn.disabled, true);
});

test("an empty filtered pool and an empty watchlist say so without a spin", () => {
  const filtered = loadView({ rows: ROWS });
  filtered.sandbox.renderSuggestions();
  filtered.type.value = "Series";
  filtered.genre.value = "Comedy";
  filtered.sandbox.updateSuggCount();
  assert.equal(filtered.count.innerHTML, "No titles match these filters");
  assert.equal(filtered.count.classList.contains("is-empty"), true);
  assert.equal(filtered.spin.disabled, true);
  assert.equal(filtered.tryBtn.disabled, true);
  assert.equal(filtered.similar.disabled, true);

  const empty = loadView({ rows: [] });
  empty.sandbox.renderSuggestions();
  assert.match(empty.app.innerHTML, /Nothing in the watchlist yet/);
  assert.equal(empty.count.innerHTML, "Nothing in the watchlist yet");
  assert.equal(empty.spin.disabled, true);
});

test("the no-match result is a clear, accessible error state", () => {
  const view = loadView({ rows: [] });
  view.sandbox.showSuggResult(null);
  assert.equal(view.card.classList.contains("is-empty"), true);
  assert.equal(view.card.classList.contains("is-loading"), false);
  assert.equal(view.card.getAttribute("aria-busy"), "false");
  assert.match(view.name.innerHTML, /No matches for that mix/);
  assert.match(view.name.innerHTML, /Loosen a filter and spin again\./);
  assert.equal(view.live.textContent, "No titles match these filters. Try looser filters.");
  assert.match(view.prompt.textContent, /Loosen a filter/);
  assert.equal(view.spin.disabled, true);
  assert.equal(view.tryBtn.disabled, true);
  assert.equal(view.similar.disabled, true);
});

test("spinning shows a busy state and lands on a real result with escaped badges", () => {
  const view = loadView({ rows: ROWS, reduced: false });
  view.spin._spinLabel.textContent = "Spin for a suggestion";
  view.sandbox.updateSuggCount();
  view.sandbox.suggSpin();
  assert.equal(view.spin.disabled, true);
  assert.equal(view.card.getAttribute("aria-busy"), "true");
  assert.equal(view.card.classList.contains("is-loading"), true);
  assert.equal(view.spin._spinLabel.textContent, "Spinning the reel…");
  assert.equal(view.live.textContent, "Spinning the reel for a suggestion.");
  assert.ok(view.intervals.length === 1, "the reel uses one interval before settling");
  for (let i = 0; i < 7; i++) view.intervals[0]();
  assert.equal(view.card.getAttribute("aria-busy"), "false");
  assert.equal(view.card.classList.contains("is-loading"), false);
  assert.equal(view.card.classList.contains("is-empty"), false);
  assert.equal(view.spin.disabled, false);
  assert.equal(view.spin._spinLabel.textContent, "Spin for a suggestion");
  assert.equal(view.tryBtn.disabled, false);
  assert.equal(view.similar.disabled, false);
  assert.match(["Arrival", "Severance"].join(" "), new RegExp(view.name.textContent));
  assert.match(view.meta.innerHTML, /rm-badge plat/);
  assert.equal(view.live.textContent.startsWith("Your pick is "), true);
  assert.match(view.prompt.textContent, /Let the watchlist surprise you\./);
});

test("a mood button sets both filters and spins for a matching title", () => {
  const view = loadView({ rows: ROWS, reduced: true });
  view.sandbox.updateSuggCount();
  view.sandbox.suggMood({ dataset: { genre: "all", type: "Movie" } });
  assert.equal(view.type.value, "Movie");
  assert.equal(view.genre.value, "all");
  assert.deepEqual(view.changes, [["genre", "all"], ["type", "Movie"]]);
  assert.equal(view.name.textContent, "Arrival");
  assert.equal(view.intervals.length, 0, "reduced motion does not start the reel interval");
  assert.equal(view.card.children.length, 0, "reduced motion does not add confetti dots");
  assert.equal(view.live.textContent, "Your pick is Arrival, Science Fiction.");
});

test("reduced motion skips the reel interval and confetti", () => {
  const view = loadView({ rows: ROWS, reduced: true });
  view.sandbox.updateSuggCount();
  view.sandbox.suggSpin();
  assert.equal(view.intervals.length, 0);
  assert.equal(view.card.children.length, 0);
  assert.match(view.name.textContent, /Arrival|Severance/);
  assert.equal(view.card.classList.contains("is-loading"), false);
  assert.equal(view.card.getAttribute("aria-busy"), "false");
});

test("More like this explains when there is no close match", () => {
  const view = loadView({ rows: [ROWS[0]], reduced: true });
  view.sandbox.suggLastPick = ROWS[0];
  view.sandbox.suggSimilar();
  assert.equal(view.note.hidden, false);
  assert.equal(view.note.textContent, "No close match in this filtered list.");
  assert.equal(view.live.textContent, "No close match in this filtered list.");
});
