/**
 * No page may scroll sideways on a phone.
 *
 * A real browser lays the pages out at each phone width and asserts
 * `scrollWidth <= clientWidth`. The same pass opens every GlideSelect menu:
 * an absolutely positioned list contributes to the scrollable overflow, so a
 * menu that is wider than the space left of the edge scrolls the page even
 * when the control itself looks fine.
 *
 * The pages are the real files, served with fixtures for the three endpoints
 * the app reads on boot. Nothing outside this file changes: the test starts a
 * local server, drives the installed Chrome over the DevTools protocol, and
 * shuts both down afterwards. Chrome is the one the runner or the developer
 * already has; there is no browser download in `npm install`.
 *
 * The month archives are not SPA views: the server renders them. The local
 * server therefore hands `/calendar/YYYY-MM` and its daily form to the real
 * router, with the committed snapshots as assets, so the browser lays out the
 * HTML a visitor receives, not a client view that resembles it.
 *
 * The admin form and the submit success are reached the way the app reaches
 * them: the admin page reads the session flag its login form writes, and the
 * submit page sends the real form to a fixture that stores the row. There is
 * no test password; the login POST itself is not exercised here.
 *
 * The last checks are the measured bugs: a 405px control in a 390px viewport,
 * and the calendar's tab block while its data arrives. A row that changes
 * height moves every calendar row below it.
 */
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import router from "../functions/_router.js";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const WIDTHS = [320, 360, 375, 390, 414, 430];
// The filter item 54 used: six words where a month label goes, so the summary's
// first line is full before the counts try to fit beside it.
const LONG_FILTER = "a long search phrase that wraps the summary onto a third line";

// The wire shape the page consumes, from lib/db.js. Six rows are enough to
// draw every view: a series and a film, two years, four platforms.
const ROWS = [
  { _row: 1, Name: "Alpha", Season: "S1", Type: "Series", "Details/Genre": "Drama", Platform: "Netflix", "Episode Count": "8", Screentime: "400", "Watch Date": "4-Nov-25", Month: "November", Year: "2025", Rating: "8.1" },
  { _row: 2, Name: "Bravo", Season: "S2", Type: "Series", "Details/Genre": "Comedy", Platform: "Prime Video", "Episode Count": "10", Screentime: "300", "Watch Date": "12-Dec-25", Month: "December", Year: "2025", Rating: "7.4" },
  { _row: 3, Name: "Charlie", Season: "", Type: "Movie", "Details/Genre": "Action", Platform: "Theater", "Episode Count": "0", Screentime: "132", "Watch Date": "18-Jan-26", Month: "January", Year: "2026", Rating: "6.9" },
  { _row: 4, Name: "Delta", Season: "S1", Type: "Series", "Details/Genre": "Sci-Fi", Platform: "Apple TV+", "Episode Count": "6", Screentime: "330", "Watch Date": "2-Feb-26", Month: "February", Year: "2026", Rating: "" },
  { _row: 5, Name: "Echo", Season: "", Type: "Movie", "Details/Genre": "Drama", Platform: "Disney+", "Episode Count": "0", Screentime: "118", "Watch Date": "9-Mar-26", Month: "March", Year: "2026", Rating: "7.9" },
  { _row: 6, Name: "Foxtrot", Season: "S3", Type: "Series", "Details/Genre": "Mystery", Platform: "Max", "Episode Count": "9", Screentime: "450", "Watch Date": "21-Apr-26", Month: "April", Year: "2026", Rating: "8.6" },
];

const CALENDAR = {
  range: { from: "2026-12-01", to: "2026-12-31", region: "US" },
  generatedAt: "2026-12-13T00:00:00.000Z",
  dataVersion: 1,
  movies: [],
  episodes: [],
  coverage: { films: 0, tmdb: 0, watchmode: null },
  warnings: [],
};

const SPA_PATHS = new Set(["/", "/readme", "/current", "/alltime", "/data", "/timeline", "/calendar", "/suggestions", "/submit", "/admin"]);
const WRITTEN = new Set(["/about", "/contact", "/privacy", "/help", "/press", "/terms", "/status"]);
const ARCHIVE = /^\/calendar\/\d{4}-\d{2}(\/daily)?\/?$/;

