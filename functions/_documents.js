/**
 * The agent-facing representations of this site's pages.
 *
 * The dashboard is a JavaScript app: the watchlist is fetched and every page is
 * painted by app.js. That is fine for a browser and useless to an AI agent or a
 * crawler that asks for the text, so this module carries a Markdown rendering of
 * the pages that have one, and the router beside it (`_router.js`) chooses
 * between the HTML asset and the Markdown here with ordinary HTTP content
 * negotiation (RFC 9110) - the same POST-less, auth-less URL, two
 * representations:
 *
 *   Accept: text/markdown  →  text/markdown; charset=utf-8 + Vary: Accept
 *   Accept: text/html      →  the HTML asset, also with Vary: Accept
 *   no Accept / wildcard     →  the HTML asset (the default)
 *
 * `Vary: Accept` is the part that is easy to forget: without it a shared cache
 * is free to hand a browser the Markdown blob (or an agent the HTML) because it
 * keyed the entry on the URL alone.
 *
 * Markdown is also served at a real URL per page - /index.md, /about.md,
 * /contact.md, /privacy.md, /help.md, /press.md - because the llms.txt proposal (v2) asks for the
 * Markdown version to exist at a URL a linker can point at, not only behind a
 * header a simple fetcher may not send:
 *   <link rel="alternate" type="text/markdown" href="/index.md">
 *   <link rel="describedby" href="/llms.txt">
 * Those `.md` URLs are aliases of the pages, not separate copy: they all return
 * the strings below, and the HTML pages are the designed presentation of the
 * same content.
 *
 * The negotiation is implemented here rather than with a library because the
 * deployment has no dependencies (package.json declares none, and the Pages
 * build installs nothing). It follows the ranking rules in
 * https://acceptmarkdown.com/guides/accept-parsing: q descending, specificity
 * as the tie-breaker, q=0 respected, and a missing Accept header or a wildcard
 * Accept means the HTML default.
 */

export const SITE_URL = "https://contenttrackerdashboard.pages.dev";
export const AUTHOR = {
  name: "Parth Shirish Soni",
  email: "soni.soni.parth@gmail.com",
  portfolio: "https://parth-portfolio-wb.pages.dev/",
  github: "https://github.com/parth-soni-10",
  repository: "https://github.com/parth-soni-10/ContentTrackerDashboard",
  linkedin: "https://www.linkedin.com/in/parth-soni-1a6025191/",
};

/** The HTML asset behind each address the router answers with a document. */
export const HTML_ASSETS = {
  "/": "/index.html",
  "/index.html": "/index.html",
  "/about": "/about.html",
  "/about/": "/about.html",
  "/about.html": "/about.html",
  "/contact": "/contact.html",
  "/contact/": "/contact.html",
  "/contact.html": "/contact.html",
  "/privacy": "/privacy.html",
  "/privacy/": "/privacy.html",
  "/privacy.html": "/privacy.html",
  "/terms": "/terms.html",
  "/terms/": "/terms.html",
  "/terms.html": "/terms.html",
  "/help": "/help.html",
  "/help/": "/help.html",
  "/help.html": "/help.html",
  "/press": "/press.html",
  "/press/": "/press.html",
  "/press.html": "/press.html",
  "/current": "/index.html",
  "/alltime": "/index.html",
  "/data": "/index.html",
  "/timeline": "/index.html",
  "/calendar": "/index.html",
  "/perhour": "/index.html",
  "/suggestions": "/index.html",
  "/submit": "/index.html",
  "/admin": "/index.html",
};

/** Head metadata for the SPA views, so a direct request indexes its own page. */
export const VIEW_META = {
  "/current": {
    title: "Current Year - Content Tracker",
    heading: "Current Year",
    description: "This year's viewing at a glance: films and seasons watched, total hours, the platforms and genres that dominated, and the monthly trend.",
    detail: "The year's titles and hours, split by shows and films, with platform, genre and month breakdowns.",
  },
  "/alltime": {
    title: "All Time - Content Tracker",
    heading: "All Time",
    description: "Every year of viewing in one place: all-time hours, titles by platform and genre, and a year-by-year history of everything watched.",
    detail: "Every year of viewing in one place, with totals by year, platform, genre and type.",
  },
  "/data": {
    title: "Data - Content Tracker",
    heading: "All Shows & Movies",
    description: "Search, filter and sort every logged film and season, then export the filtered watchlist as CSV - genre, platform, episodes, screentime and date.",
    detail: "Search, filter and sort every logged title, then export the result as CSV.",
  },
  "/timeline": {
    title: "Timeline - Content Tracker",
    heading: "Timeline",
    description: "The watchlist month by month, grouped by year, with each title, its season, its platform and the date it was watched.",
    detail: "Each month's titles in watch order, grouped by year and expandable.",
  },
  "/calendar": {
    title: "Release Calendar - Content Tracker",
    heading: "Release Calendar",
    description: "Upcoming film releases and TV episodes on the streaming services this watchlist follows, day by day, with per-service calendar feeds.",
    detail: "Upcoming film releases and episodes, day by day, with per-service calendar feeds.",
  },
  "/perhour": {
    title: "Per Hour - Content Tracker",
    heading: "Per Hour",
    description: "Value per hour for every logged title: its public 0-10 rating multiplied by episode count (a film counts as one) and divided by runtime hours, with episodes per hour, the value score and rows without a rating shown as unknown.",
    detail: "Value per hour from rating × episodes, with a film counting as one, plus episodes per hour, the value score and the rows without a rating.",
  },
  "/suggestions": {
    title: "Random Pick - Content Tracker",
    heading: "What Should I Watch?",
    description: "Draw a random film or season from the watchlist, filtered by genre or type, when you cannot decide what to watch next.",
    detail: "Filter by genre or type and draw a random title from the watchlist.",
  },
  "/submit": {
    title: "Submit a Title - Content Tracker",
    heading: "Submit a Suggestion",
    description: "Suggest a film or series that is missing from the watchlist. Suggestions are stored separately from the watchlist and reviewed later.",
    detail: "Suggest a film or series that is missing; suggestions are stored separately from the watchlist.",
  },
  "/admin": {
    title: "Admin - Content Tracker",
    heading: "Admin",
    description: "Protected admin panel for direct watchlist writes.",
    markdown: "/admin.md",
    noindex: true,
  },
};

