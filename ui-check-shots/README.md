# UI check: 10-point list

Evidence for the site 6 of 8 check pass on the live site (https://contenttrackerdashboard.pages.dev).

## Files

- `before/` - 48 full-page screenshots of `origin/main` at `4a90e1d` (before this pass).
- `after/` - 48 full-page screenshots of this branch.
- Each set covers 8 pages (`/`, `/current`, `/alltime`, `/data`, `/timeline`, `/calendar`, `/suggestions`, `/submit`) x 3 widths (390, 768, 1280) x 2 themes (light, dark). Names are `<page>_<width>_<theme>.jpg`.
- `before-report.json` / `after-report.json`: HTTP status, sideways overflow, page errors and the in-page layout-shift total for every shot.

Method: local static server for the files, live functions proxied for data; headless Chromium 131; `prefers-reduced-motion: no-preference`; scroll to the bottom with instant scrolling so reveal blocks paint, back to top, then full-page JPEG. The server is the repo's own staging build (bundled CSS, gzipped) for the Lighthouse runs.

## What each point did before, and what changed

| # | Point | Before | After |
| --- | --- | --- | --- |
| 1 | No coloured left borders | Coloured left edges on timeline rows, the future-date block, the note card, form status lines, calendar notices, the admin edit bar and picked suggestion, duplicate/cleanup success lines and the press citation block. | Removed every accent left border. Blocks use a neutral or semantic top rule; the picked suggestion uses a tint; the timeline type stays in its existing coloured text. Two neutral 1px rules remain (drawer edge, swipe row). |
| 2 | Delete extra text | Random Pick had a filler lede, a "Need a nudge?" heading with an explanatory line, a duplicate submit link and a second submit link in the header; Home had a repeated "Open Random Pick" link beside the shortcut row and nav. | Removed the Random Pick lede, mood subline and both duplicate submit links; heading is "Quick picks". Removed the repeated Home link. Calendar subline no longer repeats the three data sources shown in the credits. |
| 3 | Never nest modals | Calendar day drawer mounts on `<body>`; slide-to-confirm dialog mounts on `<body>`; the admin delete confirm only opens from the admin page, not inside another modal; the date picker dialog does not open a second dialog. | No change needed. Re-checked the mount points in `views/calendar.js`, `slide-commit.js`, `date-picker.js` and `views/admin.js`. |
| 4 | Write plain copy | Home H1 was the slogan "Every hour, kept honestly."; Random Pick said "spin the reel", "in the hat", "Need a nudge?" and "Picking a suggestion" was styled around the reel. | Home H1 is "Parth's watchlist" with a plain subline. Random Pick says "Picking...", "Picking a suggestion.", "402 titles" and "Quick picks". |
| 5 | Critique your own work, then delete more | Dead CSS for removed Random Pick prompt/kicker, confetti dots, the old calendar loader and the removed Home link remained; one more pass found the repeated source list in the calendar subline. | Removed those dead rules and the repeat. |
| 6 | Badges are only for exceptions | Movie/Show pills in Recently watched, the Type pill in Data, coloured metadata chips on Random Pick, and a tinted percentage badge on Home's Year on year. | Those are plain text now. Badges/flags stay for real exceptions: duplicate copy/keep, future-date flag, "seen"/"For you" calendar flags, error/success lines. |
| 7 | No layout shift | Every page shifted its nav at first paint (0.0193 at 390px) when the Bricolage font swapped in; the calendar moved its credits/footer when data landed (0.0563 at 1280px, 0.04 at 768px). | Preloaded Bricolage alongside Newsreader; the calendar holds the first screen only while its first fetch is out (`cal-waiting`). In-page CLS in the shots: before max 0.0563 (calendar), after max 0.0122 (timeline 768; nav shift gone, calendar 0). |
| 8 | Make the full row clickable | Recently watched cards only linked the inner block (12px dead padding); Data rows only linked the poster/title cell; calendar drawer rows only linked the title and arrow. | Shelf padding moved onto the link so the whole card is the link; Data rows with a resolved IMDb link are clickable and keyboard-focusable (Enter opens the same link); the drawer title link stretches over the whole drawer row while buttons stay above it. |
| 9 | Study how real apps do it | Followed the repo's own component rules (square corners, ink rules, full-row targets, one loading line, plain metadata) rather than adding a new look. No third-party UI library added. | Same. |
| 10 | One skeleton style | Three shapes: a calendar loader bar/spinner, dimmed Random Pick name with a green card edge, and bare "Loading..." text in Submit/Admin. | One `.loading-line` (small spinner + short label, `loadingLineHTML()` in `app.js`) used by Calendar, Submit's suggestions panel and the four Admin watchlist waits. Removed the old loader CSS and Random Pick's card-edge loading style. |

## Measured layout shift (in-page `PerformanceObserver`, no recent input)

- Before: max 0.0563 (calendar, 1280 light/dark), 0.04 (calendar 768), 0.0193 nav shift on every page at 390.
- After: max 0.0122 (timeline 768), 0.0106 (home 390), calendar 0 in the same runs.

## Lighthouse (mobile, staged build, simulated throttling)

See the PR and the final report for the run numbers. Live site runs are done after deploy.

## Not checked

- Lighthouse on desktop, admin and written pages (not requested; mobile home plus two inner pages only).
- Screen-reader or manual keyboard walkthrough of the new Data-row Enter handler and calendar drawer stretch link (only the DOM/click behaviour was exercised in headless Chromium and the repo tests).
- The local staging server is slower than the live CDN for API-backed data, so its Lighthouse numbers are lower than the live numbers; the live runs are reported instead.
