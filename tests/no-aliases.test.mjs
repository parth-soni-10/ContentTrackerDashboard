/* One name per function.
 *
 * app.js used to give five shared functions a second name and the views called
 * that name: `toISOFromDisplay()` over `AdminWrite.toISODate`, the
 * `parseLocalDate` and `watchDateTimestamp` constants over `Shared.parseDate`
 * and `Shared.dateStamp`, and `fmtHours`/`fmtCount` over `Shared.hours` and
 * `Shared.number`. The alias reads as a second rule to the next person, and the
 * audit counted it as a pass-through wrapper.
 *
 * These pin the names to the functions they came from: the alias is gone, and
 * each call site names the shared function itself. The functions are unchanged,
 * so what they return is unchanged - shared.test.mjs and admin-write.test.mjs
 * pin that behaviour.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const viewNames = readdirSync(fileURLToPath(new URL("../views/", import.meta.url)))
  .filter(name => name.endsWith(".js"));

const ALIASES = ["toISOFromDisplay", "parseLocalDate", "watchDateTimestamp", "fmtHours", "fmtCount"];

test("no alias is left in the shell or in a view", () => {
  const files = ["app.js", ...viewNames.map(name => "views/" + name)];
  for (const file of files) {
    const source = read(file);
    for (const alias of ALIASES) {
      assert.doesNotMatch(source, new RegExp("\\b" + alias + "\\b"), `${file} still names ${alias}`);
    }
  }
});

test("each call site names the function it calls", () => {
  const app = read("app.js");
  assert.match(app, /AdminWrite\.toISODate\(r\['Watch Date'\]/, "mapRows converts a watch date with admin-write.js");
  assert.match(app, /Shared\.parseDate\(value\)/, "shortDate reads a date with shared.js");
  assert.match(read("views/alltime.js"), /hours: Shared\.hours\(st\)/, "the taste map prints hours with shared.js");

  const needs = {
    "views/admin.js": [/AdminWrite\.toISODate\(/, /Shared\.parseDate\(/],
    "views/data.js": [/Shared\.dateStamp\(/, /Shared\.parseDate\(/],
    "views/timeline.js": [/Shared\.parseDate\(/],
    "views/readme.js": [/Shared\.parseDate\(/, /Shared\.dateStamp\(/, /Shared\.hours\(/, /Shared\.number\(/],
    "views/current.js": [/Shared\.hours\(/],
    "views/suggestions.js": [/Shared\.hours\(/],
    "views/alltime.js": [/Shared\.number\(/],
    "views/perhour.js": [/Shared\.number\(/],
  };
  for (const [file, patterns] of Object.entries(needs)) {
    const source = read(file);
    for (const pattern of patterns) {
      assert.match(source, pattern, `${file} calls ${pattern.source}`);
    }
  }
});

test("the shared functions the call sites use are still there", () => {
  const shared = read("shared.js");
  for (const name of ["hours", "number", "parseDate", "dateStamp"]) {
    assert.match(shared, new RegExp("function " + name + "\\("), `shared.js has ${name}`);
    assert.match(shared, new RegExp("\\b" + name + ": " + name + "\\b"), `shared.js publishes ${name}`);
  }
  assert.match(read("admin-write.js"), /\btoISODate\b/, "admin-write.js still has toISODate");
});
