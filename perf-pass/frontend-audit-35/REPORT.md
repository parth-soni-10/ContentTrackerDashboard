# Content Tracker — 35-point frontend checklist audit

Date: 2 January 2027. Repo: `parth-soni-10/ContentTrackerDashboard`, branch `audit/frontend-35` off `main` at `62b408c` (`Collapse duplicated CSS type and spacing declarations (#104)`).
Live site: `https://contenttrackerdashboard.pages.dev`. Production build: `node tools/deploy-pages.mjs --assets . --out .pages-dist` (133 files staged; `bundle.0fa5884ee1.css`, `docs.53ffd93e6b.css`, `app.ffd377b0d4.js`).

No app code or design was changed in this item. The only non-report change is `perf-pass/` added to `.assetsignore` so the evidence is never published as a site asset.

## 1. The exact 35-point list used

The Game Hours audit item's original checklist text was not found in this repository, the chat history, GitHub issues, or public web search. The list below is the exact 35-point list used here, mapped one-to-one from the 26 December prompt's checklist coverage.

1. Page speed and Lighthouse performance scores
2. Core Web Vitals
3. LCP
4. CLS
5. INP or TBT
6. Render-blocking resources
7. Unused CSS
8. Unused JavaScript
9. Image sizing and formats
10. Lazy loading
11. Font loading and FOUT
12. Third-party scripts
13. HTTP/2 and compression
14. Caching headers
15. SSR or first paint
16. Layout shift and reserved space
17. Contrast on real backgrounds
18. Focus rings
19. Labels on icon buttons
20. Heading order
21. Tap target sizes
22. Keyboard reach
23. Skip links
24. Semantic HTML
25. Form states
26. Empty/loading/error states
27. Responsive breakpoints and overflow at 390
28. Dark theme
29. Print
30. 404 and error pages
31. robots.txt, sitemap, canonicals, meta tags
32. Structured data
33. Share previews
34. Security headers
35. Dependency size and bundle budgets

## 2. Ordered findings table

Verdicts: **pass** = measured and meets the point/budget; **fail** = measured and has a real gap; **not checked** = could not be measured (reason stated in §7). A finding is a queued item, not a fix done here.

