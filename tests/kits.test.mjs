/* The widgets app.js loads by itself.
 *
 * They are not script tags any more, so a typo in a name is not a broken page -
 * it is a widget that quietly never appears. These pin the two lists to each
 * other and to the files on disk, and pin the one request the shell makes on
 * the app's behalf.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import ViewRoutes from '../view-routes.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const app = read('app.js');
const html = read('index.html');

const listBlock = name => {
  const match = app.match(new RegExp('const\\s+' + name + '\\s*=\\s*(?:\\{|\\[)([\\s\\S]*?)(?:\\}|\\]);'));
  assert.ok(match, `app.js declares ${name}`);
  return match[1];
};

test('every widget app.js asks for is a file in the repository', async () => {
  const sources = [...listBlock('KIT_SOURCES').matchAll(/'([^']+\.js)'/g)].map(m => m[1]);
  assert.ok(sources.length >= 10, 'the kit list is not empty');
  for (const source of sources) {
    assert.ok(existsSync(root + source), `${source} exists`);
  }
});

test('every view asks only for widgets that are in the list', async () => {
  const sources = new Set([...listBlock('KIT_SOURCES').matchAll(/'([^']+\.js)'/g)].map(m => m[1].replace(/\.js$/, '')));
  const pages = Object.entries(ViewRoutes.kitsByPage());
  assert.ok(pages.length >= 9, 'every view is listed');
  for (const [page, names] of pages) {
    for (const name of names) {
      assert.ok(sources.has(name), `${page} asks for ${name}, which is loaded`);
    }
  }
  // The home view is the one held to its first screen: it must not wait for a
  // chart, a table or a radio group it never shows. The goal card's meter is
  // its one extra component.
  assert.deepEqual(pages.find(([page]) => page === 'readme')[1], ['stepper', 'meter']);
});

test('the shell loads no widget itself and preloads no data', async () => {
  const tags = [...html.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m => m[1]);
  const sources = [...listBlock('KIT_SOURCES').matchAll(/'([^']+\.js)'/g)].map(m => m[1]);
  for (const source of sources) {
    assert.ok(!tags.includes(source), `${source} is app.js's to load, not the shell's`);
  }
  // The watchlist used to be preloaded here. app.js asks for it with ?fresh=
  // after a write and without it otherwise, so the tag was a second download on
  // the pages it helped and a wasted one everywhere else.
  assert.ok(!/<link rel="preload"[^>]+as="fetch"/.test(html), 'the shell preloads no data');
  // Only the observer pair every page uses starts after the first paint. A
  // view's own kits load when its route opens; a page must not fetch the rest.
  assert.match(app, /else loadAfterPaintKits\(\);/, 'the observers start after the first paint');
  assert.doesNotMatch(app, /KIT_SOURCES\.forEach\(/, 'no page downloads every widget');
});

// A render function's markup says which widgets it needs. When the list and the
// markup disagree the page still draws - as a native select where the design has
// a chip row - so nothing else fails until someone looks at it.
test('every view waits for the widgets its own markup uses', async () => {
  const markers = {
    'data-glide': 'glide-select',
    'data-swipe-row': 'swipe-row',
    'data-timeline-calendar': 'timeline-calendar',
    'data-jelly-radio': 'jelly-radio',
    'data-rubber-segment': 'rubber-segment',
    'TimeUndo.mount': 'time-undo',
    'SlideCommit.ask': 'slide-commit',
    'InlineTable.attach': 'inline-table',
    'InlineMenu.attach': 'inline-menu',
    'AnalyticsChart.render': 'analytics-chart',
    'data-date-picker': 'date-picker',
    'data-tip': 'tooltip',
    'data-meter': 'meter',
    'window.DataPager': 'pager',
  };
  // Each view is one module now (views/<page>.js), so the render function and
  // every helper that builds its markup are in the same file: one window to
  // search, and no chance of reading a neighbour's section by accident. A view
  // that imports another one (Admin imports the calendar it embeds) is judged on
  // both files: the imported markup needs the imported page's kits too.
  const withImports = page => {
    const seen = new Set();
    let text = '';
    const walk = file => {
      if (seen.has(file)) return;
      seen.add(file);
      const body = read(file);
      text += body;
      for (const match of body.matchAll(/^import '([^']+\.js)';$/gm)) {
        walk('views/' + match[1].replace(/^\.\//, ''));
      }
    };
    walk(`views/${page}.js`);
    return text;
  };
  const views = {
    readme: 'renderReadme', current: 'renderCurrentYear', alltime: 'renderAllTime',
    data: 'renderData', timeline: 'renderTimeline', calendar: 'renderCalendar',
    suggestions: 'renderSuggestions', submit: 'renderSubmit',
    admin: 'renderAdmin',
  };
  const pages = new Map(Object.entries(ViewRoutes.kitsByPage()));
  for (const [page, fn] of Object.entries(views)) {
    const file = `views/${page}.js`;
    const view = read(file);
    assert.ok(view.includes(`function ${fn}(`), `${file} has ${fn}`);
    assert.ok(view.includes('Object.assign(window,'), `${file} publishes what the shell calls`);
    const all = withImports(page);
    for (const [marker, kit] of Object.entries(markers)) {
      if (!all.includes(marker)) continue;
      assert.ok(pages.get(page).includes(kit), `${page} uses ${marker}, so it must load ${kit}`);
    }
    // Every native date field is drawn by the one shared date picker. A new
    // view that adds type="date" must ask for date-picker in view-routes.js.
    if (/type=["']date["']/.test(all)) {
      assert.ok(pages.get(page).includes('date-picker'), `${page} has a native date field, so it must load date-picker`);
    }
  }
});
