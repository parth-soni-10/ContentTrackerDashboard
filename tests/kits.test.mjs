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
  const pages = [...listBlock('KITS_BY_PAGE').matchAll(/^\s*(\w+):\s*\[([^\]]*)\]/gm)];
  assert.ok(pages.length >= 10, 'every view is listed');
  for (const [, page, names] of pages) {
    for (const name of [...names.matchAll(/'([^']+)'/g)].map(m => m[1])) {
      assert.ok(sources.has(name), `${page} asks for ${name}, which is loaded`);
    }
  }
  // The home view is the one held to its first screen: it must not wait for a
  // chart, a table or a radio group it never shows.
  const readme = pages.find(([, page]) => page === 'readme');
  assert.deepEqual([...readme[2].matchAll(/'([^']+)'/g)].map(m => m[1]), ['stepper']);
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
  // The kits are for pages the reader has not opened: they start after the
  // first paint, not while it is still being drawn.
  assert.match(app, /else loadRemainingKits\(\);/, 'the kits start after the first paint');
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
  };
  const renders = {
    readme: 'renderReadme', current: 'renderCurrentYear', alltime: 'renderAllTime',
    data: 'renderData', timeline: 'renderTimeline', calendar: 'renderCalendar',
    perhour: 'renderPerHour', suggestions: 'renderSuggestions', submit: 'renderSubmit',
    admin: 'renderAdmin',
  };
  const pages = new Map([...listBlock('KITS_BY_PAGE').matchAll(/^\s*(\w+):\s*\[([^\]]*)\]/gm)]
    .map(([, page, names]) => [page, [...names.matchAll(/'([^']+)'/g)].map(m => m[1])]));
  for (const [page, fn] of Object.entries(renders)) {
    const start = app.indexOf(`function ${fn}(`);
    assert.ok(start > 0, `app.js has ${fn}`);
    // Each view owns one section of app.js, so its helpers are inside the same
    // window and a widget they create counts too.
    const nextSection = app.indexOf('\n// ──', start);
    const body = app.slice(start, nextSection > 0 ? nextSection : undefined);
    for (const [marker, kit] of Object.entries(markers)) {
      if (!body.includes(marker)) continue;
      assert.ok(pages.get(page).includes(kit), `${page} uses ${marker}, so it must load ${kit}`);
    }
  }
});
