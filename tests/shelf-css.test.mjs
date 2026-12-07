// The recently-watched shelf used to be declared three times - a rounded chip
// block, a ruled readme list and a home-finish override - and only held
// together because dozens of !important declarations beat the two earlier
// owners. It now has one owner, so its rules never need to force a value.
// Pin that: a
// selector naming .rw-* may not carry !important, in any block or breakpoint.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

// Walk the sheet one rule at a time. A body holding a brace is a wrapper
// (@media, @supports, @keyframes), so walk its contents instead of reading
// them as declarations; everything else is a rule whose prelude is checked.
function walk(text, visit) {
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf("{", i);
    if (open === -1) return;
    let depth = 1;
    let close = open + 1;
    while (close < text.length && depth > 0) {
      if (text[close] === "{") depth++;
      else if (text[close] === "}") depth--;
      close++;
    }
    const prelude = text.slice(i, open).trim();
    const body = text.slice(open + 1, close - 1);
    if (body.includes("{")) walk(body, visit);
    else visit(prelude, body);
    i = close;
  }
}

test("the recent shelf forces no value, so no .rw-* rule uses !important", () => {
  const forced = [];
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ""), (prelude, body) => {
    if (prelude.includes(".rw-") && body.includes("!important")) forced.push(prelude);
  });
  assert.deepEqual(
    forced,
    [],
    "a second shelf owner is back; fix the cascade instead of forcing a value",
  );
});
