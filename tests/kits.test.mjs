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

test('the shell loads no widget itself, and the one it preloads is the read app.js makes', async () => {
  const tags = [...html.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m => m[1]);
  const sources = [...listBlock('KIT_SOURCES').matchAll(/'([^']+\.js)'/g)].map(m => m[1]);
  for (const source of sources) {
    assert.ok(!tags.includes(source), `${source} is app.js's to load, not the shell's`);
  }
  // A preload the page never asks for is a wasted request; one whose URL differs
  // by a query is a second request and no warm start.
  const preload = html.match(/<link rel="preload" href="([^"]+)" as="fetch"/);
  assert.ok(preload, 'the shell preloads the watchlist');
  const watched = app.match(/const WATCHLIST_URL = '([^']+)'/)[1];
  assert.equal(preload[1], watched, 'the preload is the URL app.js fetches');
  // The archive boots no app, so the router drops it there.
  const router = read('functions/_router.js');
  assert.match(router, /preload[\s\S]{0,120}watchlist/, 'the archive shell drops the preload');
});