const PAGES = [
  ["/", ".readme-hero"],
  ["/readme", ".readme-hero"],
  ["/current", ".page-header"],
  ["/alltime", ".page-header"],
  ["/data", "#dat-table"],
  ["/timeline", ".page-header"],
  ["/calendar", "#cal-plat"],
  ["/suggestions", ".page-header"],
  ["/submit", "#suggestion-form"],
  ["/admin", "#admin-login-form"],
  ["/about", "h1"],
  ["/contact", "h1"],
  ["/privacy", "h1"],
  ["/help", "h1"],
  ["/press", "h1"],
  ["/terms", "h1"],
  ["/status", "h1"],
  ["/no-such-page", "h1"],
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

function apiResponse(pathname, search, state, body) {
  const params = new URLSearchParams(search);
  if (pathname === "/.netlify/functions/watchlist") {
    if (params.get("goal") === "1") return { hrs: 0, year: "2026" };
    if (params.get("sheet") === "Suggestions") return state.suggestions;
    return state.rows;
  }
  if (pathname === "/.netlify/functions/calendar") return CALENDAR;
  if (pathname === "/.netlify/functions/suggestions") {
    if (body && body.Title) {
      state.suggestions.push({
        Title: body.Title, Type: body.Type, Genre: body.Genre,
        Platform: body.Platform, Note: body.Note, Date: body.Date,
      });
    }
    return { status: "ok" };
  }
  return {};
}

function startServer() {
  const state = { suggestions: [], rows: ROWS };
  // What the router reads through the asset binding: the shell it turns into an
  // archive, and the committed snapshots it renders into it.
  const assets = {
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, "");
      const file = join(ROOT, rel);
      if (!file.startsWith(ROOT + sep) || !existsSync(file) || statSync(file).isDirectory()) {
        return new Response("not found", { status: 404 });
      }
      return new Response(await readFile(file), {
        status: 200,
        headers: { "Content-Type": MIME[extname(file)] || "application/octet-stream" },
      });
    },
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith("/.netlify/functions/")) {
      if (server.delayCalendar && pathname === "/.netlify/functions/calendar") await sleep(server.delayCalendar);
      let body;
      if (req.method === "POST") {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch {}
      }
      const answer = JSON.stringify(apiResponse(pathname, url.search, state, body));
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(answer);
      return;
    }
    if (ARCHIVE.test(pathname)) {
      const origin = `http://127.0.0.1:${server.address().port}`;
      const rendered = await router.fetch(new Request(origin + pathname), { ASSETS: assets });
      res.writeHead(rendered.status, Object.fromEntries(rendered.headers));
      res.end(Buffer.from(await rendered.arrayBuffer()));
      return;
    }
    let file;
    let status = 200;
    const route = pathname.replace(/\/+$/, "") || "/";
    if (SPA_PATHS.has(route)) file = join(ROOT, "index.html");
    else if (WRITTEN.has(route)) file = join(ROOT, route.slice(1) + ".html");
    else if (route === "/no-such-page") {
      file = join(ROOT, "404.html");
      status = 404;
    } else {
      const rel = normalize(pathname).replace(/^([/\\])+/, "");
      file = join(ROOT, rel);
      if (!file.startsWith(ROOT + sep) || !existsSync(file) || statSync(file).isDirectory()) {
        file = join(ROOT, "404.html");
        status = 404;
      }
    }
    res.writeHead(status, { "Content-Type": MIME[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    if (req.method === "HEAD") { res.end(); return; }
    createReadStream(file).on("error", () => { res.writeHead(404); res.end("not found"); }).pipe(res);
  });
  // One test changes the fixture rows and puts them back, so the state travels
  // with the server it belongs to.
  server.state = state;
  return new Promise(ready => server.listen(0, "127.0.0.1", () => ready(server)));
}

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  return candidates.find(path => existsSync(path)) || "";
}

async function startBrowser() {
  const executable = chromePath();
  assert.ok(executable, "Chrome is required for the layout test; set CHROME_PATH if it is not in a standard place");
  const profile = mkdtempSync(join(tmpdir(), "ct-layout-"));
  const child = spawn(executable, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--no-proxy-server", "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore" });

  let port = 0;
  for (let i = 0; i < 100 && !port; i++) {
    const file = join(profile, "DevToolsActivePort");
    if (existsSync(file)) {
      try { port = Number(readFileSync(file, "utf8").split("\n")[0]); } catch {}
    }
    if (!port) await sleep(150);
  }
  assert.ok(port, "Chrome did not open a DevTools port");

  let ws;
  for (let i = 0; i < 60 && !ws; i++) {
    try {
      const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
      const socket = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((ok, fail) => {
        socket.addEventListener("open", ok, { once: true });
        socket.addEventListener("error", fail, { once: true });
      });
      ws = socket;
    } catch { await sleep(250); }
  }
  assert.ok(ws, "Chrome did not accept a DevTools connection");

  let nextId = 0;
  const pending = new Map();
  // The page's own console lines are kept so a test can read what it said about
  // a row it could not show. Nothing else listens to them.
  const consoleLog = [];
  ws.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.consoleAPICalled") {
      consoleLog.push(message.params.args
        .map(arg => (arg.value !== undefined ? arg.value : arg.description || ""))
        .join(" "));
      return;
    }
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true });

  async function evaluate(expression, awaitPromise = false) {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception && result.exceptionDetails.exception.description;
      throw new Error(detail || result.exceptionDetails.text || "page evaluation failed");
    }
    return result.result ? result.result.value : undefined;
  }

  async function waitFor(expression, timeout = 12000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { if (await evaluate(expression)) return true; } catch {}
      await sleep(100);
    }
    return false;
  }

  async function navigate(url) {
    await send("Page.navigate", { url });
    await waitFor("document.readyState === 'complete'", 15000);
    await evaluate("document.fonts.ready.then(() => true)", true);
  }

  async function width(px, mobile = true, height = 900) {
    await send("Emulation.setDeviceMetricsOverride", { width: px, height, deviceScaleFactor: 1, mobile });
    await sleep(180);
  }

  return {
    evaluate, waitFor, navigate, width,
    consoleLines: () => consoleLog.slice(),
    clearConsole: () => { consoleLog.length = 0; },
    async close() {
      try { ws.close(); } catch {}
      try { child.kill(); } catch {}
      await sleep(300);
      try { rmSync(profile, { recursive: true, force: true }); } catch {}
    },
  };
}

const MEASURE = `(() => {
  const de = document.documentElement;
  const client = de.clientWidth;
  const over = [...document.querySelectorAll("*")]
    .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > client + 0.5; })
    .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)
    .slice(0, 3)
    .map(el => el.tagName + "." + String(el.className || "").split(" ").slice(0, 2).join(".") + " right=" + el.getBoundingClientRect().right.toFixed(1));
  return { scroll: de.scrollWidth, client, over };
})()`;