| # | Point | Verdict | Real number | One-line fix |
| ---: | --- | --- | --- | --- |
| 1 | Page speed / Lighthouse scores | **fail** | Live mobile median performance `/` 99, `/current` 91, `/alltime` **87**, `/data` 96, `/calendar` 98, `/timeline` 96, `/about` 100, `/help` 100; desktop 100 on all 8; local production mobile 99–100. `/alltime` is below the 90 `lighthouserc.cjs` floor. | Cut main-thread work and JS payload on `/alltime` (see points 5, 8). |
| 2 | Core Web Vitals | **fail** | Live mobile: LCP 1,539–2,167 ms and CLS 0–0.0032 pass; TBT 0–**376.5 ms** fails the 150 ms budget on 3 routes; desktop TBT 0–5 ms; field INP not checked. | Reduce TBT on `/current`, `/alltime`, `/timeline`; keep LCP/CLS as they are. |
| 3 | LCP | **pass** | Live mobile medians 1,539–2,167 ms (max `/calendar` 2,167 ms; all < 3,000 ms budget); live desktop 393–735 ms; local mobile 1,651–1,859 ms. | None. |
| 4 | CLS | **pass** | Live LH medians 0–0.0032 mobile, 0–0.0008 desktop; rendered-screen observer max 0.0311 (`/` 1280 dark), 0.018 (`/calendar` 768 both themes); all < 0.05 budget. | None. |
| 5 | INP or TBT | **fail** | Lab TBT medians: `/current` **244 ms** (runs 55–432.5), `/alltime` **376.5 ms** (220–460), `/timeline` **188.5 ms** (135–214.3); `/` 77 ms, `/data` 104.5 ms, `/calendar` 69 ms, docs 0 ms. Field INP not checked (no field INP dataset accessed). | Code-split and defer view modules/works; measure INP in the field afterward. |
| 6 | Render-blocking resources | **fail** | 1 blocking stylesheet (`bundle.0fa5884ee1.css`, 33,978 B wire in LH) on all 6 app routes; Lighthouse estimated savings **302–305 ms** mobile, **82–85 ms** desktop; docs 0 blocking. | Inline critical CSS for first paint or load the core sheet non-blocking. |
| 7 | Unused CSS | **fail** | Lighthouse unused CSS per app route: 25,900–30,064 B (median 26.6–30.1 KB; `/data` 26.6 KB, `/calendar` 27.1 KB, `/timeline` 30.1 KB); docs 0. | Split per-view CSS or purge the unused rules from the core bundle. |
| 8 | Unused JavaScript | **fail** | Lighthouse unused JS: `/current` **36,759 B** (36.0 KB), `/alltime` **35,018 B** (34.2 KB); `/`, `/data`, `/calendar`, `/timeline`, docs 0. | Code-split the Current/All-time view code and drop unused helpers. |
| 9 | Image sizing and formats | **pass** | `/` 8 images, `/data` 25, `/calendar` 178; 0 missing `alt`, 0 missing width/height attributes; `/` and `/data` have `srcset` on all images; LH `modern-image-formats` and `uses-responsive-images` 0 items on all routes. | None. |
| 10 | Lazy loading | **pass** | All rendered images carry `loading="lazy"`: `/` 8/8, `/data` 25/25, `/calendar` 178/178; LH `offscreen-images` 0 items on all routes. | None. |
| 11 | Font loading / FOUT | **pass** | Two WOFF2 files preloaded (`newsreader-latin.woff2?v=4`, `bricolage-grotesque-latin.woff2?v=4`), `font-display: swap`; LH `font-display` passes; font transfer 128,572 B mobile (cap 132,000 B). Visual FOUT frames were not recorded. | None. |
| 12 | Third-party scripts | **pass** | Only Cloudflare beacon (3 requests, 10,474 B beacon + 35 B endpoint, 96 ms main-thread, 0 ms blocking); poster image hosts `image.tmdb.org` / `static.tvmaze.com` only; LH `third-party-summary` reports 0 ms blocking on all routes. | None (keep the beacon optional and budgeted). |
| 13 | HTTP/2 and compression | **pass** | Live responses `HTTP/2 200`, `alt-svc: h3=":443"` advertised; `content-encoding: br` and gzip both served. `/` 25,211 B raw → 7,348 B gzip / 7,442 B br; `/bundle.0fa5884ee1.css` 197,476 B raw → 31,071 B gzip / 33,531 B br; `/app.ffd377b0d4.js` 45,877 B raw → 14,872 B gzip / 15,211 B br. HTTP/3 over QUIC not directly tested. | None. |
| 14 | Caching headers | **pass** | `bundle.0fa5884ee1.css`, `docs.53ffd93e6b.css`, `app.ffd377b0d4.js`, fonts: `public, max-age=31536000, immutable`; `/og-image.png`: `max-age=604800`; HTML `/` and `/data`: `public, max-age=0, must-revalidate`; sitemap `s-maxage=300`. LH `uses-long-cache-ttl` flags only Cloudflare's own `beacon.min.js` (86,400,000 ms), not a site asset. | None for site assets. |
| 15 | SSR or first paint | **pass** | Shell/docs HTML ship real text (no-JS intro, one `h1` each); no server-side rendering of dashboard data views. Live mobile FCP 782–1,276 ms; desktop FCP 244–531 ms; local production mobile FCP 969–1,409 ms. | None; if dashboard content must paint before JS, add a pre-rendered shell later. |
| 16 | Layout shift and reserved space | **pass** | CLS max 0.0032 (live LH mobile `/`), 0.0008 desktop, 0.0311 rendered-screen observer (`/` 1280 dark); all routes under 0.05; images reserve width/height. | None. |
| 17 | Contrast on real backgrounds | **fail** | axe-core 4.10.2 over 32 route/width/theme runs: **2 violations**, both `.treemap > .tm-empty` on `/current` at 1280: light **3.72:1** (`#655f53` on `#cdc6b6`) and dark **3.86:1** (`#9f9b8f` on `#33413a`), expected 4.5:1. 2,365 nodes passed contrast; 842 nodes **not checked** by axe because backgrounds are gradients/images (reported as incomplete). | Darken `.tm-empty` text (or lighten its panel) to ≥4.5:1 in both themes. |
| 18 | Focus rings | **pass** | Keyboard pass over 16 route/width combinations × 24 Tab stops: **0 stops without a visible focus indicator**; observed ring `solid 2px rgb(185, 68, 42)` (or box-shadow equivalent). | None. |
| 19 | Labels on icon buttons | **pass** | axe reported 0 `button-name` and 0 `link-name` violations across 32 runs; 0 form controls without a label in 64 rendered captures. A custom selector scan flagged hidden 0×0 duplicate `.cal-more` buttons in the cloned agenda DOM; visible `.cal-more` buttons have text and axe passes them. | None. |
| 20 | Heading order | **pass** | 64 live captures: 0 heading-level skips; exactly one visible `h1` per route (`/current`, `/alltime`, `/data`, `/calendar`, `/timeline`, `/about`, `/help`, `/`). | None. |
| 21 | Tap target sizes | **fail** | At 390 light: `/alltime` taste-map bubble buttons **30 controls at 10.4–11.5 px** (e.g. `Succession S3` 10.7×10.7 px); `/` goal stepper value 64.9×18.7 px; `/about` 4 and `/help` 6 inline links 16 px high (inline-text exception under WCAG 2.2); other app routes 0 controls under 24 px. | Give the taste-map bubbles a ≥24 px hit area (transparent padding) and raise the goal stepper to ≥24 px. |
| 22 | Keyboard reach | **pass** | 24 consecutive Tab stops completed on every route at 390 and 1280 (16 combinations), no trap, no unreachable stop in the sampled 24; forms/controls reachable. | None. |
| 23 | Skip links | **pass** | Fresh-load first Tab focuses the visible `.skip-link` on **16/16** route/width runs; Enter activates `#app` on the 6 app routes and `#doc` on `/about` and `/help`; focus lands on `main#app` / `main#doc`. On `/data` the hash stays empty but focus/scroll land on `main#app`. | None. |
| 24 | Semantic HTML | **pass** | `lang="en"`, viewport present, one `main`, one `footer`, one `nav` (2 on `/data`, including the table/filter nav), `header` on docs; 0 missing image `alt`; 0 unlabeled form controls in 64 captures. | None. |
| 25 | Form states | **pass** | `/submit` empty submit: `#sf-msg` shows `Please enter a title.` (`role="status"`, `aria-live="polite"`), `#sf-title` gets `aria-invalid="true"`, focus returns to `#sf-title`, `aria-describedby="sf-msg"`; typing 10 chars updates `#sf-chars` to `10`. | None. |
| 26 | Empty/loading/error states | **pass** | Observed real states: calendar loading `Fetching January 2027…`; blocked calendar API shows `Couldn't load the release calendar. Unable to load the calendar` + working `Try again` button; `/data` search `zzzznotfoundzzzz` shows `No titles match your filters`; `/submit` empty sidebar shows `No suggestions yet.` | None. |
| 27 | Responsive breakpoints and overflow at 390 | **fail** | Live rendered screens: **0 px document overflow in 64/64** captures at 1440, 1280, 768, 390 in light and dark; 0 console/page errors. Internal scrollers account for off-right children (`/data` table 780 px, `/calendar` month tabs 4 buttons) and the home hero photo bleed is clipped by its container. **Clipping:** one long calendar title is clamped: `Puella Magi Madoka Magica the Movie -Walpurgisnacht: Rising-` has scrollHeight 60 px vs clientHeight 45 px (3-line clamp) at 1280/1440; `span.tlc-hint` is a 1×1 sr-only helper (not visible clipping). | Give long calendar titles a `title`/tooltip or a 4th line; tlc-hint is intentionally sr-only. |
| 28 | Dark theme | **pass** | 32 dark captures rendered at 4 widths; dark body `#111815` / `#0c1210`, text `#e8e7d6`; 0 px overflow; dark contrast exceptions are the same `.tm-empty` finding in point 17. | None beyond point 17. |
| 29 | Print | **fail** | Print emulation at 390 and 1280, light and dark: `nav` (375×150 px) and `footer` (375×145 px) remain visible; dark theme prints dark body `#111815`; only `inline-menu.css` has an `@media print` rule. | Add a print stylesheet: hide nav/footer/controls, force white background and dark text. |
| 30 | 404 and error pages | **pass** | Live `/definitely-not-a-page`: **404**, 2,808 B, `<title>Page not found - Content Tracker</title>`, `<meta name="robots" content="noindex">`, one `h1`; calendar error state has retry. | None. |
| 31 | robots, sitemap, canonicals, meta | **pass** | `robots.txt` 200, 365 B, `Allow: /`, `Sitemap:` line; `sitemap.xml` 200 with **64 URLs, all 64 return 200**; all 8 audited routes have canonical matching live URL, title 22–60 chars, description 117–154 chars, one `h1`. | None. |
| 32 | Structured data | **pass** | Exactly **1 valid JSON-LD block per route** on all 8 routes (8/8 parsed): `/` Organization, Person, WebSite, BreadcrumbList, SoftwareApplication; app routes add CollectionPage; `/about` AboutPage; `/help` FAQPage. | None. |
| 33 | Share previews | **pass** | All 8 routes: `og:image` = `https://contenttrackerdashboard.pages.dev/og-image.png` → **200 image/png, 72,345 B, 1200×630**; `og:title`, `og:description`, `og:url`, `og:image:alt`, `twitter:card=summary_large_image`, `twitter:image` present. | None. |
| 34 | Security headers | **pass** | Live curl (`--compressed`): CSP `default-src 'none'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; ... frame-ancestors 'self' https://dashboards-home-portal.pages.dev` (no `unsafe-inline`); `Strict-Transport-Security: max-age=31536000; includeSubDomains`; `X-Content-Type-Options: nosniff`; `X-Frame-Options: SAMEORIGIN`; `Referrer-Policy: strict-origin-when-cross-origin`; `Permissions-Policy` present. | None. |
| 35 | Dependency size and bundle budgets | **fail** | `package.json` runtime dependencies: **0**; staged raw CSS `bundle.0fa5884ee1.css` 197,476 B (gzip 31,022 / br 25,704 local; live gzip 31,071 / br 33,531), `docs.53ffd93e6b.css` 36,403 B, `app.ffd377b0d4.js` 45,877 B; live mobile script transfer `/current` **130,978 B** and `/alltime` **133,272 B** exceed the 90,000 B ceiling, and TBT exceeds 150 ms on 3 routes; `/calendar` sits at 43 requests (cap 43) and 328,881 B transfer (cap 336,000 B). | Code-split per-view JS/CSS and add `/current`, `/alltime`, `/timeline` to the mobile assertion matrix. |