export function viewMetaFor(canonical) {
  return VIEW_META[canonical] || null;
}

/** The canonical page each address belongs to. */
const CANONICAL = {
  "/": "/",
  "/index.html": "/",
  "/about": "/about",
  "/about/": "/about",
  "/about.html": "/about",
  "/contact": "/contact",
  "/contact/": "/contact",
  "/contact.html": "/contact",
  "/privacy": "/privacy",
  "/privacy/": "/privacy",
  "/privacy.html": "/privacy",
  "/terms": "/terms",
  "/terms/": "/terms",
  "/terms.html": "/terms",
  "/help": "/help",
  "/help/": "/help",
  "/help.html": "/help",
  "/press": "/press",
  "/press/": "/press",
  "/press.html": "/press",
  "/current": "/current",
  "/alltime": "/alltime",
  "/data": "/data",
  "/timeline": "/timeline",
  "/calendar": "/calendar",
  "/perhour": "/perhour",
  "/perhour/": "/perhour",
  "/suggestions": "/suggestions",
  "/submit": "/submit",
  "/admin": "/admin",
};

/** A `.md` address and the page whose Markdown it serves. */
export const MARKDOWN_ALIASES = {
  "/index.md": "/",
  "/about.md": "/about",
  "/contact.md": "/contact",
  "/privacy.md": "/privacy",
  "/terms.md": "/terms",
  "/help.md": "/help",
  "/press.md": "/press",
  "/current.md": "/current",
  "/alltime.md": "/alltime",
  "/data.md": "/data",
  "/timeline.md": "/timeline",
  "/calendar.md": "/calendar",
  "/perhour.md": "/perhour",
  "/suggestions.md": "/suggestions",
  "/submit.md": "/submit",
  "/admin.md": "/admin",
};

export const HOME_MARKDOWN = `# Content Tracker - media watchlist and analytics dashboard

Content Tracker is a personal media analytics dashboard at ${SITE_URL}. It records every film and series its author watches, then turns that history into statistics: the genres and streaming platforms that dominate, the hours watched each month, and how the current year compares with the same months of the previous one.

The watchlist is one personal collection of about 400 titles, not a catalogue and not a public ratings database. Each row carries a title, season, type (Movie or Series/Show), genre, platform, episode count, screentime in minutes, watch date, and the public rating when one was found.

## What the dashboard shows

- **Readme** - the headline numbers: total titles, all-time screentime, this year so far, the top platform, recently watched titles, a year-on-year comparison, and the yearly watch goal.
- **Current Year** - this year's titles and hours, split by show and film, with the platform, genre and monthly-viewing charts.
- **All Time** - the complete history across every year, filterable by year, platform, genre and type.
- **Data** - the full watchlist as a searchable, sortable table with CSV export.
- **Timeline** - the history month by month, grouped by year.
- **Calendar** - upcoming film releases and TV episodes on the streaming services the watchlist follows, with a day-by-day drawer.
- **Per Hour** - every title ranked by value per hour (rating × episodes; a film counts as one), with episodes per hour beside it and rows without a rating named.
- **Random Pick** - a random title from the watchlist, filterable by genre and type.
- **Submit** - a suggestion box for titles that are not in the watchlist yet.

## What the numbers mean

Screentime is stored in minutes per row. A series is stored one season at a time, so a show with several seasons appears once per season and its total is the sum of those rows. Year-over-year figures compare like with like: the same months on both sides, with a month that is still running left out of both. A future-dated row is a planned watch rather than a completed one, so "recently watched" and the last-watched stamp ignore it.

## Machine-readable access

- **Markdown**: request any page with \`Accept: text/markdown\` and the response is this document (or the matching About, Contact, Privacy, Terms, Help or Press document) with \`Content-Type: text/markdown; charset=utf-8\` and \`Vary: Accept\`. Plain URLs also exist: /index.md, /about.md, /contact.md, /privacy.md, /terms.md, /help.md, /press.md and the live /status.md.
- **Watchlist JSON**: \`GET ${SITE_URL}/data/watchlist.json\` (alias of \`${SITE_URL}/.netlify/functions/watchlist\`) returns the whole watchlist as a JSON array. Each row is \`{ "_row", "Name", "Season", "Type", "Details/Genre", "Platform", "Episode Count", "Screentime", "Watch Date", "Month", "Year", "Rating" }\`; \`_row\` is the row id, \`Screentime\` is minutes, dates read as \`D-Mon-YY\` (for example \`1-Jan-24\`), and \`Rating\` is the stored public 0-10 rating or an empty string when none was found. The read needs no key or session. Suggestions are a separate read: \`?sheet=Suggestions\`.
- **Release calendar JSON**: \`GET ${SITE_URL}/data/calendar.json\` (alias of \`${SITE_URL}/.netlify/functions/calendar\`) answers with \`{ movies, episodes, coverage, warnings }\`. Pass the same \`from\`, \`to\`, \`region\` and \`include\` parameters. Sources are best-effort and need the site's own upstream keys; a missing source is reported in \`warnings\` rather than hidden.
- **Status JSON**: \`GET ${SITE_URL}/status.json\` gives the row count, coverage and last-updated dates, for a monitor. The readable page is \`${SITE_URL}/status\`, and every response carries a strong \`ETag\` for a 304.
- **Discovery**: [llms.txt](${SITE_URL}/llms.txt) explains when to use the site and how to call it, [sitemap.xml](${SITE_URL}/sitemap.xml) lists every page, and the homepage HTML carries JSON-LD describing the site, its author and the application.

## Who runs it

Content Tracker is built and maintained by ${AUTHOR.name}, a data analyst based in Dublin, Ireland. The [About page](${SITE_URL}/about) covers why the site exists and how it is built; the source is on [GitHub](${AUTHOR.repository}), and the same profile is at [${AUTHOR.portfolio.replace(/^https?:\/\//, "").replace(/\/$/, "")}](${AUTHOR.portfolio}).

## Contact

Corrections, accessibility reports and questions go to ${AUTHOR.email}. The [contact page](${SITE_URL}/contact) says what to include; the [privacy page](${SITE_URL}/privacy) lists exactly what the site stores.
`;

