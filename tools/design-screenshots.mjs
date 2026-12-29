#!/usr/bin/env node
/**
 * Capture real rendered screenshots for the DESIGN.md screenshot check.
 *
 *   node tools/design-screenshots.mjs --url https://contenttrackerdashboard.pages.dev --out _audit/design-shots
 *
 * Drives the installed Chrome (or Edge) over the DevTools protocol with a
 * temporary profile, sets the saved ct-theme key for the dark pass, and writes
 * <page>_<width>_<theme>.png plus report.json with the document status, title,
 * applied theme class and horizontal overflow for every shot. The default
 * output is inside _audit/, which is gitignored - evidence, not an asset.
 * No browser download and no npm dependency; set CHROME_PATH if Chrome is not
 * in a standard location.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const base = flag("--url", "https://contenttrackerdashboard.pages.dev").replace(/\/+$/, "");
const out = resolve(flag("--out", "_audit/design-shots"));
const pages = (flag("--pages", "/,/current,/data,/calendar,/suggestions,/submit") || "").split(",").filter(Boolean);
const widths = [390, 768, 1280];
const themes = ["light", "dark"];

const candidates = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);
const chrome = candidates.find(path => existsSync(path));
if (!chrome) {
  console.error("No Chrome/Edge found. Set CHROME_PATH.");
  process.exit(1);
}

const profile = mkdtempSync(join(tmpdir(), "ct-design-shots-"));
const child = spawn(chrome, [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
  "--no-proxy-server", "--no-first-run", "--no-default-browser-check",
  "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
], { stdio: "ignore" });

let port = 0;
for (let i = 0; i < 100 && !port; i += 1) {
  const file = join(profile, "DevToolsActivePort");
  if (existsSync(file)) {
    try { port = Number(readFileSync(file, "utf8").split("\n")[0]); } catch { /* not ready */ }
  }
  if (!port) await sleep(150);
}
if (!port) {
  child.kill();
  console.error("Chrome did not open a DevTools port");
  process.exit(1);
}

let ws;
for (let i = 0; i < 60 && !ws; i += 1) {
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
if (!ws) {
  child.kill();
  console.error("Chrome did not accept a DevTools connection");
  process.exit(1);
}

let nextId = 0;
const pending = new Map();
let mainStatus = 0;
ws.addEventListener("message", event => {
  const message = JSON.parse(event.data);
  if (message.method === "Network.responseReceived" && message.params.type === "Document") {
    mainStatus = message.params.response.status;
  }
  if (!message.id || !pending.has(message.id)) return;
  const { resolve: ok, reject } = pending.get(message.id);
  pending.delete(message.id);
  message.error ? reject(new Error(JSON.stringify(message.error))) : ok(message.result);
});
const send = (method, params = {}) => new Promise((ok, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve: ok, reject });
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expression => {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || "evaluation failed");
  return result.result ? result.result.value : undefined;
};
await send("Page.enable");
await send("Runtime.enable");
await send("Network.enable");

async function waitFor(expression, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await evaluate(expression)) return true; } catch { /* navigating */ }
    await sleep(100);
  }
  return false;
}
async function navigate(url) {
  mainStatus = 0;
  await send("Page.navigate", { url });
  await waitFor("document.readyState === 'complete'", 20000);
  await evaluate("document.fonts.ready.then(() => true)");
  // Let the first data paint land; the shell is static, the views fill in.
  await waitFor("!document.querySelector('.loading-line')", 15000);
  await sleep(400);
}

mkdirSync(out, { recursive: true });
const report = [];
let failed = 0;
try {
  for (const page of pages) {
    for (const width of widths) {
      for (const theme of themes) {
        await send("Emulation.setDeviceMetricsOverride", {
          width, height: 900, deviceScaleFactor: 1, mobile: width <= 600,
        });
        // Set the saved theme on the origin once per shot, then load the page.
        await navigate(base + "/");
        await evaluate(`localStorage.setItem('ct-theme', ${JSON.stringify(theme)})`);
        await navigate(base + page);
        const slug = page === "/" ? "home" : page.replace(/^\/+|\/+$/g, "").replace(/\//g, "-");
        const file = join(out, `${slug}_${width}_${theme}.png`);
        const metrics = await send("Page.getLayoutMetrics");
        const content = metrics.cssContentSize || metrics.contentSize;
        const height = Math.min(Math.max(content.height, 900), 12000);
        const shot = await send("Page.captureScreenshot", {
          format: "png", captureBeyondViewport: true,
          clip: { x: 0, y: 0, width, height, scale: 1 },
        });
        writeFileSync(file, Buffer.from(shot.data, "base64"));
        const info = await evaluate(`({
          title: document.title,
          dark: document.documentElement.classList.contains('dark'),
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth
        })`);
        const row = { page, width, theme, file, status: mainStatus, ...info, ok: existsSync(file) };
        if (theme === "dark" && !info.dark) row.ok = false;
        if (!row.ok) failed += 1;
        report.push(row);
        console.log(`${page} ${width} ${theme} status ${mainStatus} dark ${info.dark} -> ${file}`);
      }
    }
  }
} finally {
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  try { ws.close(); } catch { /* closed */ }
  try { child.kill(); } catch { /* exited */ }
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* temp */ }
}
console.log(`${report.length} screenshots, ${failed} failed -> ${join(out, "report.json")}`);
if (failed) process.exit(1);
