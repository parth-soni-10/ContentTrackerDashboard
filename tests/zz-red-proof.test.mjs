import test from "node:test";
import assert from "node:assert/strict";

// Temporary: proves the Tests workflow turns red on a failing assertion.
test("deliberate failure", () => {
  assert.equal(1, 2);
});