export const ABOUT_MARKDOWN = `# About Content Tracker

Content Tracker is a personal media watchlist and analytics dashboard built and maintained by ${AUTHOR.name}, a data analyst based in Dublin, Ireland. It is a solo, non-commercial project: one person's viewing history, measured properly, rather than a catalogue of everything that exists.

## Why it exists

The tracker began as a Google Sheet: one row per season of television or per film, filled in after watching. A spreadsheet is good at storing rows and bad at answering questions, so the sheet grew a dashboard on top of it. The rows then moved from the sheet to a managed Postgres database and finally to Cloudflare D1, which is where they live today. The dashboard is the part that was always the point: the same rows, asked different questions.

Keeping the history has a second use. Because every title has a date, the site can say what a year actually looked like: which months were heavy, which platform earned the most hours, whether the current year is ahead of or behind the same months of the last one. Those answers need complete history, not a snapshot, which is why the old rows were recovered and imported field for field when the database moved.

## What it tracks

Each row records a title, its season, whether it is a film or a series, its genre, the platform it was watched on, the episode count, the screentime in minutes, the watch date and the public rating when one was found. Around 400 titles are stored. Nothing about a viewer is stored: there are no accounts, no profiles and no per-visitor tracking.

## How it is built

The site is a static HTML shell, a vanilla JavaScript application and a stylesheet, served by Cloudflare Pages. A Pages Function at \`/.netlify/functions/*\` answers the data reads and the admin writes, backed by a D1 database. Film and episode metadata come from TMDB and TVmaze, streaming arrivals from the Watchmode release feed, and ratings from OMDb; each is fetched server-side and cached. The charts are Chart.js. There is no build step, and the only third-party script is Cloudflare's analytics beacon.

## What it is not

- It is not a public ratings or recommendations service, and it does not try to cover titles its author has not watched.
- It has no visitor accounts, no advertising and no email list; Cloudflare Web Analytics provides cookieless aggregate page views.
- The figures are personal viewing data, not industry data. A title missing from the list means it was not watched or not logged, not that it does not exist.

## The author

${AUTHOR.name} works with SQL, Python, Power BI and Tableau, and builds small, finished data products like this one. The portfolio is at ${AUTHOR.portfolio}, the code for this site is at ${AUTHOR.repository}, and the professional profile is at ${AUTHOR.linkedin}.

## Contact

Email ${AUTHOR.email}, or read the [contact page](${SITE_URL}/contact) for what to include. The [privacy page](${SITE_URL}/privacy) lists what the site stores and what it does not.
`;

export const CONTACT_MARKDOWN = `# Contact Content Tracker

Content Tracker is run by ${AUTHOR.name}, based in Dublin, Ireland. It is a small personal project, so there is no support desk and no ticket system: email is read by the person who maintains the site.

## Best way to reach me

- **Email**: ${AUTHOR.email} - the fastest route for anything about the site, its data or its code.
- **GitHub**: [${AUTHOR.repository.replace(/^https?:\/\//, "")}](${AUTHOR.repository}) - issues and pull requests are welcome for bugs in the code.
- **Portfolio**: ${AUTHOR.portfolio} - background, other projects and the same contact details.

## What to include

- **A data correction**: the page URL, the title and season, and the field you believe is wrong (genre, platform, episode count, screentime or watch date). A link to a source that shows the correct value helps more than a description.
- **An accessibility problem**: the page, the browser or assistive technology you used, and what happened instead of what you expected.
- **A broken link or a failed request**: the URL and the time you tried it, so the server logs can be matched.
- **A security report**: email it rather than opening a public issue, and include the steps to reproduce. Please do not test against the admin panel or write data you do not own.

## What I can help with

Questions about how the dashboard calculates a figure, why a title is or is not in the watchlist, the release calendar's sources, or how the site is built are all fair game. The code is public, so a question about a specific file can point at the repository.

## What I cannot help with

The site does not sell anything, does not have accounts, and cannot add a title to the watchlist on request. Suggested titles belong on the Submit page, which stores them separately from the watchlist.

## Response times

This is a personal project maintained alongside other work. Expect a reply within a few days rather than within hours, and a little longer around holidays. A clear, reproducible report is the fastest way to a useful answer.

## Privacy

Email is received by the site's author and is not added to a mailing list. The [privacy page](${SITE_URL}/privacy) lists what the site itself stores.
`;

