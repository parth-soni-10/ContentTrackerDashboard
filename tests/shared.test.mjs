/* The helpers every page shares.
 *
 * These are the values a reader sees, so the cases worth pinning are the ones
 * that used to be written twice: a thousands separator, an "hrs" figure, a
 * stored date read as a local day, and an endpoint answer that may be a refusal
 * or a page that is not JSON at all.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Shared = require('../shared.js');

test('numbers group with en-GB and keep a requested precision', () => {
  assert.equal(Shared.number(3092), '3,092');
  assert.equal(Shared.number(396), '396');
  assert.equal(Shared.number(1234567), '1,234,567');
  assert.equal(Shared.number(8.25, 1), '8.3');
  assert.equal(Shared.number(8, 2), '8.00');
  // A figure the page cannot read is a dash, never "NaN" on screen.
  assert.equal(Shared.number(''), '0');
  assert.equal(Shared.number('nonsense'), '-');
  assert.equal(Shared.number(NaN), '-');
  assert.equal(Shared.number(Infinity), '-');
});

test('minutes become the hours line, one trimmed decimal', () => {
  assert.equal(Shared.hours(90), '1.5 hrs');
  assert.equal(Shared.hours(120), '2 hrs');
  assert.equal(Shared.hours(0), '0 hrs');
  assert.equal(Shared.hours(60 * 60 * 50 + 300), '3005 hrs');
  assert.equal(Shared.hours(null), '0 hrs');
});

test('a stored date is a local day, whatever the spelling', () => {
  const iso = Shared.parseDate('2026-08-29');
  assert.equal(iso.getFullYear(), 2026);
  assert.equal(iso.getMonth(), 7);
  assert.equal(iso.getDate(), 29);
  // A date-only string must not be read as UTC midnight: the day would move
  // back one for anyone west of Greenwich.
  assert.equal(iso.getHours(), 0);

  const display = Shared.parseDate('29-Aug-26');
  assert.equal(display.getDate(), 29);
  assert.equal(display.getMonth(), 7);

  assert.equal(Shared.parseDate(''), null);
  assert.equal(Shared.parseDate('   '), null);
  assert.equal(Shared.parseDate(undefined), null);
});

test('an unreadable date sorts as zero, so undated rows sink', () => {
  assert.equal(Shared.dateStamp('2026-08-29'), Shared.parseDate('2026-08-29').getTime());
  assert.equal(Shared.dateStamp(''), 0);
  assert.equal(Shared.dateStamp('not a date'), 0);
});

test('a read gives one state from loading, failed and rows', () => {
  assert.equal(Shared.readState({ loading: true, failed: false, rows: [] }), 'waiting');
  assert.equal(Shared.readState({ loading: false, failed: true, rows: [] }), 'failed');
  assert.equal(Shared.readState({ loading: false, failed: false, rows: [] }), 'empty');
  assert.equal(Shared.readState({ loading: false, failed: false, rows: [{ Title: 'Dune' }] }), 'loaded');
  // One state, not two flags: waiting wins while a retry is in flight, a failed
  // read stays failed even with old rows, and missing rows are empty.
  assert.equal(Shared.readState({ loading: true, failed: true, rows: [] }), 'waiting');
  assert.equal(Shared.readState({ loading: false, failed: true, rows: [{ Title: 'Dune' }] }), 'failed');
  assert.equal(Shared.readState({ loading: false, failed: false, rows: null }), 'empty');
  assert.equal(Shared.readState(), 'empty');
});

test('a request answers with what the service said, refusals included', async () => {
  const realFetch = globalThis.fetch;
  let sent = null;
  const reply = (body, ok = true, status = 200) => Promise.resolve({
    ok, status,
    json: () => (body instanceof Error ? Promise.reject(body) : Promise.resolve(body)),
  });
  try {
    globalThis.fetch = (url, options) => {
      sent = { url, options };
      return reply({ status: 'ok', rows: 1 });
    };
    const accepted = await Shared.requestJSON('/api');
    assert.equal(accepted.ok, true);
    assert.equal(accepted.status, 200);
    assert.deepEqual(accepted.data, { status: 'ok', rows: 1 });
    // Same-origin and JSON by default.
    assert.equal(sent.url, '/api');
    assert.equal(sent.options.credentials, 'same-origin');
    assert.equal(sent.options.headers.accept, 'application/json');

    globalThis.fetch = () => reply({ error: 'nope' }, false, 409);
    const refused = await Shared.requestJSON('/api', { method: 'POST' });
    assert.equal(refused.ok, false);
    assert.equal(refused.status, 409);
    assert.deepEqual(refused.data, { error: 'nope' });

    // A 200 that is not JSON - an edge page standing in for the endpoint - is
    // null data, not a thrown error the caller has to guess about.
    globalThis.fetch = () => reply(new SyntaxError('not json'));
    const wrong = await Shared.requestJSON('/api');
    assert.equal(wrong.ok, true);
    assert.equal(wrong.data, null);
  } finally {
    globalThis.fetch = realFetch;
  }
});
