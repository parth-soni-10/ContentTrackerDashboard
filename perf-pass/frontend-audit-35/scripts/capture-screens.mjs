// Real rendered-screen capture for the 35-point audit.
// 8 routes x 4 widths (1440, 1280, 768, 390) x 2 themes (light, dark).
// Saves full-page screenshots + per-load metrics (overflow, clipping, layout
// shift, headings, tap targets, labels, images, requests, errors).
import { chromium } from '/tmp/uitools/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/workspace/chats/78dddb2fc29335ad22a5c057';
const OUT = `${ROOT}/ContentTrackerDashboard/perf-pass/frontend-audit-35/raw/screens`;
const BASE = process.env.BASE || 'https://contenttrackerdashboard.pages.dev';
const TAG = process.env.TAG || 'live';
const READY_MS = Number(process.env.READY_MS || 20000);
const ROUTES = (process.env.ROUTES ? process.env.ROUTES.split(',') : ['/', '/current', '/alltime', '/data', '/calendar', '/timeline', '/about', '/help']);
const WIDTHS = [1440, 1280, 768, 390];
const THEMES = ['light', 'dark'];
const slugOf = p => p === '/' ? 'home' : p.replace(/^\/+|\/+$/g, '').replace(/\//g, '-');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
});
const results = [];

const collect = () => {
  const vis = el => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  };
  const pathOf = el => {
    const bits = [];
    let n = el;
    for (let i = 0; i < 4 && n && n.nodeType === 1; i++) {
      bits.unshift(n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (n.classList.length ? '.' + [...n.classList].slice(0, 2).join('.') : ''));
      n = n.parentElement;
    }
    return bits.join('>');
  };
  const short = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const cw = document.documentElement.clientWidth;
  const out = {
    title: document.title,
    lang: document.documentElement.lang,
    themeClass: document.documentElement.className,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    bodyColor: getComputedStyle(document.body).color,
    docScrollWidth: document.documentElement.scrollWidth,
    docClientWidth: cw,
    bodyScrollWidth: document.body.scrollWidth,
    docScrollHeight: document.documentElement.scrollHeight,
    overflowPx: Math.max(0, document.documentElement.scrollWidth - cw),
    offRight: [], offLeft: [], clipped: [], tiny: [], unnamedControls: [], headings: [], skips: [], h1: [],
    imgs: { count: 0, missingAlt: [], noDimensionAttrs: 0, lazy: 0, srcset: 0, external: 0 },
    forms: { controls: 0, unlabeled: [] },
    landmarks: { header: document.querySelectorAll('header').length, nav: document.querySelectorAll('nav').length, main: document.querySelectorAll('main').length, footer: document.querySelectorAll('footer').length },
    skipLink: document.querySelector('.skip-link')?.getAttribute('href') || null,
    tokens: {},
  };
  const all = document.querySelectorAll('body *');
  for (const el of all) {
    if (!vis(el)) continue;
    if (el.closest('.sr-only, .skip-link, .icon-sprite, script, style, noscript, template, svg')) continue;
    const r = el.getBoundingClientRect();
    if (r.right > cw + 0.5 && out.offRight.length < 25) out.offRight.push({ sel: pathOf(el), right: Math.round(r.right), w: Math.round(r.width), text: short(el.innerText || el.getAttribute('aria-label') || '') });
    if (r.left < -0.5 && out.offLeft.length < 15) out.offLeft.push({ sel: pathOf(el), left: Math.round(r.left), w: Math.round(r.width), text: short(el.innerText || '') });
    if (el.children.length === 0 && el.textContent.trim()) {
      const cs = getComputedStyle(el);
      const clippedX = el.scrollWidth > el.clientWidth + 1 && /hidden|clip/.test(cs.overflowX);
      const clippedY = el.scrollHeight > el.clientHeight + 1 && /hidden|clip/.test(cs.overflowY);
      if ((clippedX || clippedY) && out.clipped.length < 30) out.clipped.push({ sel: pathOf(el), text: short(el.textContent), sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight, ox: cs.overflowX, oy: cs.overflowY });
    }
  }
  for (const el of document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="tab"], [tabindex]')) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 24 - 0.5 || r.height < 24 - 0.5) {
      if (out.tiny.length < 30) out.tiny.push({ sel: pathOf(el), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, text: short(el.innerText || el.getAttribute('aria-label') || el.value) });
    }
  }
  for (const el of document.querySelectorAll('button, a[href], [role="button"]')) {
    if (!vis(el)) continue;
    const text = short(el.innerText);
    const name = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title') || el.querySelector('img[alt]')?.getAttribute('alt') || '';
    if (!text && !name) out.unnamedControls.push({ sel: pathOf(el), html: el.outerHTML.slice(0, 160) });
  }
  const hs = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(vis);
  out.headings = hs.map(e => ({ tag: e.tagName, text: short(e.innerText) }));
  const lv = hs.map(e => +e.tagName[1]);
  for (let i = 1; i < lv.length; i++) if (lv[i] - lv[i - 1] > 1) out.skips.push({ from: hs[i - 1].tagName + ':' + short(hs[i - 1].innerText), to: hs[i].tagName + ':' + short(hs[i].innerText) });
  out.h1 = [...document.querySelectorAll('h1')].filter(vis).map(e => short(e.innerText));
  for (const im of document.querySelectorAll('img')) {
    out.imgs.count++;
    if (!im.hasAttribute('alt')) out.imgs.missingAlt.push((im.getAttribute('src') || '').slice(-80));
    if (!im.hasAttribute('width') || !im.hasAttribute('height')) out.imgs.noDimensionAttrs++;
    if (im.getAttribute('loading') === 'lazy') out.imgs.lazy++;
    if (im.hasAttribute('srcset')) out.imgs.srcset++;
    if (/^https?:/.test(im.getAttribute('src') || '')) out.imgs.external++;
  }
  for (const el of document.querySelectorAll('input, select, textarea')) {
    if (!vis(el) || el.type === 'hidden') continue;
    out.forms.controls++;
    const id = el.id;
    const labelled = (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)) || el.closest('label') || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.type === 'submit';
    if (!labelled) out.forms.unlabeled.push(pathOf(el));
  }
  for (const tok of ['NaN', 'undefined', 'Invalid Date', 'Loading…']) {
    const m = document.body.innerText.match(new RegExp('(.{0,25})' + tok + '(.{0,25})'));
    if (m) out.tokens[tok] = short(m[0]);
  }
  if (window.__perf) out.perf = { lcp: Math.round(window.__perf.lcp), cls: +(window.__perf.cls || 0).toFixed(4), longTasks: window.__perf.long.length, longTaskMs: Math.round(window.__perf.lt) };
  return out;
};