export const PRIVACY_MARKDOWN = `# Privacy

Content Tracker is a personal dashboard. It has no visitor accounts, no advertising and no cross-site tracking scripts. It uses Cloudflare Web Analytics, a cookieless service that reports aggregate page views, referrers and Core Web Vitals without profiling individual visitors. This page lists exactly what the site stores, where, and how to remove it.

## What is stored in your browser

The application keeps a small amount of state on your own device so that a reload does not lose your place:

- **localStorage**: \`ct-theme\` (light or dark preference), \`ct-media-cache\` (title metadata and poster lookups, kept so the same title is not looked up twice), \`ct-imdb\` (resolved IMDb ids), \`ct-cal-filters\` and \`ct-cal-region\` (the release calendar's last filters), and \`ct-goal\` / \`ct-goal-year\` (a device-local fallback for the yearly watch goal).
- **sessionStorage**: \`ct_admin_session\` marks an unlocked admin tab. It is cleared when the tab closes.
- **Cookie**: \`ct_admin\` is set only after a successful admin sign-in. It is HttpOnly, Secure, SameSite=Strict and expires when the browser session ends. Visitors who never sign in never receive it.

None of this browser state is sent to the site as analytics. Clearing site data in your browser removes all of it.

## What the server stores

- **The watchlist**: the titles, seasons, genres, platforms, episode counts, screentime, watch dates and public rating (when one was found) shown on the dashboard, held in a Cloudflare D1 database.
- **Suggestions**: if you use the Submit page, the title, type, genre, platform, note and date you enter are stored in the same database and shown publicly on the Submit page. Do not put personal information in a suggestion note; it is visible to everyone.
- **Admin writes**: changes made from the admin panel are stored in the watchlist with the time they were made.
- **Server logs**: Cloudflare, as the host, processes standard request data (IP address, user agent, requested URL, response status) to deliver the site and protect it. The application itself does not write those logs to its database.

## Rate limiting

Submissions are rate-limited so the suggestion list cannot be flooded. The limiter counts recent writes per connection in memory and does not store IP addresses in the database or associate them with a title. A successful submission records only the fields listed above.

## Third parties

- **Cloudflare** hosts the site and the database. Its **Web Analytics** product measures aggregate page views, referrers, approximate country, browser and device type, and Core Web Vitals. It is cookieless, does not fingerprint visitors and does not follow them across sites; the beacon is the only third-party script on the page.
- **TMDB** supplies film and series metadata and hosts poster images; **TVmaze** supplies episode data and hosts poster images; **Watchmode** supplies streaming-release data; **OMDb** supplies ratings. Those requests are made by the site's server functions, except poster images, which your browser loads from \`image.tmdb.org\` or \`static.tvmaze.com\` and which therefore see your IP address as any image request does.
- **IMDb** is a link target, not an embedded service. Following a title link takes you to IMDb under IMDb's own privacy policy.

There are no advertising networks, no social widgets and no fonts loaded from a third-party CDN. The only third-party script is Cloudflare's Web Analytics beacon described above; there are no advertising or tracking pixels on any page.

## Your choices

- Clear the site's storage in your browser to remove the local state listed above.
- Email ${AUTHOR.email} to ask for a suggestion you submitted to be removed, or to correct a watchlist title. Include the title and the date so the row can be found.
- Because there are no accounts, there is no profile to delete; there is nothing tied to your identity unless you chose to put it in a suggestion note.

## Children

The site is a personal media log rather than a service aimed at children, and it collects no information from visitors beyond what is described here.

## Changes

If this policy changes, the date below changes with it. The site has no mailing list, so the page itself is the notice.

Last updated: 11 December 2026.

## Contact

Questions about this policy go to ${AUTHOR.email}. The [contact page](${SITE_URL}/contact) has the other routes.
`;

export const HELP_MARKDOWN = `# Help & FAQ - Content Tracker

How the watchlist figures are calculated, why a title or a release can be missing, and how to get something fixed. The same answers are published as FAQPage structured data on the HTML page.

## How are viewing hours calculated?

Every title stores its screentime in minutes. A film is one row; a series is one row per season, so a show watched across four seasons is four rows and its total is the sum of them. The dashboard adds the rows, so a title that was rewatched on two dates contributes both viewings.

## Why is the same show listed more than once?

Because a series is stored one season at a time, not as one series. Season 1 and Season 2 are separate rows with their own episode counts, screentime and watch dates, which is what makes a season-level timeline possible. A rewatch on a different date is also a separate row.

## Why is a film or series missing from the watchlist?

The watchlist only contains titles that were actually watched and logged. It is not a catalogue, so a missing title means it was not watched or not recorded - not that it does not exist. A title can be suggested through the Submit page (${SITE_URL}/submit), which stores suggestions separately.

## How does the year-over-year comparison work?

It compares the same months on both sides. If this year has data through September, the previous year is measured January to September as well, and a month that is still running is left out of both. The full previous year appears only as context, never as the comparison figure.

## Why is a release missing from the calendar?

The calendar is best-effort and covers one region at a time. It only keeps releases on the platforms the watchlist logs, and a streaming date can differ by country. A source that failed is reported in the response's warnings rather than turned into an empty day; pressing Refresh asks the sources again.

## Which streaming services does the calendar cover?

The services the watchlist itself uses, including Netflix, Prime Video, Disney+, HBO Max, Hulu, Apple TV+, Paramount+, Peacock, JioHotstar, SonyLIV, ZEE5 and CBS. Cinema releases appear as Theater. YouTube is deliberately excluded because nothing in the watchlist logs it, and Other means no platform was recorded.

## Can I subscribe to the release calendar?

Yes. The combined feed is ${SITE_URL}/calendar.ics, and each service has its own feed such as ${SITE_URL}/calendar/netflix.ics. The same releases are published as RSS at ${SITE_URL}/feed.xml and as JSON Feed at ${SITE_URL}/calendar-feed.json. All of them cover the next 60 days and need no account or key.

## What do the ratings show?

They are public ratings from TMDB and OMDb, not personal scores. A rating is fetched on demand and stored with the watchlist row, so it is available on another device too. A title the sources cannot rate has no rating and shows an em dash; it is not given a made-up number.

## Does the site track visitors?

There are no accounts and no advertising pixels. The page keeps a small amount of state in local storage for the theme, media cache, calendar filters and watch goal, and the server stores the watchlist and public suggestions. Cloudflare Web Analytics measures aggregate page views and Core Web Vitals without cookies or cross-site tracking. The [privacy page](${SITE_URL}/privacy) lists every key.

## How do I report a correction?

Email ${AUTHOR.email} with the page URL, the title and season, and the field that is wrong. A link to a source showing the correct value helps. Corrections are applied to the stored row, so every view of that title changes together.

Last updated: 11 December 2026.
`;