let server;
let base;
let browser;

before(async () => {
  server = await startServer();
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await startBrowser();
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise(done => server.close(done));
});

for (const [path, ready] of PAGES) {
  test(`${path} does not scroll sideways at any phone width`, async () => {
    await browser.navigate(base + path);
    const found = await browser.waitFor(`!!document.querySelector(${JSON.stringify(ready)})`, 12000);
    assert.ok(found, `${path}: ${ready} never appeared; body starts ${JSON.stringify((await browser.evaluate("document.body.innerText.slice(0, 140)")) || "")}`);
    await assertNoSideways(path);
  });
}

async function assertNoSideways(label, widths = WIDTHS) {
  for (const px of widths) {
    await browser.width(px);
    const m = await browser.evaluate(MEASURE);
    assert.ok(
      m.scroll <= m.client + 1,
      `${label} at ${px}px scrolls sideways by ${m.scroll - m.client}px (scroll ${m.scroll}, client ${m.client}; ${m.over.join(", ") || "no element past the edge"})`,
    );
  }
}

// Two months that have happened, both forms, with the release counts the
// snapshots carry. A missing snapshot renders "No releases recorded" and still
// has an h2, so the count is what proves the real month was laid out.
const ARCHIVES = [
  ["/calendar/2026-10", "October 2026", 500],
  ["/calendar/2026-10/daily", "October 2026", 100],
  ["/calendar/2026-12", "December 2026", 200],
  ["/calendar/2026-12/daily", "December 2026", 20],
];

for (const [path, month, minItems] of ARCHIVES) {
  test(`${path} (server-rendered) does not scroll sideways at any phone width`, async () => {
    await browser.navigate(base + path);
    const found = await browser.waitFor("!!document.querySelector('.archive-list h2')", 15000);
    assert.ok(
      found,
      `${path}: the month list never rendered; body starts ${JSON.stringify((await browser.evaluate("document.body.innerText.slice(0, 140)")) || "")}`,
    );
    const page = await browser.evaluate(`(() => ({
      heading: (document.querySelector('h1') || {}).textContent || '',
      items: document.querySelectorAll('.archive-list li').length,
    }))()`);
    assert.match(page.heading, new RegExp(month), `${path}: the page is not ${month}; its h1 is ${JSON.stringify(page.heading)}`);
    assert.ok(page.items >= minItems, `${path}: only ${page.items} releases rendered, so this is not the real month`);
    await assertNoSideways(path);
  });
}

test("the admin page after login does not scroll sideways at any phone width", async () => {
  // No test password exists: the real one is ADMIN_PASSWORD in the server's
  // environment. The admin page's own gate is this session slot, so the test
  // sets the flag the login form writes and lays out the signed-in page.
  await browser.width(390);
  await browser.navigate(base + "/");
  await browser.evaluate("sessionStorage.setItem('ct_admin_session', '1')");
  await browser.navigate(base + "/admin");
  const found = await browser.waitFor("!!document.querySelector('#admin-entry-form')", 20000);
  assert.ok(
    found,
    `the admin form never rendered; body starts ${JSON.stringify((await browser.evaluate("document.body.innerText.slice(0, 140)")) || "")}`,
  );
  // The embedded release calendar is a card beside the form, not inside it.
  const embed = await browser.waitFor("!!document.querySelector('.cal-embed #cal-plat')", 10000);
  assert.ok(embed, "the admin page's embedded calendar did not render");
  const read = await browser.waitFor("(() => { const el = document.getElementById('admin-sugg-count'); return el && !/Reading/.test(el.textContent); })()", 10000);
  assert.ok(read, "the admin's suggestion box never finished reading");
  await sleep(300);
  await assertNoSideways("/admin (signed in)");
});

test("the submit success state does not scroll sideways at any phone width", async () => {
  await browser.width(390);
  await browser.navigate(base + "/submit");
  const ready = await browser.waitFor("!!document.querySelector('#suggestion-form')", 15000);
  assert.ok(ready, "the submit form never rendered");
  await browser.evaluate(`(() => {
    document.getElementById('sf-title').value = 'A Suggestion From The Layout Test';
    document.getElementById('suggestion-form').requestSubmit();
    return true;
  })()`);
  const saved = await browser.waitFor("!!document.querySelector('.sf-success')", 15000);
  assert.ok(
    saved,
    `the success line never appeared; body starts ${JSON.stringify((await browser.evaluate("document.body.innerText.slice(0, 160)")) || "")}`,
  );
  const text = await browser.evaluate("(document.querySelector('.sf-success') || {}).textContent || ''");
  assert.match(text, /Suggestion submitted/, "the screen is the success state, not a warning");
  assert.equal(await browser.evaluate("document.getElementById('sf-title').value"), "", "the form clears after the success");
  await assertNoSideways("/submit (success)");
});