for (const width of WIDTHS) {
  for (const theme of THEMES) {
    const ctx = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : width === 768 ? 1024 : 900 },
      colorScheme: theme, deviceScaleFactor: 1, isMobile: width <= 390, hasTouch: width <= 768,
      // reduced motion makes the site's own CSS show every scroll-reveal block
      // at opacity 1, so a full-page screenshot shows the whole page, not blanks.
      reducedMotion: 'reduce',
    });
    await ctx.addInitScript(t => { try { localStorage.setItem('ct-theme', t); } catch {} }, theme);
    for (const route of ROUTES) {
      const page = await ctx.newPage();
      const consoleErrors = [], pageErrors = [], failed = [], bad = [], hosts = new Set();
      page.on('console', m => { if (m.type() === 'error' && !/Permissions-Policy/.test(m.text())) consoleErrors.push(m.text().slice(0, 180)); });
      page.on('pageerror', e => pageErrors.push(String(e).slice(0, 180)));
      page.on('requestfailed', r => { const u = r.url(); if (!/cloudflareinsights/.test(u)) failed.push(u.slice(0, 160) + ' :: ' + (r.failure()?.errorText || '')); });
      page.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url().slice(0, 160)); });
      page.on('request', r => { try { const h = new URL(r.url()).hostname; if (h !== new URL(BASE).hostname) hosts.add(h); } catch {} });
      await page.addInitScript(() => {
        window.__perf = { lcp: 0, cls: 0, long: [], lt: 0 };
        try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.startTime > window.__perf.lcp) window.__perf.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch {}
        try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch {}
        try { new PerformanceObserver(l => { for (const e of l.getEntries()) { window.__perf.long.push(e.duration); window.__perf.lt += e.duration; } }).observe({ type: 'longtask', buffered: true }); } catch {}
      });
      let status = null, error = null, responseTime = null;
      const t0 = Date.now();
      try {
        const resp = await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
        status = resp ? resp.status() : null;
        await page.waitForSelector('main h1, #app h1, .doc-main h1, h1', { timeout: 25000 }).catch(() => null);
        const READY = {
          '/': '.rw-card, .readme-hero',
          '/current': '.kpi-row',
          '/alltime': '.kpi-row',
          '/data': '#dat-table tbody tr, #dat-table .empty-state, #dat-main .note-card',
          '/calendar': '.cal-grid-body, .cal-agenda, .cal-year, .cal-retry, #cal-main .note-card, #cal-main .empty-state',
          '/timeline': '.tl-section, .tl-future, .tl-jump, #tl-main .note-card',
          '/about': '.doc-card',
          '/help': '.doc-card',
        };
        await page.waitForSelector(READY[route] || 'main h1', { timeout: READY_MS }).catch(() => null);
        await page.waitForFunction(() => ![...document.querySelectorAll('.loading-line')].some(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }), { timeout: 30000 }).catch(() => null);
        await page.evaluate(() => document.fonts.ready).catch(() => null);
        await page.waitForTimeout(route === '/calendar' || route === '/data' ? 1800 : 1200);
      } catch (e) { error = String(e).slice(0, 240); }
      responseTime = Date.now() - t0;
      await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
      const data = error && !status ? { error } : await page.evaluate(collect);
      await page.waitForTimeout(250);
      const slug = slugOf(route);
      const file = `${OUT}/${TAG}_${slug}_${width}_${theme}.png`;
      try { await page.screenshot({ path: file, fullPage: true, timeout: 30000 }); } catch (e) { error = (error ? error + '; ' : '') + 'shot:' + String(e).slice(0, 100); }
      const row = { tag: TAG, base: BASE, route, width, theme, status, loadMs: responseTime, screenshot: path.basename(file), consoleErrors, pageErrors, failed, bad, externalHosts: [...hosts], ...data };
      results.push(row);
      fs.writeFileSync(`${OUT}/../screens-${TAG}.json`, JSON.stringify(results, null, 2));
      console.log(TAG, width, theme, route, 'status', status, 'ov', row.overflowPx, 'off', row.offRight?.length || 0, 'clip', row.clipped?.length || 0, 'tiny', row.tiny?.length || 0, 'cls', row.perf?.cls, 'err', consoleErrors.length + pageErrors.length, 't', responseTime);
      await page.close();
    }
    await ctx.close();
  }
}
await browser.close();
console.log('DONE', results.length, 'captures');