export const PRESS_MARKDOWN = `# Press & Citation - Content Tracker

Content Tracker is a personal media watchlist and analytics dashboard, built and maintained by ${AUTHOR.name}, a data analyst in Dublin. It records every film and series its author watches - with genre, platform, episode count, screentime and watch date - and turns that history into viewing statistics, filters and year-over-year comparisons.

It is one person's viewing history, not a catalogue, a ratings database or a survey of an audience. The site has no accounts, no advertising and no cross-site tracking; Cloudflare Web Analytics provides cookieless aggregate page views.

## Key figures

As of 2 December 2026:

- **395** titles and seasons logged
- **3,090+** hours watched
- **44%** of hours on Netflix
- **29%** of hours in Drama

Totals are the sum of stored screentime, rounded down to the nearest ten hours. Platform and genre shares are of all-time screentime. Quote the date with any figure; the totals change as titles are logged.

## Share of viewing hours

Netflix accounts for 44.3% of all-time viewing hours; every other tracked service together accounts for 55.7%. The HTML page carries this as a static SVG plus a table of the same numbers. [Download the chart as an SVG](${SITE_URL}/press-chart.svg) (640×96, no script).

## Citation

\`\`\`
Soni, Parth Shirish. Content Tracker. 2026.
${SITE_URL}/. Accessed 2 December 2026.
\`\`\`

For a figure, name the page it came from as well - Current Year, All Time, Data or Press - because each view applies its own filters.

## Media assets

- Social preview image: ${SITE_URL}/og-image.png (1200 x 630)
- Square mark: ${SITE_URL}/icon-180.png (180 x 180)
- Live dashboard for a screenshot: ${SITE_URL}/

## Data and API

The figures behind these pages are published as files a script can read. They need no key and no account.

- **Watchlist**: ${SITE_URL}/data/watchlist.json - one JSON array, one object per title. Fields: \`_row\`, \`Name\`, \`Season\`, \`Type\`, \`Details/Genre\`, \`Platform\`, \`Episode Count\`, \`Screentime\` (minutes), \`Watch Date\` (D-Mon-YY), \`Month\` and \`Year\`. \`?goal=1\` includes the yearly goal; \`?sheet=Suggestions\` reads the public suggestion list instead.
- **Release calendar**: ${SITE_URL}/data/calendar.json - the next 60 days by default, with \`from\`, \`to\`, \`region\` and \`include\` parameters. The same releases are at ${SITE_URL}/feed.xml (RSS), ${SITE_URL}/calendar-feed.json (JSON Feed) and ${SITE_URL}/calendar.ics (iCalendar), with one \`/calendar/<service>.ics\` subscription per service.
- **Status**: ${SITE_URL}/status states the row count, coverage and last-updated dates; ${SITE_URL}/status.json is the same as JSON.

**No redistribution licence is asserted for the watchlist data.** You may read and cite it; republishing the full list needs permission first.

Public reads carry a strong \`ETag\`; send \`If-None-Match\` and an unchanged response is a bodyless 304. The watchlist is cached at the edge for five minutes; the calendar is rebuilt at most every 20 minutes while a page is open.

## Reuse terms

- **Code**: MIT licence, at ${AUTHOR.repository}.
- **Text and charts**: quote or reproduce with attribution to Content Tracker and a link to the page.
- **Watchlist data**: one person's viewing history, published for transparency. Do not present it as audience, industry or box-office data, and do not redistribute the full list as a dataset without asking first.
- **Third-party metadata**: posters, ratings and release dates belong to TMDB, TVmaze, Watchmode and OMDb and carry their own terms.

Last updated: 2 December 2026.

## Contact

${AUTHOR.email} - the [contact page](${SITE_URL}/contact) says what to include.
`;

export const TERMS_MARKDOWN = `# Terms of use - Content Tracker

Content Tracker is a personal, non-commercial project. Its code is open under the MIT licence, its text and charts may be quoted with attribution and a link, and its watchlist data may be cited - but not republished as a dataset or presented as audience, industry or box-office data. By using the site you accept these terms; if you do not, please do not use it.

## What you may reuse

- **Code:** the repository is released under the [MIT licence](${AUTHOR.repository}/blob/main/LICENSE). Take it, change it and ship it under the same notice.
- **Text and charts:** quote or reproduce them with attribution to Content Tracker and a link to the page they came from. The [press and citation page](${SITE_URL}/press) has a ready-made citation and a downloadable chart.
- **Figures:** cite them with the date you read them. Totals change as titles are logged, and a total without its date is not a figure anyone can check.
- **The watchlist data:** read it for research, verification or a quotation. Cite the source and the date. Do not republish the full list as a standalone dataset without asking first, and do not present it as a survey or a sample of an audience.

## What not to do

- Do not describe the watchlist as audience data, market research, box-office figures or a representative sample. It is one person's viewing history.
- Do not imply that Content Tracker endorses a product, a service or an argument. It does not.
- Do not attempt to write to the admin surface, bypass the sign-in, or use the public suggestion form to store content you do not own.
- Do not strip attribution from a quoted chart or an excerpt and present it as your own.

## Third-party metadata

Posters, ratings, release dates and episode data belong to TMDB, TVmaze, Watchmode and OMDb and carry their own terms. This site's licence does not extend to them, and a reuse of a poster or a rating must follow the source's rules. IMDb is a link target: following a title link takes you to IMDb under IMDb's own terms.

## An unofficial project, with no warranty

The site is provided as it is. Its author is not a data vendor and does not warrant that a figure is complete, current or suitable for a particular purpose. A missing title means it was not watched or not logged, not that it does not exist. Sources can fail; the calendar reports a failure rather than inventing a quiet month, and the [data status page](${SITE_URL}/status) says when a read could not be completed.

Nothing here is legal, financial or professional advice. If a decision matters, check the primary source.

## Corrections and removal

To correct a watchlist title, ask for a suggestion you submitted to be removed, or query a figure, email ${AUTHOR.email} with the page, the title and the date so the row can be found. The [contact page](${SITE_URL}/contact) lists what to include; the [privacy page](${SITE_URL}/privacy) explains what the site stores.

## Changes

If these terms change, this page changes with them. The site has no mailing list, so the page itself is the notice.

Last updated: 6 December 2026. Related: [About](${SITE_URL}/about) · [Press & citation](${SITE_URL}/press) · [Privacy](${SITE_URL}/privacy) · [llms.txt](${SITE_URL}/llms.txt) · [Sitemap](${SITE_URL}/sitemap.xml)
`;

