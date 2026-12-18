// Auth, session and write endpoint tests (audit finding C8).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const session = require("../netlify/functions/lib/session.js");
const throttle = require("../netlify/functions/lib/throttle.js");
const adminLogin = require("../netlify/functions/admin-login.js");
const adminEntry = require("../netlify/functions/admin-entry.js");
const adminImport = require("../netlify/functions/admin-import.js");
const goal = require("../netlify/functions/goal.js");
const db = require("../netlify/functions/lib/db.js");

const SECRET = "test-session-secret";
const PASSWORD = "correct horse battery staple";

function tokenFor(exp, secret = SECRET) {
  const payload = Buffer.from(JSON.stringify({ sub: "admin", exp })).toString("base64url");
  const crypto = require("node:crypto");
  const signature = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

const validCookie = () => `ct_admin=${tokenFor(Date.now() + 60_000)}`;

async function withEnv(run) {
  const saved = {
    ADD: process.env.ADMIN_PASSWORD,
    SEC: process.env.ADMIN_SESSION_SECRET,
  };
  process.env.ADMIN_PASSWORD = PASSWORD;
  process.env.ADMIN_SESSION_SECRET = SECRET;
  try {
    await run();
  } finally {
    if (saved.ADD === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = saved.ADD;
    if (saved.SEC === undefined) delete process.env.ADMIN_SESSION_SECRET;
    else process.env.ADMIN_SESSION_SECRET = saved.SEC;
  }
}

const withDb = async (binding, run) => {
  db.setDatabase(binding);
  try {
    await run();
  } finally {
    db.setDatabase(null);
  }
};

const fakeDb = {
  prepare() {
    return {
      bind() {
        return {
          async all() { return { results: [] }; },
          async run() { return { meta: { changes: 1, last_row_id: 9 } }; },
        };
      },
    };
  },
};

const post = (headers, body) => ({
  httpMethod: "POST",
  headers,
  body: typeof body === "string" ? body : JSON.stringify(body),
});

test("C8: signed admin cookies reject tampering, expiry and a missing secret", async () => {
  await withEnv(async () => {
    const good = tokenFor(Date.now() + 60_000);
    assert.equal(session.validSession({ headers: { cookie: `theme=dark; ct_admin=${good}` } }), true);
    assert.equal(session.validSession({ headers: { Cookie: `ct_admin=${good}` } }), true);
    assert.equal(session.validSession({ headers: {} }), false);

    const [payload, signature] = good.split(".");
    const changed = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
    assert.equal(session.validSession({ headers: { cookie: `ct_admin=${payload}.${changed}` } }), false);
    assert.equal(session.validSession({ headers: { cookie: `ct_admin=${payload}.bad` } }), false);
    assert.equal(session.validSession({ headers: { cookie: `ct_admin=${tokenFor(Date.now() - 1)}` } }), false);
    assert.equal(session.validSession({ headers: { cookie: "ct_admin=not-a-token" } }), false);

    delete process.env.ADMIN_SESSION_SECRET;
    assert.equal(session.validSession({ headers: { cookie: `ct_admin=${good}` } }), false);
  });
});

test("C8: admin login checks the password, clears the cookie and locks out failures", async () => {
  await withEnv(async () => {
    const wrong = await adminLogin.handler(post(
      { "x-nf-client-connection-ip": "198.51.100.20", "content-type": "application/json" },
      { password: "wrong password" },
    ));
    assert.equal(wrong.statusCode, 401);
    assert.equal(wrong.headers["Cache-Control"], "no-store");
    assert.equal(wrong.headers["Set-Cookie"], undefined);

    const logout = await adminLogin.handler(post(
      { "x-nf-client-connection-ip": "198.51.100.21", "content-type": "application/json" },
      { logout: true },
    ));
    assert.equal(logout.statusCode, 200);
    assert.match(logout.headers["Set-Cookie"], /ct_admin=;.*Max-Age=0/);

    const lockedIp = "198.51.100.22";
    for (let i = 0; i < 10; i++) throttle.recordFailure(lockedIp);
    const locked = await adminLogin.handler(post(
      { "x-nf-client-connection-ip": lockedIp, "content-type": "application/json" },
      { password: PASSWORD },
    ));
    assert.equal(locked.statusCode, 429);
    assert.ok(Number(locked.headers["Retry-After"]) > 0);
    assert.equal(locked.headers["Set-Cookie"], undefined);
    throttle.clearFailures(lockedIp);

    const good = await adminLogin.handler(post(
      { "x-nf-client-connection-ip": "198.51.100.23", "content-type": "application/json" },
      { password: PASSWORD },
    ));
    assert.equal(good.statusCode, 200);
    const cookie = good.headers["Set-Cookie"];
    assert.match(cookie, /^ct_admin=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
    const sent = cookie.split(";")[0];
    assert.equal(session.validSession({ headers: { cookie: sent } }), true);
  });
});

test("C8: admin write endpoints reject missing sessions", async () => {
  await withEnv(async () => {
    for (const handler of [adminEntry, adminImport, goal]) {
      const response = await handler.handler(post({ "content-type": "application/json" }, {}));
      assert.equal(response.statusCode, 401);
      assert.equal(JSON.parse(response.body).code, "SESSION_INVALID");
      assert.equal(response.headers["Cache-Control"], "no-store");
    }
  });
});

test("C8: admin-entry validates input and accepts a signed session", async () => {
  await withEnv(async () => {
    await withDb(fakeDb, async () => {
      const cookie = validCookie();
      const headers = { cookie, "content-type": "application/json" };

      const badJson = await adminEntry.handler(post({ cookie }, "{bad"));
      assert.equal(badJson.statusCode, 400);
      assert.equal(JSON.parse(badJson.body).error, "Invalid request body");

      const badType = await adminEntry.handler(post(headers, {
        name: "Dune", type: "Podcast", watchDate: "2026-12-18",
      }));
      assert.equal(badType.statusCode, 400);
      assert.match(JSON.parse(badType.body).error, /valid type/);

      const badDate = await adminEntry.handler(post(headers, {
        name: "Dune", type: "Movie", watchDate: "not a date",
      }));
      assert.equal(badDate.statusCode, 400);
      assert.match(JSON.parse(badDate.body).error, /watch date/);

      const badDelete = await adminEntry.handler(post(headers, { action: "delete", row: "abc" }));
      assert.equal(badDelete.statusCode, 400);
      assert.match(JSON.parse(badDelete.body).error, /entry id/);

      const created = await adminEntry.handler(post(headers, {
        name: "Dune", type: "Movie", watchDate: "2026-12-18", screentime: 155,
      }));
      assert.equal(created.statusCode, 200);
      assert.deepEqual(JSON.parse(created.body), { duplicate: false, rowNumber: 9 });

      const scan = await adminEntry.handler(post(headers, { action: "invalid" }));
      assert.equal(scan.statusCode, 200);
      assert.deepEqual(JSON.parse(scan.body), { rows: [] });
    });
  });
});

test("C8: admin-import validates input and accepts a signed session", async () => {
  await withEnv(async () => {
    await withDb(fakeDb, async () => {
      const cookie = validCookie();
      const headers = { cookie, "content-type": "application/json" };

      const badJson = await adminImport.handler(post({ cookie }, "{bad"));
      assert.equal(badJson.statusCode, 400);

      const missingRows = await adminImport.handler(post(headers, {}));
      assert.equal(missingRows.statusCode, 400);
      assert.match(JSON.parse(missingRows.body).error, /rows array/);

      const tooMany = await adminImport.handler(post(headers, {
        rows: Array.from({ length: adminImport.MAX_ROWS + 1 }, () => ({ Name: "Dune" })),
      }));
      assert.equal(tooMany.statusCode, 413);
      assert.equal(JSON.parse(tooMany.body).code, "TOO_MANY_ROWS");

      const empty = await adminImport.handler(post(headers, { rows: [] }));
      assert.equal(empty.statusCode, 200);
      const answer = JSON.parse(empty.body);
      assert.equal(answer.status, "ok");
      assert.equal(answer.received, 0);
      assert.equal(answer.inserted, 0);
    });
  });
});

test("C8: admin goal writes validate input with a signed session", async () => {
  await withEnv(async () => {
    await withDb(fakeDb, async () => {
      const cookie = validCookie();
      const headers = { cookie, "content-type": "application/json" };
      const badHrs = await goal.handler(post(headers, { hrs: -1, year: "2026" }));
      assert.equal(badHrs.statusCode, 400);
      assert.match(JSON.parse(badHrs.body).error, /goal/);
      const badYear = await goal.handler(post(headers, { hrs: 100, year: "26" }));
      assert.equal(badYear.statusCode, 400);
      assert.match(JSON.parse(badYear.body).error, /year/);
    });
  });
});
