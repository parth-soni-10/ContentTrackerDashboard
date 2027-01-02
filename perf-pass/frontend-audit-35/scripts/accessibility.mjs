// Real accessibility checks with axe-core 4.10.2 + keyboard/focus checks.
import { chromium } from '/tmp/uitools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';

const ROOT = '/workspace/chats/78dddb2fc29335ad22a5c057';
const OUT = `${ROOT}/ContentTrackerDashboard/perf-pass/frontend-audit-35/raw`;
const BASE = process.env.BASE || 'https://contenttrackerdashboard.pages.dev';
const TAG = process.env.TAG || 'live';
const ROUTES = ['/', '/current', '/alltime', '/data', '/calendar', '/timeline', '/about', '/help'];
const axeSrc = fs.readFileSync('/tmp/axe/node_modules/axe-core/axe.min.js', 'utf8');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });

async function open(ctx, route) {
  const page = await ctx.newPage();
  await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('h1', { timeout: 25000 }).catch(() => null);
  await page.waitForFunction(() => ![...document.querySelectorAll('.loading-line')].some(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }), { timeout: 20000 }).catch(() => null);
  await page.waitForTimeout(route === '/calendar' || route === '/data' ? 2200 : 600);
  return page;
}

// 1. axe-core on all 8 routes x 390/1280 x light/dark
const axeResults = [];
for (const width of [390, 1280]) {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: theme, isMobile: width <= 390, hasTouch: width <= 390, bypassCSP: true });
    await ctx.addInitScript(t => { try { localStorage.setItem('ct-theme', t); } catch {} }, theme);
    for (const route of ROUTES) {
      const page = await open(ctx, route);
      await page.addScriptTag({ content: axeSrc });
      let res;
      try {
        res = await page.evaluate(async () => await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
          resultTypes: ['violations', 'incomplete', 'passes'],
        }));
      } catch (e) { res = { error: String(e) }; }
      const pick = r => (r.violations || []).map(v => ({ id: v.id, impact: v.impact, help: v.help, helpUrl: v.helpUrl, nodes: v.nodes.map(n => ({ target: n.target, html: String(n.html).slice(0, 180), failureSummary: String(n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 260) })).slice(0, 6) }));
      const contrastPass = (res.passes || []).find(p => p.id === 'color-contrast');
      const contrastInc = (res.incomplete || []).find(p => p.id === 'color-contrast');
      const row = {
        tag: TAG, base: BASE, route, width, theme,
        violations: pick(res), incompleteCount: (res.incomplete || []).length,
        incompleteIds: [...new Set((res.incomplete || []).map(v => v.id))],
        contrastPassNodes: contrastPass ? contrastPass.nodes.length : 0,
        contrastIncompleteNodes: contrastInc ? contrastInc.nodes.length : 0,
        contrastIncomplete: contrastInc ? contrastInc.nodes.slice(0, 8).map(n => ({ target: n.target, html: String(n.html).slice(0, 160), summary: String(n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 200) })) : [],
        error: res.error || null,
      };
      axeResults.push(row);
      fs.writeFileSync(`${OUT}/axe/axe-${TAG}.json`, JSON.stringify(axeResults, null, 2));
      console.log('AXE', width, theme, route, 'viol', row.violations.length, 'inc', row.incompleteCount, 'contrastPass', row.contrastPassNodes, 'contrastInc', row.contrastIncompleteNodes);
      await page.close();
    }
    await ctx.close();
  }
}

// 2. keyboard reach, focus rings and skip link at 390 and 1280, light
const focusResults = [];
for (const width of [390, 1280]) {
  const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: 'light', isMobile: width <= 390, hasTouch: width <= 390 });
  await ctx.addInitScript(() => { try { localStorage.setItem('ct-theme', 'light'); } catch {} });
  for (const route of ROUTES) {
    const page = await open(ctx, route);
    const seq = [];
    await page.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
    await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
    for (let i = 0; i < 24; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const focusVisible = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== 'none');
        return {
          tag: el.tagName.toLowerCase(), id: el.id || null, cls: String(el.className || '').slice(0, 70),
          text: String(el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 60),
          href: el.getAttribute('href') || null,
          outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`,
          boxShadow: cs.boxShadow === 'none' ? 'none' : cs.boxShadow.slice(0, 70),
          focusVisible,
          rect: { w: Math.round(r.width), h: Math.round(r.height) },
        };
      });
      if (!info) break;
      seq.push(info);
      if (i > 2 && seq[0]?.cls.includes('skip-link') && info.cls.includes('skip-link')) break;
    }
    // Skip link: first Tab, check it becomes visible, then Enter
    await page.evaluate(() => { document.activeElement && document.activeElement.blur && document.activeElement.blur(); window.scrollTo(0, 0); });
    await page.keyboard.press('Tab');
    const skipBefore = await page.evaluate(() => {
      const el = document.activeElement; const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
      return { cls: String(el.className || ''), text: String(el.innerText || '').trim(), visibleAboveTop: r.top >= -1, top: Math.round(r.top), transform: cs.transform, href: el.getAttribute('href') };
    });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
    const skipAfter = await page.evaluate(() => ({
      hash: location.hash,
      active: document.activeElement ? document.activeElement.tagName.toLowerCase() + '#' + (document.activeElement.id || '') : null,
      scrollY: Math.round(window.scrollY),
      mainTop: (() => { const t = document.querySelector(location.hash || '#app, main'); if (!t) return null; return Math.round(t.getBoundingClientRect().top); })(),
    }));
    const noRing = seq.filter(x => !x.focusVisible);
    focusResults.push({ tag: TAG, route, width, tabStops: seq.length, noVisibleFocus: noRing, firstStops: seq.slice(0, 4), skipBefore, skipAfter });
    fs.writeFileSync(`${OUT}/axe/focus-${TAG}.json`, JSON.stringify(focusResults, null, 2));
    console.log('FOCUS', width, route, 'stops', seq.length, 'noRing', noRing.length, 'skip', JSON.stringify(skipBefore), '->', JSON.stringify(skipAfter));
    await page.close();
  }
  await ctx.close();
}
await browser.close();
console.log('DONE axe', axeResults.length, 'focus', focusResults.length);
