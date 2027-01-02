// Real form states, loading/error/empty states and print rendering checks.
import { chromium } from '/tmp/uitools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';

const ROOT = '/workspace/chats/78dddb2fc29335ad22a5c057';
const OUT = `${ROOT}/ContentTrackerDashboard/perf-pass/frontend-audit-35/raw`;
const BASE = process.env.BASE || 'https://contenttrackerdashboard.pages.dev';
const TAG = process.env.TAG || 'live';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light', isMobile: true, hasTouch: true });
await ctx.addInitScript(() => { try { localStorage.setItem('ct-theme', 'light'); } catch {} });
const out = { tag: TAG, base: BASE };

// --- Form states on /submit ---
{
  const page = await ctx.newPage();
  await page.goto(BASE + '/submit', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#suggestion-form', { timeout: 30000 });
  await page.waitForTimeout(1800);
  await page.locator('.sf-submit-btn').click();
  await page.waitForTimeout(300);
  const empty = await page.evaluate(() => ({
    msgText: document.querySelector('#sf-msg')?.innerText.trim(),
    msgHTML: document.querySelector('#sf-msg')?.innerHTML.slice(0, 240),
    titleAriaInvalid: document.querySelector('#sf-title')?.getAttribute('aria-invalid'),
    titleAriaDescribedby: document.querySelector('#sf-title')?.getAttribute('aria-describedby'),
    activeElement: document.activeElement?.id,
    msgRole: document.querySelector('#sf-msg')?.getAttribute('role'),
  }));
  await page.fill('#sf-title', 'Audit test title');
  await page.fill('#sf-why', 'Short note');
  const filled = await page.evaluate(() => ({
    chars: document.querySelector('#sf-chars')?.innerText,
    titleValue: document.querySelector('#sf-title')?.value,
    submitDisabled: document.querySelector('.sf-submit-btn')?.disabled,
  }));
  // Error state: block the suggestions API and reload.
  await page.route('**/suggestions**', r => r.abort());
  await page.goto(BASE + '/submit', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#submit-sidebar-content', { timeout: 30000 });
  await page.waitForTimeout(2500);
  const suggestionError = await page.evaluate(() => ({
    sidebarText: document.querySelector('#submit-sidebar-content')?.innerText.replace(/\s+/g, ' ').trim().slice(0, 220),
    retryButton: !!document.querySelector('[data-act="suggRetry"]'),
  }));
  out.form = { empty, filled, suggestionError };
  await page.close();
}

// --- Loading / error / retry state on /calendar (block the calendar API) ---
{
  const page = await ctx.newPage();
  const seen = [];
  page.on('request', r => { if (/calendar|watchlist|functions/.test(r.url())) seen.push(r.url().slice(0, 180)); });
  await page.route('**/functions/calendar**', r => r.abort());
  await page.route('**/calendar.json**', r => r.abort());
  await page.goto(BASE + '/calendar', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#cal-main .note-card, .cal-retry, .cal-grid-body, .cal-agenda', { timeout: 30000 }).catch(() => null);
  await page.waitForTimeout(2500);
  const error = await page.evaluate(() => ({
    loadingVisible: [...document.querySelectorAll('.loading-line')].some(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }),
    mainText: document.querySelector('#cal-main')?.innerText.replace(/\s+/g, ' ').trim().slice(0, 260) || document.querySelector('main')?.innerText.replace(/\s+/g, ' ').trim().slice(0, 260),
    retry: !!document.querySelector('.cal-retry button, [data-cal="retry"]'),
  }));
  out.calendarError = { error, apiRequestsSeen: [...new Set(seen)].slice(0, 8) };
  await page.close();
}

// --- Empty state on /data (block data API) and /timeline ---
{
  const page = await ctx.newPage();
  await page.route('**/functions/watchlist**', r => r.abort());
  await page.route('**/watchlist.json**', r => r.abort());
  await page.route('**/data/watchlist.json**', r => r.abort());
  await page.goto(BASE + '/data', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4500);
  out.dataError = await page.evaluate(() => ({
    mainText: document.querySelector('#dat-main')?.innerText.replace(/\s+/g, ' ').trim().slice(0, 260) || document.querySelector('main')?.innerText.replace(/\s+/g, ' ').trim().slice(0, 260),
    emptyState: document.querySelector('.empty-state')?.innerText.trim() || null,
    noteCard: document.querySelector('.note-card')?.innerText.replace(/\s+/g, ' ').trim().slice(0, 200) || null,
  }));
  await page.close();
}

// --- Print rendering: real print media at 390 and 1280, dark and light ---
out.print = [];
for (const width of [390, 1280]) {
  for (const theme of ['light', 'dark']) {
    const c = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: theme });
    await c.addInitScript(t => { try { localStorage.setItem('ct-theme', t); } catch {} }, theme);
    const page = await c.newPage();
    await page.goto(BASE + '/calendar', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('h1', { timeout: 30000 }).catch(() => null);
    await page.waitForTimeout(2500);
    await page.emulateMedia({ media: 'print' });
    await page.waitForTimeout(300);
    const info = await page.evaluate(() => {
      const b = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { display: cs.display, vis: cs.visibility, w: Math.round(r.width), h: Math.round(r.height), bg: cs.backgroundColor, color: cs.color }; };
      return {
        nav: document.querySelector('nav') ? b(document.querySelector('nav')) : null,
        footer: document.querySelector('footer') ? b(document.querySelector('footer')) : null,
        header: document.querySelector('.page-header') ? b(document.querySelector('.page-header')) : null,
        main: document.querySelector('main') ? b(document.querySelector('main')) : null,
        bodyBg: getComputedStyle(document.body).backgroundColor,
        bodyColor: getComputedStyle(document.body).color,
        docH: document.documentElement.scrollHeight,
      };
    });
    const file = `${OUT}/screens/print_calendar_${width}_${theme}.png`;
    await page.screenshot({ path: file, fullPage: false });
    out.print.push({ width, theme, ...info, screenshot: file.split('/').pop() });
    await c.close();
  }
}

fs.writeFileSync(`${OUT}/states-${TAG}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2).slice(0, 4000));
await browser.close();