## 3. Lighthouse measurements

Tool: Lighthouse **12.8.2** (`perf-pass/node_modules/lighthouse/cli/index.js`) driving Chrome for Testing headless shell **161.0.8219.4**.
Mobile profile: Lighthouse default mobile (`formFactor: mobile`, `cpuSlowdownMultiplier: 4`, simulated throttling `rttMs: 150`, throughput 1,638.4 kbps; screen emulation 412×823, DPR 1.75). Desktop: `--preset=desktop`. All four categories run; Cloudflare beacon is **not** blocked, so live numbers include the real third-party script. **3 runs per route**; every number below is the median, with min–max in brackets. Raw JSON: `raw/lighthouse-live/` (48 files) and `raw/lighthouse-local/` (48 files) = 96 runs.

The shared VM reported Lighthouse warning: `The tested device appears to have a slower CPU than Lighthouse expects`, so absolute TBT/score medians are lab numbers from this shared runner, not field data.

### 3.1 Live — mobile (3 runs)

| Route | Perf | A11y | BP | SEO | LCP ms | CLS | TBT ms | FCP ms | Requests | Transfer B | Decoded B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `/` | 99 | 100 | 100 | 100 | 2024 (2014–2046) | 0.0032 (0.0032–0.0037) | 77 (21.5–122.7) | 1108 | 40 (40–40) | 269853 (269853–269894) | 626598 |
| `/current` | 91 | 100 | 100 | 100 | 2027 (2002–2146) | 0 | 244 (55–432.5) | 1099 | 26 (26–26) | 314551 (314466–314600) | 812771 |
| `/alltime` | 87 | 100 | 100 | 100 | 2140 (1564–2150) | 0.0025 (0.0019–0.0037) | 376.5 (220–460) | 1091 | 26 (26–26) | 317131 (317131–317186) | 822489 |
| `/data` | 96 | 100 | 100 | 100 | 1731 (1657–1782) | 0 | 104.5 (52–294.9) | 1276 | 77 (77–77) | 367298 (367229–367313) | 726809 |
| `/calendar` | 98 | 100 | 100 | 100 | 2167 (2009–2168) | 0 | 69 (36–206.5) | 1108 | 43 (43–43) | 328881 (328747–328985) | 1015755 |
| `/timeline` | 96 | 100 | 100 | 100 | 1539 (1537–1563) | 0 | 188.5 (135–214.3) | 1086 | 24 (24–24) | 208167 (208093–208304) | 563373 |
| `/about` | 100 | 100 | 100 | 100 | 1840 (1375–1859) | 0 | 0 | 782 | 9 (9–9) | 125462 (125413–125473) | 189436 |
| `/help` | 100 | 100 | 100 | 100 | 1837 (1388–1843) | 0 | 0 | 858 | 9 (9–9) | 125577 (125573–125610) | 194122 |

