// Fresh-load skip-link test: first Tab on each route, then Enter.
import { chromium } from '/tmp/uitools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
const ROOT = '/workspace/chats/78dddb2fc29335ad22a5c057';
const OUT = `${ROOT}/ContentTrackerDashboard/perf-pass/frontend-audit-35/raw`;
const BASE = process.env.BASE || 'https://contenttrackerdashboard.pages.dev';
const TAG = process.env.TAG || 'live';
const ROUTES = ['/', '/current', '/alltime', '/data', '/calendar', '/timeline', '/about', '/help'];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
const out = [];
for (const width of [390, 1280]) {
  for (const route of ROUTES) {
    const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: 'light', isMobile: width <= 390, hasTouch: width <= 390 });
    const page = await ctx.newPage();
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(route === '/calendar' || route === '/data' ? 2500 : 800);
    await page.keyboard.press('Tab');
    const before = await page.evaluate(() => {
      const el = document.activeElement; const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
      return { tag: el.tagName.toLowerCase(), cls: String(el.className || ''), text: String(el.innerText || '').trim(), href: el.getAttribute('href'), top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height), transform: cs.transform, outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}` };
    });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => ({
      hash: location.hash, active: document.activeElement ? document.activeElement.tagName.toLowerCase() + '#' + (document.activeElement.id || '') : null,
      scrollY: Math.round(window.scrollY), mainTop: (() => { const t = document.querySelector('#app, #doc, main'); return t ? Math.round(t.getBoundingClientRect().top) : null; })(),
      activeTop: (() => { const t = document.activeElement; return t ? Math.round(t.getBoundingClientRect().top) : null; })(),
    }));
    out.push({ tag: TAG, width, route, before, after, firstTabIsSkip: before.cls.includes('skip-link'), skipVisible: before.top >= 0 && before.h >= 1 });
    console.log(width, route, 'first', before.tag + '.' + before.cls, 'href', before.href, 'visible', before.top >= 0, '->', JSON.stringify(after));
    await ctx.close();
  }
}
fs.writeFileSync(`${OUT}/axe/skip-link-${TAG}.json`, JSON.stringify(out, null, 2));
await browser.close();
