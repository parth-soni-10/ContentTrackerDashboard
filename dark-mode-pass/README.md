# Dark-mode finish pass

This pass measured the real dark theme on all 17 public routes at 1440, 1280,
768 and 390px, then fixed the places where the shared dark hooks did not reach
the rendered page. It keeps the Ledger look, palette and structure. No pages,
options or layout were added.

## What was measured

- **Routes (17):** `/`, `/current`, `/alltime`, `/data`, `/timeline`,
  `/calendar`, `/suggestions`, `/submit`, `/admin`, `/about`, `/contact`,
  `/help`, `/press`, `/privacy`, `/status`, `/terms`, `/missing-page` (404).
- **Widths:** 1440, 1280, 768 and 390px, dark theme in Chromium.
- **Captured:** 68 full-page screenshots, 68 axe-core `color-contrast` runs and
  per-page computed styles (body, nav, header, cards, images, headings).
- **Before:** live `2e35eb2` (this pass's baseline, `before/`).
- **After:** local production stage built from the change (`after/`), a static
  `.pages-dist` with the live data endpoints proxied.
- The full 68 before/after screenshots stay in the gitignored `_audit/dark-pass/`;
  a representative set is committed here. `raw/` holds the contrast and
  computed-style JSON.

## The nine dark-mode rules: verdict after the pass

| Rule | Result | Evidence |
| --- | --- | --- |
| 1. Tinted near-black, not pure black; body text >= 4.5:1 | Pass | `--bg: #111815` (green-blue, not `#000`); `--text: #e8e3d6` is 14.06:1 on the page; secondary text is 9.71:1 on the page and 5.78:1 on the treemap ground. |
| 2. Elevation by lightness for popups, sheets, menus, drawers | **Fixed** | Slide sheet and chart tooltip were on `--bg` (`rgb(17,24,21)`); both now use `--surface` (`rgb(24,33,29)`). Date popover, select menu, inline menu and calendar drawer were already `--surface`. |
| 3. Dim the sidebar and nav | Pass (nav) | Nav is `--nav-bg` `#0c1210` = `rgb(12,18,16)`, darker than the page `rgb(17,24,21)`. The site has no persistent sidebar rail; the home/current side columns are content cards on the page ground. |
| 4. Soften bright greens and reds, still >= 4.5:1 | Pass | `--success: #8fbea6`, `--red: #d99a86`; the dark guard checks them on every dark surface. Tag/badge samples are 5.78:1 or more. |
| 5. Body text around 90% white, not `#fff` | Pass | `--text: #e8e3d6`; body copy 9.71:1+, primary headings 11.58:1+ on the new tinted header bands. |
| 6. Lighter heading weight, readable | Pass | Dark `h1` and `h2` resolve to weight 400; heading contrast after the header tint is 11.58:1 at worst. The 404 error heading stays 500 at 32px and clears 4.5:1. |
| 7. Dim bright white-background images slightly, do not hide | Pass | Poster classes (`.cal-thumb`, `.poster`, `.rw-poster`, `.ru-poster`, `.result-poster`) use `brightness(.9)`; the home hero photo uses `brightness(.95)` on its blurred wrapper. |
| 8. Thin light top edge on cards | **Extended** | Existing cards keep `inset 0 1px 0 rgba(232,227,214,.14)`. The `.sugg-mood` quick-pick cards had no edge and now share it. |
| 9. Header colour pulls from a photo, with a scrim under text | Pass | Home `.readme-hero.has-photo` contains the newest-watch TMDB poster at `opacity: .45`, `blur(28px) saturate(1.2) brightness(.95)` with a `--bg` gradient scrim; hero text sits above it at `z-index: 1`. Home stayed pixel-identical before/after. |

## Real before and after numbers

Contrast is computed from rendered element colours over the effective painted
backgrounds at all four widths. Both themes' data is in `raw/contrast-*.json`.

| Element (selector) | Before | After |
| --- | --- | --- |
| Body copy (`.readme-desc`, `.doc-card p`) | 9.71:1 | 9.71:1 |
| Primary body token `#e8e3d6` on `#111815` | 14.06:1 | 14.06:1 |
| Secondary text (`.fact-l`, `.kpi-sub`) | 9.71:1 | 9.71:1 |
| Secondary on treemap `.tm-pct` / empty `.tm-empty` ground | 5.78:1 | 5.78:1 |
| Muted text (`.stat-label`) | 6.49:1 | 6.49:1 |
| Link (`.doc-card a`, `.doc-foot a`) | 6.82:1 min | 6.82:1 min |
| Button text (`.glide-select__trigger` min) | 12.86:1 | 12.86:1 |
| Badge (`.rating-status` min) | 6.49:1 | 6.49:1 |
| Badge (`.stat-badge2`) | 7.68:1 | 7.68:1 |
| Empty state (`.empty-title`) | 12.86:1 | 12.86:1 |
| Page heading `h1` on its header band | 14.06:1 on `#111815` | **11.58:1 min** on tinted `--gold-pale` `#2d2719` |
| Slide sheet `.sc-sheet` background | `rgb(17,24,21)` = page ground | **`rgb(24,33,29)` = `--surface`** |
| Chart tooltip `.ac-tip` background | `rgb(17,24,21)` = page ground | **`rgb(24,33,29)` = `--surface`** |
| Data filters `.data-filters` background | `rgb(17,24,21)` = page ground | **`rgb(24,33,29)` = `--surface`** |
| Quick-pick `.sugg-mood` top edge | `none` | **`rgba(232,227,214,.14) 0 1px 0 inset`** |
| Page header `.page-header` background | `rgb(17,24,21)` flat | **Tinted band per route**: current `#2b2622`, alltime/suggestions/privacy `#18252b`, data/contact `#2d2719`, timeline `#2e231d`, calendar `#172725`, submit `#27202a`, other written pages/admin `#18211d`. |
| axe-core dark contrast, 68 runs | 0 violations | 0 violations |

The summary badge minimum changed sample (`rating-status` before, `cal-tag`
after); the same-selector values are unchanged. The `.tool-btn` on `/calendar`
and `.glide-select__trigger` on `/data` and `/calendar` moved from 14.06:1 on
the page ground to 12.86:1 on the new `--surface` filter bar; both stay well
above 4.5:1.

## Route coverage and visible change

Every route and width was captured and tested in dark. 60 of the 68
before/after screenshots changed. The 8 unchanged shots are the 4 home widths
(already had the photo-wash hero) and the 4 `/missing-page` widths (a plain
error card with no page header). The changed screens are:

- App routes: `/current`, `/alltime`, `/data`, `/timeline`, `/calendar`,
  `/suggestions`, `/submit`, `/admin`.
- Written pages: `/about`, `/contact`, `/help`, `/press`, `/privacy`,
  `/status`, `/terms`.

## Files in this pass

- `styles.css`: dark cascade fixes for the page header, data filters, chart
  tooltip, slide sheet (`--sc-sheet-bg`) and the quick-pick card edge; `.sc-sheet`
  now keeps its shared hook instead of forcing `--bg`.
- `tests/dark-theme.test.mjs`: contrast guard expanded to all 12 dark surfaces,
  all 8 semantic inks, solid fill pairs and component sheet/swipe hooks; cascade
  assertions guard the dark overrides that beat the late Ledger rules.
- `DESIGN.md`: documents the dark cascade and the quick-pick card edge.
- `.assetsignore`: excludes `dark-mode-pass/` from the published site.
- `raw/contrast-*.json`, `raw/interactive-*.json`: real per-width contrast
  samples and computed backgrounds before/after.
- `raw/gates.txt`: the final repo checks.

## Not checked

- Real phone hardware, screen readers and field INP/CrUX.
- Admin-signed-in page states behind the password. The slide sheet, inline menu
  and date popover were measured as component fixtures using the real CSS kit on
  an `/admin` load; the signed-in admin panels were not opened.
- Axe contrast nodes that stay "incomplete" on gradients and images; this pass
  recorded axe violations only, not the incomplete count. The reported contrast
  numbers cover solid and composited painted backgrounds.

## Live check

The live post-merge check is reported in the PR and the final reply after the
deploy. The local production stage and live baseline use the same data and the
same axe script.