Live mobile budget checks (`lighthouserc.cjs` ceilings): `/` OK; `/data` OK; `/calendar` OK (43 ≤ 43 requests, 328,881 ≤ 336,000 B; image 1 request / 1,169 B ≤ 3 / 16,500 B); `/current` TBT 244 > 150; `/alltime` TBT 376.5 > 150 and perf 87 < 90; `/timeline` TBT 188.5 > 150. Script transfer > 90,000 B on `/current` and `/alltime`.

### 3.2 Live — desktop (3 runs)

| Route | Perf | A11y | BP | SEO | LCP ms | CLS | TBT ms | FCP ms | Requests | Transfer B | Decoded B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `/` | 100 | 100 | 100 | 100 | 534 (499–539) | 0.0008 | 0 | 330 | 40 | 269862 | 626598 |
| `/current` | 100 | **95** | 100 | 100 | 516 (475–518) | 0 | 0 | 313 | 26 | 314678 | 812771 |
| `/alltime` | 100 | 100 | 100 | 100 | 521 (511–528) | 0.0007 | 0 (0–8) | 315 | 26 | 317286 | 822489 |
| `/data` | 100 | 100 | 100 | 100 | 735 (519–745) | 0.0005 | 0 | 531 | 77 | 367229 | 726809 |
| `/calendar` | 100 | 100 | 100 | 100 | 549 (541–555) | 0.0002 | 3 (0–6.5) | 339 | 52 | 377372 | 1060555 |
| `/timeline` | 100 | 100 | 100 | 100 | 393 (386–402) | 0 | 5 (0–7) | 311 | 24 | 208232 | 563373 |
| `/about` | 100 | 100 | 100 | 100 | 453 (452–528) | 0 | 0 | 248 | 9 | 125471 | 189436 |
| `/help` | 100 | 100 | 100 | 100 | 449 (445–462) | 0 | 0 | 244 | 9 | 125581 | 194122 |

`/current` desktop accessibility is 95 in all 3 runs: `.treemap > .tm-empty` contrast 3.72:1 (the same node axe found at 1280 light/dark).

### 3.3 Production build — local stage (3 runs)

`node tools/deploy-pages.mjs --assets . --out .pages-dist` staged the real production output; it was served at `http://127.0.0.1:8899` with the `_headers` block, clean URLs, brotli/gzip. **Limitation:** the static stage has no Cloudflare Pages Functions or D1, so app routes cannot fetch live data locally: every app route logs a console error (`errors-in-console`), BP is 96 on app routes, and the data views render error/empty shells. The local numbers therefore measure the production shell/assets, not populated views; live numbers above are the full app.

