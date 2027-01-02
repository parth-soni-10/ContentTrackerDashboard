// D1 access for the Worker - the watchlist's own store.
//
// The history, because it explains the shape of this file: the watchlist lived
// in a Google Sheet, then in Netlify Database (managed Postgres, queried with
// `pg`), and now in D1. The Sheet is retired and unread - lib/sheets.js and the
// one-shot importer that copied its rows across were deleted once the importer's
// verify pass showed the two stores matching row for row (380 entries, none
// missing, none extra, no disagreement). Nothing here can reach it.
//
// What did *not* change in the move to D1, and must not:
//   * the wire shape. A row still goes out as { _row, Name, Season, …, 'Watch
//     Date' } with a display date like "3-Sep-26" and a Month/Year pair, which
//     is what app.js has always mapped - so the frontend needed no change to
//     read a third store either.
//   * the duplicate rule: name (case-insensitive), season ('S2' = 'Season 2' =
//     '2'), watch date and screentime all equal is the same watch logged twice,
//     and the guard additionally requires the same stored type - a film and a
//     same-named series are different watches even on the same day. It is
//     implemented here in JS against the rows that share a name, the way
//     it was against the sheet, because that normalisation exists in exactly one
//     place - seasonKey below.
//
// What did change: how a concurrent double submit is stopped. Postgres was given
// an advisory lock on the title and the check ran inside that transaction. D1
// has no session locks (and no interactive transactions), so the rule's key is
// computed once, here, into `dup_key`, and the insert carries
// `WHERE NOT EXISTS (… dup_key = ?)` - one atomic statement, which is a stronger
// guarantee than the lock was: two adds arriving together cannot both write,
// whether they reach the same instance or not.
//
// The connection is injected: functions/_router.js calls setDatabase(env.DB)
// per request.
// The Netlify build used to get its connection string from NETLIFY_DB_URL (or
// @netlify/database) - there is no equivalent now, because there is nothing to
// connect to: D1 is a binding.

let database = null;
let ratingTable = null;

function setDatabase(binding) {
  database = binding || null;
  // A new binding (a fresh test database, or a different request's D1) may not
  // have the rating table yet; the readiness check must run again for it.
  ratingTable = null;
}

function dbEnabled() {
  return Boolean(database);
}

function requireDb() {
  if (!database) throw new Error('No database is bound to this Worker');
  return database;
}

/** A SELECT: returns its rows, so callers read `rows[0]` as they did with pg. */
async function rows(sql, params = []) {
  const result = await requireDb().prepare(sql).bind(...params).all();
  return result.results || [];
}

/** A write: returns D1's meta, whose `changes` says whether anything matched. */
async function write(sql, params = []) {
  const result = await requireDb().prepare(sql).bind(...params).run();
  return result.meta || {};
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_SHORT = MONTHS.map(name => name.slice(0, 3));
const GOAL_PROPERTY = 'watch-goal';

// ── Dates ──────────────────────────────────────────────────────────────────
// Two shapes are accepted wherever a date comes in: ISO (what an <input
// type="date"> sends) and the sheet's display format (what old rows and the
// import carry). Everything is stored as 'YYYY-MM-DD' - a plain string, so no
// timezone and no session DateStyle can move a watch date by a day - and read
// back as that same ISO text. Parts outside the calendar (month 13, 30
// February) are rejected rather than stored: without that a "date" of 2026-13-99
// sorted oddly and rendered as "99-undefined-26".
function parseDateParts(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const daysIn = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const valid = parts => {
    if (!parts) return null;
    if (parts.mo < 1 || parts.mo > 12 || parts.d < 1 || parts.d > daysIn(parts.y, parts.mo)) return null;
    return parts;
  };
  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return valid({ y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]) });
  m = text.match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[a-z]*[-/ ](\d{2,4})$/);
  if (m) {
    const mo = MONTH_SHORT.indexOf(m[2].slice(0, 1).toUpperCase() + m[2].slice(1, 3).toLowerCase());
    if (mo < 0) return null;
    let y = Number(m[3]);
    if (y < 100) y += y > 50 ? 1900 : 2000;
    return valid({ y, mo: mo + 1, d: Number(m[1]) });
  }
  return null;
}

