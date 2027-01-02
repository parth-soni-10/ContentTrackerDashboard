/* The written pages' CSS bundle.
 *
 * /about, /contact, /privacy, /terms, /help, /press, /status and /404 have no
 * client app that creates view classes. They used to link the full readable
 * styles.css and doc-page.css: 274,395 raw bytes, 4,962 lines and 56,388 gzip
 * bytes of app-view rules a prose page never matches. The deploy now purges
 * rules that cannot match those pages, minifies styles.css + doc-page.css in
 * order, and links one content-addressed docs.<hash>.css. These tests pin the
 * purger and the staged output, including the measured byte ceiling.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { bundleAssets, minifyCss, purgeCss } from '../tools/bundle-assets.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = name => readFileSync(join(root, name), 'utf8');
const WRITTEN = ['about.html', 'contact.html', 'privacy.html', 'terms.html', 'help.html', 'press.html', 'status.html', '404.html'];

test('purgeCss keeps every used selector and drops rules that cannot match', () => {
  const out = minifyCss(purgeCss(`
    /* a comment */
    :root { --x: 1; }
    .doc-card, .unused { color: red; }
    .unused-two { color: blue; }
    .press-table td:last-child { text-align: right; }
    @media (max-width: 600px) {
      .doc-main { padding: 0; }
      .cal-grid { display: grid; }
    }
    @font-face { font-family: "X"; src: url("/x.woff2"); }
    @keyframes keep { from { opacity: 0; } to { opacity: 1; } }
    html.dark .doc-card { color: white; }
    #doc { outline: none; }
  `, { classes: new Set(['doc-card', 'doc-main', 'press-table', 'dark']), ids: new Set(['doc']) }));

  assert.ok(out.includes(':root{--x:1}'), 'token block survives');
  assert.ok(out.includes('.doc-card{color:red}'), 'the used part of a selector list survives');
  assert.ok(out.includes('.press-table td:last-child{text-align:right}'), 'descendant selectors survive');
  assert.ok(out.includes('@media (max-width:600px){.doc-main{padding:0}}'), 'media wrapper stays when one rule survives');
  assert.ok(out.includes('@font-face{font-family:"X";src:url("/x.woff2")}'), '@font-face stays verbatim');
  assert.ok(out.includes('@keyframes keep{from{opacity:0}to{opacity:1}}'), 'keyframes stay verbatim');
  assert.ok(out.includes('html.dark .doc-card{color:white}'), 'dark-mode selector survives');
  assert.ok(out.includes('#doc{outline:none}'), 'id selector survives');
  assert.ok(!out.includes('.unused'), 'an unused selector is dropped');
  assert.ok(!out.includes('.cal-grid'), 'an unused rule is dropped');
  assert.ok(!out.includes('@media (max-width:600px){.cal-grid'), 'an empty media wrapper is dropped');
});

test('written pages link one minified, purged, content-addressed stylesheet', () => {
  const temp = mkdtempSync(join(tmpdir(), 'ct-docs-css-'));
  try {
    const excluded = /(^|[\\/])(\.git|\.pages-dist|\.wrangler|\.freebuff|node_modules|tests|functions|netlify|tools|migrations|perf|audit|brag-output|hairline)([\\/]|$)/;
    cpSync(root, temp, {
      recursive: true,
      filter: source => !excluded.test(source.replace(root, '')),
    });

    const result = bundleAssets(temp);
    assert.match(result.docs, /^docs\.[a-f0-9]{10}\.css$/, 'the written pages get a hashed document bundle');
    const docsPath = join(temp, result.docs);
    assert.ok(existsSync(docsPath), 'the document bundle exists');
    const css = readFileSync(docsPath, 'utf8');

    for (const page of WRITTEN) {
      const html = readFileSync(join(temp, page), 'utf8');
      assert.equal((html.match(/rel="stylesheet"/g) || []).length, 1, `${page} links one stylesheet`);
      assert.ok(html.includes(`<link rel="stylesheet" href="/${result.docs}">`), `${page} links the document bundle`);
      assert.ok(!html.includes('/styles.css'), `${page} no longer links the readable stylesheet`);
      assert.ok(!html.includes('/doc-page.css'), `${page} no longer links the readable written-page layer`);
    }

    assert.ok(!css.includes('/*'), 'comments are stripped');
    assert.ok(!css.includes('\n'), 'the document bundle is one minified line');
    for (const selector of ['.doc-main', '.doc-card', '.doc-foot', '.press-table', '.press-stats', '.press-cite', '.doc-error', '.status-table', '.skip-link', ':root', '@font-face', 'html.dark']) {
      assert.ok(css.includes(selector), `${selector} survives for the written pages`);
    }
    for (const dead of ['.cal-grid', '.data-table', '.kpi-row', '.taste-map-wrap', '.ct-date', '.ac-axis', '.admin-card', '.submit-card']) {
      assert.ok(!css.includes(dead), `${dead} is app-only and is purged from the written pages`);
    }

    // Measured 2027-01-02: before 274,395 raw / 56,388 gzip in 2 requests;
    // after 36,552 raw / 7,467 gzip in 1 request. Ceiling is the measured value + ~10%.
    const raw = statSync(docsPath).size;
    const gzip = gzipSync(readFileSync(docsPath), { level: 9 }).length;
    assert.ok(raw <= 40500 && gzip <= 8250, `written CSS is ${raw} B raw / ${gzip} B gzip, over the 40,500 / 8,250 budget`);
    assert.ok(raw < statSync(join(temp, 'styles.css')).size, 'the document bundle is smaller than the source stylesheet alone');

    const headers = readFileSync(join(temp, '_headers'), 'utf8');
    assert.ok(headers.includes(`/${result.docs}\n  Cache-Control: public, max-age=31536000, immutable`), 'the hashed document bundle is immutable');
    assert.match(headers, /^\/styles\.css$/m, 'the readable stylesheet keeps its fixed-name cache rule');
    assert.match(headers, /^\/doc-page\.css$/m, 'the readable written-page layer keeps its fixed-name cache rule');
    assert.equal(headers.split(`/${result.docs}\n`).length - 1, 1, 'exactly one cache rule is emitted for the document bundle');

    // The repository keeps its readable links; only the staged copy is rewritten.
    assert.ok(read('about.html').includes('href="/styles.css"'), 'the source about page keeps the readable stylesheet');
    assert.ok(read('about.html').includes('href="/doc-page.css"'), 'the source about page keeps the readable layer');
    assert.ok(!read('about.html').includes('docs.'), 'no document bundle reference is committed');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