| Route | Mode | Perf | A11y | BP | SEO | LCP ms | CLS | TBT ms | FCP ms | Requests | Transfer B | Decoded B |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `/` | mobile | 100 | 100 | 96 | 100 | 1777 | 0 | 41 | 1177 | 18 | 207772 | 457020 |
| `/current` | mobile | 99 | 100 | 96 | 100 | 1787 | 0 | 41 | 1187 | 18 | 204735 | 444793 |
| `/alltime` | mobile | 99 | 100 | 96 | 100 | 1859 | 0 | 42 | 1409 | 18 | 206337 | 450993 |
| `/data` | mobile | 100 | 100 | 96 | 100 | 1770 | 0 | 7 | 1307 | 18 | 207878 | 455686 |
| `/calendar` | mobile | 100 | 100 | 96 | 100 | 1726 | 0 | 0 | 1268 | 33 | 247834 | 543205 |
| `/timeline` | mobile | 100 | 100 | 96 | 100 | 1770 | 0 | 0 | 1248 | 18 | 204985 | 444921 |
| `/about` | mobile | 100 | 100 | 100 | 100 | 1718 | 0 | 0 | 969 | 6 | 114311 | 157369 |
| `/help` | mobile | 100 | 100 | 100 | 100 | 1651 | 0 | 0 | 1044 | 6 | 114407 | 162055 |
| `/` | desktop | 100 | 100 | 96 | 100 | 521 | 0 | 0 | 441 | 18 | 207772 | 457020 |
| `/current` | desktop | 100 | 100 | 96 | 100 | 468 | 0 | 0 | 388 | 18 | 204735 | 444793 |
| `/alltime` | desktop | 100 | 100 | 96 | 100 | 476 | 0 | 0 | 396 | 18 | 206337 | 450993 |
| `/data` | desktop | 100 | 100 | 96 | 100 | 459 | 0 | 0 | 379 | 18 | 207878 | 455686 |
| `/calendar` | desktop | 100 | 100 | 96 | 100 | 443 | 0 | 0 | 363 | 33 | 247834 | 543205 |
| `/timeline` | desktop | 100 | 100 | 96 | 100 | 503 | 0 | 0 | 423 | 18 | 204985 | 444921 |
| `/about` | desktop | 100 | 100 | 100 | 100 | 430 | 0 | 0 | 310 | 6 | 114311 | 157369 |
| `/help` | desktop | 100 | 100 | 100 | 100 | 425 | 0 | 0 | 305 | 6 | 114407 | 162055 |

Full min–max and per-run values: `raw/lighthouse-summary.json` and `raw/commands/lighthouse-summary.txt` (also every raw run in `raw/lighthouse-{live,local}/`).

### 3.4 Lighthouse audit details (live mobile, median of 3)

| Route | Unused CSS B | Unused JS B | Render-block ms (n) | Script B (n) | Font B | CSS B (n) | Image B (n) | DOM elements | Main thread ms | Legacy JS B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `/` | 25,900 | 0 | 304 (1) | 58,431 (15) | 128,067 | 35,754 (2) | 24,591 (7) | 342 | 1,514 | 10,410 |
| `/current` | 27,519 | 36,759 | 303 (1) | 130,978 (16) | 128,088 | 36,897 (2) | 0 | 429 | 2,042 | 10,410 |
| `/alltime` | 25,991 | 34,994 | 302 (1) | 133,272 (16) | 128,185 | 36,448 (2) | 0 | 995 | 2,368 | 10,410 |
| `/data` | 26,645 | 0 | 305 (1) | 67,956 (19) | 128,057 | 37,049 (2) | 104,975 (23) | 1,276 | 2,518 | 10,410 |
| `/calendar` | 27,116 | 0 | 303 (1) | 82,351 (17) | 128,572 | 36,916 (2) | 1,169 (1) | 2,691 | 1,634 | 10,410 |
| `/timeline` | 29,016 | 0 | 303 (1) | 57,358 (15) | 95,562 | 36,346 (2) | 0 | 2,761 | 1,702 | 10,410 |
| `/about` | 0 | 0 | 0 | 16,989 (3) | 95,428 | 8,187 (1) | 0 | 62 | 299 | 10,410 |
| `/help` | 0 | 0 | 0 | 16,922 (3) | 95,431 | 8,240 (1) | 0 | 73 | 343 | 10,410 |

`legacy-javascript` 10,410 B on every route is Cloudflare's `beacon.min.js` (third-party). `uses-long-cache-ttl` flags only that same beacon. Full detail JSON: `raw/lighthouse-audits-summary.json`, table: `raw/commands/lighthouse-audit-details.txt`.

## 4. Rendered screens at 1440 / 1280 / 768 / 390 in light and dark

Tool: Playwright Chromium (`chromium_headless_shell-1260`, Chrome for Testing 161.0.8219.4) using the same full-page capture approach as `tools/design-screenshots.mjs` / `audit-ui/capture.mjs`. Live run: **8 routes × 4 widths × 2 themes = 64 screenshots** in `raw/screens/live_*.png`, metrics in `raw/screens-live.json`, log in `raw/commands/capture-screens-live.log`. Contexts used `reducedMotion: 'reduce'` so the site's own CSS reveals every `.ct-reveal` block for full-page capture. `/calendar` agenda days use `content-visibility: auto` (`styles.css:1030`, pinned by `tests/performance-budget.test.mjs`), so a full-page image paints only the in-viewport agenda days; real scrolling paints the rest. All overflow/clipping DOM measurements ran after the page was populated.