test("submit keeps the form and sidebar close on desktop and stacks with the same gap on tablet", async () => {
  await browser.width(1280, false, 900);
  await browser.navigate(base + "/submit");
  assert.ok(await browser.waitFor("!!document.querySelector('#suggestion-form')", 15000), "the submit form did not render");
  const measure = () => browser.evaluate(`(() => {
    const page = document.querySelector('.submit-page');
    const cs = getComputedStyle(page);
    const header = document.querySelector('.page-header').getBoundingClientRect();
    const left = document.querySelector('.submit-left').getBoundingClientRect();
    const right = document.querySelector('.submit-right').getBoundingClientRect();
    const button = document.querySelector('.sf-submit-btn').getBoundingClientRect();
    return {
      cols: cs.gridTemplateColumns,
      gap: cs.columnGap,
      pt: cs.paddingTop,
      pb: cs.paddingBottom,
      headerH: header.height,
      columnGap: right.left - left.right,
      stackGap: right.top - left.bottom,
      fieldMb: getComputedStyle(document.querySelector('.sf-field')).marginBottom,
      buttonH: button.height,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  })()`);

  const desktop = await measure();
  assert.match(desktop.cols, /340px$/, `the submit grid is ${desktop.cols}, not a flexible form beside a 340px sidebar`);
  assert.equal(desktop.gap, "24px", "the submit columns are not 24px apart");
  assert.ok(Math.abs(desktop.columnGap - 24) <= 1, `the form and sidebar sit ${desktop.columnGap}px apart`);
  assert.equal(desktop.pt, "24px", "the submit page adds more than 24px below the header");
  assert.equal(desktop.pb, "48px", "the submit page bottom padding is not the shared 48px");
  assert.ok(desktop.headerH <= 122, `the page header is ${desktop.headerH}px tall on desktop`);
  assert.equal(desktop.fieldMb, "16px", "form fields are not on the 16px rhythm");
  assert.ok(desktop.buttonH >= 40, `the submit button is ${desktop.buttonH}px tall`);
  assert.ok(desktop.sideways <= 1, `submit scrolls sideways by ${desktop.sideways}px at 1280`);

  await browser.width(768, false, 900);
  const tablet = await measure();
  assert.equal(tablet.cols.split(" ").length, 1, `the submit grid did not collapse to one column at 768: ${tablet.cols}`);
  assert.equal(tablet.gap, "24px", "the stacked submit blocks are not 24px apart");
  assert.ok(Math.abs(tablet.stackGap - 24) <= 1, `the sidebar starts ${tablet.stackGap}px below the form at 768`);
  assert.equal(tablet.pt, "20px", "the submit page tablet top padding is not 20px");
  assert.equal(tablet.pb, "40px", "the submit page tablet bottom padding is not 40px");
  assert.ok(tablet.headerH <= 110, `the page header is ${tablet.headerH}px tall on tablet`);
  assert.ok(tablet.sideways <= 1, `submit scrolls sideways by ${tablet.sideways}px at 768`);
});

test("the signed-in admin uses the full frame for its panels and calendar", async () => {
  await browser.width(1280, false, 900);
  await browser.navigate(base + "/");
  await browser.evaluate("sessionStorage.setItem('ct_admin_session', '1')");
  await browser.navigate(base + "/admin");
  assert.ok(await browser.waitFor("!!document.querySelector('#admin-entry-form')", 20000), "the admin form never rendered");
  assert.ok(await browser.waitFor("!!document.querySelector('.admin-panels')", 10000), "the admin panels wrapper is missing");
  const measure = () => browser.evaluate(`(() => {
    const page = document.querySelector('.submit-page');
    const cs = getComputedStyle(page);
    const form = document.querySelector('.submit-left > .submit-form-card').getBoundingClientRect();
    const right = document.querySelector('.submit-right').getBoundingClientRect();
    const panelsEl = document.querySelector('.admin-panels');
    const panels = panelsEl.getBoundingClientRect();
    const cards = [...panelsEl.children].map(el => el.getBoundingClientRect());
    const wide = document.querySelector('.submit-wide').getBoundingClientRect();
    const padL = parseFloat(cs.paddingLeft), padR = parseFloat(cs.paddingRight);
    const box = page.getBoundingClientRect();
    return {
      cols: cs.gridTemplateColumns,
      gap: cs.rowGap,
      pt: cs.paddingTop,
      pb: cs.paddingBottom,
      left: box.left + padL,
      right: box.right - padR,
      formTop: form.top,
      formBottom: form.bottom,
      rightTop: right.top,
      rightGap: right.left - form.right,
      panelsLeft: panels.left,
      panelsRight: panels.right,
      panelsTop: panels.top,
      panelsBottom: panels.bottom,
      panelColumns: getComputedStyle(panelsEl).gridTemplateColumns,
      firstRowCards: cards.filter(c => Math.abs(c.top - cards[0].top) < 1).length,
      cardCount: cards.length,
      fifthSpans: cards[4].width > cards[0].width * 1.5,
      wideLeft: wide.left,
      wideRight: wide.right,
      wideTop: wide.top,
      wideGap: wide.top - panels.bottom,
      wideAfterRightGap: wide.top - right.bottom,
      panelsAfterFormGap: panels.top - form.bottom,
      wideHeight: wide.height,
      emptyResult: getComputedStyle(document.querySelector('.admin-name-result')).display,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  })()`);

  const desktop = await measure();
  assert.equal(desktop.gap, "24px", "the admin page rows are not 24px apart");
  assert.equal(desktop.pt, "24px", "the admin page top padding is not 24px");
  assert.equal(desktop.pb, "48px", "the admin page bottom padding is not 48px");
  assert.ok(Math.abs(desktop.rightTop - desktop.formTop) <= 1, "the protected-form card and the lock card do not start on the same top edge");
  assert.ok(Math.abs(desktop.rightGap - 24) <= 1, `the admin form and lock column sit ${desktop.rightGap}px apart`);
  assert.ok(Math.abs(desktop.panelsLeft - desktop.left) <= 1, `the admin panels start at ${desktop.panelsLeft}px, not on the content edge ${desktop.left}px`);
  assert.ok(Math.abs(desktop.panelsRight - desktop.right) <= 1, `the admin panels end at ${desktop.panelsRight}px, not on the content edge ${desktop.right}px`);
  assert.ok(Math.abs(desktop.panelsTop - desktop.formBottom - 24) <= 1, `the admin panels start ${desktop.panelsTop - desktop.formBottom}px below the form`);
  assert.equal(desktop.panelColumns.split(" ").length, 2, `the admin panels are not two columns at 1280: ${desktop.panelColumns}`);
  assert.equal(desktop.cardCount, 5, "the admin should still show all five panels");
  assert.equal(desktop.firstRowCards, 2, "the first admin panel row should hold two panels");
  assert.ok(desktop.fifthSpans, "Fill in zeros should span the full panel row");
  assert.ok(Math.abs(desktop.wideLeft - desktop.left) <= 1 && Math.abs(desktop.wideRight - desktop.right) <= 1, "the release calendar no longer spans the frame");
  assert.ok(Math.abs(desktop.wideGap - 24) <= 1, `the release calendar starts ${desktop.wideGap}px below the panels`);
  assert.ok(desktop.rightTop < desktop.panelsTop && desktop.panelsTop < desktop.wideTop, "the lock card, panels and release calendar are not in top-to-bottom order");
  assert.equal(desktop.emptyResult, "none", "the empty name-check line still reserves a blank row");
  assert.ok(desktop.sideways <= 1, `the admin page scrolls sideways by ${desktop.sideways}px at 1280`);

  await browser.width(768, false, 900);
  const tablet = await measure();
  assert.equal(tablet.cols.split(" ").length, 1, `the admin page did not collapse to one column at 768: ${tablet.cols}`);
  assert.equal(tablet.panelColumns.split(" ").length, 1, `the admin panels did not collapse to one column at 768: ${tablet.panelColumns}`);
  assert.equal(tablet.firstRowCards, 1, "the tablet admin panels should stack one per row");
  assert.ok(Math.abs(tablet.panelsLeft - tablet.left) <= 1 && Math.abs(tablet.panelsRight - tablet.right) <= 1, "the tablet admin panels do not span the content width");
  assert.ok(Math.abs(tablet.panelsAfterFormGap - 24) <= 1, `the tablet admin panels start ${tablet.panelsAfterFormGap}px below the form`);
  assert.ok(Math.abs(tablet.wideAfterRightGap - 24) <= 1, `the tablet release calendar starts ${tablet.wideAfterRightGap}px below the lock card`);
  assert.ok(tablet.sideways <= 1, `the admin page scrolls sideways by ${tablet.sideways}px at 768`);
});