const pad = value => String(value).padStart(2, '0');
const isoOf = parts => parts ? `${parts.y}-${pad(parts.mo)}-${pad(parts.d)}` : null;
const displayOf = parts => parts ? `${parts.d}-${MONTH_SHORT[parts.mo - 1]}-${String(parts.y).slice(2)}` : '';
const nowIso = () => new Date().toISOString();

// Normalizes a season so 'S1', 'Season 01' and '1' compare equal - the single
// definition the duplicate rule rests on.
function seasonKey(value) {
  let text = String(value || '').trim().toLowerCase()
    .replace(/^season\s*/, '')
    .replace(/^series\s*/, '')
    .replace(/^#\s*/, '');
  if (/^s\s*\d/.test(text)) text = text.slice(1).trim();
  const number = Number(text);
  return text && Number.isInteger(number) ? '#' + number : text;
}

// ── Read ───────────────────────────────────────────────────────────────────
// The page's row shape: header-style keys, `_row` for the record's id (it was
// the sheet's row number, and the page only ever hands it back), and the date in
// the display format the sheet used.
function toWireRow(row) {
  const parts = parseDateParts(row.watch_date);
  return {
    _row: Number(row.id),
    Name: row.name,
    Season: row.season || '',
    Type: row.type || '',
    'Details/Genre': row.genre || '',
    Platform: row.platform || '',
    'Episode Count': String(row.episodes || 0),
    Screentime: String(Number(row.screentime) || 0),
    'Watch Date': displayOf(parts),
    Month: parts ? MONTHS[parts.mo - 1] : '',
    Year: parts ? String(parts.y) : '',
    // A stored public rating, or '' when the lookup has never found one. The
    // page treats 0 and '' alike as unknown; neither is a value of zero.
    Rating: Number(row.rating) > 0 ? String(Number(row.rating)) : ''
  };
}

// The columns every entry read wants. Postgres spelled the date
// `to_char(watch_date, 'YYYY-MM-DD')` because a ::text cast formats by session
// DateStyle; the column is already ISO text here, so there is nothing to format.
const ENTRY_COLUMNS = 'id, name, season, type, genre, platform, episodes, screentime, watch_date';

async function listEntries() {
  // `watch_date IS NULL` sorts as 0/1 ahead of the date, which is SQLite's
  // spelling of Postgres's `NULLS LAST` and keeps undated rows at the bottom.
  //
  // The rating is joined in from its own table rather than added as a column on
  // `entries`: an admin edit rewrites every entry column, so a rating column
  // would need every edit path to carry it or silently wipe it. A missing
  // rating table (the migration not applied yet) falls back to the watchlist
  // alone, with every rating unknown - exactly what the left join would say.
  let result;
  try {
    result = await rows(
      'SELECT e.id, e.name, e.season, e.type, e.genre, e.platform, e.episodes, e.screentime, e.watch_date, r.rating AS rating' +
      ' FROM entries e LEFT JOIN entry_ratings r ON r.entry_id = e.id' +
      ' ORDER BY (e.watch_date IS NULL) ASC, e.watch_date ASC, e.id ASC'
    );
  } catch (error) {
    result = await rows(
      'SELECT ' + ENTRY_COLUMNS + ' FROM entries ORDER BY (watch_date IS NULL) ASC, watch_date ASC, id ASC'
    );
  }
  return result.map(toWireRow);
}

async function listSuggestions() {
  const result = await rows(
    'SELECT id, title, type, genre, platform, note, submitted_date FROM suggestions ORDER BY id ASC'
  );
  return result.map(row => ({
    _row: Number(row.id),
    Title: row.title,
    Type: row.type || '',
    Genre: row.genre || '',
    Platform: row.platform || '',
    Note: row.note || '',
    Date: displayOf(parseDateParts(row.submitted_date))
  }));
}

// Rows the watchlist itself can never show: the page's `mapRows` drops every
// row whose year reads as 0, so a stored row without a *usable* watch date is
// invisible in every list, chart and search on the site, whatever its
// screentime says. This is the one read that exposes them - the admin cleanup
// card lists them as the raw rows (ids and timestamps included) so they can be
// deleted deliberately.
//
// The filter is applied here in JS, against the same `parseDateParts` the wire
// row is built from, rather than as `watch_date IS NULL AND screentime <= 0` in
// SQL. That predicate was narrower than the reason this read exists: a row with
// no date but a real screentime (id 352, "down cemetry", 508 minutes, on the
// live store) reads as year 0 too, is shown nowhere, and the scan skipped it -
// so the card answered "the database is clean" without having looked. Reading
// the table and asking the date parser is the only way the scan and `mapRows`
// cannot disagree about which rows are reachable.
async function listInvalidEntries() {
  const result = await rows(
    'SELECT id, name, season, type, genre, platform, episodes, screentime, watch_date, created_at, updated_at' +
    ' FROM entries ORDER BY id ASC'
  );
  return result.filter(row => !String(row.name || '').trim() || !parseDateParts(row.watch_date)).map(row => ({
    id: Number(row.id),
    name: row.name,
    season: row.season || '',
    type: row.type || '',
    genre: row.genre || '',
    platform: row.platform || '',
    episodes: Number(row.episodes) || 0,
    screentime: Number(row.screentime) || 0,
    watchDate: row.watch_date || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  }));
}

// ── Write ──────────────────────────────────────────────────────────────────
const clean = (value, max) => String(value == null ? '' : value).trim().slice(0, max);
const intOr = (value, max) => (Number.isFinite(Number(value)) ? Math.max(0, Math.min(max, Math.round(Number(value)))) : 0);

// The duplicate rule's key, computed in exactly one place. A NUL joins the parts
// because it cannot occur in a title, so 'A' + '1' can never collide with 'A1'.
//
// The title part is read the way the page reads it (AdminWrite.dupNormTitle):
// trimmed, lower-cased, and with runs of spaces collapsed - "The   Bear" and
// "The Bear" are one title, and the page's gate treats them as one, so a guard
// that read them as two would be the looser half of a rule the page already
// applies. Rows written before this collapse still carry their original spacing
// in dup_key, so a repeat of one of those is caught by the page (every edit in
// the admin page goes through it) rather than by the insert guard.
function duplicateKey(values) {
  return [
    String(values.name || '').trim().toLowerCase().replace(/\s+/g, ' '),
    seasonKey(values.season),
    isoOf(parseDateParts(values.watchDate)) || '',
    Number(values.screentime) || 0
  ].join('\u0000');
}

// Normalizes an incoming entry once, so the insert and the key cannot disagree.
function normalizeEntry(entry) {
  return {
    name: clean(entry.name, 160),
    season: clean(entry.season, 20),
    type: clean(entry.type, 30),
    genre: clean(entry.genre, 80),
    platform: clean(entry.platform, 80),
    episodes: intOr(entry.episodes, 9999),
    screentime: intOr(entry.screentime, 100000),
    watchDate: isoOf(parseDateParts(entry.watchDate))
  };
}

// Returns { id } for a new row, or { duplicate: id } when the same watch is
// already logged. The insert and its duplicate guard are one statement, so two
// requests that add the same show at the same moment cannot both write. The
// guard also requires the same type: without that a film and a same-named
// series released the same day (both at 0 screentime, as quick-adds arrive)
// would block each other as "duplicates".
async function createEntry(entry) {
  const values = normalizeEntry(entry);
  const key = duplicateKey({ name: values.name, season: values.season, watchDate: values.watchDate, screentime: values.screentime });
  const now = nowIso();
  const meta = await write(
    'INSERT INTO entries (name, season, type, genre, platform, episodes, screentime, watch_date, dup_key, created_at, updated_at)' +
    ' SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?' +
    ' WHERE NOT EXISTS (SELECT 1 FROM entries WHERE dup_key = ? AND type = ?)',
    [values.name, values.season, values.type, values.genre, values.platform, values.episodes, values.screentime,
      values.watchDate, key, now, now, key, values.type]
  );
  if (meta.changes) return { id: Number(meta.last_row_id) };
  const existing = await rows('SELECT id FROM entries WHERE dup_key = ? AND type = ? LIMIT 1', [key, values.type]);
  if (existing.length) return { duplicate: Number(existing[0].id) };
  // The statement changed nothing and no row claims the key: the write did not
  // happen, and there is no id to report. Saying so is the only honest answer -
  // a caller that reads a 200 out of this would tell the page an entry exists
  // that is nowhere in the store.
  throw new Error('The entry was not written');
}

// Returns { id } for a saved edit, { duplicate: id } when the edit would produce
// a second row the add path refuses, or 0 when the id matches no row - the
// callers answer 404 ENTRY_MISSING for that rather than reporting a write that
// did not happen.
//
// The duplicate rule applies to an edit for the same reason it applies to an
// add: an update recomputes `dup_key`, and without this guard it would write a
// pair the insert path refuses - then `createEntry()` for that key would report
// an arbitrary one of the two. `id <> ?` is what makes it a guard on *other*
// rows; the row being edited is never its own duplicate.
async function updateEntry(id, entry) {
  const values = normalizeEntry(entry);
  const key = duplicateKey({ name: values.name, season: values.season, watchDate: values.watchDate, screentime: values.screentime });
  const meta = await write(
    'UPDATE entries SET name = ?, season = ?, type = ?, genre = ?, platform = ?, episodes = ?,' +
    ' screentime = ?, watch_date = ?, dup_key = ?, updated_at = ?' +
    ' WHERE id = ? AND NOT EXISTS (SELECT 1 FROM entries WHERE dup_key = ? AND type = ? AND id <> ?)',
    [values.name, values.season, values.type, values.genre, values.platform, values.episodes, values.screentime,
      values.watchDate, key, nowIso(), id, key, values.type, id]
  );
  if (meta.changes) return { id: Number(id) };
  // Nothing was written: either the row is gone, or the guard refused it.
  const exists = await rows('SELECT id FROM entries WHERE id = ? LIMIT 1', [id]);
  if (!exists.length) return 0;
  const clash = await rows('SELECT id FROM entries WHERE dup_key = ? AND type = ? AND id <> ? LIMIT 1', [key, values.type, id]);
  if (clash.length) return { duplicate: Number(clash[0].id) };
  // The row exists, no other row claims the key, and the update still changed
  // nothing: the write did not happen and there is no id to report.
  throw new Error('The entry was not updated');
}

async function deleteEntry(id) {
  const meta = await write('DELETE FROM entries WHERE id = ?', [id]);
  if (!meta.changes) return 0;
  // The rating rides with the row; deleting the row deletes it. A store whose
  // rating table was never created has nothing to clean, and that failure must
  // not turn a successful delete into an error.
  try { await write('DELETE FROM entry_ratings WHERE entry_id = ?', [id]); } catch (error) { /* no table yet */ }
  return Number(id);
}

// ── Ratings ────────────────────────────────────────────────────────────────
// Public ratings are fetched by the client from TMDB/OMDb. They used to live
// only in that browser's localStorage, so a fresh browser saw no ratings. They
// are written here, with the entry they belong to, and read back on the wire
// row as `Rating`.
//
// Only a fetched rating is written; there is no caller-supplied score. A missing
// rating is an absent row, which the page shows as an em dash. A rating of 0 is
// treated the same way: it is the lookup's "unknown", not a score of zero.
//
// Like the Watchmode cache, this fails soft. The table is created on the first
// write if the migration has not run, and a read before that simply has no
// ratings.

async function ratingReady() {
  if (ratingTable !== null) return ratingTable;
  if (!dbEnabled()) {
    ratingTable = false;
    return false;
  }
  try {
    await rows('SELECT 1 FROM entry_ratings LIMIT 1');
    ratingTable = true;
  } catch (error) {
    try {
      // Keep this shape identical to migrations/0003_entry_ratings.sql. This is
      // the path that runs when the migration has not been applied.
      await write(
        'CREATE TABLE IF NOT EXISTS entry_ratings (' +
        'entry_id INTEGER PRIMARY KEY, rating REAL NOT NULL, updated_at TEXT NOT NULL)'
      );
      ratingTable = true;
    } catch (createError) {
      ratingTable = false;
    }
  }
  return ratingTable;
}

/** A row a lookup can store a rating for, or null when the id is not a row. */
async function entryForRating(id) {
  const wanted = Number(id);
  if (!Number.isInteger(wanted) || wanted <= 0) return null;
  const result = await rows('SELECT id, name, type, season FROM entries WHERE id = ?', [wanted]);
  if (!result.length) return null;
  return {
    id: Number(result[0].id),
    name: String(result[0].name || ''),
    type: String(result[0].type || ''),
    season: String(result[0].season || '')
  };
}

/**
 * Store one fetched rating against every entry with the same name and kind.
 * A season set shares one title and one rating, so one lookup fills all of its
 * rows instead of leaving the other seasons unknown.
 *
 * Returns the number of rows written; 0 for an invalid/unknown rating, no
 * matching entry, or a store that cannot be written.
 */
async function setEntryRatingByName(name, type, rating) {
  const raw = Number(rating);
  if (!Number.isFinite(raw) || raw <= 0 || raw > 10) return 0;
  // Store the one-decimal rating the page shows, so the shown number reproduces
  // the stored rating rather than hidden digits.
  const value = Math.round(raw * 10) / 10;
  const title = clean(name, 160);
  const kind = clean(type, 30);
  if (!title || !(await ratingReady())) return 0;
  try {
    const matches = await rows(
      'SELECT id FROM entries WHERE lower(name) = lower(?) AND type = ?',
      [title, kind]
    );
    if (!matches.length) return 0;
    const now = nowIso();
    let changed = 0;
    for (const match of matches) {
      const meta = await write(
        'INSERT INTO entry_ratings (entry_id, rating, updated_at) VALUES (?, ?, ?) ' +
        'ON CONFLICT (entry_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at',
        [Number(match.id), value, now]
      );
      changed += Number(meta.changes) || 0;
    }
    return changed;
  } catch (error) {
    console.error('Storing a rating failed:', error.message);
    return 0;
  }
}

async function appendSuggestion(values) {
  // The sheet's Suggestions layout is fixed: title, type, genre, platform, note,
  // date. A double-click or retry carries the same fields and day; the insert's
  // NOT EXISTS guard is one atomic statement, so two requests arriving together
  // cannot both store the same suggestion.
  const [title, type, genre, platform, note, date] = values;
  const fields = {
    title: clean(title, 160),
    type: clean(type, 30),
    genre: clean(genre, 80),
    platform: clean(platform, 80),
    note: clean(note, 200),
    submitted: isoOf(parseDateParts(date))
  };
  const meta = await write(
    'INSERT INTO suggestions (title, type, genre, platform, note, submitted_date, created_at)' +
    ' SELECT ?, ?, ?, ?, ?, ?, ?' +
    ' WHERE NOT EXISTS (SELECT 1 FROM suggestions WHERE lower(title) = lower(?)' +
    ' AND type = ? AND genre = ? AND platform = ? AND note = ?' +
    " AND COALESCE(submitted_date, '') = COALESCE(?, ''))",
    [fields.title, fields.type, fields.genre, fields.platform, fields.note,
      fields.submitted, nowIso(),
      fields.title, fields.type, fields.genre, fields.platform, fields.note, fields.submitted]
  );
  return Number(meta.changes) > 0;
}

// ── Yearly goal ────────────────────────────────────────────────────────────
// The goal lives in the settings table so it syncs across devices and stays with
// the data, exactly as it did in the sheet's Settings tab.
//
// Returns { hrs: 0, year: '' } only when the store genuinely holds no goal, and
// **null when the read failed**. The two used to be the same value, and `setGoal`
// decides whether the year is locked from this return value - so one transient
// D1 error during a Set read as "no goal set" and replaced a goal the docs call
// locked for the year. A failure has to be distinguishable to be refusable.
async function readGoalRecord() {
  try {
    const result = await rows('SELECT value FROM settings WHERE key = ?', [GOAL_PROPERTY]);
    if (!result.length) return { exists: false, raw: null, goal: { hrs: 0, year: '' } };
    const raw = String(result[0].value == null ? '' : result[0].value);
    if (!raw.trim()) return { exists: true, raw, goal: { hrs: 0, year: '' } };
    const parsed = JSON.parse(raw);
    return {
      exists: true,
      raw,
      goal: { hrs: Math.max(0, Number(parsed.hrs) || 0), year: String(parsed.year || '') }
    };
  } catch (error) {
    console.error('Reading the goal failed:', error.message);
    return null;
  }
}

async function readGoal() {
  const record = await readGoalRecord();
  return record ? record.goal : null;
}

// Returns { status: 'ok', goal } or { status: 'error', message }. A set goal for
// a year stays locked until 1 January - enforced here so no device can change it
// mid-year (an identical re-set is a no-op).
async function setGoal(hrs, year) {
  const wants = hrs > 0 ? Math.round(hrs * 100) / 100 : 0;
  const goal = wants > 0 ? { hrs: wants, year } : null;
  const targetValue = goal ? JSON.stringify(goal) : '';
  const locked = (current, wanted) => current.hrs > 0 && current.year === wanted;
  const refuse = { status: 'error', message: `The goal for ${year} is already set and locked until 1 January` };

  // The lock check and the write used to be separate statements: two saves
  // arriving together could both pass the check, and each could report ok for
  // a goal the other then overwrote. The write is now a compare-and-swap on the
  // exact value that was read, in one statement, so only a writer that still
  // holds the value it read can change the row. A loser re-reads and is refused
  // by the lock (or reports the same value as a no-op).
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await readGoalRecord();
    // A read that failed is not "no goal set": refusing the write is what keeps
    // the year's lock meaningful when the store hiccups.
    if (!current) {
      return { status: 'error', message: 'Could not read the current goal, so nothing was changed. Try again.' };
    }
    if (locked(current.goal, year)) {
      if (wants !== current.goal.hrs) return refuse;
      return { status: 'ok', goal: current.goal };
    }
    if (current.exists && current.raw === targetValue) {
      return { status: 'ok', goal: current.goal };
    }
    const meta = await write(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value' +
      ' WHERE settings.value = ?',
      [GOAL_PROPERTY, targetValue, current.exists ? current.raw : null]
    );
    if (!meta.changes) continue;
    // Report what the store actually holds rather than what this call intended.
    const stored = await readGoal();
    if (!stored) {
      return { status: 'error', message: 'The goal was saved but could not be read back. Reload to check it.' };
    }
    if (locked(stored, year) && (!goal || stored.hrs !== goal.hrs)) return refuse;
    return { status: 'ok', goal: stored };
  }
  const stored = await readGoal();
  if (!stored) {
    return { status: 'error', message: 'Could not read the current goal, so nothing was changed. Try again.' };
  }
  if (locked(stored, year) && (!goal || stored.hrs !== goal.hrs)) return refuse;
  if (goal && stored.hrs === goal.hrs && stored.year === goal.year) return { status: 'ok', goal: stored };
  return { status: 'error', message: 'The goal was changed by another save, so nothing was changed. Try again.' };
}

