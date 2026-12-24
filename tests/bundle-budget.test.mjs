/* The size budget for a page's JavaScript.
 *
 * app.js used to carry every view: 101.5 KB gzip before the first fetch on
 * /calendar, /data and /, whether the page drew those views or not. A slow 4G
 * profile spent ~1.65 s downloading it, which was most of the wait before the
 * page could show its largest content.
 *
 * Each view is now views/<page>.js, imported when its route paints, and the
 * shell (app.js) holds only shared state and helpers. These budgets are the
 * measured gzip size of what the page actually loads: every script in
 * index.html, app.js, the page's own module and any module it imports
 * statically (the Admin page imports the calendar it embeds), and the kits the
 * page waits for before it can paint. They were taken on 2026-12-13 from the
 * split, with ~10% headroom, and are deliberately a ceiling rather than a
 * target: a page that grows past its number fails here instead of quietly
 * getting slower.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

import ViewRoutes from '../view-routes.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = name => readFileSync(join(root, name), 'utf8');
const gz = name => gzipSync(readFileSync(join(root, name)), { level: 9 }).length;

const app = read('app.js');
const html = read('index.html');

const listBlock = name => {
  const match = app.match(new RegExp('const\\s+' + name + '\\s*=\\s*(?:\\{|\\[)([\\s\\S]*?)(?:\\}|\\]);'));
  assert.ok(match, `app.js declares ${name}`);
  return match[1];
};

// Every script the document asks for, in order, without its cache query.
const SHELL = [...html.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m => m[1]);
const KITS = [...listBlock('KIT_SOURCES').matchAll(/'([^']+\.js)'/g)].map(m => m[1]);
// The page -> widgets list is view-routes.js's, the one view list.
const PAGE_KITS = new Map(Object.entries(ViewRoutes.kitsByPage()));
// The page -> render map app.js uses to pick a module's entry point. It is one
// line in the source, so read the names out of the braces rather than per line.
const VIEW_RENDER = [...(app.match(/const VIEW_RENDER = \{([^}]*)\};/) || [, ''])[1]
  .matchAll(/(\w+):/g)].map(m => m[1]);

// The measured size plus ~10%, rounded up. One number per page, in bytes of
// gzip; see the header for how they were taken.
const BUDGET = {
  // Raised from 61,000 on 2026-12-23 for meter.js on the goal card
  // (measured 61,760 B).
  readme: 68000,
  current: 65000,
  // Raised from 65,000 on 2026-12-21 for polish.js (measured 65,199 B).
  alltime: 67000,
  // Raised from 72,500 on 2026-12-23 for the pager, tooltip and meter kits
  // on the Data view (measured 75,786 B).
  data: 84000,
  timeline: 62000,
  calendar: 108000,
  // Raised from 65,000 on 2026-12-21 for polish.js (measured 65,062 B).
  suggestions: 67000,
  submit: 60500,
  // Admin embeds the calendar, so its import and the calendar's own filter
  // widgets count against its budget. The jelly-radio and rubber-segment kits
  // were uncounted until the idle all-kits prefetch was removed: they used to
  // arrive outside the budget, so the page's real JavaScript was ~240 KB while
  // this number read 140 KB. The cap now counts them and the page still loads
  // ~100 KB less than before. Raised by 5 KB on 2026-12-19 for the shared
  // dependency-free date picker on the Watch Date field (measured 146,831 B).
  // Raised by 3 KB on 2026-12-20 for the manual season and runtime controls
  // in the Missing fields card (measured 151,286 B).
  // Raised by 4 KB on 2026-12-21 for polish.js (measured 155,306 B).
  // Raised by 4 KB on 2026-12-21 for Autofill and save all in the Missing
  // fields card (measured 157,666 B).
  admin: 161000,
};
// app.js is what every page pays before its view starts; the split's whole
// point is that this number stays small.
const APP_BUDGET = 32000;

test('the shell stays inside its own budget', () => {
  const size = gz('app.js');
  assert.ok(size <= APP_BUDGET, `app.js is ${size} B gzip, over its ${APP_BUDGET} B budget`);
});

test('every view is a module, and every module a file', () => {
  assert.equal(VIEW_RENDER.length, 9, 'app.js lists nine views');
  for (const page of VIEW_RENDER) {
    assert.ok(existsSync(join(root, 'views', page + '.js')), `views/${page}.js exists`);
    assert.ok(PAGE_KITS.has(page), `${page} has a kit list`);
  }
});

// The page's module plus every module it imports statically. Admin imports the
// calendar it embeds; counting only the entry file would let that page double
// its real JavaScript without the budget noticing.
function viewFiles(page) {
  const seen = new Set();
  const walk = file => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(join(root, file), 'utf8');
    for (const match of text.matchAll(/^import '([^']+\.js)';$/gm)) {
      walk('views/' + match[1].replace(/^\.\//, ''));
    }
  };
  walk(`views/${page}.js`);
  return [...seen];
}

for (const [page, budget] of Object.entries(BUDGET)) {
  test(`${page} stays inside its JavaScript budget`, () => {
    const files = [
      ...SHELL,
      ...viewFiles(page),
      ...PAGE_KITS.get(page).map(kit =>
        KITS.find(file => file.replace(/\.js$/, '').split('/').pop() === kit)),
    ];
    const total = files.reduce((sum, file) => sum + gz(file), 0);
    assert.ok(total <= budget,
      `${page} loads ${total} B gzip of JavaScript (${files.join(', ')}), over its ${budget} B budget`);
  });
}
