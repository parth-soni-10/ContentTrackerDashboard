-- A public rating saved with a watchlist row, so the value-per-hour view does
-- not depend on one browser's cache.
--
-- One row per entry, and only for a rating the lookup actually returned. An
-- absent row means "unknown": the page shows an em dash and never a zero.
-- The code creates this table on the first rating write when the migration has
-- not been applied, so a deploy still works before `wrangler d1 migrations
-- apply ... --remote` is run. The migration is the documented shape.
--
-- Applied by:
--   npx wrangler d1 migrations apply content-tracker-watchlist --remote
--   npx wrangler d1 migrations apply content-tracker-watchlist --local
CREATE TABLE IF NOT EXISTS entry_ratings (
  entry_id    INTEGER PRIMARY KEY,
  rating      REAL NOT NULL,
  updated_at  TEXT NOT NULL
);