export const CURRENT_MARKDOWN = `# Current Year - Content Tracker

This page shows this year's viewing data: titles and hours split by show and film, with platform, genre and monthly viewing charts.

## What it shows

- **Total titles and hours** for the current year
- **Show vs Film split** with counts and screentime
- **Top platform** by hours watched
- **Monthly viewing chart** - hours per month
- **Platform distribution chart** - hours by streaming service
- **Genre distribution chart** - hours by genre
- **Recently watched** - last 5 titles with dates

## Machine-readable access

- **Markdown**: request with \`Accept: text/markdown\` or read /current.md
- **Watchlist JSON**: \`GET ${SITE_URL}/.netlify/functions/watchlist\` returns all titles; filter by \`Year\` for current year data.
- **Year-over-year comparison**: same months on both sides, current month excluded.

## What the numbers mean

Screentime is stored in minutes per row. A series is stored one season at a time. Year-over-year compares the same months on both sides; a month still running is excluded.

[Back to dashboard](${SITE_URL}/)
`;

export const ALLTIME_MARKDOWN = `# All Time - Content Tracker

This page shows the complete viewing history across every year, filterable by year, platform, genre and type.

## What it shows

- **Year selector** - choose a specific year or "all" for complete history
- **Platform filter** - filter by streaming service
- **Genre filter** - filter by genre
- **Type filter** - filter by Movie or Series/Show
- **Searchable table** - all titles with sorting and CSV export
- **Year-over-year comparison** - same months compared across years

## Machine-readable access

- **Markdown**: request with \`Accept: text/markdown\` or read /alltime.md
- **Watchlist JSON**: \`GET ${SITE_URL}/.netlify/functions/watchlist\` returns all titles.

[Back to dashboard](${SITE_URL}/)
`;

export const DATA_MARKDOWN = `# Data - Content Tracker

The full watchlist as a searchable, sortable table with CSV export.

## What it shows

- **Search by title** - filter the table in real-time
- **Multi-filter** - year, platform, genre, type, month
- **Sortable columns** - click any header to sort
- **CSV export** - download filtered data
- **Rows per page** - 25, 50, 100, or all
- **Load all ratings** - fetch missing TMDB/OMDb ratings and store them with the watchlist

## Machine-readable access

- **Markdown**: request with \`Accept: text/markdown\` or read /data.md
- **Watchlist JSON**: \`GET ${SITE_URL}/.netlify/functions/watchlist\` returns all titles as JSON array.
- **CSV export**: use the export button on the page, or build from the JSON.

## Fields

Each title: \`_row\` (row id), \`Name\`, \`Season\`, \`Type\`, \`Details/Genre\`, \`Platform\`, \`Episode Count\`, \`Screentime\` (minutes), \`Watch Date\`, \`Month\`, \`Year\`.

[Back to dashboard](${SITE_URL}/)
`;

export const TIMELINE_MARKDOWN = `# Timeline - Content Tracker

The history month by month, grouped by year.

## What it shows

- **Monthly bars** - hours watched per month
- **Year groups** - expandable by year
- **Monthly detail** - titles and hours for each month
- **Empty months** - shown as gaps, not zeros

## Machine-readable access

- **Markdown**: request with \`Accept: text/markdown\` or read /timeline.md
- **Watchlist JSON**: \`GET ${SITE_URL}/.netlify/functions/watchlist\` returns all titles; group by Month/Year.

[Back to dashboard](${SITE_URL}/)
`;

export const CALENDAR_MARKDOWN = `# Calendar - Content Tracker

Upcoming film releases and TV episodes on the streaming services the watchlist follows, with a day-by-day drawer.

## What it shows

- **Month strip** - this year month by month, next year at a glance
- **Day grid** - notable releases per day (max 3 per cell)
- **Day drawer** - click a day for complete list with sticky tier headings
- **Agenda view** - mobile-friendly list skipping empty days
- **Filters** - Everything, Films & TV, Episode releases; platform, region, search
- **Quick add** - ＋ button on listings (admin only) adds to watchlist

## Month archives

Every month has a fixed page at /calendar/YYYY-MM - for example /calendar/2026-12 - listing that month's releases by day, with the previous and next month linked. The archives cover the twenty-four months before the current one and the month after it. A month with fewer than three releases is served with a noindex robots meta tag, because a thin month is not worth a search result; the page is still reachable from the neighbouring months.

## Data sources

- **Films**: TMDB /discover/movie with release date window + with_watch_providers per platform
- **Episodes**: TVmaze /schedule/full (includes web channels like Netflix)
- **Streaming arrivals**: Watchmode release feed (service-indexed)

## Machine-readable access

- **Markdown**: request with \`Accept: text/markdown\` or read /calendar.md
- **Calendar JSON**: \`GET ${SITE_URL}/.netlify/functions/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD&region=US&include=movies|episodes|search\`
- **By-name lookup**: \`include=search&title=...\` finds titles not in TMDB discover

## What the numbers mean

- \`providers\`: streaming services carrying the title (max 3 shown)
- \`theater\`: cinema release (appended last)
- \`premiere\`: series/season premiere flag
- \`direct=true\`: found by name, not via provider filter

[Back to dashboard](${SITE_URL}/)
`;

