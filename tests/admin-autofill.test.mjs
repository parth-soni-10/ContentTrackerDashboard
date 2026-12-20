// Admin Autofill fills the platform from TMDB's answer when it names a real
// platform, adds a spelling the watchlist does not hold yet, and leaves the
// field alone when TMDB has none.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ADMIN = readFileSync(new URL("../views/admin.js", import.meta.url), "utf8")
  .replace(/^import\s+['"][^'"]+['"];?\s*$/m, "");

class FakeOption {
  constructor(text, value) {
    this.text = text;
    this.value = value;
  }
}

function makeInput(id, value = "") {
  return { id, tagName: "INPUT", value, focus() {} };
}

function makeSelect(id, values, value = values[0] ?? "") {
  return {
    id,
    tagName: "SELECT",
    value,
    disabled: false,
    options: values.map(item => new FakeOption(item, item)),
    changes: 0,
    add(option) { this.options.push(option); },
    dispatchEvent(event) {
      if (event.type === "change") this.changes++;
      return true;
    },
  };
}

async function runAutofill(data, { platforms = ["", "Netflix", "Other"], platform = "" } = {}) {
  const elements = new Map();
  const result = { className: "", textContent: "" };
  const candidates = { innerHTML: "old results" };
  const button = { disabled: false, innerHTML: "", textContent: "Autofill" };
  const platformSelect = makeSelect("admin-platform", platforms, platform);
  elements.set("admin-name-result", result);
  elements.set("admin-autofill-results", candidates);
  elements.set("admin-name", makeInput("admin-name", "Dune"));
  elements.set("admin-season", makeInput("admin-season", ""));
  elements.set("admin-type", makeSelect("admin-type", ["Movie", "Series/Show"]));
  elements.set("admin-genre", makeSelect("admin-genre", ["", "Science Fiction", "Other"]));
  elements.set("admin-platform", platformSelect);
  elements.set("admin-episodes", makeInput("admin-episodes"));
  elements.set("admin-screentime", makeInput("admin-screentime"));
  elements.set("admin-date", makeInput("admin-date"));
  elements.set("admin-autofill", button);

  let requested = "";
  const sandbox = {
    document: { getElementById(id) { return elements.get(id) || null; } },
    Shared: {
      async requestJSON(url) {
        requested = url;
        return { ok: true, data };
      },
    },
    Option: FakeOption,
    URLSearchParams,
    Event: class {
      constructor(type, init) {
        this.type = type;
        this.bubbles = Boolean(init && init.bubbles);
      }
    },
    setTimeout(fn) { fn(); return 0; },
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(ADMIN, sandbox, { filename: "views/admin.js" });
  vm.runInContext("autofillCandidates = [{ id: 438631, media_type: 'movie', title: 'Dune' }];", sandbox);
  await sandbox.applyAutofillPick("movie", "438631");
  return { result, candidates, button, platformSelect, requested };
}

const DUNE = {
  name: "Dune",
  type: "Movie",
  genre: "Science Fiction",
  season: "",
  seasonOk: true,
  episodes: 0,
  screentime: 155,
  source: "TMDB",
};

test("Autofill fills a platform the watchlist already offers and names it", async () => {
  const run = await runAutofill({ ...DUNE, platform: "Netflix" });
  assert.match(run.requested, /action=details/);
  assert.equal(run.platformSelect.value, "Netflix", "the platform select holds TMDB's answer");
  assert.equal(run.platformSelect.options.length, 3, "an existing spelling is not added twice");
  assert.equal(run.platformSelect.disabled, false, "the platform stays editable before saving");
  assert.ok(run.platformSelect.changes > 0, "the enhanced select is told its value changed");
  assert.equal(
    run.result.textContent,
    "Details filled from TMDB. Review them before saving. Platform filled: Netflix.",
  );
  assert.doesNotMatch(run.result.textContent, /left as it was/);
});

test("Autofill adds a platform spelling the watchlist does not hold yet", async () => {
  const run = await runAutofill({ ...DUNE, platform: "JioHotstar" });
  assert.equal(run.platformSelect.value, "JioHotstar", "the new platform is selected");
  assert.equal(run.platformSelect.options.length, 4, "the new spelling is added as one option");
  const added = run.platformSelect.options.find(option => option.value === "JioHotstar");
  assert.ok(added, "the select holds the new platform");
  assert.equal(added.text, "JioHotstar", "the option label is the platform name");
  assert.equal(run.platformSelect.disabled, false, "the platform stays editable before saving");
  assert.ok(run.platformSelect.changes > 0, "the enhanced select is told its value changed");
  assert.equal(
    run.result.textContent,
    "Details filled from TMDB. Review them before saving. Platform filled: JioHotstar.",
  );
});

test("Autofill leaves the platform alone when TMDB gives none", async () => {
  for (const answer of ["Unknown platform", "", undefined]) {
    const label = JSON.stringify(answer);
    const run = await runAutofill(
      { ...DUNE, platform: answer },
      { platforms: ["", "Netflix", "Prime Video", "Other"], platform: "Prime Video" },
    );
    assert.equal(run.platformSelect.value, "Prime Video", `${label}: the chosen platform stays`);
    assert.equal(run.platformSelect.options.length, 4, `${label}: no option is added`);
    assert.equal(run.platformSelect.changes, 0, `${label}: the platform select is not changed`);
    assert.equal(
      run.result.textContent,
      "Details filled from TMDB. Review them before saving. TMDB gave no platform, so the field was left as it was.",
      `${label}: the status line says the field was left alone`,
    );
    assert.doesNotMatch(run.result.textContent, /Platform filled|Platform left as it was/);
  }
});
