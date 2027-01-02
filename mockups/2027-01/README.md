# Content Tracker redesign mockups · January 2027

Five standalone high-fidelity directions for the Content Tracker redesign, built as plain HTML/CSS/JS in this folder. This branch is mockups and screenshots only: no app code, data, tests, deployment config or live files were changed.

## The five directions

1. **The Screening Room** (`01-screening-room.html`): dark cinematic editorial year-in-review with a full-bleed hero, poster cards, a 2026 goal, taste map and December dispatches. Suits film-first readers who want mood and ranked highlights. Trades away density and at-a-glance admin speed.
2. **Control Room** (`02-control-room.html`): light, compact analyst console with a dark sidebar, KPI strip, year and month charts, service and genre bars, a 14-row data table, calendar, top-rated list and inline loading, error and empty states. Suits power users who scan and compare. Trades away visual drama and reading-room mood.
3. **The Collection** (`03-the-collection.html`): warm gallery/library with a masthead, year and type filter chips, and a hand-arranged masonry wall of poster cards, typographic notes, stat cards and lists. Suits browsing and cover-led discovery. Trades away compact tabular comparison and fast scanning of all 400 rows.
4. **The Annual** (`04-the-annual.html`): bold print-magazine annual report with a cobalt cover, giant 2026 numeral, editorial lead story, leaderboard, full-width month chart, long-sit feature, December dispatches, a states band and a calendar pull-out. Suits year-in-review reading and sharing. Trades away day-to-day logging speed and compactness.
5. **Taste Atlas** (`05-taste-atlas.html`): dark ocean-glass spatial map with clickable genre bubbles, an inspector, a working 2026 / all-time toggle, floating glass cards for latest titles, release radar and the 2026 goal. Suits explorers who think in genres and patterns. Trades away precise list and table tasks for interaction.

Every direction fills the canvas with real titles, dates, platforms, scores and hours taken from the watchlist and public calendar. No lorem ipsum, no invented titles, no new app pages or features.

## Files

| Direction | HTML | Desktop 1440 px | Phone 390 px |
|---|---|---|---|
| 01 The Screening Room | `01-screening-room.html` | `screens/01-screening-room-1440.png` | `screens/01-screening-room-390.png` |
| 02 Control Room | `02-control-room.html` | `screens/02-control-room-1440.png` | `screens/02-control-room-390.png` |
| 03 The Collection | `03-the-collection.html` | `screens/03-the-collection-1440.png` | `screens/03-the-collection-390.png` |
| 04 The Annual | `04-the-annual.html` | `screens/04-the-annual-1440.png` | `screens/04-the-annual-390.png` |
| 05 Taste Atlas | `05-taste-atlas.html` | `screens/05-taste-atlas-1440.png` + `screens/05-taste-atlas-alltime-1440.png` (toggle state) | `screens/05-taste-atlas-390.png` |

Open any HTML file directly in a browser; all fonts and art are local relative paths under `assets/`.

## Data sources (real)

- Live watchlist JSON (`/data/watchlist.json`): 400 rows, 303 shows + 97 films, 3,122.2 hours, average rating 7.52 across 399 rated rows.
- 2026 cut: 111 rows, 696.9 hours (697), average 7.31, 110 rated, 37 films + 74 series, 806 episodes, 101 watch days, 99 unique titles. Monthly hours: Jan 141, Feb 162, Mar 14, Apr 64, May 46, Jun 65, Jul 10, Aug 39, Sep 46, Oct 68, Nov 10, Dec 33.
- 2024: 1,073.3 hours / 130 titles. 2025: 1,352.0 hours / 159 titles. Jan to Oct: 2025 1,222.4 hrs / 139 titles against 2026 654.0 hrs / 103 titles.
- Goal endpoint: 2026 goal of 1,000 hours, 697 reached = 70%, 303 short, locked for 2026. 2027 opens at 0 titles and 0 hours.
- Genre totals and top titles for 2026 and all time were aggregated directly from the 400 watchlist rows. All-time counts: Drama 98, Comedy 60, Crime 45, Thriller 58, Action 46, Sci-Fi 24, Romance 22, Documentary 24, Action & Adventure 4.
- Public calendar JSON (`/data/calendar.json`), range 2027-01-02 to 2027-03-04: 163 films, 459 episodes. Used entries include Cut to Red (2 Jan, Theater, Horror), Harry Potter (3 Jan, S1 E3, HBO Max, Fantasy + Supernatural, rated 7.5), Golmaal 5 (8 Jan, Theater, Action + Comedy + Horror), Cloud Girl (8 Jan, Theater, Animation + Adventure + Fantasy, rated 8.0).
- Real interface copy from `app.js`: "Loading suggestions…", "Couldn’t load your watchlist", "The watchlist service didn’t respond.", "Try again", "No suggestions yet." Suggestions endpoint currently returns an empty list.

