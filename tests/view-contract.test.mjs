// Item 320: name the contract between the shell and a view once.
//
// A view's markup names a filter object by string (`data-filter="calFilters
// .scope"`) and reads the same object as a global. That name is a contract: if
// the shell's variable is renamed and the view is not, the control silently
// does nothing. app.js declares the contract in VIEW_CONTRACT, with a live
// binding per entry, and these tests hold both sides to it.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = name => readFileSync(join(root, name), "utf8");

const app = read("app.js");
const views = readdirSync(join(root, "views")).filter(name => name.endsWith(".js"));
const contractBlock = (() => {
  const match = /const VIEW_CONTRACT = \{([\s\S]*?)\n\};/.exec(app);
  assert.ok(match, "app.js declares VIEW_CONTRACT");
  return match[1];
})();
const FILTERS = ["curFilters", "allFilters", "datFilters", "calFilters"];

test("the contract names each filter object once, with a live binding", () => {
  for (const name of FILTERS) {
    assert.match(app, new RegExp(`let ${name} =`), `${name} is the shell's own variable`);
    assert.match(contractBlock, new RegExp(`get ${name}\\(`), `${name} has a getter`);
    assert.match(contractBlock, new RegExp(`set ${name}\\(`), `${name} has a setter`);
  }
  assert.match(app, /window\.ViewContract = VIEW_CONTRACT;/, "a view can name the contract instead of a bare global");
  assert.doesNotMatch(app, /filterByName/, "the ad-hoc string lookup is gone");
  assert.match(app, /VIEW_CONTRACT\.filters\[objName\]/, "the dispatcher resolves through the contract");
});

test("every data-filter name in the shell or a view is in the contract", () => {
  const used = new Set();
  for (const file of ["app.js", ...views.map(name => "views/" + name)]) {
    for (const match of read(file).matchAll(/data-filter="(\w+)\./g)) used.add(match[1]);
  }
  assert.ok(used.size >= 1, "the views do use data-filter");
  for (const name of used) {
    assert.ok(FILTERS.includes(name), `${name} is part of the contract`);
    assert.match(contractBlock, new RegExp(`get ${name}\\(`), `${name} is declared`);
  }
});

test("a view that replaces a filter object names one from the contract", () => {
  for (const name of views) {
    const source = read("views/" + name);
    for (const match of source.matchAll(/(?:^|\s)(?!reset)(\w+Filters) = /g)) {
      assert.ok(FILTERS.includes(match[1]), `views/${name} assigns ${match[1]}, which the contract must name`);
    }
  }
});