- Document overflow: `min = max = 0 px` over all 64 live captures at 1440, 1280, 768 and 390, light and dark.
- Console errors, page errors and HTTP ≥400 responses: **0** across all 64 live captures.
- Off-right children are inside scrollers/bleed containers: `/` hero photo extends 49–94 px right inside the clipped hero (2 elements), `/data` table is 780 px wide inside its horizontal scroll box (25 elements), `/calendar` month tab strip adds 4 buttons past the right edge inside its horizontal scroller. None creates document scroll.
- Clipping: calendar long title `Puella Magi Madoka Magica the Movie -Walpurgisnacht: Rising-` is clamped (scrollHeight 60 / clientHeight 45 px) at 1280 and 1440; `span.tlc-hint` is a 1×1 sr-only helper on all `/timeline` widths.
- Headings: 0 skips in 64 captures; one visible `h1` on every route.
- Images: 0 missing alt, 0 missing width/height attributes; `/` 8/8 lazy + srcset, `/data` 25/25 lazy + srcset, `/calendar` 178/178 lazy (no srcset), 0 lazy on poster-less pages.
- Forms: 0 unlabeled controls across 64 captures.
- Rendered CLS observer max: 0.0311 (`/` 1280 dark), 0.018 (`/calendar` 768 light/dark), 0.005 (`/` 390 dark); all below 0.05.
- Dark theme: 32 dark captures; body `#111815` on app pages and `#0c1210` on docs, text `#e8e7d6`; overflow 0.
- Production build captures: see `raw/screens-local.json` and `raw/screens/local_*.png` (4 routes `/`, `/calendar`, `/about`, `/help` × 4 widths × 2 themes = 32 captures) — static stage has no Pages Functions, so app routes show the shell/error state; docs and home shell confirm the production CSS/assets.

## 5. Accessibility measurements

