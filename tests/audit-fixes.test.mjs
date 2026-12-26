// Regression tests for the December 2026 audit fixes C1-C7.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { HELP_MARKDOWN, PRESS_MARKDOWN, PRIVACY_MARKDOWN } from "../functions/_documents.js";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = name => readFile(join(root, name), "utf8");
const db = require("../netlify/functions/lib/db.js");
const watchlist = require("../netlify/functions/watchlist.js");
const suggestions = require("../netlify/functions/suggestions.js");

function quiet(run) {
  const original = console.error;
  console.error = () => {};
  return Promise.resolve().then(run).finally(() => { console.error = original; });
}

const emptyDatabase = {
  prepare() {
    return {
      bind() {
        return {
          async all() { return { results: [] }; },
          async run() { return { meta: { changes: 1 } }; },
        };
      },
    };
  },
};

test("C1: watchlist caches only a successful list read", async () => {
  const broken = { prepare() { throw new Error("D1 secret failure"); } };
  db.setDatabase(broken);
  try {
    await quiet(async () => {
      const failed = await watchlist.handler({ httpMethod: "GET", headers: {}, queryStringParameters: {} });
      assert.equal(failed.statusCode, 502);
      assert.equal(failed.headers["Cache-Control"], "no-store");
      assert.equal(JSON.parse(failed.body).error, "Unable to load data");
      assert.doesNotMatch(failed.body, /D1 secret/);

      const wrongMethod = await watchlist.handler({ httpMethod: "POST", headers: {}, queryStringParameters: {} });
      assert.equal(wrongMethod.statusCode, 405);
      assert.equal(wrongMethod.headers["Cache-Control"], "no-store");

      const goalFailure = await watchlist.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { goal: "1" } });
      assert.equal(goalFailure.statusCode, 502);
      assert.equal(goalFailure.headers["Cache-Control"], "no-store");
    });
  } finally {
    db.setDatabase(null);
  }

  db.setDatabase(emptyDatabase);
  try {
    const list = await watchlist.handler({ httpMethod: "GET", headers: {}, queryStringParameters: {} });
    assert.equal(list.statusCode, 200);
    assert.equal(list.headers["Cache-Control"], "public, max-age=300, stale-while-revalidate=300");

    const goal = await watchlist.handler({ httpMethod: "GET", headers: {}, queryStringParameters: { goal: "1" } });
    assert.equal(goal.statusCode, 200);
    assert.equal(goal.headers["Cache-Control"], "no-store");

    const combined = await watchlist.handler({
      httpMethod: "GET", headers: {}, queryStringParameters: { goal: "1", rows: "1" },
    });
    assert.equal(combined.statusCode, 200);
    assert.equal(combined.headers["Cache-Control"], "no-store");
  } finally {
    db.setDatabase(null);
  }
});

test("C3: a suggestion write failure hides the database error", async () => {
  db.setDatabase({
    prepare() {
      return {
        bind() {
          return {
            async run() { throw new Error("SQLITE_INTERNAL secret detail"); },
          };
        },
      };
    },
  });
  try {
    await quiet(async () => {
      const response = await suggestions.handler({
        httpMethod: "POST",
        headers: { "content-type": "application/json", "x-nf-client-connection-ip": "198.51.100.70" },
        body: JSON.stringify({ Title: "Dune" }),
      });
      assert.equal(response.statusCode, 502);
      assert.equal(JSON.parse(response.body).error, "Unable to submit suggestion");
      assert.doesNotMatch(response.body, /SQLITE_INTERNAL|secret detail/);
    });
  } finally {
    db.setDatabase(null);
  }
});

test("C4: calendar docs say all regions is the default", async () => {
  for (const file of ["help.html", "functions/_snapshot.js"]) {
    const text = await read(file);
    assert.doesNotMatch(text, /one region at a time/, file);
    assert.match(text, /all regions by default/, file);
  }
  assert.doesNotMatch(HELP_MARKDOWN, /one region at a time/);
  assert.match(HELP_MARKDOWN, /all regions by default/);
});

test("C5: privacy wording says suggestion notes are in the public JSON and Admin", async () => {
  const html = await read("privacy.html");
  for (const text of [html, PRIVACY_MARKDOWN]) {
    assert.match(text, /The title, type, genre and platform are shown on the Submit page\./);
    assert.match(text, /The note is shown in the Admin panel and is included in the public suggestions JSON\./);
    assert.doesNotMatch(text, /note and date you enter are stored in the same database and shown on the Submit page/);
    assert.match(text, /Last updated: 20 December 2026/);
  }
});

test("C6: watchlist field docs include Rating", async () => {
  const press = await read("press.html");
  assert.match(press, /<code>Month<\/code>, <code>Year<\/code> and <code>Rating<\/code>/);
  assert.match(PRESS_MARKDOWN, /`Month`, `Year` and `Rating`/);
});

test("C7: the Submit form can post without JavaScript and accepts form encoding", async () => {
  const submit = await read("views/submit.js");
  assert.match(submit, /<form[^>]*method="POST"[^>]*action="\/\.netlify\/functions\/suggestions"/);
  for (const name of ["Title", "Type", "Genre", "Platform", "Note"]) {
    assert.match(submit, new RegExp(`name="${name}"`), `field ${name} has a name for plain form posts`);
  }

  db.setDatabase({
    prepare() {
      return {
        bind(...params) {
          return {
            async run() {
              db.lastSuggestion = params;
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  });
  try {
    const ok = await suggestions.handler({
      httpMethod: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-nf-client-connection-ip": "198.51.100.71" },
      body: "Title=Dune&Type=Movie&Genre=Sci-Fi&Platform=Netflix&Note=because",
    });
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(JSON.parse(ok.body), { status: "ok" });
    assert.equal(db.lastSuggestion[0], "Dune");
    assert.equal(db.lastSuggestion[4], "because");

    const bad = await suggestions.handler({
      httpMethod: "POST",
      headers: { "content-type": "application/json", "x-nf-client-connection-ip": "198.51.100.72" },
      body: "{not json",
    });
    assert.equal(bad.statusCode, 400);
    assert.equal(JSON.parse(bad.body).error, "Invalid request body");
  } finally {
    db.setDatabase(null);
  }
});

test("admin sign-in reports plain copy when the service does not answer", async () => {
  // Live crawl item 4: aborting the sign-in request showed the browser's own
  // "Failed to fetch" in the error line. The fetch and its JSON parse now fail
  // with one plain sentence, while a real answer keeps the server's message.
  const admin = await read("views/admin.js");
  assert.ok(admin.includes("The admin service did not answer. Check your connection and try again."),
    "the sign-in catch uses a plain sentence");
  assert.match(admin, /try \{\s*response = await fetch\('\/\.netlify\/functions\/admin-login'[\s\S]{0,220}\} catch \(networkError\) \{/,
    "the network failure and the JSON parse fail together");
  assert.ok(admin.includes("if (!response.ok) throw new Error(result && result.error ? result.error : 'Unable to sign in');"),
    "a real refusal still shows the server's own message");
});