## Skills, libraries and inspiration

- Skills loaded and used: `awwwards` (concept, art direction and final visual QA), `antigravity-design-expert` (spatial depth, glass, motion and state craft for 05), `web-design-guidelines` (accessibility, focus states, contrast and interface rules).
- No UI or chart library is imported. Everything is plain HTML, CSS and a small vanilla JS block in 05.
- Component ideas rebuilt by hand from uispace and the approved library list: uispace composed/bar charts and dashboards; Chart.js / ECharts style baseline charts and sparklines; shadcn/ui, Radix and Base UI patterns for the segmented period control, tabs and inspector; DaisyUI, Shoelace and Uiverse for chips and stat cards; Magic UI and Motion for restrained hover and weight transitions; Sonner and Vaul style floating dock cards; Headless UI / Motion Primitives for the interactive atlas inspector.
- Parth's UI rules applied: 4 px title-to-subtitle where subtitles exist, larger section gaps, proximity over dividers, parent padding, hug/capped cards, masonry for varied heights in 03, one alignment per section, hierarchy before colour, selection styling (seafoam ring in 05, rust outline chips in 03) kept distinct from primary actions.

## Generated art and fonts

- `generate_image` was attempted repeatedly, including once more after the mockups were built, and returned "Image generation limit reached" / "Image generation is very busy". No raster images were generated. The imagery in the mockups is original procedural SVG art made for this set and saved locally:
  - `assets/art/hero-screening.svg` (01 hero background)
  - `assets/art/poster-true-detective.svg`, `poster-the-bear.svg`, `poster-the-boys.svg`, `poster-slow-horses.svg`, `poster-mobland.svg`, `poster-homeland.svg` (poster cards matched only to the real titles they depict)
  - `assets/art/editorial-collage.svg` (03 masthead and art card)
  - `assets/art/atlas-texture.svg` (05 backdrop)
- Fonts are the repo's self-hosted `Newsreader` and `Bricolage Grotesque` WOFF2 files copied into `assets/fonts/`, with their OFL licence files.

## Checks run

- Chromium headless (Playwright) render at 1440 × 1000 and 390 × 844, full-page screenshots in `screens/`.
- `document.documentElement.scrollWidth` equals viewport width at both sizes for all five files: no horizontal scroll.
- Both local fonts report `loaded`; no console or page errors.
- axe-core (WCAG 2 A, AA and 2.1 AA rules) run on all five at both widths: 0 violations after fixing contrast on small labels and the annual masthead button.
- Taste Atlas interaction checked in Chromium: period toggle to All time updates totals to 3,122 / 400 and inspector to Thriller 448 hrs, Stranger Things 8.6; clicking Drama shows 1,029 hrs, 98 titles, 33%, Chernobyl 9.3; clicking Sci-Fi in 2026 shows 2.6 hrs, Project Hail Mary 8.2.

## Not checked

- Firefox, Safari and real mobile browsers were not tested; only Chromium. Font metrics and backdrop blur may differ slightly there.
- Screen readers were not run; accessibility was checked with axe-core and semantic markup only.
- Real device/touch testing was not run; phone views were checked only as 390 px screenshots.
- The live site was not modified, deployed to or re-verified for this branch.
- No raster cinematic imagery was generated because `generate_image` stayed busy; the SVG art is the fallback.