test("main views and written pages share one interior spacing rhythm", async () => {
  await browser.width(1280, false, 900);
  const measure = sel => browser.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    const cs = getComputedStyle(el);
    const header = document.querySelector('.page-header');
    const pagination = document.querySelector('.pagination');
    return {
      pt: cs.paddingTop,
      pb: cs.paddingBottom,
      gap: cs.rowGap,
      minHeight: cs.minHeight,
      marginTop: pagination ? getComputedStyle(pagination).marginTop : null,
      headerH: header ? header.getBoundingClientRect().height : null,
      docCardPad: el.matches('.doc-main') && el.querySelector('.doc-card') ? (() => { const c = getComputedStyle(el.querySelector('.doc-card')); return c.paddingTop + ' ' + c.paddingBottom; })() : null,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  })()`);

  await browser.navigate(base + "/current");
  assert.ok(await browser.waitFor("!!document.querySelector('.kpi-row')", 15000), "current did not render");
  const current = await measure(".main");
  assert.equal(current.pt, "24px");
  assert.equal(current.pb, "48px");
  assert.equal(current.gap, "24px");
  assert.ok(current.headerH <= 122, `current header is ${current.headerH}px tall`);

  await browser.navigate(base + "/data");
  assert.ok(await browser.waitFor("!!document.querySelector('#dat-table')", 15000), "data did not render");
  const data = await measure(".data-main");
  assert.equal(data.pt, "24px");
  assert.equal(data.pb, "48px");
  assert.equal(data.gap, "24px");
  assert.equal(data.marginTop, "0px", "pagination still adds a margin on top of the section gap");

  await browser.navigate(base + "/help");
  assert.ok(await browser.waitFor("!!document.querySelector('.doc-main')", 15000), "help did not render");
  const help = await measure(".doc-main");
  assert.equal(help.pt, "24px");
  assert.equal(help.pb, "40px");
  assert.equal(help.docCardPad, "20px 24px", "written-page cards are not on the tighter 20/24 padding");
  assert.ok(help.sideways <= 1, `help scrolls sideways by ${help.sideways}px at 1280`);

  await browser.navigate(base + "/about");
  assert.ok(await browser.waitFor("!!document.querySelector('.doc-main')", 15000), "about did not render");
  const about = await measure(".doc-main");
  assert.equal(about.pt, "24px");
  assert.equal(about.pb, "40px");
  assert.equal(about.docCardPad, "20px 24px");

  await browser.navigate(base + "/calendar");
  assert.ok(await browser.waitFor("!!document.querySelector('#cal-plat')", 15000), "calendar did not render");
  const cal = await measure(".cal-main");
  assert.equal(cal.pt, "24px");
  assert.equal(cal.pb, "48px");
  assert.equal(cal.gap, "24px");
  assert.equal(cal.minHeight, "320px", "the calendar still reserves half the first screen while loading");
  await browser.evaluate("sessionStorage.removeItem('ct_admin_session')");
});

async function openMenu(index) {
  await browser.evaluate(`(() => {
    const trigger = document.querySelectorAll(".glide-select__trigger")[${index}];
    if (!trigger) return false;
    trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
    return true;
  })()`);
  await sleep(200);
}

async function closeMenu(index) {
  await browser.evaluate(`(() => {
    const trigger = document.querySelectorAll(".glide-select__trigger")[${index}];
    if (trigger) trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
  })()`);
  await sleep(200);
}

const MENU_RECT = index => `(() => {
  const trigger = document.querySelectorAll(".glide-select__trigger")[${index}];
  const root = trigger.parentElement;
  const menu = root.querySelector(".glide-select__menu");
  const r = menu.getBoundingClientRect();
  return {
    left: r.left, right: r.right, width: r.width,
    client: document.documentElement.clientWidth,
    open: root.hasAttribute("data-open"),
    label: trigger.textContent.trim().slice(0, 40),
  };
})()`;

for (const path of ["/calendar", "/data"]) {
  test(`${path}: every open menu stays inside the viewport`, async () => {
    await browser.navigate(base + path);
    const ready = await browser.waitFor('document.querySelectorAll(".glide-select__trigger").length > 0', 12000);
    assert.ok(ready, `${path}: no GlideSelect rendered`);
    for (const px of [390, 320]) {
      await browser.width(px);
      const count = await browser.evaluate('document.querySelectorAll(".glide-select__trigger").length');
      assert.ok(count > 0, `${path}: no GlideSelect to open`);
      for (let i = 0; i < count; i++) {
        await openMenu(i);
        const m = await browser.evaluate(MENU_RECT(i));
        assert.ok(m.open, `${path} at ${px}px: menu ${i} ("${m.label}") did not open`);
        assert.ok(m.left >= -0.5, `${path} at ${px}px: menu "${m.label}" starts at ${m.left}px, off the left edge`);
        assert.ok(m.right <= m.client + 0.5, `${path} at ${px}px: menu "${m.label}" ends at ${m.right}px, past the ${m.client}px edge`);
        assert.ok(m.width <= m.client - 15, `${path} at ${px}px: menu "${m.label}" is ${m.width}px wide in a ${m.client}px viewport`);
        await closeMenu(i);
      }
    }
    if (path === "/calendar") {
      // A long label must be clipped inside the menu, not widen it. The
      // options are rebuilt from the native select, so a text change is enough.
      await browser.width(390);
      const longIndex = await browser.evaluate(`(() => {
        const select = document.getElementById("cal-plat");
        if (!select || !select.options.length) return -1;
        select.options[0].text = "A platform name so long that no menu could show it on one line";
        select.dispatchEvent(new Event("change", { bubbles: true }));
        const root = select.previousElementSibling;
        return [...document.querySelectorAll(".glide-select__trigger")].indexOf(root.querySelector(".glide-select__trigger"));
      })()`);
      assert.ok(longIndex >= 0, "the platform select disappeared");
      await openMenu(longIndex);
      const long = await browser.evaluate(`(() => {
        const trigger = document.querySelectorAll(".glide-select__trigger")[${longIndex}];
        const root = trigger.parentElement;
        const menu = root.querySelector(".glide-select__menu");
        const label = trigger.querySelector(".glide-select__label");
        const r = menu.getBoundingClientRect();
        return {
          left: r.left, right: r.right, width: r.width,
          client: document.documentElement.clientWidth,
          open: root.hasAttribute("data-open"),
          labelClipped: label ? label.scrollWidth > label.clientWidth + 0.5 : false,
        };
      })()`);
      assert.ok(long.open, "the long-label menu did not open");
      assert.ok(long.left >= -0.5 && long.right <= long.client + 0.5, `the long-label menu spans ${long.left}..${long.right} on ${long.client}px`);
      assert.ok(long.width <= long.client - 15, `the long-label menu is ${long.width}px wide on a ${long.client}px screen`);
      assert.ok(long.labelClipped, "the long chip label was not clipped to the chip");
      const longPage = await browser.evaluate(MEASURE);
      assert.ok(longPage.scroll <= longPage.client + 1, `the long-label page scrolls sideways by ${longPage.scroll - longPage.client}px`);
      await closeMenu(longIndex);
    }
  });
}

const PLATFORM_405 = `(() => {
  const select = document.getElementById("cal-plat");
  if (!select) return -1;
  const inst = window.GlideSelect && window.GlideSelect.get(select);
  if (!inst) return -1;
  // The reported menu width with a normal-width control: the host styles the
  // list 405px wide and pins it to the left edge.
  inst.opts.align = "left";
  inst.root.style.setProperty("--gs-menu-w", "405px");
  return [...document.querySelectorAll(".glide-select__trigger")].indexOf(inst.root.querySelector(".glide-select__trigger"));
})()`;

for (const [px, mobile] of [[390, true], [360, true], [390, false]]) {
  test(`a 405px menu pinned left cannot scroll the page at ${px}px${mobile ? "" : " with desktop scrollbars"}`, async () => {
    await browser.width(px, mobile, mobile ? 900 : 500);
    await browser.navigate(base + "/calendar");
    const ready = await browser.waitFor("!!document.getElementById('cal-plat')", 12000);
    assert.ok(ready, "the calendar platform select did not render");
    const index = await browser.evaluate(PLATFORM_405);
    assert.ok(index >= 0, "the calendar platform select did not enhance");
    await openMenu(index);
    const m = await browser.evaluate(MENU_RECT(index));
    assert.ok(m.open, 'the "All platforms" menu did not open');
    assert.ok(m.right <= m.client + 0.5, `the menu ends at ${m.right}px on a ${m.client}px screen`);
    assert.ok(m.left >= -0.5, `the menu starts at ${m.left}px`);
    assert.ok(m.width <= m.client - 15, `the menu is ${m.width}px wide on a ${m.client}px screen`);
    const page = await browser.evaluate(MEASURE);
    assert.ok(
      page.scroll <= page.client + 1,
      `the page scrolls sideways by ${page.scroll - page.client}px (scroll ${page.scroll}, client ${page.client}) with the ${m.width}px menu`,
    );
    await closeMenu(index);
  });
}

const CAL_ROW = `(() => {
  const r = el => { const b = el.getBoundingClientRect(); return { top: +b.top.toFixed(1), h: +b.height.toFixed(1) }; };
  const sum = document.querySelector("#cal-summary");
  return {
    bar: r(document.querySelector("#cal-months .cal-month-bar")),
    main: r(document.querySelector("#cal-main")),
    sum: r(sum),
    sumText: sum ? sum.textContent.trim().length : 0,
  };
})()`;

test("the calendar tab row holds still while the data arrives", async () => {
  const stored = {
    v: 2, scope: "all", type: "all", platform: "all", forYou: false,
    search: LONG_FILTER,
  };
  server.delayCalendar = 1200;
  try {
    for (const [px, mobile] of [[390, true], [1440, false]]) {
      await browser.width(px, mobile, 900);
      await browser.navigate(base + "/");
      await browser.evaluate(`localStorage.setItem("ct-cal-filters", ${JSON.stringify(JSON.stringify(stored))})`);
      await browser.navigate(base + "/calendar");
      const ready = await browser.waitFor("!!document.querySelector('#cal-months .cal-month-bar')", 30000);
      assert.ok(ready, `${px}px: the calendar shell did not render`);
      const before = await browser.evaluate(CAL_ROW);
      const data = await browser.waitFor("(() => { const s = document.querySelector('#cal-summary'); return s && s.textContent.trim().length > 4; })()", 30000);
      assert.ok(data, `${px}px: the summary never arrived; body starts ${JSON.stringify((await browser.evaluate("document.body.innerText.slice(0, 120)")) || "")}`);
      const after = await browser.evaluate(CAL_ROW);
      assert.ok(
        Math.abs(after.bar.h - before.bar.h) <= 2,
        `${px}px: the month bar was ${before.bar.h}px tall before the data and ${after.bar.h}px after it`,
      );
      assert.ok(
        Math.abs(after.main.top - before.main.top) <= 2,
        `${px}px: the calendar below the tab row moved ${Math.abs(after.main.top - before.main.top)}px when the data arrived`,
      );
    }
  } finally {
    server.delayCalendar = 0;
  }
});

async function summaryState() {
  return browser.evaluate(`(() => {
    const summary = document.getElementById('cal-summary');
    const box = summary.getBoundingClientRect();
    const counts = summary.querySelector('.cal-sum-counts');
    const cr = counts.getBoundingClientRect();
    const clock = summary.querySelector('.cal-updated');
    const rr = clock ? clock.getBoundingClientRect() : null;
    const within = r => r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 &&
      r.left >= box.left - 0.5 && r.right <= box.right + 0.5;
    return {
      left: box.left, right: box.right, height: box.height,
      countsText: counts.textContent.trim(),
      countsInside: within(cr), countsClip: counts.scrollWidth > counts.clientWidth + 1,
      numbers: [...counts.querySelectorAll('strong')].map(el => el.getBoundingClientRect().width),
      clockInside: rr ? within(rr) : false,
      title: summary.title,
      viewport: document.documentElement.clientWidth,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  })()`);
}

function assertSummaryShown(m, label, phone) {
  assert.ok(m.countsText.length > 1, `${label}: the summary shows no counts`);
  assert.ok(
    m.left >= -0.5 && m.right <= m.viewport + 0.5,
    `${label}: the summary box spans ${m.left}..${m.right} in a ${m.viewport}px viewport`,
  );
  assert.ok(m.countsInside, `${label}: the counts sit outside the summary box`);
  assert.ok(!m.countsClip, `${label}: the counts line is cut off (${m.countsText})`);
  assert.ok(m.numbers.length > 0 && m.numbers.every(width => width > 0), `${label}: a count number has no box`);
  assert.ok(m.sideways <= 1, `${label}: the page scrolls sideways by ${m.sideways}px`);
  assert.match(m.title, /releases|films|episodes/, `${label}: the title lost the full summary`);
  if (phone) {
    assert.ok(Math.abs(m.height - 40) <= 0.5, `${label}: the summary box is ${m.height}px, not the reserved 40px`);
    assert.ok(m.clockInside, `${label}: the updated clock is outside the summary box`);
  }
}

const setCalendarFilters = filters =>
  browser.evaluate(`localStorage.setItem("ct-cal-filters", ${JSON.stringify(JSON.stringify(filters))})`);

test("the calendar counts stay on screen under a long filter", async () => {
  const longFilter = { v: 2, scope: "all", type: "all", platform: "all", forYou: false, search: LONG_FILTER };
  const shortFilter = { ...longFilter, search: "" };
  await browser.width(390);
  await browser.navigate(base + "/");
  await setCalendarFilters(longFilter);
  await browser.navigate(base + "/calendar");
  let ready = await browser.waitFor("!!document.querySelector('#cal-summary .cal-sum-counts strong')", 30000);
  assert.ok(ready, "the calendar counts never arrived");
  for (const px of [320, 390, 430, 1440]) {
    await browser.width(px, px < 600, 900);
    await sleep(250);
    assertSummaryShown(await summaryState(), `long filter at ${px}px`, px < 600);
  }
  // The same box and the same second line with a short filter, where the first
  // line has room to spare.
  await browser.navigate(base + "/");
  await setCalendarFilters(shortFilter);
  await browser.navigate(base + "/calendar");
  ready = await browser.waitFor("!!document.querySelector('#cal-summary .cal-sum-counts strong')", 30000);
  assert.ok(ready, "the calendar counts never arrived with a short filter");
  for (const px of [320, 390, 430]) {
    await browser.width(px, true, 900);
    await sleep(250);
    assertSummaryShown(await summaryState(), `short filter at ${px}px`, true);
  }
  // The admin page embeds the same calendar, and the nowrap counts row there
  // widened the submit grid by 5px at 320px before its track was capped.
  await browser.navigate(base + "/");
  await browser.evaluate("sessionStorage.setItem('ct_admin_session', '1')");
  await setCalendarFilters(longFilter);
  await browser.navigate(base + "/admin");
  ready = await browser.waitFor("!!document.querySelector('#admin-entry-form') && !!document.querySelector('#cal-summary .cal-sum-counts strong')", 30000);
  assert.ok(ready, "the admin page's embedded calendar did not render its counts");
  await browser.width(320, true, 900);
  await sleep(300);
  const admin = await summaryState();
  assert.ok(admin.sideways <= 1, `the admin page scrolls sideways by ${admin.sideways}px at 320px`);
  assert.ok(
    admin.left >= -0.5 && admin.right <= admin.viewport + 0.5,
    `the admin summary spans ${admin.left}..${admin.right} in ${admin.viewport}px`,
  );
  assert.ok(admin.countsInside && !admin.countsClip, "the admin's counts are not fully inside the summary");
});

test("the calendar loads only the widgets it draws", async () => {
  await browser.width(390, true, 900);
  await browser.navigate(base + "/calendar");
  const ready = await browser.waitFor("!!document.querySelector('#cal-plat')", 20000);
  assert.ok(ready, "the calendar shell painted");
  // The idle pass used to fetch all twelve kits. Give it time to prove it does not.
  await sleep(2500);
  const scripts = await browser.evaluate(
    "performance.getEntriesByType('resource').map(e => e.name).filter(n => /\\.js(\\?|$)/.test(n))",
  );
  for (const unused of ["analytics-chart.js", "timeline-calendar.js", "swipe-row.js", "stepper.js", "slide-commit.js", "inline-table.js"]) {
    assert.ok(!scripts.some(url => url.endsWith(unused)), `the calendar must not load ${unused}`);
  }
  for (const used of ["glide-select.js", "jelly-radio.js", "rubber-segment.js", "dynamic-button.js"]) {
    assert.ok(scripts.some(url => url.endsWith(used)), `the calendar loads ${used}`);
  }
});

test("a row with no title or no year is said in one line, and no figure changes", async () => {
  // The fixture gains one row that cannot be drawn: no year. mapRows drops it
  // and always did; what it did not do was say so. The six readable rows must
  // still be the six rows the Data view shows.
  const noteLine = `(() => {
    const el = document.getElementById('dropped-note');
    return el ? { hidden: el.hidden, text: el.textContent.trim() } : null;
  })()`;
  server.state.rows = [...ROWS, {
    _row: 99, Name: "Broken Row", Season: "", Type: "Series", "Details/Genre": "Drama",
    Platform: "Netflix", "Episode Count": "5", Screentime: "200", "Watch Date": "1-May-26",
    Month: "May", Year: "",
  }];
  try {
    await browser.width(390, true, 900);
    browser.clearConsole();
    await browser.navigate(base + "/data");
    const ready = await browser.waitFor("!!document.querySelector('#dat-table')", 15000);
    assert.ok(ready, "the Data view painted");

    const note = await browser.evaluate(noteLine);
    assert.ok(note, "the shell carries the one line");
    assert.equal(note.hidden, false, "the line shows when a row was dropped");
    assert.equal(
      note.text,
      "1 row is not shown: it has no title or no year. The browser console names it.",
      "the line gives the count and the reason",
    );
    const shown = await browser.evaluate("document.querySelectorAll('#dat-table tbody tr').length");
    assert.equal(shown, ROWS.length, "the readable rows are still the rows the table shows");
    assert.ok(
      browser.consoleLines().some(line => line.includes("Watchlist rows not shown (no title or no year): 1")),
      `the console names the drop; it said ${JSON.stringify(browser.consoleLines().slice(0, 5))}`,
    );

    // The same six rows, with nothing dropped: the line has nothing to say.
    server.state.rows = ROWS;
    await browser.navigate(base + "/data");
    await browser.waitFor("!!document.querySelector('#dat-table')", 15000);
    const quiet = await browser.evaluate(noteLine);
    assert.equal(quiet.hidden, true, "a complete list shows no line");
    assert.equal(quiet.text, "", "the line is empty");
  } finally {
    server.state.rows = ROWS;
  }
});
