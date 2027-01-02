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
  if (pathname === "/.netlify/functions/calendar") return { ...CALENDAR, warnings: state.calendarWarnings || [] };
  if (pathname === "/.netlify/functions/admin-entry" && body && body.action === "delete") {
    state.rows = state.rows.filter(row => row._row !== Number(body.row));
    return { rowNumber: Number(body.row) };
  }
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
  const state = { suggestions: [], rows: ROWS, calendarWarnings: [] };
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

  // A real pointer press/release, not element.click(): pointer capture and
  // click retargeting only show up when the browser routes the whole gesture.
  async function click(x, y) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    await sleep(100);
  }

  return {
    evaluate, waitFor, navigate, width, click,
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

test("the nav wraps without sideways scroll at 390, 768 and 1280 and keeps every tab", async () => {
  for (const [px, mobile] of [[390, true], [768, false], [1280, false]]) {
    await browser.width(px, mobile, 900);
    await browser.navigate(base + "/current");
    assert.ok(await browser.waitFor("document.querySelectorAll('.nav-tab').length === 8", 12000), "the eight app tabs never rendered");
    // The active underline fades in over 150ms (border-color transition). Measure
    // after it settles so a fast navigation cannot catch the marker at alpha 0.
    await sleep(250);
    const m = await browser.evaluate(`(() => {
      const nav = document.querySelector('nav');
      const strip = document.querySelector('.nav-tabs');
      const sr = strip.getBoundingClientRect();
      const nr = nav.getBoundingClientRect();
      return {
        client: document.documentElement.clientWidth,
        navScroll: nav.scrollWidth,
        navClient: nav.clientWidth,
        stripScroll: strip.scrollWidth,
        stripClient: strip.clientWidth,
        stripLeft: sr.left,
        stripRight: sr.right,
        wrap: getComputedStyle(strip).flexWrap,
        tabs: [...document.querySelectorAll('.nav-tab')].map(el => {
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return {
            text: el.textContent.replace(/\\s+/g, ' ').trim(),
            href: el.getAttribute('href'),
            display: cs.display,
            visibility: cs.visibility,
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
            active: el.classList.contains('active'),
            ariaCurrent: el.getAttribute('aria-current'),
            borderBottom: cs.borderBottomColor,
            borderBottomWidth: parseFloat(cs.borderBottomWidth),
          };
        }),
      };
    })()`);
    assert.ok(m.stripScroll <= m.stripClient + 1, `the tab strip scrolls sideways at ${px}px: ${m.stripScroll} in ${m.stripClient}`);
    assert.ok(m.navScroll <= m.navClient + 1, `the nav scrolls sideways at ${px}px: ${m.navScroll} in ${m.navClient}`);
    if (px < 900) assert.equal(m.wrap, "wrap", `the tablet nav should wrap its tabs at ${px}px`);
    assert.equal(m.tabs.length, 8, `the nav lost a tab at ${px}px`);
    for (const tab of m.tabs) {
      assert.equal(tab.display, "flex", `${tab.text} is hidden at ${px}px`);
      assert.notEqual(tab.visibility, "hidden", `${tab.text} is invisible at ${px}px`);
      assert.ok(tab.right > tab.left && tab.bottom > tab.top, `${tab.text} has no box at ${px}px`);
      assert.ok(tab.left >= -0.5 && tab.right <= m.client + 0.5, `${tab.text} is off screen at ${px}px: ${tab.left}..${tab.right} in ${m.client}`);
      assert.ok(tab.left >= m.stripLeft - 0.5 && tab.right <= m.stripRight + 0.5, `${tab.text} spills out of the tab strip at ${px}px`);
    }
    const active = m.tabs.filter(tab => tab.active);
    assert.equal(active.length, 1, `the nav does not have one active tab at ${px}px`);
    assert.equal(active[0].ariaCurrent, "page", `the active tab is not marked for assistive tech at ${px}px`);
    assert.ok(active[0].borderBottomWidth >= 2 && active[0].borderBottom !== "rgba(0, 0, 0, 0)", `the active tab has no visible marker at ${px}px`);
  }
});

test("no visible text is under 12px and no label carries uppercase tracking", async () => {
  const pages = [
    ["/", ".readme-hero"], ["/current", ".kpi-row"], ["/data", "#dat-table"],
    ["/timeline", ".page-header"], ["/calendar", "#cal-plat"], ["/suggestions", ".page-header"],
    ["/submit", "#suggestion-form"], ["/admin", "#admin-login-form"], ["/about", ".doc-main"],
    ["/help", ".doc-main"], ["/press", ".doc-main"],
  ];
  for (const px of [390, 768, 1280]) {
    await browser.width(px, px < 600, 900);
    for (const [path, ready] of pages) {
      await browser.navigate(base + path);
      assert.ok(await browser.waitFor(`!!document.querySelector(${JSON.stringify(ready)})`, 15000), `${path}: ${ready} never appeared at ${px}px`);
      const m = await browser.evaluate(`(() => {
        const under = [];
        const upper = [];
        for (const el of document.querySelectorAll('body *')) {
          let text = '';
          for (const n of el.childNodes) if (n.nodeType === 3) text += n.nodeValue;
          text = text.replace(/\\s+/g, ' ').trim();
          if (!text) continue;
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          if (!r || r.width <= 0 || r.height <= 0) continue;
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) === 0) continue;
          if (el.closest('.sr-only, .skip-link, .icon-sprite, .gn-goo, .gn-svg, script, style, noscript, template')) continue;
          if (r.bottom < 0 || r.right < 0) continue;
          const size = parseFloat(cs.fontSize);
          const label = el.tagName.toLowerCase() + (el.className && el.className.baseVal !== undefined ? '.' + el.className.baseVal : el.className ? '.' + String(el.className).split(' ').slice(0, 2).join('.') : '');
          if (size < 11.999) under.push(label + ' ' + size + 'px: ' + text.slice(0, 50));
          const spacing = cs.letterSpacing;
          if (cs.textTransform === 'uppercase' && spacing !== 'normal' && Math.abs(parseFloat(spacing)) > 0.01) upper.push(label + ': ' + text.slice(0, 50));
        }
        return { under, upper };
      })()`);
      assert.deepEqual(m.under, [], `${path} at ${px}px has visible text under 12px`);
      assert.deepEqual(m.upper, [], `${path} at ${px}px still has uppercase-tracked labels: ${m.upper.join(' | ')}`);
    }
  }
});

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

test("the admin date picker opens, selects, clears and keeps the ISO value format", async () => {
  await browser.width(1280, false, 900);
  await browser.navigate(base + "/");
  await browser.evaluate("sessionStorage.setItem('ct_admin_session', '1')");
  await browser.navigate(base + "/admin");
  assert.ok(
    await browser.waitFor("!!document.querySelector('#admin-entry-form') && !!document.querySelector('#admin-date.ct-date__native') && !!document.querySelector('#admin-date-trigger')", 20000),
    "the admin date picker never enhanced the Watch Date field",
  );
  await sleep(200);

  const setup = await browser.evaluate(`(() => {
    const el = document.getElementById('admin-date');
    window.__dpEvents = [];
    ['input', 'change'].forEach(type => el.addEventListener(type, () => window.__dpEvents.push(type)));
    el.value = '2025-01-15';
    const label = document.querySelector('label[for="admin-date-trigger"]');
    return {
      value: el.value,
      name: el.name,
      type: el.type,
      required: el.required,
      formValue: new FormData(document.getElementById('admin-entry-form')).get('watchDate'),
      triggerText: document.querySelector('#admin-date-trigger .ct-date__value').textContent,
      labelText: label ? label.textContent : '',
    };
  })()`);
  assert.equal(setup.value, '2025-01-15', 'the native input keeps the ISO value');
  assert.equal(setup.name, 'watchDate', 'the field name is unchanged');
  assert.equal(setup.type, 'date', 'the native date input stays a date input');
  assert.equal(setup.required, true, 'the native input stays required');
  assert.equal(setup.formValue, '2025-01-15', 'FormData submits the native ISO format');
  assert.equal(setup.triggerText, '15 Jan 2025', 'the trigger shows the readable date');
  assert.match(setup.labelText, /Watch Date/, 'the label is associated with the trigger');

  // Opening from the keyboard with Enter.
  await browser.evaluate(`(() => {
    const t = document.getElementById('admin-date-trigger');
    t.focus();
    t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    return true;
  })()`);
  assert.ok(await browser.waitFor("(() => { const p = document.querySelector('.ct-date__popover'); return !!p && !p.hidden; })()", 2000), "Enter on the trigger did not open the picker");
  const opened = await browser.evaluate(`(() => {
    const t = document.getElementById('admin-date-trigger');
    const p = document.querySelector('.ct-date__popover');
    return {
      expanded: t.getAttribute('aria-expanded'),
      role: p.getAttribute('role'),
      modal: p.getAttribute('aria-modal'),
      label: p.getAttribute('aria-label'),
      focusInside: p.contains(document.activeElement),
      active: document.activeElement ? document.activeElement.getAttribute('data-date') : '',
      selected: p.querySelector('.ct-date__day.is-selected') ? p.querySelector('.ct-date__day.is-selected').getAttribute('data-date') : '',
      selectedCell: p.querySelector('td[aria-selected="true"] .ct-date__day') ? p.querySelector('td[aria-selected="true"] .ct-date__day').getAttribute('data-date') : '',
      month: p.querySelector('[data-role="month"]').value,
      year: p.querySelector('[data-role="year"]').value,
      todayMarked: p.querySelectorAll('.ct-date__day[aria-current="date"]').length,
    };
  })()`);
  assert.equal(opened.expanded, 'true', 'the trigger reports expanded');
  assert.equal(opened.role, 'dialog', 'the popover is a dialog');
  assert.equal(opened.modal, 'false', 'the popover is non-modal');
  assert.equal(opened.label, 'Choose Watch Date', 'the dialog has a readable label');
  assert.equal(opened.focusInside, true, 'focus moves into the calendar');
  assert.equal(opened.active, '2025-01-15', 'focus lands on the selected day');
  assert.equal(opened.selected, '2025-01-15', 'the value day is marked selected');
  assert.equal(opened.selectedCell, '2025-01-15', 'the selected grid cell is announced');
  assert.equal(opened.month, '0', 'the picker opens on the value month');
  assert.equal(opened.year, '2025', 'the picker opens on the value year');
  assert.ok(opened.todayMarked <= 1, 'at most one day is marked as today');

  // Jump by month and year with the header selects.
  const jumped = await browser.evaluate(`(() => {
    const p = document.querySelector('.ct-date__popover');
    const m = p.querySelector('[data-role="month"]');
    m.value = '11';
    m.dispatchEvent(new Event('change', { bubbles: true }));
    const y = p.querySelector('[data-role="year"]');
    y.value = '2024';
    y.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      gridLabel: p.querySelector('.ct-date__table').getAttribute('aria-label'),
      activeDay: p.querySelector('.ct-date__day[tabindex="0"]').getAttribute('data-date'),
      month: m.value,
      year: y.value,
    };
  })()`);
  assert.equal(jumped.gridLabel, 'December 2024', 'the grid follows the month and year jump');
  assert.equal(jumped.activeDay, '2024-12-15', 'jumping months keeps the day of month');
  assert.equal(jumped.month, '11', 'the month select follows the view');
  assert.equal(jumped.year, '2024', 'the year select follows the view');

  // Day focus, arrows, Page Up/Down, Shift+Page Down and Enter.
  const keyStep = async (key, shiftKey = false) => browser.evaluate(`(() => {
    const el = document.activeElement;
    el.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, shiftKey: ${shiftKey}, bubbles: true, cancelable: true }));
    return document.activeElement ? document.activeElement.getAttribute('data-date') : '';
  })()`);
  await browser.evaluate("document.querySelector('.ct-date__day[tabindex=\"0\"]').focus(); true");
  assert.equal(await keyStep('ArrowRight'), '2024-12-16', 'ArrowRight moves one day forward');
  assert.equal(await keyStep('ArrowDown'), '2024-12-23', 'ArrowDown moves one week forward');
  assert.equal(await keyStep('PageDown'), '2025-01-23', 'PageDown moves one month forward');
  assert.equal(await keyStep('PageDown', true), '2026-01-23', 'Shift+PageDown moves one year forward');
  assert.equal(await keyStep('PageUp'), '2025-12-23', 'PageUp moves one month back');

  // Tab is contained in the dialog and wraps at both ends.
  const tabState = await browser.evaluate(`(() => {
    const p = document.querySelector('.ct-date__popover');
    const last = p.querySelector('[data-action="today"]');
    last.focus();
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    const wrapped = document.activeElement;
    const wrappedLabel = wrapped.getAttribute('aria-label');
    wrapped.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    return { wrappedLabel, backLabel: document.activeElement.getAttribute('data-action') || '' };
  })()`);
  assert.equal(tabState.wrappedLabel, 'Previous month', 'Tab from the last action wraps to the first control');
  assert.equal(tabState.backLabel, 'today', 'Shift+Tab from the first control wraps to the last');

  // Return to the active day and select it with Enter.
  await browser.evaluate("document.querySelector('.ct-date__day[tabindex=\"0\"]').focus(); true");
  await keyStep('Enter');
  const selected = await browser.evaluate(`(() => {
    const el = document.getElementById('admin-date');
    const t = document.getElementById('admin-date-trigger');
    const p = document.querySelector('.ct-date__popover');
    return {
      value: el.value,
      formValue: new FormData(document.getElementById('admin-entry-form')).get('watchDate'),
      triggerText: t.querySelector('.ct-date__value').textContent,
      expanded: t.getAttribute('aria-expanded'),
      hidden: p.hidden,
      focusId: document.activeElement ? document.activeElement.id : '',
      events: window.__dpEvents.slice(),
      live: document.querySelector('.ct-date__live').textContent,
    };
  })()`);
  assert.equal(selected.value, '2025-12-23', 'Enter selects the active ISO date');
  assert.equal(selected.formValue, '2025-12-23', 'the form still submits the ISO date');
  assert.equal(selected.triggerText, '23 Dec 2025', 'the trigger shows the selected date');
  assert.equal(selected.expanded, 'false', 'the trigger reports collapsed after selection');
  assert.equal(selected.hidden, true, 'selection closes the popover');
  assert.equal(selected.focusId, 'admin-date-trigger', 'selection returns focus to the trigger');
  assert.deepEqual(selected.events, ['input', 'change'], 'selection fires input and change once');
  assert.equal(selected.live, 'Watch Date set to Tuesday, 23 December 2025', 'selection is announced');

  // Escape closes without changing the value and returns focus.
  await browser.evaluate("document.getElementById('admin-date-trigger').click(); true");
  assert.ok(await browser.waitFor("!document.querySelector('.ct-date__popover').hidden", 2000), 'the picker did not reopen');
  const escaped = await browser.evaluate(`(() => {
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return {
      value: document.getElementById('admin-date').value,
      hidden: document.querySelector('.ct-date__popover').hidden,
      expanded: document.getElementById('admin-date-trigger').getAttribute('aria-expanded'),
      focusId: document.activeElement ? document.activeElement.id : '',
    };
  })()`);
  assert.equal(escaped.value, '2025-12-23', 'Escape keeps the chosen value');
  assert.equal(escaped.hidden, true, 'Escape closes the popover');
  assert.equal(escaped.expanded, 'false', 'Escape resets the expanded state');
  assert.equal(escaped.focusId, 'admin-date-trigger', 'Escape returns focus to the trigger');

  // Clear resets the native value and keeps the ISO contract empty.
  const beforeClear = await browser.evaluate("window.__dpEvents.length");
  await browser.evaluate("document.getElementById('admin-date-trigger').click(); true");
  assert.ok(await browser.waitFor("!document.querySelector('.ct-date__popover').hidden", 2000), 'the picker did not open for Clear');
  const cleared = await browser.evaluate(`(() => {
    document.querySelector('.ct-date__popover [data-action="clear"]').click();
    return {
      value: document.getElementById('admin-date').value,
      formValue: new FormData(document.getElementById('admin-entry-form')).get('watchDate'),
      triggerText: document.querySelector('#admin-date-trigger .ct-date__value').textContent,
      hidden: document.querySelector('.ct-date__popover').hidden,
      focusId: document.activeElement ? document.activeElement.id : '',
      events: window.__dpEvents.length,
      live: document.querySelector('.ct-date__live').textContent,
    };
  })()`);
  assert.equal(cleared.value, '', 'Clear empties the native value');
  assert.equal(cleared.formValue, '', 'Clear submits an empty value, not a formatted string');
  assert.equal(cleared.triggerText, 'Select date', 'Clear restores the placeholder');
  assert.equal(cleared.hidden, true, 'Clear closes the popover');
  assert.equal(cleared.focusId, 'admin-date-trigger', 'Clear returns focus to the trigger');
  assert.equal(cleared.events, beforeClear + 2, 'Clear fires input and change once');
  assert.equal(cleared.live, 'Watch Date cleared', 'Clear is announced');

  // Today selects the local calendar day in ISO format.
  const todayISO = await browser.evaluate(`(() => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  })()`);
  await browser.evaluate("document.getElementById('admin-date-trigger').click(); true");
  await browser.waitFor("!document.querySelector('.ct-date__popover').hidden", 2000);
  const todayPicked = await browser.evaluate(`(() => {
    document.querySelector('.ct-date__popover [data-action="today"]').click();
    return {
      value: document.getElementById('admin-date').value,
      triggerText: document.querySelector('#admin-date-trigger .ct-date__value').textContent,
      hidden: document.querySelector('.ct-date__popover').hidden,
      focusId: document.activeElement ? document.activeElement.id : '',
    };
  })()`);
  assert.equal(todayPicked.value, todayISO, 'Today selects the local date as ISO');
  assert.match(todayPicked.triggerText, /^\d{1,2} [A-Z][a-z]{2} \d{4}$/, 'Today shows a readable date');
  assert.equal(todayPicked.hidden, true, 'Today closes the popover');
  assert.equal(todayPicked.focusId, 'admin-date-trigger', 'Today returns focus to the trigger');

  // The real form handler posts watchDate in the native ISO format.
  await browser.evaluate(`(() => {
    const el = document.getElementById('admin-date');
    el.value = '2025-01-15';
    document.getElementById('admin-name').value = 'Picker Format Test';
    window.AdminWrite.send = function (payload) {
      window.__sentPayload = payload;
      return new Promise(function () {});
    };
    document.getElementById('admin-entry-form').requestSubmit();
    return true;
  })()`);
  assert.ok(await browser.waitFor("!!(window.__sentPayload && window.__sentPayload.watchDate)", 5000), "the admin form never reached AdminWrite.send");
  const payload = await browser.evaluate("({ watchDate: window.__sentPayload.watchDate, name: window.__sentPayload.name, type: window.__sentPayload.type })");
  assert.equal(payload.watchDate, '2025-01-15', 'the posted payload carries the ISO date');
  assert.equal(payload.name, 'Picker Format Test', 'the posted payload keeps the form fields');
  assert.equal(payload.type, 'Movie', 'the posted payload keeps the type');
});

test("the admin date picker stays inside the viewport at 390, 768 and 1280 in light and dark", async () => {
  await browser.width(390, true, 900);
  await browser.navigate(base + "/");
  await browser.evaluate("sessionStorage.setItem('ct_admin_session', '1')");
  await browser.navigate(base + "/admin");
  assert.ok(await browser.waitFor("!!document.querySelector('#admin-date-trigger')", 20000), "the admin date picker never rendered");
  await sleep(200);

  for (const dark of [false, true]) {
    for (const px of [390, 768, 1280]) {
      await browser.width(px, px < 1000, 900);
      const result = await browser.evaluate(`(() => {
        document.documentElement.classList.toggle('dark', ${dark});
        const trigger = document.getElementById('admin-date-trigger');
        const pop = document.querySelector('.ct-date__popover');
        trigger.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        trigger.click();
        const rect = pop.getBoundingClientRect();
        const cs = getComputedStyle(pop);
        const report = {
          hidden: pop.hidden,
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          width: rect.width,
          viewportW: document.documentElement.clientWidth,
          viewportH: window.innerHeight,
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
          parent: pop.parentElement ? pop.parentElement.tagName : '',
          position: cs.position,
          background: cs.backgroundColor,
          color: cs.color,
          triggerHeight: trigger.getBoundingClientRect().height,
          triggerWidth: trigger.getBoundingClientRect().width,
          cardWidth: document.querySelector('#admin-entry-form').parentElement.getBoundingClientRect().width,
        };
        trigger.click();
        return report;
      })()`);
      const label = `admin picker ${dark ? 'dark' : 'light'} at ${px}`;
      assert.equal(result.hidden, false, `${label}: the popover did not open`);
      assert.equal(result.parent, 'BODY', `${label}: the popover escapes the card on body`);
      assert.equal(result.position, 'fixed', `${label}: the popover uses fixed placement`);
      assert.ok(result.left >= -0.5 && result.right <= result.viewportW + 0.5, `${label}: horizontal clipping (${result.left.toFixed(1)}..${result.right.toFixed(1)} in ${result.viewportW})`);
      assert.ok(result.top >= -0.5 && result.bottom <= result.viewportH + 0.5, `${label}: vertical clipping (${result.top.toFixed(1)}..${result.bottom.toFixed(1)} in ${result.viewportH})`);
      assert.ok(result.scroll <= result.client + 1, `${label}: page scrolls sideways (${result.scroll} > ${result.client})`);
      assert.ok(result.triggerHeight >= 38, `${label}: trigger height ${result.triggerHeight}`);
      assert.ok(result.triggerWidth > 0 && result.triggerWidth <= result.cardWidth + 1, `${label}: trigger width ${result.triggerWidth} vs card ${result.cardWidth}`);
      assert.match(result.background, /rgb\(/, `${label}: popover has a background`);
    }
  }
  // The dark theme uses different resolved colours, not just the same light card.
  const colors = await browser.evaluate(`(() => {
    const pop = document.querySelector('.ct-date__popover');
    document.documentElement.classList.remove('dark');
    const lightBg = getComputedStyle(pop).backgroundColor;
    const lightInk = getComputedStyle(pop).color;
    document.documentElement.classList.add('dark');
    const darkBg = getComputedStyle(pop).backgroundColor;
    const darkInk = getComputedStyle(pop).color;
    document.documentElement.classList.remove('dark');
    return { lightBg, lightInk, darkBg, darkInk };
  })()`);
  assert.notEqual(colors.lightBg, colors.darkBg, 'the popover background flips with the theme');
  assert.notEqual(colors.lightInk, colors.darkInk, 'the popover text flips with the theme');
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
  assert.equal(desktop.gap, "32px", "the submit columns are not 32px apart");
  assert.ok(Math.abs(desktop.columnGap - 32) <= 1, `the form and sidebar sit ${desktop.columnGap}px apart`);
  assert.equal(desktop.pt, "24px", "the submit page adds more than 24px below the header");
  assert.equal(desktop.pb, "48px", "the submit page bottom padding is not the shared 48px");
  assert.ok(desktop.headerH <= 122, `the page header is ${desktop.headerH}px tall on desktop`);
  assert.equal(desktop.fieldMb, "16px", "form fields are not on the 16px rhythm");
  assert.ok(desktop.buttonH >= 40, `the submit button is ${desktop.buttonH}px tall`);
  assert.ok(desktop.sideways <= 1, `submit scrolls sideways by ${desktop.sideways}px at 1280`);

  await browser.width(768, false, 900);
  const tablet = await measure();
  assert.equal(tablet.cols.split(" ").length, 1, `the submit grid did not collapse to one column at 768: ${tablet.cols}`);
  assert.equal(tablet.gap, "32px", "the stacked submit blocks are not 32px apart");
  assert.ok(Math.abs(tablet.stackGap - 32) <= 1, `the sidebar starts ${tablet.stackGap}px below the form at 768`);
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
      lastRowCards: cards.filter(c => Math.abs(c.top - Math.max(...cards.map(card => card.top))) < 1).length,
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
  assert.equal(desktop.cardCount, 6, "the admin should show all six panels");
  assert.equal(desktop.firstRowCards, 2, "the first admin panel row should hold two panels");
  assert.equal(desktop.lastRowCards, 2, "the last admin panel row should hold Fill in zeros beside Missing fields");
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

test("an admin search row shows one clean action set and a readable title", async () => {
  const bodyRow = {
    _row: 98, Name: "The Body", Season: "S1", Type: "Series", "Details/Genre": "Drama",
    Platform: "Netflix", "Episode Count": "8", Screentime: "400", "Watch Date": "11-Dec-26",
    Month: "December", Year: "2026", Rating: "7.5",
  };
  server.state.rows = [...ROWS, bodyRow];
  try {
    for (const theme of ["light", "dark"]) {
      for (const [px, mobile, height] of [[390, true, 900], [768, false, 900], [1280, false, 900]]) {
        await browser.width(px, mobile, height);
        await browser.navigate(base + "/");
        await browser.evaluate(`
          localStorage.setItem('ct-theme', ${JSON.stringify(theme)});
          sessionStorage.setItem('ct_admin_session', '1');
        `);
        await browser.navigate(base + "/admin");
        assert.ok(
          await browser.waitFor("!!document.querySelector('#admin-entry-form')", 20000),
          `the admin form never rendered at ${px}px in ${theme}`,
        );
        await browser.evaluate(`(() => {
          const input = document.getElementById('admin-edit-search');
          input.value = 'the body';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`);
        assert.ok(
          await browser.waitFor("document.querySelectorAll('.admin-edit-item').length === 1 && !!document.querySelector('.sr-row .sr-pane .sr-action')", 12000),
          `the admin search row never appeared at ${px}px in ${theme}`,
        );
        await sleep(150);
        const m = await browser.evaluate(`(() => {
          const item = document.querySelector('.admin-edit-item');
          const wrap = item.closest('.sr-row');
          item.scrollIntoView({ block: 'center' });
          const rect = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
          const shown = el => {
            const cs = getComputedStyle(el), r = rect(el);
            return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
          };
          const hitAt = el => {
            const r = rect(el);
            const x = Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2));
            const y = Math.min(window.innerHeight - 1, Math.max(0, r.top + r.height / 2));
            return document.elementFromPoint(x, y);
          };
          const sources = [...item.querySelectorAll('.sr-source')].map(b => ({ text: b.textContent.trim(), shown: shown(b), display: getComputedStyle(b).display }));
          const pane = [...wrap.querySelectorAll('.sr-pane .sr-action')].map(b => ({ text: b.textContent.trim(), hit: hitAt(b) === b }));
          const actions = [...item.querySelectorAll('.admin-edit-actions button')].filter(shown).map(b => b.textContent.trim());
          const menu = item.querySelector('.admin-menu-btn');
          const nameEl = item.querySelector('.admin-name-btn') || item.querySelector('.admin-edit-name');
          const actionsBox = item.querySelector('.admin-edit-actions');
          return {
            theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
            closed: !wrap.classList.contains('is-open'),
            sources,
            pane,
            actions,
            menuShown: !!menu && shown(menu),
            menuRight: menu ? rect(menu).right : null,
            itemRight: rect(item).right,
            actionsLeft: actionsBox ? rect(actionsBox).left : null,
            name: nameEl ? nameEl.textContent.trim() : '',
            nameClip: nameEl ? nameEl.scrollWidth - nameEl.clientWidth : null,
            nameRight: nameEl ? rect(nameEl).right : null,
            itemBg: getComputedStyle(item).backgroundColor,
            paneHit: pane.some(a => a.hit),
            sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          };
        })()`);
        const label = `${px}px in ${theme}`;
        assert.equal(m.theme, theme, `the ${theme} theme did not apply at ${label}`);
        assert.equal(m.closed, true, `the search row starts swiped open at ${label}`);
        assert.deepEqual(
          m.sources.filter(s => s.shown).map(s => s.text),
          ["Edit"],
          `only the Edit source button should be visible beside the menu at ${label}`,
        );
        assert.deepEqual(m.actions, ["Edit", ":"], `the row should show its Edit button and menu at ${label}: ${m.actions.join(", ")}`);
        assert.equal(m.menuShown, true, `the menu trigger is hidden at ${label}`);
        assert.equal(m.paneHit, false, `a swipe pane button shows through the closed row at ${label}`);
        assert.deepEqual(m.pane.map(a => a.text), ["Edit", "Delete"], `the swipe pane actions changed at ${label}`);
        assert.equal(m.name, "The Body", `the search row lost its title at ${label}`);
        assert.ok(m.nameClip <= 1, `the title is clipped by ${m.nameClip}px at ${label}`);
        assert.ok(m.nameRight <= m.actionsLeft + 0.5, `the title overlaps the row actions at ${label}`);
        assert.ok(m.menuRight <= m.itemRight + 0.5, `the menu button spills out of the search row at ${label}`);
        assert.notEqual(m.itemBg, "rgba(0, 0, 0, 0)", `the swipe surface is transparent at ${label}`);
        assert.ok(m.sideways <= 1, `the admin page scrolls sideways by ${m.sideways}px at ${label}`);

        await browser.evaluate("document.querySelector('.admin-edit-item .admin-menu-btn').click()");
        assert.ok(await browser.waitFor("!!document.querySelector('.im-menu')", 2000), `the row menu did not open at ${label}`);
        const menuItems = await browser.evaluate("[...document.querySelectorAll('.im-menu .im-item')].map(el => el.textContent.trim())");
        assert.deepEqual(menuItems, ["Edit", "Delete"], `the row menu actions changed at ${label}`);
        await browser.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
      }
    }
  } finally {
    server.state.rows = ROWS;
    await browser.evaluate("localStorage.removeItem('ct-theme'); sessionStorage.removeItem('ct_admin_session')");
  }
});

test("the Edit action on an admin search result is visible and loads the title into the form", async () => {
  const bodyRow = {
    _row: 98, Name: "The Body", Season: "S1", Type: "Series", "Details/Genre": "Drama",
    Platform: "Netflix", "Episode Count": "8", Screentime: "400", "Watch Date": "11-Dec-26",
    Month: "December", Year: "2026", Rating: "7.5",
  };
  server.state.rows = [...ROWS, bodyRow];
  try {
    for (const [px, mobile, height] of [[390, true, 900], [1280, false, 900]]) {
      await browser.width(px, mobile, height);
      await browser.navigate(base + "/");
      await browser.evaluate("sessionStorage.setItem('ct_admin_session', '1')");
      await browser.navigate(base + "/admin");
      assert.ok(await browser.waitFor("!!document.querySelector('#admin-entry-form')", 20000), `the admin form never rendered at ${px}px`);
      await browser.evaluate(`(() => {
        const input = document.getElementById('admin-edit-search');
        input.value = 'the body';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      assert.ok(
        await browser.waitFor("document.querySelectorAll('.admin-edit-item').length === 1 && !!document.querySelector('.sr-row .admin-edit-btn')", 12000),
        `the admin search row never appeared at ${px}px`,
      );
      await sleep(200);
      const edit = await browser.evaluate(`(() => {
        const item = document.querySelector('.admin-edit-item');
        const btn = item.querySelector('.admin-edit-btn');
        const menu = item.querySelector('.admin-menu-btn');
        const shown = el => {
          if (!el) return false;
          const cs = getComputedStyle(el), r = el.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
        };
        window.scrollTo({ top: window.scrollY + item.getBoundingClientRect().top - window.innerHeight / 2, behavior: 'instant' });
        const r = btn.getBoundingClientRect();
        const hit = document.elementFromPoint(
          Math.min(window.innerWidth - 1, r.left + r.width / 2),
          Math.min(window.innerHeight - 1, r.top + r.height / 2),
        );
        return {
          text: btn.textContent.trim(),
          shown: shown(btn),
          hit: hit === btn || btn.contains(hit),
          menuShown: shown(menu),
          helper: document.querySelector('#admin-edit-search').closest('.submit-form-card').querySelector('.submit-sub').textContent,
        };
      })()`);
      assert.equal(edit.text, "Edit", `the visible row action is not named Edit at ${px}px`);
      assert.equal(edit.shown, true, `the Edit button is hidden on a search result at ${px}px`);
      assert.equal(edit.hit, true, `the Edit button cannot be clicked at ${px}px`);
      assert.equal(edit.menuShown, true, `the row menu button is hidden at ${px}px`);
      assert.match(edit.helper, /click Edit on a result/, `the helper text does not name the visible Edit button at ${px}px`);

      await browser.evaluate("document.querySelector('.admin-edit-item .admin-edit-btn').click()");
      assert.ok(
        await browser.waitFor("document.getElementById('admin-form-heading').textContent === 'Edit a Title'", 3000),
        `clicking Edit did not switch the form to edit mode at ${px}px`,
      );
      const form = await browser.evaluate(`({
        name: document.getElementById('admin-name').value,
        row: document.getElementById('admin-edit-row').textContent,
        submit: document.getElementById('admin-submit-btn').textContent,
        barHidden: document.getElementById('admin-edit-bar').hidden,
        sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      })`);
      assert.equal(form.name, "The Body", `Edit loaded the wrong title at ${px}px`);
      assert.equal(form.row, "98", `Edit loaded the wrong row at ${px}px`);
      assert.equal(form.submit, "Update Title", `the form did not switch to its Update action at ${px}px`);
      assert.equal(form.barHidden, false, `the editing bar stayed hidden at ${px}px`);
      assert.ok(form.sideways <= 1, `the admin page scrolls sideways by ${form.sideways}px after Edit at ${px}px`);

      await browser.evaluate("document.getElementById('admin-cancel-edit').click()");
      assert.ok(
        await browser.waitFor("document.getElementById('admin-form-heading').textContent === 'Add a Title'", 3000),
        `Cancel edit did not put the form back at ${px}px`,
      );
    }
  } finally {
    server.state.rows = ROWS;
    await browser.evaluate("sessionStorage.removeItem('ct_admin_session')");
  }
});

test("the Edit a Title flow offers Delete this title behind a confirm step", async () => {
  const bodyRow = {
    _row: 98, Name: "The Body", Season: "S1", Type: "Series", "Details/Genre": "Drama",
    Platform: "Netflix", "Episode Count": "8", Screentime: "400", "Watch Date": "11-Dec-26",
    Month: "December", Year: "2026", Rating: "7.5",
  };
  server.state.rows = [...ROWS, bodyRow];
  const loadEdit = async px => {
    await browser.evaluate("sessionStorage.setItem('ct_admin_session', '1')");
    await browser.navigate(base + "/admin");
    assert.ok(await browser.waitFor("!!document.querySelector('#admin-entry-form')", 20000), `the admin form never rendered at ${px}px`);
    await browser.evaluate(`(() => {
      const input = document.getElementById('admin-edit-search');
      input.value = 'the body';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    assert.ok(
      await browser.waitFor("document.querySelectorAll('.admin-edit-item').length === 1 && !!document.querySelector('.admin-edit-item .admin-edit-btn')", 12000),
      `the admin search row never appeared at ${px}px`,
    );
    await browser.evaluate("document.querySelector('.admin-edit-item .admin-edit-btn').click()");
    assert.ok(
      await browser.waitFor("document.getElementById('admin-form-heading').textContent === 'Edit a Title'", 3000),
      `clicking Edit did not switch the form to edit mode at ${px}px`,
    );
  };
  try {
    for (const [px, mobile, height] of [[390, true, 900], [1280, false, 900]]) {
      await browser.width(px, mobile, height);
      await browser.navigate(base + "/");
      await loadEdit(px);
      await sleep(150);
      const button = await browser.evaluate(`(() => {
        const btn = document.getElementById('admin-delete-edit');
        const bar = document.getElementById('admin-edit-bar');
        const shown = el => {
          if (!el) return false;
          const cs = getComputedStyle(el), r = el.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
        };
        if (btn) window.scrollTo({ top: window.scrollY + btn.getBoundingClientRect().top - window.innerHeight / 2, behavior: 'instant' });
        let hit = false;
        if (btn) {
          const r = btn.getBoundingClientRect();
          const at = document.elementFromPoint(
            Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2)),
            Math.min(window.innerHeight - 1, Math.max(0, r.top + r.height / 2)),
          );
          hit = at === btn || btn.contains(at);
        }
        return {
          exists: !!btn,
          text: btn ? btn.textContent.trim() : '',
          inBar: !!(btn && bar && bar.contains(btn)),
          shown: shown(btn),
          hit,
          cancelShown: shown(document.getElementById('admin-cancel-edit')),
          helper: document.querySelector('#admin-entry-form').closest('.submit-form-card').querySelector('.submit-sub').textContent,
          sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      })()`);
      assert.equal(button.exists, true, `no Delete button in the editing bar at ${px}px`);
      assert.equal(button.text, "Delete this title", `the button does not say what it deletes at ${px}px`);
      assert.equal(button.inBar, true, `the Delete button is not in the editing bar at ${px}px`);
      assert.equal(button.shown, true, `the Delete button is hidden in edit mode at ${px}px`);
      assert.equal(button.hit, true, `the Delete button cannot be clicked at ${px}px`);
      assert.equal(button.cancelShown, true, `Cancel edit left the editing bar at ${px}px`);
      assert.match(button.helper, /Delete this title/, `the edit-mode helper text does not name Delete at ${px}px`);
      assert.ok(button.sideways <= 1, `the admin page scrolls sideways by ${button.sideways}px in edit mode at ${px}px`);

      // First open the confirm step and cancel: nothing may be deleted.
      await browser.evaluate("document.getElementById('admin-delete-edit').click()");
      assert.ok(await browser.waitFor("!!document.querySelector('.sc-sheet')", 3000), `the Delete confirm step never opened at ${px}px`);
      const ask = await browser.evaluate(`({
        title: (document.getElementById('sc-title') || {}).textContent || '',
        label: (document.querySelector('.sc-sheet .sc-label') || {}).textContent || '',
        cancel: !!document.querySelector('.sc-sheet .sc-cancel'),
      })`);
      assert.equal(ask.title, 'Delete "The Body"?', `the confirm step names the title at ${px}px`);
      assert.equal(ask.label, "Slide to delete", `the confirm step carries the slide gesture at ${px}px`);
      assert.equal(ask.cancel, true, `the confirm step can be cancelled at ${px}px`);
      await browser.evaluate("document.querySelector('.sc-sheet .sc-cancel').click()");
      assert.ok(await browser.waitFor("!document.querySelector('.sc-sheet')", 3000), `the confirm step never closed at ${px}px`);
      await sleep(200);
      const afterCancel = await browser.evaluate(`({
        heading: document.getElementById('admin-form-heading').textContent,
        name: document.getElementById('admin-name').value,
        row: document.getElementById('admin-edit-row').textContent,
        stillListed: !!document.querySelector('.admin-edit-item .admin-edit-btn'),
      })`);
      assert.equal(afterCancel.heading, "Edit a Title", `cancelling the confirm step left edit mode at ${px}px`);
      assert.equal(afterCancel.name, "The Body");
      assert.equal(afterCancel.row, "98");
      assert.equal(afterCancel.stillListed, true, `cancelling the confirm step removed the row at ${px}px`);
      assert.ok(server.state.rows.some(row => row._row === 98), `cancelling the confirm step deleted the row at ${px}px`);

      // Then complete the gesture with the keyboard: Enter arms, Enter confirms.
      await browser.evaluate("document.getElementById('admin-delete-edit').click()");
      assert.ok(await browser.waitFor("!!document.querySelector('.sc-sheet .sc-track')", 3000), `the confirm step never opened again at ${px}px`);
      await browser.evaluate(`(() => {
        const track = document.querySelector('.sc-sheet .sc-track');
        track.focus();
        track.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        document.querySelector('.sc-sheet .sc-track').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        return true;
      })()`);
      assert.ok(
        await browser.waitFor("document.getElementById('admin-entry-msg') && document.getElementById('admin-entry-msg').textContent.includes('Title deleted (#98)')", 6000),
        `the confirmed Delete did not report the deleted row at ${px}px: ${JSON.stringify(await browser.evaluate("document.getElementById('admin-entry-msg') ? document.getElementById('admin-entry-msg').textContent : 'no message'"))}`,
      );
      assert.equal(server.state.rows.some(row => row._row === 98), false, `the confirmed Delete did not delete row #98 at ${px}px`);
      assert.ok(await browser.waitFor("document.getElementById('admin-form-heading') && document.getElementById('admin-form-heading').textContent === 'Add a Title'", 8000), `the page did not return to the Add form after the delete at ${px}px`);
      // Put the fixture row back for the next width.
      server.state.rows = [...ROWS, bodyRow];
    }
  } finally {
    server.state.rows = ROWS;
    await browser.evaluate("sessionStorage.removeItem('ct_admin_session')");
  }
});

test("a real mouse click reaches the action buttons inside an admin search row", async () => {
  const bodyRow = {
    _row: 98, Name: "The Body", Season: "S1", Type: "Series", "Details/Genre": "Drama",
    Platform: "Netflix", "Episode Count": "8", Screentime: "400", "Watch Date": "11-Dec-26",
    Month: "December", Year: "2026", Rating: "7.5",
  };
  server.state.rows = [...ROWS, bodyRow];
  try {
    await browser.width(1280, false, 900);
    await browser.navigate(base + "/");
    await browser.evaluate("sessionStorage.setItem('ct_admin_session', '1')");
    await browser.navigate(base + "/admin");
    assert.ok(await browser.waitFor("!!document.querySelector('#admin-entry-form')", 20000), "the admin form never rendered");
    await browser.evaluate(`(() => {
      const input = document.getElementById('admin-edit-search');
      input.value = 'the body';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    assert.ok(
      await browser.waitFor("document.querySelectorAll('.admin-edit-item').length === 1 && !!document.querySelector('.sr-row .sr-pane .sr-action')", 12000),
      "the admin search row never appeared",
    );
    await sleep(200);

    const rest = await browser.evaluate(`(() => {
      const item = document.querySelector('.admin-edit-item');
      const wrap = item.closest('.sr-row');
      const pane = wrap.querySelector('.sr-pane');
      const r = item.getBoundingClientRect();
      window.scrollTo({ top: window.scrollY + r.top - window.innerHeight / 2 });
      return { paneOpacity: getComputedStyle(pane).opacity };
    })()`);
    assert.equal(rest.paneOpacity, "0", "a closed swipe row leaves its action pane painted behind the surface");
    await sleep(400);

    const editAt = await browser.evaluate(`(() => {
      const btn = document.querySelector('.admin-edit-item .admin-edit-btn');
      const r = btn.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      return { x, y, hit: document.elementFromPoint(x, y) === btn };
    })()`);
    assert.equal(editAt.hit, true, "the Edit button is not under the pointer");
    await browser.click(editAt.x, editAt.y);
    assert.ok(
      await browser.waitFor("document.getElementById('admin-form-heading').textContent === 'Edit a Title'", 3000),
      "a real mouse click on Edit did not switch the form to edit mode",
    );
    await browser.evaluate("document.getElementById('admin-cancel-edit').click()");
    assert.ok(await browser.waitFor("document.getElementById('admin-form-heading').textContent === 'Add a Title'", 3000), "Cancel edit did not restore the form");

    await browser.evaluate(`(() => {
      const r = document.querySelector('.admin-edit-item .admin-name-btn').getBoundingClientRect();
      window.scrollTo({ top: window.scrollY + r.top - window.innerHeight / 2 });
      return true;
    })()`);
    await sleep(400);
    const nameAt = await browser.evaluate(`(() => {
      const btn = document.querySelector('.admin-edit-item .admin-name-btn');
      const q = btn.getBoundingClientRect();
      const x = q.left + q.width / 2, y = q.top + q.height / 2;
      const at = document.elementFromPoint(x, y);
      return { x, y, hit: at === btn || btn.contains(at), hitTag: at ? at.tagName + '.' + at.className : 'none' };
    })()`);
    assert.equal(nameAt.hit, true, `the title rename button is covered by ${nameAt.hitTag}`);
    await browser.click(nameAt.x, nameAt.y);
    assert.ok(
      await browser.waitFor("!!document.querySelector('.admin-name-edit input')", 3000),
      "a real mouse click on the title did not open the rename field",
    );
    await browser.evaluate("document.querySelector('.it-cancel').click(); true");
    assert.ok(await browser.waitFor("!document.querySelector('.admin-name-edit input')", 3000), "Cancel did not close the rename field");

    await browser.evaluate(`(() => {
      const r = document.querySelector('.admin-menu-btn').getBoundingClientRect();
      window.scrollTo({ top: window.scrollY + r.top - window.innerHeight / 2 });
      return true;
    })()`);
    await sleep(400);
    const menuAt = await browser.evaluate(`(() => {
      const btn = document.querySelector('.admin-menu-btn');
      const q = btn.getBoundingClientRect();
      const x = q.left + q.width / 2, y = q.top + q.height / 2;
      const at = document.elementFromPoint(x, y);
      return { x, y, hit: at === btn || btn.contains(at), hitTag: at ? at.tagName + '.' + at.className : 'none' };
    })()`);
    assert.equal(menuAt.hit, true, `the row menu button is covered by ${menuAt.hitTag}`);
    await browser.click(menuAt.x, menuAt.y);
    assert.ok(
      await browser.waitFor("document.querySelectorAll('[role=menu] [role=menuitem]').length === 2", 3000),
      "a real mouse click on the row menu button did not open the Edit/Delete menu",
    );
  } finally {
    server.state.rows = ROWS;
    await browser.evaluate("sessionStorage.removeItem('ct_admin_session')");
  }
});

test("the Edit button on an admin Missing fields row loads the title into the form", async () => {
  const missingRow = {
    _row: 97, Name: "Missing Fields Row", Season: "", Type: "Series", "Details/Genre": "",
    Platform: "", "Episode Count": "0", Screentime: "0", "Watch Date": "11-Dec-26",
    Month: "December", Year: "2026", Rating: "",
  };
  server.state.rows = [...ROWS, missingRow];
  try {
    for (const [px, mobile, height] of [[390, true, 900], [1280, false, 900]]) {
      await browser.width(px, mobile, height);
      await browser.navigate(base + "/");
      await browser.evaluate("sessionStorage.setItem('ct_admin_session', '1')");
      await browser.navigate(base + "/admin");
      assert.ok(await browser.waitFor("!!document.querySelector('#admin-entry-form')", 20000), `the admin form never rendered at ${px}px`);
      await browser.evaluate("document.getElementById('admin-missing-scan').click()");
      assert.ok(
        await browser.waitFor("document.querySelectorAll('#admin-missing-results .admin-missing-line').length === 2", 12000),
        `the Missing fields scan did not list the rows at ${px}px`,
      );
      await sleep(150);
      const row = await browser.evaluate(`(() => {
        const line = document.querySelector('.admin-missing-line[data-missing-row="97"]');
        const edit = line ? line.querySelector('.admin-missing-edit') : null;
        const fill = line ? line.querySelector('.admin-missing-one') : null;
        const shown = el => {
          if (!el) return false;
          const cs = getComputedStyle(el), r = el.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
        };
        if (line) window.scrollTo({ top: window.scrollY + line.getBoundingClientRect().top - window.innerHeight / 2, behavior: 'instant' });
        let hit = false;
        let atName = '';
        let hitBox = null;
        if (edit) {
          const r = edit.getBoundingClientRect();
          hitBox = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
          const at = document.elementFromPoint(
            Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2)),
            Math.min(window.innerHeight - 1, Math.max(0, r.top + r.height / 2)),
          );
          hit = at === edit || edit.contains(at);
          atName = at ? at.tagName + '.' + String(at.className || '').split(' ').join('.') : 'none';
        }
        return {
          editText: edit ? edit.textContent.trim() : '',
          editShown: shown(edit),
          editHit: hit,
          hitAt: atName,
          hitBox,
          fillShown: shown(fill),
          manual: !!line && !!line.querySelector('.admin-missing-manual-input[data-field="season"]'),
          autofill: (() => { const b = document.getElementById('admin-missing-autofill'); return b ? { disabled: b.disabled, text: b.textContent.trim() } : null; })(),
          sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      })()`);
      assert.equal(row.editText, "Edit", `the Missing fields row action is not named Edit at ${px}px`);
      assert.equal(row.editShown, true, `the Edit button is hidden on a Missing fields row at ${px}px`);
      assert.equal(row.editHit, true, `the Edit button cannot be clicked at ${px}px: ${row.hitAt} covers ${JSON.stringify(row.hitBox)}`);
      assert.equal(row.fillShown, true, `the Fill button left the Missing fields row at ${px}px`);
      assert.equal(row.manual, true, `the manual season input left the Missing fields row at ${px}px`);
      assert.ok(
        row.autofill && !row.autofill.disabled && /^Autofill and save all \(\d+\)$/.test(row.autofill.text),
        `the autofill button changed at ${px}px: ${JSON.stringify(row.autofill)}`,
      );
      assert.ok(row.sideways <= 1, `the admin page scrolls sideways by ${row.sideways}px at ${px}px`);

      await browser.evaluate("document.querySelector('.admin-missing-line[data-missing-row=\"97\"] .admin-missing-edit').click()");
      assert.ok(
        await browser.waitFor("document.getElementById('admin-form-heading').textContent === 'Edit a Title'", 3000),
        `clicking the Missing fields Edit did not switch the form to edit mode at ${px}px`,
      );
      const form = await browser.evaluate(`({
        name: document.getElementById('admin-name').value,
        row: document.getElementById('admin-edit-row').textContent,
        submit: document.getElementById('admin-submit-btn').textContent,
        barHidden: document.getElementById('admin-edit-bar').hidden,
        stillListed: !!document.querySelector('.admin-missing-line[data-missing-row="97"] .admin-missing-manual-save'),
        sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      })`);
      assert.equal(form.name, "Missing Fields Row", `Edit loaded the wrong title at ${px}px`);
      assert.equal(form.row, "97", `Edit loaded the wrong row at ${px}px`);
      assert.equal(form.submit, "Update Title", `the form did not switch to its Update action at ${px}px`);
      assert.equal(form.barHidden, false, `the editing bar stayed hidden at ${px}px`);
      assert.equal(form.stillListed, true, `the Missing fields manual Save buttons left after Edit at ${px}px`);
      assert.ok(form.sideways <= 1, `the admin page scrolls sideways by ${form.sideways}px after Edit at ${px}px`);

      await browser.evaluate("document.getElementById('admin-cancel-edit').click()");
      assert.ok(
        await browser.waitFor("document.getElementById('admin-form-heading').textContent === 'Add a Title'", 3000),
        `Cancel edit did not put the form back at ${px}px`,
      );
    }
  } finally {
    server.state.rows = ROWS;
    await browser.evaluate("sessionStorage.removeItem('ct_admin_session')");
  }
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
  assert.equal(current.gap, "32px");
  assert.ok(current.headerH <= 122, `current header is ${current.headerH}px tall`);

  await browser.navigate(base + "/data");
  assert.ok(await browser.waitFor("!!document.querySelector('#dat-table')", 15000), "data did not render");
  const data = await measure(".data-main");
  assert.equal(data.pt, "24px");
  assert.equal(data.pb, "48px");
  assert.equal(data.gap, "32px");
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
  // Measure after the month paints: while the first fetch is out the calendar
  // holds a taller screen on purpose (the .cal-waiting rule checked below).
  assert.ok(await browser.waitFor("!!document.querySelector('.cal-grid-body, .cal-agenda, .cal-year')", 15000), "calendar data did not paint");
  const cal = await measure(".cal-main");
  assert.equal(cal.pt, "24px");
  assert.equal(cal.pb, "48px");
  assert.equal(cal.gap, "32px");
  assert.equal(cal.minHeight, "320px", "the calendar keeps its loading floor after the month paints");
  assert.match(readFileSync(new URL("../styles.css", import.meta.url), "utf8"),
    /html body \.cal-main\.cal-waiting \{ min-height: calc\(100vh - 140px\) !important; min-height: calc\(100dvh - 140px\) !important; \}/,
    "the calendar holds the first screen while loading so the credits do not move");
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
    // Let the first calendar paint finish before opening the menu: its month
    // strip calls scrollIntoView when the data lands, and an open menu closes
    // on any page scroll. Opening mid-load tested the load order, not the menu.
    const settled = await browser.waitFor("(document.getElementById('cal-main') || { classList: { contains: () => true } }).classList.contains('cal-waiting') === false && !!document.querySelector('#cal-main').innerHTML.trim()", 12000);
    assert.ok(settled, "the calendar did not finish its first paint");
    // That first paint brings the active month tab into view; on a 500px tall
    // viewport that scrolls the page, and html sets scroll-behavior: smooth. An
    // open menu closes on any page scroll, so let the animated scroll stop first.
    await browser.evaluate(`new Promise(resolve => {
      let last = -1, still = 0;
      const id = setInterval(() => {
        const y = window.scrollY;
        if (y === last) { if (++still >= 4) { clearInterval(id); resolve(true); } }
        else { last = y; still = 0; }
      }, 50);
      setTimeout(() => { clearInterval(id); resolve(true); }, 1500);
    })`, true);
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

test("the calendar no-results note is visible with the empty wide grid", async () => {
  await browser.width(1280, false, 900);
  await browser.navigate(base + "/calendar");
  const ready = await browser.waitFor("!!document.querySelector('.cal-grid-body .cal-cell, .cal-agenda-day')", 15000);
  assert.ok(ready, "calendar data did not paint");
  await browser.evaluate(`(() => {
    const input = document.getElementById('cal-search');
    input.value = 'zzzzzz';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const empty = await browser.waitFor("!!document.querySelector('.cal-none') && !!document.querySelector('.cal-grid-body .cal-cell') && document.querySelectorAll('.cal-grid-body .cal-item').length === 0", 5000);
  assert.ok(empty, "the empty wide search state did not render");
  const wide = await browser.evaluate(`(() => {
    const none = document.querySelector('.cal-none');
    const grid = document.querySelector('.cal-grid');
    const nr = none.getBoundingClientRect(), gr = grid.getBoundingClientRect();
    return {
      scrollY: window.scrollY, innerHeight: window.innerHeight,
      display: getComputedStyle(none).display, top: nr.top, bottom: nr.bottom, height: nr.height,
      gridTop: gr.top, text: none.textContent.trim(),
      cells: document.querySelectorAll('.cal-grid-body .cal-cell').length,
    };
  })()`);
  assert.equal(wide.scrollY, 0, "the page must not need to scroll to show the message");
  assert.notEqual(wide.display, "none", ".cal-none is hidden on the wide layout");
  assert.ok(wide.height > 0, ".cal-none has no height");
  assert.ok(wide.top >= 0 && wide.bottom <= wide.innerHeight,
    `.cal-none sits outside the first screen: top ${Math.round(wide.top)}, bottom ${Math.round(wide.bottom)}, viewport ${wide.innerHeight}`);
  assert.ok(wide.top < wide.gridTop, `.cal-none sits below the grid top (${Math.round(wide.top)} vs ${Math.round(wide.gridTop)}); it must show with the empty grid`);
  assert.match(wide.text, /Nothing matches these filters/);
  assert.equal(wide.cells, 35, "the full empty month grid stays on screen");

  // The narrow agenda keeps its own empty-state at 390 and 768, and .cal-none stays hidden.
  for (const px of [390, 768]) {
    await browser.width(px, true, 900);
    await sleep(250);
    const narrow = await browser.evaluate(`(() => {
      const agenda = document.querySelector('.cal-agenda .empty-state');
      const none = document.querySelector('.cal-none');
      const ar = agenda ? agenda.getBoundingClientRect() : null;
      return {
        noneDisplay: none ? getComputedStyle(none).display : null,
        agendaVisible: !!agenda && getComputedStyle(agenda).display !== 'none' && ar.height > 0 && ar.top >= 0 && ar.top < window.innerHeight,
        agendaText: (agenda ? agenda.innerText : '').trim(),
      };
    })()`);
    assert.equal(narrow.noneDisplay, "none", `.cal-none must stay hidden at ${px}px`);
    assert.ok(narrow.agendaVisible, `the agenda empty-state must stay visible at ${px}px`);
    assert.match(narrow.agendaText, /Nothing matches these filters/, `the agenda message is missing at ${px}px`);
  }
});

test("the calendar shows API warnings as a partial-data notice", async () => {
  const warning = "Watchmode releases · rate limited (Watchmode allows 120 requests a minute)";
  try {
    // An empty warnings array must render no notice.
    server.state.calendarWarnings = [];
    await browser.width(1280, false, 900);
    await browser.navigate(base + "/calendar");
    assert.ok(await browser.waitFor("!!document.querySelector('.cal-grid-body .cal-cell')", 15000), "calendar data did not paint");
    await browser.evaluate("localStorage.removeItem('ct-theme')");
    await browser.navigate(base + "/calendar");
    assert.ok(await browser.waitFor("!!document.querySelector('.cal-grid-body .cal-cell')", 15000), "calendar data did not repaint");
    assert.equal(await browser.evaluate("document.querySelectorAll('.cal-warnings').length"), 0, "an empty warnings array must render no notice");

    // A stubbed non-empty warnings array, in the test server only, must render.
    server.state.calendarWarnings = [warning];
    for (const theme of ["light", "dark"]) {
      for (const [px, mobile] of [[390, true], [768, true], [1280, false]]) {
        await browser.width(px, mobile, 900);
        await browser.evaluate(`localStorage.setItem('ct-theme', ${JSON.stringify(theme)})`);
        await browser.navigate(base + "/calendar");
        const ready = await browser.waitFor("!!document.querySelector('.cal-warnings') && !!document.querySelector('.cal-grid-body .cal-cell, .cal-agenda-day')", 15000);
        assert.ok(ready, `${theme} ${px}px: the warning notice did not render`);
        await sleep(200);
        const m = await browser.evaluate(`(() => {
          const el = document.querySelector('.cal-warnings');
          const r = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          const parse = value => {
            const match = String(value).match(/rgba?\\(([^)]+)\\)/);
            if (!match) return null;
            const parts = match[1].split(',').map(v => parseFloat(v));
            return { r: parts[0], g: parts[1], b: parts[2] };
          };
          const lum = c => {
            const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
            return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
          };
          const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
          const bg = parse(style.backgroundColor);
          const heading = el.querySelector('strong'), item = el.querySelector('li');
          const shown = [...document.querySelectorAll('.cal-grid, .cal-agenda')].find(node => node.getBoundingClientRect().height > 0);
          return {
            theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
            display: style.display, visibility: style.visibility, opacity: Number(style.opacity),
            background: bg,
            heading: heading ? heading.innerText.trim() : '',
            headingContrast: heading && bg ? ratio(parse(getComputedStyle(heading).color), bg) : 0,
            itemContrast: item && bg ? ratio(parse(getComputedStyle(item).color), bg) : 0,
            items: [...el.querySelectorAll('li')].map(li => li.innerText.trim()),
            text: el.innerText.replace(/\\s+/g, ' ').trim(),
            top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height),
            width: Math.round(r.width), innerWidth, innerHeight,
            scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth,
            gridTop: shown ? Math.round(shown.getBoundingClientRect().top) : null,
          };
        })()`);
        const where = `${theme} ${px}px`;
        assert.equal(m.theme, theme, `${where}: theme did not apply`);
        assert.notEqual(m.display, "none", `${where}: the warning notice is hidden`);
        assert.equal(m.visibility, "visible", `${where}: the warning notice is not visible`);
        assert.ok(m.opacity > 0, `${where}: the warning notice has zero opacity`);
        assert.equal(m.heading, "Some release data may be partial.", `${where}: heading does not say the data may be partial`);
        assert.deepEqual(m.items, [warning], `${where}: the source warning text is missing or changed`);
        assert.match(m.text, /Watchmode releases · rate limited/, `${where}: the source is not named`);
        assert.ok(m.height > 0 && m.width > 0, `${where}: the warning notice has no size`);
        assert.ok(m.top >= 0 && m.bottom <= m.innerHeight, `${where}: warning notice is outside the first screen (top ${m.top}, bottom ${m.bottom}, viewport ${m.innerHeight})`);
        assert.ok(m.gridTop !== null && m.top < m.gridTop, `${where}: warning notice is below the calendar (${m.top} vs ${m.gridTop})`);
        assert.ok(m.scroll <= m.client + 1, `${where}: warning notice causes sideways scroll (${m.scroll} vs ${m.client})`);
        assert.ok(m.headingContrast >= 4.5, `${where}: heading contrast ${m.headingContrast.toFixed(2)} is below 4.5`);
        assert.ok(m.itemContrast >= 4.5, `${where}: source text contrast ${m.itemContrast.toFixed(2)} is below 4.5`);
      }
    }
  } finally {
    server.state.calendarWarnings = [];
    try { await browser.evaluate("localStorage.removeItem('ct-theme')"); } catch {}
  }
});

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

test("the Platform column lines up with its header and long platform names wrap inside the cell", async () => {
  // The wordmark row is the screenshot case: a small HBO mark before "HBO Max".
  // The icon row covers SVG marks. The Rating row has the same inline-flex + text
  // pattern: stars followed by the number. The two long names are the live rows
  // that used to run past the Platform cell at 390px; they must wrap inside it.
  server.state.rows = [
    { _row: 501, Name: "Platform Alignment", Season: "", Type: "Movie", "Details/Genre": "Drama", Platform: "HBO Max", "Episode Count": "0", Screentime: "120", "Watch Date": "11-Dec-26", Month: "December", Year: "2026", Rating: "7.8" },
    { _row: 502, Name: "Platform Alignment Two", Season: "", Type: "Series", "Details/Genre": "Drama", Platform: "Netflix", "Episode Count": "8", Screentime: "400", "Watch Date": "10-Dec-26", Month: "December", Year: "2026", Rating: "6.4" },
    { _row: 503, Name: "Platform Alignment Long", Season: "", Type: "Movie", "Details/Genre": "Drama", Platform: "Amazon Prime Video", "Episode Count": "0", Screentime: "130", "Watch Date": "9-Dec-26", Month: "December", Year: "2026", Rating: "7.1" },
    { _row: 504, Name: "Platform Alignment Longest", Season: "", Type: "Series", "Details/Genre": "Drama", Platform: "Universal+ Amazon Channel", "Episode Count": "6", Screentime: "300", "Watch Date": "8-Dec-26", Month: "December", Year: "2026", Rating: "6.8" },
  ];
  const LONG = new Set(["Amazon Prime Video", "Universal+ Amazon Channel"]);
  try {
    for (const [px, mobile] of [[1280, false], [390, true]]) {
      await browser.width(px, mobile, 900);
      await browser.navigate(base + "/data");
      const ready = await browser.waitFor("document.querySelectorAll('#dat-table tbody tr').length === 4", 15000);
      assert.ok(ready, `the Data table did not paint at ${px}px`);
      const m = await browser.evaluate(`(() => {
        const rect = r => ({ left: +r.left.toFixed(2), top: +r.top.toFixed(2), right: +r.right.toFixed(2), bottom: +r.bottom.toFixed(2), cy: +((r.top + r.bottom) / 2).toFixed(2), w: +r.width.toFixed(2) });
        const rangeRect = node => { const rg = document.createRange(); rg.selectNodeContents(node); return rg.getBoundingClientRect(); };
        const rangeLines = node => { const rg = document.createRange(); rg.selectNodeContents(node); return [...rg.getClientRects()].filter(r => r.width > 0 && r.height > 0).map(rect); };
        const ths = [...document.querySelectorAll('#dat-table thead th')];
        const pi = ths.findIndex(th => th.textContent.trim().startsWith('Platform'));
        const ri = ths.findIndex(th => th.textContent.trim().startsWith('Rating'));
        const thText = rangeRect(ths[pi]);
        const rows = [...document.querySelectorAll('#dat-table tbody tr')].map(tr => {
          const td = tr.children[pi];
          const tdBox = rect(td.getBoundingClientRect());
          const pm = td.querySelector('.pm');
          const label = [...td.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
          const rate = tr.children[ri];
          const stars = rate.querySelector('.rt-stars');
          const num = rate.querySelector('.rt-num') || rate.querySelector('.rt-na');
          return {
            labelText: label.textContent.trim(),
            tdOverflow: td.scrollWidth - td.clientWidth,
            tdBox,
            mark: rect(rangeRect(pm)),
            labelLines: rangeLines(label),
            stars: stars ? rect(rangeRect(stars)) : null,
            num: num ? rect(rangeRect(num)) : null,
          };
        });
        return { thLeft: +thText.left.toFixed(2), rows };
      })()`);
      assert.equal(m.rows.length, 4, `the Platform rows are present at ${px}px`);
      for (const row of m.rows) {
        assert.ok(
          Math.abs(row.mark.left - m.thLeft) <= 0.75,
          `${row.labelText} mark starts at ${row.mark.left}, header at ${m.thLeft} at ${px}px`,
        );
        assert.ok(row.labelLines.length >= 1, `${row.labelText} has no text box at ${px}px`);
        const firstLine = row.labelLines[0];
        assert.ok(
          Math.abs(row.mark.cy - firstLine.cy) <= 1.25,
          `${row.labelText} mark centre ${row.mark.cy} and first line centre ${firstLine.cy} differ at ${px}px`,
        );
        assert.ok(row.tdOverflow <= 0, `${row.labelText} cell overflows by ${row.tdOverflow}px at ${px}px`);
        for (const line of row.labelLines) {
          assert.ok(
            line.left >= row.tdBox.left - 0.5 && line.right <= row.tdBox.right + 0.5,
            `${row.labelText} line ${line.left}..${line.right} leaves its cell ${row.tdBox.left}..${row.tdBox.right} at ${px}px`,
          );
        }
        if (LONG.has(row.labelText)) {
          if (px === 390) {
            assert.ok(row.labelLines.length >= 2, `${row.labelText} did not wrap at 390px: ${row.labelLines.length} line(s)`);
          }
        } else {
          assert.equal(row.labelLines.length, 1, `${row.labelText} wraps onto more than one line at ${px}px`);
        }
        assert.ok(row.stars && row.num, `the rating cell has stars and a number at ${px}px`);
        assert.ok(
          Math.abs(row.stars.cy - row.num.cy) <= 1.25,
          `rating stars centre ${row.stars.cy} and number centre ${row.num.cy} differ at ${px}px`,
        );
      }
    }
  } finally {
    server.state.rows = ROWS;
  }
});

test("the Current Year By platform card shows an empty state when empty and bars when it has data", async () => {
  const year = String(new Date().getFullYear());
  const lastYear = String(Number(year) - 1);
  const rowsFor = value => ROWS.map(row => ({
    ...row,
    Year: value,
    "Watch Date": row["Watch Date"].replace(/-\d{2}$/, `-${value.slice(-2)}`),
  }));
  try {
    // Current year empty: the default fixture rows are last year.
    server.state.rows = rowsFor(lastYear);
    for (const [px, mobile] of [[390, true], [768, true], [1280, false]]) {
      await browser.width(px, mobile, 900);
      await browser.navigate(base + "/current");
      const ready = await browser.waitFor("!!document.querySelector('.plat-bars') && !!document.querySelector('.treemap .tm-empty')", 15000);
      assert.ok(ready, `${px}px: the Current Year cards did not render`);
      await sleep(120);
      const m = await browser.evaluate(`(() => {
        const bars = document.querySelector('.plat-bars');
        const empty = bars.querySelector('.tm-empty');
        const genreEmpty = document.querySelector('.treemap .tm-empty');
        const card = bars.closest('.chart-card');
        const style = el => {
          const cs = getComputedStyle(el);
          return { fontFamily: cs.fontFamily, fontSize: cs.fontSize, color: cs.color, padding: cs.padding };
        };
        const r = empty ? empty.getBoundingClientRect() : null;
        return {
          htmlLength: bars.innerHTML.length,
          children: bars.children.length,
          rows: bars.querySelectorAll('.plat-row').length,
          emptyText: empty ? empty.innerText.trim() : null,
          emptyVisible: !!empty && r.height > 0 && r.width > 0 && getComputedStyle(empty).display !== 'none' && getComputedStyle(empty).visibility !== 'hidden',
          genreText: genreEmpty ? genreEmpty.innerText.trim() : null,
          emptyStyle: empty ? style(empty) : null,
          genreStyle: genreEmpty ? style(genreEmpty) : null,
          cardHeight: card ? card.getBoundingClientRect().height : 0,
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        };
      })()`);
      assert.ok(m.htmlLength > 0 && m.children === 1, `${px}px: .plat-bars is blank for an empty year`);
      assert.equal(m.emptyText, "No platform data for this view", `${px}px: the By platform empty-state text is missing`);
      assert.ok(m.emptyVisible, `${px}px: the By platform empty-state message is not visible`);
      assert.equal(m.genreText, "No genre data for this view", `${px}px: the By genre empty state changed`);
      assert.deepEqual(m.emptyStyle, m.genreStyle, `${px}px: the By platform empty state does not match the By genre style`);
      assert.equal(m.rows, 0, `${px}px: an empty year should show no platform bars`);
      assert.ok(m.cardHeight > 0, `${px}px: the By platform card has no height`);
      assert.ok(m.scroll <= m.client + 1, `${px}px: Current Year scrolls sideways (${m.scroll} vs ${m.client})`);
    }

    // Real bars: move the fixture rows into the current year.
    server.state.rows = rowsFor(year);
    for (const [px, mobile] of [[390, true], [768, true], [1280, false]]) {
      await browser.width(px, mobile, 900);
      await browser.navigate(base + "/current");
      const ready = await browser.waitFor("document.querySelectorAll('.plat-bars .plat-row').length > 0", 15000);
      assert.ok(ready, `${px}px: the real platform bars did not render`);
      await sleep(300);
      const m = await browser.evaluate(`(() => {
        const bars = document.querySelector('.plat-bars');
        const rows = [...bars.querySelectorAll('.plat-row')].map(row => ({
          label: (row.querySelector('.plat-label')?.innerText || '').trim(),
          count: (row.querySelector('.plat-count')?.innerText || '').trim(),
          fillData: row.querySelector('.plat-fill')?.dataset.w || null,
          fillCssWidth: row.querySelector('.plat-fill') ? getComputedStyle(row.querySelector('.plat-fill')).width : null,
        }));
        return { rows, empty: !!bars.querySelector('.tm-empty'), scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth };
      })()`);
      assert.equal(m.empty, false, `${px}px: real bars still show the empty state`);
      assert.ok(m.rows.length >= 2, `${px}px: real platform bars did not render (${m.rows.length})`);
      assert.ok(m.rows.every(r => r.label && Number(r.count) > 0), `${px}px: a platform bar is missing its label or count`);
      assert.ok(m.rows.some(r => parseFloat(r.fillCssWidth) > 0 && Number(r.fillData) > 0), `${px}px: platform bar fills have zero width`);
      assert.ok(m.scroll <= m.client + 1, `${px}px: Current Year with bars scrolls sideways`);
    }
  } finally {
    server.state.rows = ROWS;
  }
});

test("the Readme recap card uses current-year streak and split, not all-time values", async () => {
  const year = new Date().getFullYear();
  const lastYear = year - 1;
  const yy = String(year).slice(-2);
  const ly = String(lastYear).slice(-2);
  const row = (n, type, mins, date, month, y) => ({
    _row: n, Name: `Recap ${n}`, Season: type === "Series" ? "S1" : "", Type: type,
    "Details/Genre": "Drama", Platform: "Netflix", "Episode Count": type === "Series" ? "1" : "0",
    Screentime: String(mins), "Watch Date": date, Month: month, Year: String(y), Rating: "",
  });
  const previousYear = [
    row(1, "Series", 100, `1-Dec-${ly}`, "December", lastYear),
    row(2, "Series", 100, `2-Dec-${ly}`, "December", lastYear),
    row(3, "Movie", 300, `3-Dec-${ly}`, "December", lastYear),
  ];
  const thisYear = [
    row(4, "Series", 100, `2-Mar-${yy}`, "March", year),
    row(5, "Movie", 300, `3-Mar-${yy}`, "March", year),
  ];
  const readCard = () => browser.evaluate(`(() => {
    const norm = s => String(s || '').replace(/\\s+/g, ' ').trim();
    const cell = label => {
      const c = [...document.querySelectorAll('.recap-cell')].find(x => norm(x.querySelector('.recap-lbl')?.innerText) === label);
      return c ? norm(c.querySelector('.recap-val')?.innerText) : null;
    };
    const ins = label => {
      const r = [...document.querySelectorAll('.ins-row')].find(x => norm(x.querySelector('.ins-l')?.innerText) === label);
      return r ? norm(r.querySelector('.ins-r')?.innerText) : null;
    };
    return {
      title: norm(document.querySelector('.recap-title')?.innerText),
      titles: cell('titles'),
      hours: cell('hours'),
      streak: cell('day streak'),
      movies: norm(document.querySelector('.recap-movies')?.innerText),
      shows: norm(document.querySelector('.recap-shows')?.innerText),
      fill: document.querySelector('.recap-fill')?.dataset.w ?? null,
      sidebarStreak: ins('Longest binge streak'),
      sidebarSplit: ins('Screen-time split'),
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    };
  })()`);
  const sidebarStreakIs = (days) => `(() => [...document.querySelectorAll('.ins-row')].some(r => (r.querySelector('.ins-l')?.innerText || '').trim() === 'Longest binge streak' && (r.querySelector('.ins-r')?.innerText || '').trim() === '${days} days'))()`;
  const meterIs = text => `(document.getElementById('goal-meter')?.getAttribute('aria-valuetext') || '') === ${JSON.stringify(text)}`;
  await browser.navigate(base + "/");
  try {
    // Zero-title current year: the card must not show the 3-day all-time streak
    // or the 40%/60% all-time split beside it.
    server.state.rows = previousYear;
    for (const [px, mobile] of [[390, true], [768, true], [1280, false]]) {
      await browser.width(px, mobile, 900);
      const tag = `zero-${px}`;
      await browser.evaluate("localStorage.removeItem('ct-data-snap-v1'); true");
      await browser.navigate(base + `/?issue88=${tag}`);
      const ready = `location.search === '?issue88=${tag}' && document.querySelectorAll('.recap-cell').length === 6 && ${sidebarStreakIs(3)} && ${meterIs(`0 of 8 hrs watched in ${year}`)}`;
      assert.ok(await browser.waitFor(ready, 15000), `${px}px: the Readme live data did not render`);
      // The count-up animation runs for 650ms on visible summary numbers.
      await sleep(1000);
      const m = await readCard();
      assert.equal(m.title, `Your year in ${year}`, `${px}px: the recap card is for the wrong year`);
      assert.equal(m.titles, "0", `${px}px: the zero-title year card shows titles`);
      assert.equal(m.hours, "0", `${px}px: the zero-title year card shows hours`);
      assert.equal(m.streak, "0", `${px}px: a zero-title year shows the all-time streak (${m.streak})`);
      assert.equal(m.movies, "0% movies", `${px}px: a zero-title year shows all-time movie share (${m.movies})`);
      assert.equal(m.shows, "0% shows", `${px}px: a zero-title year shows all-time show share (${m.shows})`);
      assert.equal(m.fill, "0", `${px}px: a zero-title year fills the split bar (${m.fill})`);
      assert.equal(m.sidebarStreak, "3 days", `${px}px: the sidebar lost its all-time streak`);
      assert.equal(m.sidebarSplit, "40% shows / 60% movies", `${px}px: the sidebar lost its all-time split`);
      assert.ok(m.scroll <= m.client + 1, `${px}px: Readme scrolls sideways (${m.scroll} vs ${m.client})`);
    }

    // A year with real data: its own 2-day streak and 25% shows / 75% movies,
    // still different from the all-time 3-day streak and 33%/67% split.
    server.state.rows = [...previousYear, ...thisYear];
    for (const [px, mobile] of [[390, true], [768, true], [1280, false]]) {
      await browser.width(px, mobile, 900);
      const tag = `real-${px}`;
      await browser.evaluate("localStorage.removeItem('ct-data-snap-v1'); true");
      await browser.navigate(base + `/?issue88=${tag}`);
      const live = `location.search === '?issue88=${tag}' && document.querySelectorAll('.recap-cell').length === 6 && ${sidebarStreakIs(3)} && ${meterIs(`6.7 of 8 hrs watched in ${year}`)} && [...document.querySelectorAll('.readme-stat')].some(s => s.innerText.includes('2 titles watched in ${year}'))`;
      assert.ok(await browser.waitFor(live, 15000), `${px}px: the Readme real-data figures did not render`);
      await sleep(1000);
      const m = await readCard();
      assert.equal(m.title, `Your year in ${year}`, `${px}px: the recap card is for the wrong year`);
      assert.equal(m.titles, "2", `${px}px: the real-data year card lost its titles`);
      assert.equal(m.hours, "7", `${px}px: the real-data year card lost its hours`);
      assert.equal(m.streak, "2", `${px}px: the real-data year card does not show its own streak (${m.streak})`);
      assert.equal(m.movies, "75% movies", `${px}px: the real-data year card does not show its own movie share (${m.movies})`);
      assert.equal(m.shows, "25% shows", `${px}px: the real-data year card does not show its own show share (${m.shows})`);
      assert.equal(m.fill, "25", `${px}px: the real-data split bar is wrong (${m.fill})`);
      assert.equal(m.sidebarStreak, "3 days", `${px}px: the sidebar lost its all-time streak`);
      assert.equal(m.sidebarSplit, "33% shows / 67% movies", `${px}px: the sidebar lost its all-time split`);
      assert.ok(m.scroll <= m.client + 1, `${px}px: Readme with real data scrolls sideways (${m.scroll} vs ${m.client})`);
    }
  } finally {
    server.state.rows = ROWS;
  }
});

test("Best month is '-' for a zero-title year and the real month when the year has titles", async () => {
  const year = new Date().getFullYear();
  const lastYear = year - 1;
  const yy = String(year).slice(-2);
  const ly = String(lastYear).slice(-2);
  const row = (n, dayMonth, month, y) => ({
    _row: n, Name: `Month ${n}`, Season: "S1", Type: "Series", "Details/Genre": "Drama",
    Platform: "Netflix", "Episode Count": "1", Screentime: "100",
    "Watch Date": dayMonth, Month: month, Year: String(y), Rating: "",
  });
  const previousYear = [
    row(1, `1-Dec-${ly}`, "December", lastYear),
    row(2, `2-Dec-${ly}`, "December", lastYear),
    row(3, `3-Dec-${ly}`, "December", lastYear),
  ];
  const thisYear = [
    row(4, `2-Mar-${yy}`, "March", year),
    row(5, `3-Mar-${yy}`, "March", year),
    row(6, `4-Apr-${yy}`, "April", year),
  ];
  const readCurrent = () => browser.evaluate(`(() => {
    const norm = s => String(s || '').replace(/\\s+/g, ' ').trim();
    const card = [...document.querySelectorAll('.stat-sidebar .stat-card')]
      .find(c => norm(c.querySelector('.stat-label')?.innerText) === 'Best month');
    return {
      month: norm(card?.querySelector('.stat-val')?.innerText),
      badge: norm(card?.querySelector('.stat-badge2')?.innerText),
      text: norm(card?.innerText),
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    };
  })()`);
  const readReadme = () => browser.evaluate(`(() => {
    const norm = s => String(s || '').replace(/\\s+/g, ' ').trim();
    const cell = label => {
      const c = [...document.querySelectorAll('.recap-cell')].find(x => norm(x.querySelector('.recap-lbl')?.innerText) === label);
      return c ? norm(c.querySelector('.recap-val')?.innerText) : null;
    };
    const fact = label => {
      const f = [...document.querySelectorAll('.fact-row')].find(x => norm(x.querySelector('.fact-l')?.innerText) === label);
      return f ? norm(f.querySelector('.fact-r')?.innerText) : null;
    };
    return {
      title: norm(document.querySelector('.recap-title')?.innerText),
      recapBestMonth: cell('best month'),
      quickFactsBestMonth: fact('Best month'),
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    };
  })()`);
  const widths = [[390, true], [768, true], [1280, false]];
  await browser.navigate(base + "/current");
  try {
    // Zero-title current year: no month may be named as best.
    server.state.rows = previousYear;
    for (const [px, mobile] of widths) {
      await browser.width(px, mobile, 900);
      const tag = `zero-${px}`;
      await browser.evaluate("localStorage.removeItem('ct-data-snap-v1'); true");
      await browser.navigate(base + `/current?issue89=${tag}`);
      const ready = `location.search === '?issue89=${tag}' && document.querySelectorAll('.stat-sidebar .stat-card').length >= 4`;
      assert.ok(await browser.waitFor(ready, 15000), `${px}px: Current Year did not render with the empty-year fixture`);
      await sleep(120);
      const m = await readCurrent();
      assert.equal(m.month, "-", `${px}px: a zero-title year names ${m.month} as best month`);
      assert.equal(m.badge, "0 titles", `${px}px: the empty Best month badge changed (${m.badge})`);
      assert.equal(m.text, "Best month - 0 titles", `${px}px: the Best month stat reads ${m.text}`);
      assert.ok(m.scroll <= m.client + 1, `${px}px: Current Year scrolls sideways (${m.scroll} vs ${m.client})`);

      const rtag = `zero-readme-${px}`;
      await browser.evaluate("localStorage.removeItem('ct-data-snap-v1'); true");
      await browser.navigate(base + `/?issue89=${rtag}`);
      const rready = `location.search === '?issue89=${rtag}' && document.querySelectorAll('.recap-cell').length === 6 && document.querySelectorAll('.fact-row').length > 0`;
      assert.ok(await browser.waitFor(rready, 15000), `${px}px: Readme did not render with the empty-year fixture`);
      await sleep(120);
      const r = await readReadme();
      assert.equal(r.title, `Your year in ${year}`, `${px}px: the recap card is for the wrong year`);
      assert.equal(r.recapBestMonth, "-", `${px}px: a zero-title year recap names ${r.recapBestMonth} as best month`);
      assert.equal(r.quickFactsBestMonth, "December", `${px}px: the all-time Best month fact changed (${r.quickFactsBestMonth})`);
      assert.ok(r.scroll <= r.client + 1, `${px}px: Readme scrolls sideways (${r.scroll} vs ${r.client})`);
    }

    // Real data: March has 2 current-year titles, April has 1; all-time has December 3.
    server.state.rows = [...previousYear, ...thisYear];
    for (const [px, mobile] of widths) {
      await browser.width(px, mobile, 900);
      const tag = `real-${px}`;
      await browser.evaluate("localStorage.removeItem('ct-data-snap-v1'); true");
      await browser.navigate(base + `/current?issue89=${tag}`);
      const ready = `location.search === '?issue89=${tag}' && document.querySelectorAll('.stat-sidebar .stat-card').length >= 4`;
      assert.ok(await browser.waitFor(ready, 15000), `${px}px: Current Year did not render with real months`);
      await sleep(120);
      const m = await readCurrent();
      assert.equal(m.month, "March", `${px}px: the real best month is wrong (${m.month})`);
      assert.equal(m.badge, "2 titles", `${px}px: the real best month count is wrong (${m.badge})`);
      assert.equal(m.text, "Best month March 2 titles", `${px}px: the Best month stat reads ${m.text}`);
      assert.ok(m.scroll <= m.client + 1, `${px}px: Current Year with real months scrolls sideways (${m.scroll} vs ${m.client})`);

      const rtag = `real-readme-${px}`;
      await browser.evaluate("localStorage.removeItem('ct-data-snap-v1'); true");
      await browser.navigate(base + `/?issue89=${rtag}`);
      const rready = `location.search === '?issue89=${rtag}' && document.querySelectorAll('.recap-cell').length === 6 && document.querySelectorAll('.fact-row').length > 0`;
      assert.ok(await browser.waitFor(rready, 15000), `${px}px: Readme did not render with real months`);
      await sleep(120);
      const r = await readReadme();
      assert.equal(r.title, `Your year in ${year}`, `${px}px: the recap card is for the wrong year`);
      assert.equal(r.recapBestMonth, "March", `${px}px: the real recap best month is wrong (${r.recapBestMonth})`);
      assert.equal(r.quickFactsBestMonth, "December", `${px}px: the all-time Best month fact is wrong (${r.quickFactsBestMonth})`);
      assert.ok(r.scroll <= r.client + 1, `${px}px: Readme with real months scrolls sideways (${r.scroll} vs ${r.client})`);
    }
  } finally {
    server.state.rows = ROWS;
  }
});

test("a long title does not clip its episode count at 768px", async () => {
  const longRow = {
    _row: 601, Name: "The Hunting Wives", Season: "2", Type: "Series", "Details/Genre": "Drama",
    Platform: "Netflix", "Episode Count": "8", Screentime: "449", "Watch Date": "18-Dec-26",
    Month: "December", Year: "2026", Rating: "7.2",
  };
  const shortRow = {
    _row: 602, Name: "The Body", Season: "1", Type: "Series", "Details/Genre": "Mystery",
    Platform: "Netflix", "Episode Count": "8", Screentime: "446", "Watch Date": "17-Dec-26",
    Month: "December", Year: "2026", Rating: "7.9",
  };
  server.state.rows = [longRow, shortRow];
  try {
    // Establish the origin before setting the theme in localStorage.
    await browser.width(1280, false, 900);
    await browser.navigate(base + "/data");
    for (const [px, mobile, theme] of [[768, true, "light"], [768, true, "dark"], [390, true, "light"], [1280, false, "light"]]) {
      await browser.width(px, mobile, 900);
      await browser.evaluate(`localStorage.setItem('ct-theme', ${JSON.stringify(theme)})`);
      await browser.navigate(base + "/data");
      const ready = await browser.waitFor("document.querySelectorAll('#dat-table tbody tr').length === 2", 15000);
      assert.ok(ready, `${theme} ${px}px: the Data table did not paint`);
      await sleep(150);
      const m = await browser.evaluate(`(() => {
        const norm = value => String(value || '').replace(/\\s+/g, ' ').trim();
        const info = tr => {
          const cell = tr.querySelector('.title-cell');
          const td = tr.children[1];
          const meta = tr.querySelector('.meta-mobile');
          const dr = td.getBoundingClientRect();
          const mr = meta ? meta.getBoundingClientRect() : null;
          const trr = tr.getBoundingClientRect();
          const eps = tr.children[5];
          return {
            rowHeight: Number(trr.height.toFixed(2)),
            titleText: norm(cell.innerText),
            titleClientHeight: cell.clientHeight,
            titleScrollHeight: cell.scrollHeight,
            lineClamp: getComputedStyle(cell).webkitLineClamp,
            metaText: meta ? norm(meta.innerText) : null,
            metaDisplay: meta ? getComputedStyle(meta).display : null,
            metaVisibility: meta ? getComputedStyle(meta).visibility : null,
            metaHeight: mr ? mr.height : 0,
            metaInsideCell: !!meta && mr.height > 0 && mr.top >= dr.top - 0.5 && mr.bottom <= dr.bottom + 0.5,
            metaOutsideClamp: !!meta && !meta.closest('.title-cell'),
            episodeColumn: { text: norm(eps.innerText), display: getComputedStyle(eps).display },
          };
        };
        const rows = [...document.querySelectorAll('#dat-table tbody tr')];
        const longTr = rows.find(tr => norm(tr.querySelector('.title-cell').innerText).startsWith('The Hunting Wives'));
        const shortTr = rows.find(tr => norm(tr.querySelector('.title-cell').innerText).startsWith('The Body'));
        return {
          theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
          long: longTr ? info(longTr) : null,
          short: shortTr ? info(shortTr) : null,
        };
      })()`);
      const where = `${theme} ${px}px`;
      assert.equal(m.theme, theme, `${where}: the theme did not apply`);
      assert.ok(m.long && m.short, `${where}: the long or short fixture row is missing`);
      assert.ok(m.scroll <= m.client + 1, `${where}: the Data table scrolls sideways (${m.scroll} vs ${m.client})`);
      assert.ok(m.long.titleScrollHeight <= m.long.titleClientHeight + 1,
        `${where}: the long title overflows its cell (scroll ${m.long.titleScrollHeight}, client ${m.long.titleClientHeight})`);
      if (px === 1280) {
        assert.equal(m.long.lineClamp, "2", `${where}: the two-line clamp changed at 1280px`);
        assert.equal(m.long.metaDisplay, "none", `${where}: the inline episode count should be hidden at 1280px`);
        assert.equal(m.long.episodeColumn.display, "table-cell", `${where}: the Episodes column should show at 1280px`);
        assert.equal(m.long.episodeColumn.text, "8 eps", `${where}: the Episodes column lost its count`);
      } else {
        assert.equal(m.long.metaDisplay, "block", `${where}: the episode count is not shown under the title`);
        assert.equal(m.long.metaVisibility, "visible", `${where}: the episode count is hidden`);
        assert.equal(m.long.metaText, "8 eps", `${where}: the episode count text is wrong`);
        assert.ok(m.long.metaHeight > 0, `${where}: the episode count has no height`);
        assert.ok(m.long.metaOutsideClamp, `${where}: the episode count is still inside the clamped title`);
        assert.ok(m.long.metaInsideCell, `${where}: the episode count sits outside its table cell`);
        assert.ok(m.long.metaInsideCell && m.long.metaHeight > 0, `${where}: the long-title episode count is clipped`);
        assert.ok(m.short.metaInsideCell, `${where}: the short-title episode count is clipped`);
        assert.equal(m.long.episodeColumn.display, "none", `${where}: the Episodes column should be hidden at ${px}px`);
      }
      assert.equal(m.long.rowHeight, m.short.rowHeight, `${where}: the long title changed the row height`);
      if (px === 768) assert.equal(m.long.lineClamp, "2", `${where}: the two-line clamp changed at 768px`);
      if (px === 390) assert.equal(m.long.lineClamp, "4", `${where}: the four-line clamp changed at 390px`);
    }
  } finally {
    server.state.rows = ROWS;
    try { await browser.evaluate("localStorage.removeItem('ct-theme')"); } catch {}
  }
});

test("the Data table paginates with numbered pages, keeps focus and stays inside the viewport", async () => {
  // 60 rows at 25 a page makes three pages, enough for the numbered pager
  // (uispace's Pagination rebuilt in pager.js) to render beside Prev / Next.
  server.state.rows = Array.from({ length: 60 }, (_, i) => ({
    _row: 600 + i,
    Name: "Paged Title " + String(i + 1).padStart(2, "0"),
    Season: "S1",
    Type: "Series",
    "Details/Genre": "Drama",
    Platform: "Netflix",
    "Episode Count": "8",
    Screentime: String(300 + i),
    "Watch Date": String((i % 28) + 1) + "-Nov-25",
    Month: "November",
    Year: "2025",
    Rating: "7.5",
  }));
  try {
    for (const [px, mobile] of [[390, true], [1280, false]]) {
      await browser.width(px, mobile, 900);
      await browser.navigate(base + "/data");
      const ready = await browser.waitFor("document.querySelectorAll('#dat-table tbody tr').length === 25 && !!document.querySelector('#dat-pag nav.pager')", 15000);
      assert.ok(ready, `the pager did not paint at ${px}px`);
      // Sort by name so the fixture's rows have a known order across pages.
      await browser.evaluate(`(() => { document.querySelector('#dat-table th[data-sort="name"]').click(); return true; })()`);
      await browser.waitFor("(document.querySelector('#dat-table tbody tr .title-cell') || {}).textContent === 'Paged Title 01S1'", 8000);

      const initial = await browser.evaluate(`(() => {
        const nav = document.querySelector('#dat-pag nav.pager');
        const nums = [...document.querySelectorAll('#dat-pag .pag-num')].map(b => ({ text: b.textContent.trim(), step: b.dataset.pageStep, current: b.getAttribute('aria-current'), w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height, bg: getComputedStyle(b).backgroundColor }));
        const prev = document.querySelector('#dat-pag [data-page-step="prev"]');
        const next = document.querySelector('#dat-pag [data-page-step="next"]');
        return {
          label: nav ? nav.getAttribute('aria-label') : null,
          nums,
          prevDisabled: prev ? prev.disabled : null,
          nextDisabled: next ? next.disabled : null,
          info: (document.querySelector('#dat-pag .pag-info') || {}).textContent || '',
          firstRow: (document.querySelector('#dat-table tbody tr .title-cell') || {}).textContent || '',
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        };
      })()`);
      assert.equal(initial.label, "Pagination", "the pager is a labelled nav");
      assert.deepEqual(initial.nums.map(n => n.step), ["1", "2", "3"], "three numbered pages");
      assert.equal(initial.nums[0].current, "page", "the current page is marked");
      assert.notEqual(initial.nums[0].bg, "rgba(0, 0, 0, 0)", "the current page is filled, not flat");
      assert.equal(initial.prevDisabled, true, "Prev is disabled on the first page");
      assert.equal(initial.nextDisabled, false);
      assert.match(initial.info, /Page 1 of 3/);
      assert.ok(initial.firstRow.includes("Paged Title 01"));
      assert.ok(initial.scroll <= initial.client + 1, `the numbered pager scrolls ${px}px sideways by ${initial.scroll - initial.client}px`);
      if (mobile) {
        for (const n of initial.nums) {
          assert.ok(n.w >= 39.5 && n.h >= 39.5, `page button ${n.step} is ${n.w}x${n.h}, under the 40px touch target at ${px}px`);
        }
      }

      const jumped = await browser.evaluate(`(async () => {
        document.querySelector('#dat-pag [data-page-step="3"]').click();
        await new Promise(r => setTimeout(r, 250));
        const steps = [...document.querySelectorAll('#dat-pag [data-page-step]')];
        const focus = document.activeElement;
        const rows = document.querySelectorAll('#dat-table tbody tr');
        return {
          rows: rows.length,
          firstRow: (rows[0].querySelector('.title-cell') || {}).textContent || '',
          current: (document.querySelector('#dat-pag [aria-current="page"]') || {}).dataset ? document.querySelector('#dat-pag [aria-current="page"]').dataset.pageStep : null,
          focusStep: focus && focus.dataset ? focus.dataset.pageStep : null,
          nextDisabled: document.querySelector('#dat-pag [data-page-step="next"]').disabled,
          steps: steps.map(s => s.dataset.pageStep),
        };
      })()`, true);
      assert.equal(jumped.rows, 10, "page 3 holds the last 10 rows of 60");
      assert.ok(jumped.firstRow.includes("Paged Title 51"), `page 3 starts at row 51, said ${jumped.firstRow}`);
      assert.equal(jumped.current, "3", "page 3 is now current");
      assert.equal(jumped.focusStep, "3", "focus stays on the page button that was pressed");
      assert.equal(jumped.nextDisabled, true, "Next is disabled on the last page");
    }
  } finally {
    server.state.rows = ROWS;
  }
});

test("the sortable headers open a focus tooltip that Escape closes, and the goal meter carries its value", async () => {
  // maxYear() reads the browser clock, so the fixture's years follow it: its
  // 2026 rows become this year and its 2025 rows last year. Then this year
  // watched 1030 min (17 hrs) against a 12 hr goal set from last year.
  const thisYear = new Date().getFullYear();
  server.state.rows = ROWS.map(row => {
    const target = row.Year === "2026" ? thisYear : thisYear - 1;
    return {
      ...row,
      Year: String(target),
      "Watch Date": row["Watch Date"].replace(/-\d{2}$/, `-${String(target).slice(-2)}`),
    };
  });
  await browser.width(1280, false, 900);
  await browser.navigate(base + "/");
  // The home page paints the last snapshot first and corrects it when the
  // live read lands, so wait for the meter of the fixture's own figures.
  assert.ok(await browser.waitFor(`(document.getElementById('goal-meter') || { getAttribute: () => '' }).getAttribute && document.getElementById('goal-meter').getAttribute('aria-valuetext') === '17.2 of 12 hrs watched in ${thisYear}'`, 15000), "the goal meter did not show the live figures");
  const meter = await browser.evaluate(`(() => {
    const el = document.getElementById('goal-meter');
    const fill = el.querySelector('.meter-fill');
    return {
      role: el.getAttribute('role'),
      label: el.getAttribute('aria-label'),
      min: el.getAttribute('aria-valuemin'),
      max: el.getAttribute('aria-valuemax'),
      now: el.getAttribute('aria-valuenow'),
      text: el.getAttribute('aria-valuetext'),
      width: getComputedStyle(fill).width,
      track: el.getBoundingClientRect().width,
    };
  })()`);
  assert.equal(meter.role, "meter");
  assert.equal(meter.label, "Watch goal progress");
  assert.equal(meter.min, "0");
  assert.ok(Number(meter.max) > 0, "the goal has a real target");
  assert.ok(Number(meter.now) >= 0 && Number(meter.now) <= Number(meter.max), "valuenow sits inside the range");
  assert.match(meter.text, /^\d+(\.\d+)? of \d+ hrs watched in \d{4}$/);
  assert.ok(parseFloat(meter.width) > 0 && parseFloat(meter.width) <= meter.track + 0.5, `the fill is painted inside its track (fill ${meter.width}, track ${meter.track}, now ${meter.now}/${meter.max})`);

  await browser.navigate(base + "/data");
  assert.ok(await browser.waitFor("!!document.querySelector('#dat-table th[data-sort=\"name\"]')", 15000), "the table did not render");
  const focused = await browser.evaluate(`(async () => {
    const th = document.querySelector('#dat-table th[data-sort="name"]');
    th.focus();
    // The headless tab is not the focused window, so focus() moves
    // activeElement without firing focusin; send the event the keyboard
    // hit produces so the delegated focus handler runs.
    th.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await new Promise(r => setTimeout(r, 60));
    const tip = document.getElementById('ct-tip');
    const tr = th.getBoundingClientRect();
    const r = tip ? tip.getBoundingClientRect() : null;
    return {
      hidden: tip ? tip.hidden : null,
      role: tip ? tip.getAttribute('role') : null,
      text: tip ? tip.textContent : '',
      describedby: th.getAttribute('aria-describedby'),
      inside: r ? (r.left >= 0 && r.right <= window.innerWidth) : null,
      near: r ? Math.abs((r.top < tr.top ? tr.top - r.bottom : r.top - tr.bottom)) <= 12 : false,
      focus: document.activeElement === th,
    };
  })()`, true);
  assert.equal(focused.hidden, false, "focus opens the tooltip");
  assert.equal(focused.role, "tooltip");
  assert.equal(focused.text, "Sort by name.");
  assert.equal(focused.describedby, "ct-tip", "the trigger is linked to the tooltip");
  assert.equal(focused.inside, true, "the tooltip stays inside the viewport");
  assert.equal(focused.near, true, "the tooltip sits beside its trigger");
  assert.equal(focused.focus, true, "the header keeps focus");

  const dismissed = await browser.evaluate(`(async () => {
    const th = document.querySelector('#dat-table th[data-sort="name"]');
    th.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise(r => setTimeout(r, 40));
    const tip = document.getElementById('ct-tip');
    const active = document.activeElement;
    const afterEsc = { hidden: tip.hidden, describedby: th.getAttribute('aria-describedby'), stillFocused: active === th };
    // Hover shows the same hint on a toolbar button, and leaving hides it.
    const btn = document.getElementById('data-export');
    btn.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    await new Promise(r => setTimeout(r, 260));
    const onHover = { hidden: tip.hidden, text: tip.textContent, describedby: btn.getAttribute('aria-describedby') };
    btn.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body }));
    await new Promise(r => setTimeout(r, 160));
    const onLeave = { hidden: tip.hidden, describedby: btn.getAttribute('aria-describedby') };
    return { afterEsc, onHover, onLeave };
  })()`, true);
  assert.equal(dismissed.afterEsc.hidden, true, "Escape hides the tooltip");
  assert.equal(dismissed.afterEsc.describedby, null, "the description link is removed with it");
  assert.equal(dismissed.afterEsc.stillFocused, true, "Escape does not move focus");
  assert.equal(dismissed.onHover.hidden, false, "hover opens the tooltip");
  assert.equal(dismissed.onHover.text, "Download the filtered list as CSV");
  assert.equal(dismissed.onHover.describedby, "ct-tip");
  assert.equal(dismissed.onLeave.hidden, true, "leaving hides it");
  assert.equal(dismissed.onLeave.describedby, null);
  server.state.rows = ROWS;
});

test("phone touch targets meet 44px and a taste-map tap opens the nearest title", async () => {
  await browser.width(390, true, 900);
  await browser.navigate(base + "/alltime");
  assert.ok(await browser.waitFor("document.querySelectorAll('.taste-bubble').length === 6", 15000), "the taste map did not draw the fixture rows");
  await sleep(250);
  const map = await browser.evaluate(`(() => {
    const bubbles = [...document.querySelectorAll('.taste-bubble')];
    const boxes = bubbles.map(b => ({
      w: b.offsetWidth,
      h: b.offsetHeight,
      dot: parseFloat(getComputedStyle(b, '::after').width) || 0,
    }));
    return {
      count: bubbles.length,
      minW: Math.min(...boxes.map(b => b.w)),
      minH: Math.min(...boxes.map(b => b.h)),
      maxDot: Math.max(...boxes.map(b => b.dot)),
      pointerEvents: getComputedStyle(bubbles[0]).pointerEvents,
    };
  })()`);
  assert.equal(map.count, 6, "the taste map lost a fixture bubble");
  assert.ok(map.minW >= 44 && map.minH >= 44, `a taste-map button is ${map.minW}x${map.minH}, under the 44px touch target`);
  assert.ok(map.maxDot < 44, `the visible taste-map dot grew to ${map.maxDot}px instead of staying sized by screentime`);
  assert.equal(map.pointerEvents, "none", "the plot must route taps so overlapping targets cannot steal a neighbour");

  await browser.evaluate(`(() => { document.querySelector('.taste-bubble').scrollIntoView({ block: 'center' }); return true; })()`);
  assert.ok(await browser.waitFor("(() => { const r = document.querySelector('.taste-bubble').getBoundingClientRect(); return r.width >= 44 && r.height >= 44; })()", 5000), "the first taste-map bubble did not reveal");
  const point = await browser.evaluate(`(() => {
    const b = document.querySelector('.taste-bubble');
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: b.getAttribute('aria-label') };
  })()`);
  assert.match(point.label, /^Alpha\b/, "the first fixture bubble is not Alpha");
  await browser.click(point.x, point.y);
  assert.ok(await browser.waitFor("document.body.dataset.page === 'data'", 12000), "a pointer tap on a taste-map bubble did not open Data");
  const where = decodeURIComponent(await browser.evaluate("location.pathname + location.search"));
  assert.match(where, /^\/data\?search=Alpha$/, `the nearest bubble was not Alpha: ${where}`);

  await browser.width(390, true, 900);
  await browser.navigate(base + "/");
  assert.ok(await browser.waitFor("!!document.querySelector('.goal-edit .stp')", 15000), "the home goal stepper did not render");
  await sleep(200);
  const targets = await browser.evaluate(`(() => [...document.querySelectorAll('.goal-edit .stp-btn, .goal-edit .stp-value')].map(el => {
    const r = el.getBoundingClientRect();
    return { cls: el.className, w: r.width, h: r.height };
  }))()`);
  assert.equal(targets.length, 3, "the goal stepper lost a control");
  for (const t of targets) {
    assert.ok(t.w >= 43.5 && t.h >= 43.5, `${t.cls} is ${t.w.toFixed(1)}x${t.h.toFixed(1)}, under the 44px touch target`);
  }
});