// ── The Watchmode cache ────────────────────────────────────────────────────
// Watchmode is the one source that answers "which service is this title on,
// and when did it land there", and every call to it costs a credit. So the
// answers that do not change are written down here and read back instead of
// being asked for again.
//
// Every one of these fails soft, and that is the point: a migration is not
// run by a deploy, so a site whose 0002_watchmode.sql has not been applied
// yet must still answer a calendar request. The first failure remembers that
// the tables are not there and stops trying, so a missing migration costs one
// failed statement rather than one per request.
let wmTables = null;

async function wmReady() {
  if (wmTables !== null) return wmTables;
  if (!dbEnabled()) {
    wmTables = false;
    return wmTables;
  }
  try {
    await rows('SELECT 1 FROM wm_cache LIMIT 1');
    wmTables = true;
  } catch (error) {
    wmTables = false;
  }
  return wmTables;
}

/**
 * A cached Watchmode answer, or null when there is none (or no table to keep
 * it in). `maxAgeMinutes` is how old the answer is allowed to be: a release
 * window that has been and gone is worth a week, one that is still running an
 * hour, a title's id a month.
 */
async function readWmCache(key, maxAgeMinutes) {
  if (!(await wmReady())) return null;
  try {
    const result = await rows('SELECT value, updated_at FROM wm_cache WHERE key = ?', [key]);
    if (!result.length) return null;
    const age = (Date.now() - Date.parse(String(result[0].updated_at || ''))) / 60000;
    if (!Number.isFinite(age) || age > maxAgeMinutes) return null;
    return String(result[0].value || '');
  } catch (error) {
    return null;
  }
}