export const SUGGESTIONS_MARKDOWN = `# Random Pick - Content Tracker

A random title from the watchlist, filterable by genre and type.

## What it shows

- **Random title** - picked from the watchlist
- **Genre filter** - narrow to a specific genre
- **Type filter** - Movie or Series/Show
- **Details** - genre, platform, episodes, screentime, watch date

## Machine-readable access

- **Markdown**: request with \`Accept: text/markdown\` or read /suggestions.md
- **Watchlist JSON**: \`GET ${SITE_URL}/.netlify/functions/watchlist\` - pick randomly client-side.

[Back to dashboard](${SITE_URL}/)
`;

export const SUBMIT_MARKDOWN = `# Submit - Content Tracker

A suggestion box for titles not in the watchlist yet.

## What it shows

- **Suggestion form** - title, type, genre, platform, note
- **Public list** - all submitted titles (no personal data stored)
- **Rate limited** - 3 submissions per hour per IP

## Machine-readable access

- **Markdown**: request with \`Accept: text/markdown\` or read /submit.md
- **Suggestions JSON**: \`GET ${SITE_URL}/.netlify/functions/watchlist?sheet=Suggestions\`

[Back to dashboard](${SITE_URL}/)
`;

export const ADMIN_MARKDOWN = `# Admin - Content Tracker

Protected admin panel for direct watchlist writes (requires password).

## What it shows

- **Add form** - title, type, season, genre, platform, episodes, screentime, watch date
- **Duplicate check** - gate before write (same title, kind, season, date, screentime)
- **Edit an existing title** - search, then edit in place or via form
- **Database cleanup** - scan for titles with no usable watch date
- **Fill in zeros** - TMDB lookup for titles at 0 screentime
- **Release calendar embed** - same calendar with ＋ quick-add buttons

## Machine-readable access

- **Markdown**: request with \`Accept: text/markdown\` or read /admin.md
- **Watchlist JSON**: \`GET ${SITE_URL}/.netlify/functions/watchlist\` (read-only)
- **Admin writes**: POST to \`/.netlify/functions/admin-entry\` (requires admin session)

[Back to dashboard](${SITE_URL}/)
`;

export const PERHOUR_MARKDOWN = `# Per Hour

The **Per Hour** view ranks every title by **value per hour**: its public 0-10 rating multiplied by its episode count - a film has no episodes, so it counts as one - then divided by its runtime in hours.

## The figures

Value score = Rating × Episode Count (a film counts as 1).
Value per hour = Value score ÷ (Screentime ÷ 60).
Episodes per hour = Episode Count ÷ (Screentime ÷ 60).

- A 10-episode season rated 8.4 with 300 minutes of screentime is 5 hours. Its value score is 84.0 and its value per hour is 16.80.
- The same 8.4 rating on a one-episode, 2-hour title is a value score of 8.4 and a value per hour of 4.20. The long season of good episodes scores higher.
- A rating of 0 means no rating was found. It is not a score of zero, and it has no value figure.
- A row with no rating or no runtime has no value per hour; a row with no runtime can still show its score. A film has no episodes, so it counts as one: an 8.4-rated 2-hour film has a value score of 8.4 and a value per hour of 4.20.

The rating is the public 0-10 rating the site already fetches. It is stored with the watchlist row, so a fresh browser sees it too. This is a viewing-value score.

## What the page shows

Every row shows its rating, episode count, hours, episodes per hour and value per hour. The value score sits under the value-per-hour figure. The page counts the rows with a value figure and the rows without one, and the median value per hour. Value per hour is the default sort; episodes per hour can be sorted instead.

[Open the live Per Hour view](${SITE_URL}/perhour) or [read the watchlist JSON](${SITE_URL}/data/watchlist.json).
`;

/** Markdown for the pages that have a representation, keyed by canonical path. */
export const MARKDOWN_PAGES = {
  "/": HOME_MARKDOWN,
  "/about": ABOUT_MARKDOWN,
  "/contact": CONTACT_MARKDOWN,
  "/privacy": PRIVACY_MARKDOWN,
  "/terms": TERMS_MARKDOWN,
  "/help": HELP_MARKDOWN,
  "/press": PRESS_MARKDOWN,
  "/current": CURRENT_MARKDOWN,
  "/alltime": ALLTIME_MARKDOWN,
  "/data": DATA_MARKDOWN,
  "/timeline": TIMELINE_MARKDOWN,
  "/calendar": CALENDAR_MARKDOWN,
  "/perhour": PERHOUR_MARKDOWN,
  "/suggestions": SUGGESTIONS_MARKDOWN,
  "/submit": SUBMIT_MARKDOWN,
  "/admin": ADMIN_MARKDOWN,
};

/**
 * The canonical path an address belongs to, or null when it is not a document
 * this module knows about. `.md` aliases resolve to their page.
 */
export function canonicalPath(pathname) {
  if (Object.hasOwn(MARKDOWN_ALIASES, pathname)) return MARKDOWN_ALIASES[pathname];
  return Object.hasOwn(CANONICAL, pathname) ? CANONICAL[pathname] : null;
}

/** The Markdown document for an address, or null when it has none. */
export function markdownFor(pathname) {
  const canonical = canonicalPath(pathname);
  return canonical ? MARKDOWN_PAGES[canonical] : null;
}

