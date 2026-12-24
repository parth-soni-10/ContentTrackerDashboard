# 📺 Content Tracker

A personal dashboard that turns a watchlist into pictures and numbers - what I watch, which platforms, which genres, and how it changes year to year.

**Live:** https://contenttrackerdashboard.pages.dev

**Views:** [Current Year](https://contenttrackerdashboard.pages.dev/current) · [All Time](https://contenttrackerdashboard.pages.dev/alltime) · [Data](https://contenttrackerdashboard.pages.dev/data) · [Timeline](https://contenttrackerdashboard.pages.dev/timeline) · [Calendar](https://contenttrackerdashboard.pages.dev/calendar) · [Random Pick](https://contenttrackerdashboard.pages.dev/suggestions) · [Submit](https://contenttrackerdashboard.pages.dev/submit)

## What you can see

- **Home** - headline stats at a glance, plus what was watched most recently
- **Current Year** - this year's shows, films and screen time against last year
- **All Time** - the full history, with charts you can filter by year
- **Data** - the whole watchlist as a searchable table
- **Calendar** - a rolling release calendar for the platforms you track: cinema releases, new films, what lands on a streaming service and every episode drop, filtered by platform, region and type
- **Suggestion Generator** - pick a genre, hit **Spin**, get a random pick from the list
- **Timeline** - everything laid out in date order
- **Admin** - password-protected watchlist management, with duplicate catching and a cleanup scan for rows nothing else shows

## How it works

The watchlist lives in **D1**, Cloudflare's SQLite - one row per title with its type, dates, genres and more. The site's own functions query it through the one module that knows the schema, so a title added anywhere shows up on the site by itself: no spreadsheet, no manual redeploy.

The release calendar's data comes from three public sources - **TMDB** for films, **TVmaze** for episode drops and a per-service **release feed** for what lands on a streaming service. Each is best-effort: if one is slow or down, the rest of the page still renders and says what is missing.

## For agents and crawlers

The pages are readable without JavaScript, and every page also has a Markdown representation: send `Accept: text/markdown` to the same URL (or read `/index.md`, `/about.md`, `/contact.md`, `/privacy.md`, `/help.md`, `/press.md`). Release feeds are at `/feed.xml`, `/calendar-feed.json` and `/calendar.ics` (per service: `/calendar/netflix.ics`). The public watchlist is a JSON read at `/data/watchlist.json` (the same body is at `/.netlify/functions/watchlist`). [`llms.txt`](https://contenttrackerdashboard.pages.dev/llms.txt) explains when the site is worth using and how to call it; `/about`, `/contact` and `/privacy` cover who runs it and what it stores; `/help` answers the figure and calendar questions, and `/press` carries the citable figures and reuse terms.

## The files, and when each one runs

The first screen waits for nine scripts and one stylesheet. Everything else is
started by `app.js` after the shell has painted, because nothing below the fold
should delay what is above it.

| File | What it does | When it runs |
| --- | --- | --- |
| `index.html` | The shell: nav, footer, the static home introduction, the script and style list | Every app view |
| `styles.css` | The Ledger's tokens and the app's layout | Every app view |
| `doc-page.css` | The shell and the written pages (`/about`, `/help`, …) | Every page |
| `theme-init.js` | Applies the saved light/dark choice | Before the first paint, on purpose |
| `shared.js` | One number formatter, one date parser, one JSON request | Before `app.js` |
| `polish.js` | Scroll reveal, number count-up, chart grow and the View Transitions wrapper (off under reduced motion) | Before `app.js`; also on every written page |
| `view-routes.js` | Path → view mapping and each view's widget list, shared with the router's tests | Before `app.js` |
| `view-meta.js` | One title and description per view, shared with the server | Before `app.js` |
| `view-filters.js` | The view filter registry and its delegated handler | Before `app.js` |
| `admin-write.js` | The admin form's one write path: payload merge, duplicate gate, POST | Before `app.js` |
| `app.js` | The app: reads the watchlist, renders every view, binds every handler | Before `app.js`'s first paint |
| `gooey-nav.js` | The nav tab highlight | With the shell, because the nav is on screen |
| `glide-select.js` | The styled select | With the view that shows a select (`KITS_BY_PAGE` in `app.js`) |
| `dynamic-button.js` | A button's second label while it works | With the same views; the app writes plain text if it is absent |
| `stepper.js` | The goal card's number stepper | With the home view |
| `inline-table.js` | Rename a cell in place | Admin only |
| `inline-menu.js` | A row's action menu | Admin only |
| `swipe-row.js` | Slide a row to confirm | Admin only |
| `slide-commit.js` | The slide-to-delete dialog | Admin only |
| `pager.js` | Numbered page links with ellipses (uispace Pagination, plain stack) | Data view |
| `tooltip.js` | The shared hover/focus hint, on sortable headers and toolbar buttons | Data view |
| `meter.js` | A value-in-range gauge: the watch goal and rating coverage | Home and Data views |
| `time-undo.js` | The six-second undo on "Reset filters" | Data view |
| `timeline-calendar.js` | The timeline's year jump bar and month expanders | Timeline view |
| `analytics-chart.js` | The small trend chart | Current Year and All Time |
| `rubber-segment.js` | The calendar's scope tabs | Calendar view |
| `jelly-radio.js` | The calendar's scope radio | Calendar view |
| `state-machine.js` | A tiny state kernel; it observes, it never drives | After the first paint |
| `app-states.js` | Declares the app's states from what the page already writes | After `state-machine.js` |
| `archive-nav.js` | Scrolls the active tab into view on a month archive | Archive pages only |
| `vendor/chart.umd.js` | Chart.js | The first time a chart is drawn |
| `tools/deploy-pages.mjs` | Stages the repository and bundles it for Pages | Every deploy |
| `tools/bundle-assets.mjs` | Merges the stylesheets, hashes the scripts, writes cache rules | Every deploy |
| `tools/build-meta.mjs` | Stamps each page's `Last-Modified` from git | Every deploy |
| `tools/build-calendar-snapshot.mjs` | Regenerates the committed month snapshots | By hand, after a calendar change |
| `tools/indexnow.mjs` | Submits the sitemap to IndexNow | Daily, from the workflow |
| `tools/cloudflare-analytics.mjs` | Reads field vitals for the perf gate | Weekly, from the workflow |
| `tests/*.test.mjs` | The checks | `npm test` |

## Built with

Plain **HTML / CSS / JavaScript**, **Chart.js** for the charts, and **Cloudflare Pages** with a **D1** database behind its functions.

## Streaming data powered by [Watchmode.com](https://watchmode.com)