- **axe-core 4.10.2** (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`, `best-practice`), 8 routes × 390/1280 × light/dark = **32 runs** (`raw/axe/axe-live.json`, log `raw/commands/accessibility-live.log`): **2 violations total** (`.treemap > .tm-empty` on `/current` 1280 light 3.72:1 and dark 3.86:1); 0 other violations. Contrast: 2,365 nodes passed, 842 nodes incomplete (axe could not determine background because of images/gradients). Incomplete `aria-valid-attr-value` is reported for the closed GlideSelect triggers (`aria-controls` targets are created on open); no violation is raised and the labels resolve on open. Details: `raw/commands/axe-incomplete-details.txt`.
- **Keyboard/focus rings**: fresh pages, 24 consecutive Tab stops on every route at 390 and 1280 (16 combinations; 14 in `raw/axe/focus-live.json` plus `/about` and `/help` at 1280 in `raw/axe/focus-extra-1280.json`, raw log `raw/commands/focus-extra.txt`): **0 stops without visible focus**. Observed outline `solid 2px rgb(185, 68, 42)`; skip link 130×45 px.
- **Skip links**: fresh-load first Tab on 16 route/width combinations (`raw/axe/skip-link-live.json`, `raw/commands/skip-link-live.log`): **16/16** first Tab is `.skip-link` and it is visible (top ≥ 0); Enter sets focus to `main#app` (6 app routes) or `main#doc` (docs) and scrolls to content.
- **Labels/headings/semantics**: 0 axe `button-name`/`link-name`/`label`/`heading-order`/`html-has-lang` violations; 0 heading skips in 64 captures; 0 unlabeled form controls; `lang="en"`, viewport, `main`, `nav`, `footer` present; docs have `header`.
- **Tap targets at 390 light**: `/alltime` 30 taste-map buttons at 10.4–11.5 px; `/` goal stepper 64.9×18.7 px; `/about` 4 and `/help` 6 inline links 16 px high; other routes 0 controls < 24 px. Full lists in `raw/screens-live.json` (`tiny`).

## 6. Headers, SEO/social and other real command output

### 6.1 Live headers (curl --compressed, real output in `raw/commands/curl-headers-live.txt`, `curl-assets-live.txt`)

- `/` and `/data`: `HTTP/2 200`, `content-type: text/html; charset=utf-8`, `content-encoding: br`, `cache-control: public, max-age=0, must-revalidate`, `strict-transport-security: max-age=31536000; includeSubDomains`, `x-content-type-options: nosniff`, `x-frame-options: SAMEORIGIN`, `referrer-policy: strict-origin-when-cross-origin`, `permissions-policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), midi=(), magnetometer=(), gyroscope=(), accelerometer=()`, `content-security-policy: default-src 'none'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; img-src 'self' data: https://image.tmdb.org https://static.tvmaze.com; font-src 'self'; connect-src 'self' https://cloudflareinsights.com; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'self' https://dashboards-home-portal.pages.dev`, `alt-svc: h3=":443"; ma=86400`, `server: cloudflare`.
- Assets: `bundle.0fa5884ee1.css`, `docs.53ffd93e6b.css`, `app.ffd377b0d4.js` → `HTTP/2 200`, `content-encoding: br`, `cache-control: public, max-age=31536000, immutable`; fonts `cache-control: public, max-age=31536000, immutable`, 42,188 B and 52,468 B; `/og-image.png` 72,345 B `image/png`, `max-age=604800`; `/robots.txt` 365 B; `/sitemap.xml` 8,349 B with `cdn-cache-control: public, s-maxage=300, stale-while-revalidate=600`.
- Local production stage headers (`raw/commands/curl-headers-local.txt`): same CSP, HSTS, nosniff, XFO, Referrer-Policy, Permissions-Policy and `Link` preconnect header from `_headers`.

### 6.2 Compression bytes (live, explicit Accept-Encoding; `raw/commands/compression-live.txt`)

| URL | identity bytes | gzip bytes | br bytes |
| --- | ---: | ---: | ---: |
| `/` | 25,211 | 7,348 | 7,442 |
| `/current` | 22,031 | 6,249 | 6,256 |
| `/alltime` | 25,549 | 6,913 | 6,933 |
| `/data` | 23,550 | 6,793 | 6,790 |
| `/calendar` | 25,769 | 7,012 | 6,989 |
| `/timeline` | 22,493 | 6,591 | 6,572 |
| `/about` | 10,749 | 3,589 | 3,572 |
| `/help` | 15,435 | 3,716 | 3,679 |
| `/bundle.0fa5884ee1.css` | 197,476 | 31,071 | 33,531 |
| `/docs.53ffd93e6b.css` | 36,403 | 7,466 | 7,852 |
| `/app.ffd377b0d4.js` | 45,877 | 14,872 | 15,211 |

### 6.3 SEO, structured data, share preview, 404 (live; `raw/commands/seo-routes-live.json`, `seo-static-output.txt`, `seo-social-live.txt`)

| Route | Title chars | Desc chars | Canonical | JSON-LD blocks / types | `h1`s | `og:image` |
| --- | ---: | ---: | --- | --- | ---: | --- |
| `/` | 59 | 154 | `https://contenttrackerdashboard.pages.dev/` | 1 valid: Organization, Person, WebSite, BreadcrumbList, SoftwareApplication | 1 | 200, 72,345 B |
| `/current` | 30 | 136 | `/current` | 1 valid: + CollectionPage | 1 | 200, 72,345 B |
| `/alltime` | 26 | 131 | `/alltime` | 1 valid: + CollectionPage | 1 | 200, 72,345 B |
| `/data` | 22 | 145 | `/data` | 1 valid: + CollectionPage | 1 | 200, 72,345 B |
| `/calendar` | 34 | 133 | `/calendar` | 1 valid: + CollectionPage | 1 | 200, 72,345 B |
| `/timeline` | 26 | 117 | `/timeline` | 1 valid: + CollectionPage | 1 | 200, 72,345 B |
| `/about` | 60 | 143 | `/about` | 1 valid: AboutPage, BreadcrumbList, Organization, WebSite | 1 | 200, 72,345 B |
| `/help` | 32 | 142 | `/help` | 1 valid: FAQPage, BreadcrumbList, Organization, WebSite | 1 | 200, 72,345 B |

- `robots.txt`: HTTP 200, 365 B, `User-agent: *`, `Allow: /`, `Sitemap: https://contenttrackerdashboard.pages.dev/sitemap.xml`.
- `sitemap.xml`: HTTP 200, **64 `<loc>` URLs**, all 64 checked HTTP 200.
- 404 `/definitely-not-a-page`: HTTP **404**, 2,808 B, title `Page not found - Content Tracker`, `meta robots noindex`, one `h1`.
- Share preview: every route uses `https://contenttrackerdashboard.pages.dev/og-image.png` (HTTP 200, `image/png`, 72,345 B, declared 1200×630, `og:image:alt` present); `twitter:card=summary_large_image`, `twitter:image`, `og:title`, `og:description`, `og:url` present on all 8 routes.
- `/llms.txt`, `feed.xml`, `calendar-feed.json`, `calendar.ics`, Markdown alternates exist in source and were returned in earlier site checks; this audit directly fetched `/robots.txt`, `/sitemap.xml`, `/og-image.png` and the 8 routes. `raw/commands/seo-social-live.txt` holds the live 404 body and sitemap/robots output.

## 7. Not checked (with reasons)

- **Field INP / CrUX** — not checked: this audit used lab Lighthouse only; no field INP dataset or Cloudflare RUM query was available in this environment. TBT is reported as the lab proxy.
- **HTTP/3 over QUIC** — not checked: live responses advertise `alt-svc: h3=":443"`, but every curl/Lighthouse request used HTTP/2; no QUIC client test was run.
- **Visual FOUT frames** — not checked: font-display `swap`, both WOFF2 preloads and font transfer were verified, but no frame-by-frame font swap recording was made.
- **Contrast behind gradients/images** — 842 axe contrast nodes were `incomplete` (axe cannot compute background color over gradients/images); they are not counted as passes or failures. 2,365 nodes were checked and 2 real failures were found.
- **Error states for `/data` and `/submit` suggestions** — not triggered in this pass: blocking `/.netlify/functions/watchlist` on the live routes did not prevent the cached/initial payload from rendering, so only the observed calendar error/retry, `/data` empty filter and `/submit` empty-validation states are reported.
- **Production build data views** — local static stage has no Pages Functions/D1; data-view layout/performance there reflects error/empty shells, not live data. Live measurements cover populated views. Local build screenshots cover `/`, `/calendar`, `/about`, `/help` only (other local routes were not separately captured as screens; their local Lighthouse runs are in §3.3).
- **Local production build CWV fields on populated views** — not measured for the same Pages Functions reason; local LH numbers are marked with that limitation.
- **Other routes outside the 8** — `/suggestions`, `/submit`, `/press`, `/status`, `/terms`, `/contact`, `/privacy`, month archives, `/admin` were not part of the Lighthouse/screen set; sitemap status check covered all 64 URLs at HTTP level only.

## 8. Real gate output

Command run (identity committed as `Parth Soni <soni.soni.parth@gmail.com>`; report-only change plus `.assetsignore`):

```text
export LD_LIBRARY_PATH=/tmp/uitools/sysroot/usr/lib/x86_64-linux-gnu:/tmp/uitools/sysroot/lib/x86_64-linux-gnu
export CHROME_PATH=/tmp/uitools/browsers/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell
npm test
node tools/design-rules.mjs --check
node tools/build-meta.mjs --check
```

Real output tail (`raw/commands/gates.txt`):

```text
ℹ tests 460
ℹ pass 460
ℹ fail 0
TEST_EXIT=0
=== design-rules --check ===
design check passed: 11 rules, core tokens match styles.css, 0 raw colour values, 0 raw radius values and 0 hardcoded spacing values outside token blocks; 11 spacing one-off value(s) flagged for the UI pass
DESIGN_EXIT=0
=== build-meta --check ===
build-meta: current (15 pages).
META_EXIT=0
```

A first `npm test` run without `CHROME_PATH` exported failed 54 browser layout tests with `Chrome is required for the layout test; set CHROME_PATH if it is not in a standard place`; rerunning with the same Chrome variables used by the capture scripts passed 460/460. The first run's output is replaced by the passing run in `raw/commands/gates.txt`.

## 9. Raw evidence index

- `perf-pass/frontend-audit-35/REPORT.md` — this report.
- `perf-pass/frontend-audit-35/scripts/` — reproducible runners: `run-lighthouse.py`, `summarize.py`, `audit-details.py`, `seo-static.py`, `capture-screens.mjs`, `accessibility.mjs`, `skip-link.mjs`, `states-print.mjs`.
- `perf-pass/frontend-audit-35/raw/lighthouse-live/` — 48 raw Lighthouse JSON runs (8 routes × mobile/desktop × 3).
- `perf-pass/frontend-audit-35/raw/lighthouse-local/` — 48 raw Lighthouse JSON runs for the production stage.
- `perf-pass/frontend-audit-35/raw/lighthouse-summary.json`, `raw/commands/lighthouse-summary.txt`, `raw/lighthouse-audits-summary.json`, `raw/commands/lighthouse-audit-details.txt` — medians, ranges, audit details.
- `perf-pass/frontend-audit-35/raw/commands/lighthouse-*.log` — live/local mobile/desktop run logs.
- `perf-pass/frontend-audit-35/raw/screens/live_*.png` and `raw/screens-local.json` / `raw/screens/local_*.png` — 64 live rendered captures and 32 production-stage captures; metrics in `raw/screens-live.json`.
- `perf-pass/frontend-audit-35/raw/axe/axe-live.json`, `focus-live.json`, `focus-extra-1280.json`, `skip-link-live.json`; logs `raw/commands/accessibility-live.log`, `skip-link-live.log`, `focus-extra.txt`, `axe-incomplete-details.txt`.
- `perf-pass/frontend-audit-35/raw/states-live.json`, `raw/commands/states-print-live.log`, `states-extra.txt`, `raw/screens/print_calendar_*.png` — form/error/empty/print evidence.
- `perf-pass/frontend-audit-35/raw/commands/curl-headers-live.txt`, `curl-assets-live.txt`, `curl-headers-local.txt`, `compression-live.txt`, `seo-routes-live.json`, `seo-static-output.txt`, `seo-social-live.txt`, `build-deploy.txt`, `gates.txt`.

## 10. What was done, what is left for queued items

Done in this item: measured all 35 points with real Lighthouse mobile/desktop runs on live and the production stage, real 64-screen rendered checks at 4 widths × 2 themes, axe/keyboard/skip-link/contrast checks, real curl headers/compression, SEO/social/404 checks, and saved all raw evidence in this folder. No app code or design was fixed.

Queued findings (one-line fixes in §2): route-level TBT/JS work on `/current`, `/alltime`, `/timeline`; unused CSS/JS and render-blocking core CSS; `.tm-empty` contrast in both themes; tap targets (`/alltime` taste-map bubbles, home goal stepper); calendar long-title clipping; print stylesheet; and script-transfer budgets for `/current` and `/alltime`.

Needed from Parth: none to finish this report and PR; only decisions on the queued fixes above. If field INP/RUM is required, Parth must provide a field-data source/credentials for the next pass.