/** The HTML asset for an address, or null when it is not an HTML page. */
export function htmlAssetFor(pathname) {
  return Object.hasOwn(HTML_ASSETS, pathname) ? HTML_ASSETS[pathname] : null;
}

/** Whether the address is a `.md` alias, which is Markdown by definition. */
export function isMarkdownPath(pathname) {
  return Object.hasOwn(MARKDOWN_ALIASES, pathname);
}

// ── NEGOTIATION ───────────────────────────────────────────────────────────

/** One media range from an Accept header: its type, quality and position. */
function parseAccept(header) {
  if (header === null) return null; // no header: no constraint, HTML default
  const ranges = [];
  header.split(",").forEach((part, index) => {
    const [rawType, ...parameters] = part.split(";");
    const type = rawType.trim().toLowerCase();
    if (!type) return;
    let quality = 1;
    for (const parameter of parameters) {
      const [name, value] = parameter.split("=");
      if (name && name.trim().toLowerCase() === "q") {
        const parsed = Number.parseFloat(value);
        quality = Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0;
      }
    }
    ranges.push({ type, quality, index });
  });
  return ranges;
}

/** How specifically a range matches a produced type: 2 exact, 1 subtype, 0 any. */
function specificity(range, type) {
  if (range === type) return 2;
  const family = range.split("/")[0];
  if (range === family + "/*" && type.startsWith(family + "/")) return 1;
  if (range === "*/*") return 0;
  return -1;
}

/**
 * The quality a produced type gets from the header: the most specific matching
 * range decides it (RFC 9110 §12.5.1), so a targeted `q=0` is not overridden by
 * a wildcard.
 */
function qualityFor(ranges, type) {
  let best = null;
  for (const range of ranges) {
    const level = specificity(range.type, type);
    if (level < 0) continue;
    if (!best || level > best.level || (level === best.level && range.quality > best.quality)) {
      best = { level, quality: range.quality, index: range.index };
    }
  }
  return best || { level: -1, quality: 0, index: Number.POSITIVE_INFINITY };
}

/**
 * Which representation to serve.
 *
 * Returns "markdown", "html" or "none" (the client excluded every type the site
 * can produce, which the router answers with 406). Test vectors from the
 * acceptmarkdown guide:
 *
 *   text/markdown                     → markdown
 *   text/markdown, text/html;q=0.8    → markdown
 *   text/html                         → html
 *   text/markdown;q=0, text/html      → html
 *   text/markdown;q=0                 → none
 *   (no Accept)                       → html
 *   wildcard Accept                    → html
 */
export function negotiateRepresentation(acceptHeader) {
  const ranges = parseAccept(acceptHeader);
  if (ranges === null) return "html";
  if (!ranges.length) return "html";

  // HTML is listed (and seeded) first so a genuine tie keeps the site's
  // default - both types matching the same `*/*` entry is the common case, and
  // a browser that sends `*/*` must get HTML, not Markdown.
  const candidates = [
    { representation: "html", type: "text/html" },
    { representation: "markdown", type: "text/markdown" },
  ].map(candidate => ({ ...candidate, match: qualityFor(ranges, candidate.type) }));

  let best = candidates[0];
  for (const candidate of candidates.slice(1)) {
    if (candidate.match.quality > best.match.quality) best = candidate;
    else if (candidate.match.quality === best.match.quality && candidate.match.index < best.match.index) {
      // Equal quality: the earlier position in the header wins. A tie in both
      // quality and position leaves the default alone.
      best = candidate;
    }
  }

  return best.match.quality > 0 ? best.representation : "none";
}

// ── ERROR BODIES ──────────────────────────────────────────────────────────

/** The path as it is safe to put in a Markdown body: no control characters. */
function printablePath(pathname) {
  const clean = String(pathname || "/").replace(/[\u0000-\u001f\u007f]+/g, "").slice(0, 300);
  return clean.startsWith("/") ? clean : "/" + clean;
}

/**
 * The Markdown body of a 404. It explains the error, names the missing path and
 * links the places an agent can recover from: the pages themselves, the
 * sitemap and llms.txt. Kept well over the 20-character floor a checker looks
 * for, and it is the body of a real 404 rather than a soft 200.
 */
export function notFoundMarkdown(pathname) {
  const path = printablePath(pathname);
  return `# Page not found

Nothing on Content Tracker is served at \`${path}\`. The address may be mistyped, or the page may have moved when the site was reorganised.

The pages that do exist are:

- [Homepage](${SITE_URL}/): what Content Tracker is, and what it tracks.
- [About](${SITE_URL}/about): who runs the site, why it exists and how it is built.
- [Contact](${SITE_URL}/contact): how to report a correction or a problem.
- [Privacy](${SITE_URL}/privacy): what the site stores and what it does not.
- [Help & FAQ](${SITE_URL}/help): how the figures are calculated and why a title can be missing.
- [Press & citation](${SITE_URL}/press): key figures, a reusable chart and the reuse terms.

A machine index of the same pages is in the [sitemap](${SITE_URL}/sitemap.xml), and [llms.txt](${SITE_URL}/llms.txt) explains when this site is worth using and how to read the watchlist. This response carries HTTP 404, so it is an error rather than a page that happened to be empty.
`;
}

/** The body of a 406, when the client excluded both HTML and Markdown. */
export function notAcceptableBody(pathname) {
  return `Not acceptable: ${printablePath(pathname)} is served as text/html or text/markdown.

Send an Accept header that includes one of those types, or omit Accept to receive the HTML default.
See ${SITE_URL}/llms.txt for the machine-readable index.
`;
}

/**
 * The Link header for an HTML document: its Markdown alternate and the llms.txt
 * that describes it, in the two relations the llms.txt proposal names.
 */
export function documentLinkHeader(canonical) {
  const markdown = canonical === "/" ? "/index.md" : canonical + ".md";
  return `<${markdown}>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"`;
}
