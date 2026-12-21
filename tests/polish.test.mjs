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

test('one token set is built from the existing values', () => {
  assert.equal((css.match(/^:root \{/gm) || []).length, 1, 'one base :root token block');
  assert.match(css, /TOKENS - one tidy set of colour, type, spacing and motion values/);
  for (const token of ['--bg: #f1eee6', '--text: #1b1a16', '--space-1: 8px', '--space-6: 64px', '--type-display', '--serif: "Newsreader"', '--ui: "Bricolage Grotesque"']) {
    assert.ok(css.includes(token), `token ${token} is kept`);
  }
  assert.match(css, /html\.dark \{[\s\S]*?--bg: #171512;[\s\S]*?--text: #efe6d6;/);
  assert.ok(!css.includes('--bg: #ffffff'), 'no new palette was added');
});