async function writeWmCache(key, value) {
  if (!(await wmReady())) return false;
  try {
    await write(
      'INSERT INTO wm_cache (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      [key, String(value == null ? '' : value), nowIso()]
    );
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * The TMDB record of a film the release feed named: its canonical title, its
 * poster, its rating and its popularity. A poster and an id never change, so
 * a row here is written once and read forever - the second load of a month
 * costs no credits at all.
 */
async function readWmLookup(tmdbId) {
  if (!(await wmReady())) return null;
  try {
    const result = await rows(
      'SELECT tmdb_id, title, poster, rating, popularity, updated_at FROM wm_lookups WHERE tmdb_id = ?',
      [Number(tmdbId) || 0]
    );
    if (!result.length) return null;
    const row = result[0];
    return {
      tmdbId: Number(row.tmdb_id) || 0,
      title: String(row.title || ''),
      poster: String(row.poster || ''),
      rating: Number(row.rating) || 0,
      popularity: Number(row.popularity) || 0,
      updatedAt: String(row.updated_at || ''),
    };
  } catch (error) {
    return null;
  }
}

async function writeWmLookup(entry) {
  if (!(await wmReady())) return false;
  const tmdbId = Number(entry && entry.tmdbId) || 0;
  if (!tmdbId) return false;
  try {
    await write(
      'INSERT INTO wm_lookups (tmdb_id, title, poster, rating, popularity, updated_at) VALUES (?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT (tmdb_id) DO UPDATE SET title = excluded.title, poster = excluded.poster, ' +
        'rating = excluded.rating, popularity = excluded.popularity, updated_at = excluded.updated_at',
      [
        tmdbId,
        String(entry.title || ''),
        String(entry.poster || ''),
        Number(entry.rating) || 0,
        Number(entry.popularity) || 0,
        nowIso(),
      ]
    );
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * When the data behind the site last changed, per source, as ISO strings.
 *
 * The sitemap and the HTTP Last-Modified header on a data view both need one
 * question answered: when did this page's content move? A source commit is the
 * wrong answer, because the rows change without one. These are the columns that
 * record it - entries.updated_at for the watchlist, suggestions.created_at for
 * the suggestion box, wm_cache.updated_at for the release calendar's cache.
 *
 * An empty string means "unknown", not "now": a page that cannot say when it
 * changed omits the header rather than guessing, and a caller that reads a
 * missing timestamp must not turn it into today's date.
 */
async function readDataStamps() {
  const stamps = { entries: '', suggestions: '', calendar: '' };
  try {
    const result = await rows(
      'SELECT (SELECT MAX(updated_at) FROM entries) AS entries_at,' +
      ' (SELECT MAX(created_at) FROM suggestions) AS suggestions_at'
    );
    if (result.length) {
      stamps.entries = String(result[0].entries_at || '');
      stamps.suggestions = String(result[0].suggestions_at || '');
    }
  } catch (error) {
    // A missing column or table is not a reason to fail a page.
  }
  if (await wmReady()) {
    try {
      const result = await rows('SELECT MAX(updated_at) AS at FROM wm_cache');
      stamps.calendar = result.length ? String(result[0].at || '') : '';
    } catch (error) {
      stamps.calendar = '';
    }
  }
  return stamps;
}

module.exports = {
  setDatabase,
  dbEnabled,
  readDataStamps,
  listEntries,
  listSuggestions,
  listInvalidEntries,
  createEntry,
  updateEntry,
  deleteEntry,
  entryForRating,
  setEntryRatingByName,
  appendSuggestion,
  readGoal,
  setGoal,
  // The Watchmode cache. Exported so the calendar can read and write it
  // without knowing the schema.
  readWmCache,
  writeWmCache,
  readWmLookup,
  writeWmLookup,
  // Exported for the importer and for the duplicate rule's own tests.
  duplicateKey,
  seasonKey,
  parseDateParts,
  isoOf,
  displayOf
};
