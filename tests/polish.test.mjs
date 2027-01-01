/* The plain-stack polish pass: one motion layer, off under reduced motion.
 *
 * These are source assertions, like calendar-shell.test.mjs: the behaviour is
 * a property of the shell, the view redraw path and the stylesheet, and the
 * browser checks live in layout-overflow.test.mjs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const polish = read('polish.js');
const app = read('app.js');
const filters = read('view-filters.js');
const css = read('styles.css');
const html = read('index.html');

test('the shell and every written page load polish.js', () => {
  assert.match(html, /<script src="polish\.js(?:\?[^"]*)?" defer><\/script>/);
  for (const page of ['about.html', 'contact.html', 'help.html', 'press.html', 'privacy.html', 'terms.html', 'status.html', '404.html']) {
    assert.match(read(page), /<script src="\/polish\.js" defer><\/script>/, `${page} loads polish.js`);
  }
});

test('reduced motion switches the pass off, not just shortens it', () => {
  assert.match(polish, /prefers-reduced-motion: reduce/);
  assert.match(polish, /if \(reduced\(\)\) return;/);
  assert.match(polish, /function transition\(update\)[\s\S]*?reduced\(\)[\s\S]*?update\(\);/, 'view transition falls back to an instant update');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.ct-reveal/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.ct-grow/);
});

test('reveal state is cleared after the transition so hover lift still works', () => {
  assert.match(polish, /el\.classList\.add\('ct-reveal-in'\)/);
  assert.match(polish, /function clearReveal\(el\) \{ el\.classList\.remove\('ct-reveal', 'ct-reveal-in'\); \}/);
  assert.match(polish, /propertyName !== 'opacity' && event\.propertyName !== 'transform'/);
});

test('numbers count up once and bars and bubbles grow with CSS transitions', () => {
  assert.match(polish, /COUNT_SELECTOR = '\.kpi-val, \.stat-val, \.rs-val/);
  assert.match(polish, /node\.nodeValue = job\.original/);
  assert.match(polish, /GROW_SELECTOR = '\[data-w\], \.tm-bar, \.taste-bubble'/);
  assert.match(css, /\.ct-grow\.ct-grow-in \{[^}]*transition: transform var\(--motion-slow\)/);
  assert.match(css, /\.taste-bubble\.ct-grow\.ct-grow-in/);
});

test('page and section changes use the View Transitions API with a fallback', () => {
  assert.match(polish, /document\.startViewTransition\(update\)/);
  assert.match(app, /window\.Polish\.transition\(paint\)\.then\(finish\)/);
  assert.match(app, /paint\(\);\s*finish\(\);/, 'instant fallback when paint is not wrapped');
  assert.match(filters, /window\.Polish\.transition\(fn\)/);
  assert.match(filters, /else fn\(\);/, 'instant fallback when polish is absent');
  assert.match(css, /::view-transition-old\(root\)/);
  assert.match(css, /::view-transition-new\(root\)/);
});

test('the UI-details pass keeps its short effects inside 120-250ms and off under reduced motion', () => {
  const motionMs = (literal, token) => {
    if (literal) return Number(literal);
    const def = css.match(new RegExp(`--${token}: (\\d+)ms;`));
    return def ? Number(def[1]) : NaN;
  };
  // Error shake on form error lines: 180ms, transform only, message stays put.
  const shake = css.match(/animation: ctShake (?:var\(--([a-z0-9-]+)\)|(\d+)ms) ease/);
  assert.ok(shake && motionMs(shake[2], shake[1]) >= 120 && motionMs(shake[2], shake[1]) <= 250, 'the error shake is 120-250ms');
  assert.match(css, /@keyframes ctShake \{[\s\S]*?translateX\(-3px\)[\s\S]*?\}\n/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.sf-error \{ animation: none; \} \}/);
  // Theme icon blur swap: 160ms, both glyphs in one spot, instant under reduced motion.
  const blur = css.match(/transition: opacity (?:var\(--([a-z0-9-]+)\)|(\d+)ms) ease, filter (?:var\(--([a-z0-9-]+)\)|(\d+)ms) ease/);
  assert.ok(blur && motionMs(blur[2], blur[1]) >= 120 && motionMs(blur[2], blur[1]) <= 250, 'the icon blur swap is 120-250ms');
  assert.ok(blur && motionMs(blur[4], blur[3]) >= 120 && motionMs(blur[4], blur[3]) <= 250, 'the icon filter swap is 120-250ms');
  assert.match(css, /html\.dark \.theme-toggle \.icon-sun \{ opacity: 1; filter: blur\(0\); \}/);
  assert.match(css, /html\.dark \.theme-toggle \.icon-moon \{ opacity: 0; filter: blur\(3px\); \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.theme-toggle svg \{ transition: none; \} \}/);
  assert.ok(!/\.theme-toggle \.icon-(sun|moon) \{ display: (none|block); \}/.test(css), 'the icons cross-fade instead of flipping display');
  // Counters that change while the page is open use equal-width digits.
  assert.match(css, /\.data-count, \.sugg-count, \.cal-month-sum, \.cal-sum-counts \{ font-variant-numeric: tabular-nums; \}/);
});

test('one token set is built from the existing values', () => {
  assert.equal((css.match(/^:root \{/gm) || []).length, 1, 'one base :root token block');
  assert.match(css, /TOKENS - one tidy set of colour, type, spacing and motion values/);
  for (const token of ['--bg: #f1eee6', '--text: #1b1a16', '--space-1: 8px', '--space-6: 64px', '--type-display', '--serif: "Newsreader"', '--ui: "Bricolage Grotesque"']) {
    assert.ok(css.includes(token), `token ${token} is kept`);
  }
  assert.match(css, /html\.dark \{[\s\S]*?--bg: #111815;[\s\S]*?--text: #e8e3d6;/);
  assert.ok(!css.includes('--bg: #ffffff'), 'no new palette was added');
});
