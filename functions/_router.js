/**
 * Content Tracker - the routing half of this site's Pages Function.
 *
 * This file only adapts how the functions under netlify/functions/ are hosted.
 * Pages compiles this directory (see `functions/[[path]].js`, the catch-all
 * route) and it imports those files, so the data layer, the admin session, the
 * throttles, the TMDB/OMDb lookups and the release calendar all keep exactly
 * one implementation - the one the site ran on. The `_` prefix keeps this file
 * out of the routing table: the only route is the catch-all beside it.
 *
 * What the Netlify runtime used to provide, and what replaces it here:
 *
 *   storage     Netlify Database injected a Postgres connection string
 *               (NETLIFY_DB_URL, via @netlify/database) and lib/db.js ran `pg`.
 *               Here the Worker hands lib/db.js the D1 binding through
 *               setDatabase(), and that file - the only one that has ever known
 *               the schema - is written against D1 instead.
 *
 *   config      Netlify put the project's environment variables and secrets in
 *               process.env; Workers hand them over as bindings. They are copied
 *               onto process.env before any handler runs (nodejs_compat supplies
 *               the object), so the functions still read process.env.TMDB_API_KEY
 *               and the rest exactly as they always did.
 *
 *   routing     The paths the frontend already calls, /.netlify/functions/*, are
 *               served from here; anything else goes through serveDocument()
 *               below, which negotiates HTML/Markdown and otherwise hands the
 *               request to the assets layer. On Pages every request arrives at
 *               this code - the catch-all function hands it on - which is why
 *               that fallback is the whole routing contract rather than a
 *               run_worker_first pattern.
 *
 *   client IP   The throttle damper keys its buckets on the caller's address. It
 *               looks for Netlify's header first and x-forwarded-for second, so
 *               Cloudflare's own CF-Connecting-IP is copied onto Netlify's name
 *               below. Without that every visitor would land in one bucket and
 *               the suggestion limiter would throttle the whole site at once.
 *
 * The handlers are called with the same event shape the Netlify functions
 * declare ({ httpMethod, headers, queryStringParameters, body }), and their
 * { statusCode, headers, body } result is turned straight back into a Response.
 */

import watchlistModule from "../netlify/functions/watchlist.js";
import goalModule from "../netlify/functions/goal.js";
import suggestionsModule from "../netlify/functions/suggestions.js";
import adminLoginModule from "../netlify/functions/admin-login.js";
import adminEntryModule from "../netlify/functions/admin-entry.js";
import adminImportModule from "../netlify/functions/admin-import.js";
import tmdbSearchModule from "../netlify/functions/tmdb-search.js";
import imdbIdModule from "../netlify/functions/imdb-id.js";
import calendarModule from "../netlify/functions/calendar.js";
import db from "../netlify/functions/lib/db.js";
import {
  canonicalPath,
  documentLinkHeader,
  htmlAssetFor,
  isMarkdownPath,
  markdownFor,
  negotiateRepresentation,
  notAcceptableBody,
  notFoundMarkdown,
  viewMetaFor,
} from "./_documents.js";
import { BUILD } from "./_build-meta.js";
import { PLATFORM_SLUGS } from "./_feeds.js";
import { snapshotFor } from "./_snapshot.js";
import {
  archiveDate,
  archiveMonthRemoved,
  isSubstantive,
  loadArchive,
  parseArchivePath,
  renderArchiveBody,
} from "./_calendar-archive.js";
import { sitemapResponse } from "./_sitemap.js";
import ViewRoutes from "../view-routes.js";
import {
  STATUS_JSON_PATH,
  STATUS_MARKDOWN_PATH,
  STATUS_PATH,
  loadStatus,
  renderStatusMarkdown,
  renderStatusSections,
  statusJson,
} from "./_status.js";

const ROUTES = {
  "/.netlify/functions/watchlist": watchlistModule,
  "/.netlify/functions/goal": goalModule,
  "/.netlify/functions/suggestions": suggestionsModule,
  "/.netlify/functions/admin-login": adminLoginModule,
  "/.netlify/functions/admin-entry": adminEntryModule,
  "/.netlify/functions/admin-import": adminImportModule,
  "/.netlify/functions/tmdb-search": tmdbSearchModule,
  "/.netlify/functions/imdb-id": imdbIdModule,
  "/.netlify/functions/calendar": calendarModule,
};

// Release feeds: one representation each, all fed by the calendar handler.
const FEED_PATHS = new Set(["/feed.xml", "/calendar-feed.json"]);
const CALENDAR_PATH = "/calendar.ics";
const PLATFORM_CALENDAR_PATH = /^\/calendar\/([a-z0-9-]+)\.ics$/;

// Stable, human-readable data addresses. A citation, a script or a monitor can
// name one URL; the handler behind it is the same one /.netlify/functions/*
// calls, so the two shapes cannot drift. No redirect: the body is the data.
const DATA_ALIASES = new Map([
  ["/data/watchlist.json", watchlistModule],
  ["/data/calendar.json", calendarModule],
]);

// The trailing-slash form of each view address redirects to the view itself.
const VIEW_REDIRECTS = ViewRoutes.VIEWS
  .filter(view => view.path !== "/")
  .map(view => [`${view.path}/`, view.path]);

// Legacy addresses the page or an old link may still use. A fragment is part of
// a URL, never a request, so these point at the real path the router serves.
const LEGACY_REDIRECTS = new Map([
  ["/index.html", "/"],
  ["/index/", "/"],
  ["/readme", "/"],
  ["/readme/", "/"],
  ["/current-year", "/current"],
  ["/all-time", "/alltime"],
  ["/all-time/", "/alltime"],
  ["/watchlist", "/data"],
  ["/perhour", "/data"],
  ["/perhour/", "/data"],
  ...VIEW_REDIRECTS,
  ["/status/", "/status"],
  ["/status.html", "/status"],
  ["/terms/", "/terms"],
  ["/terms.html", "/terms"],
  ["/about/", "/about"],
  ["/about.html", "/about"],
  ["/contact/", "/contact"],
  ["/contact.html", "/contact"],
  ["/privacy/", "/privacy"],
  ["/privacy.html", "/privacy"],
  ["/help/", "/help"],
  ["/help.html", "/help"],
  ["/press/", "/press"],
  ["/press.html", "/press"],
  ["/faq", "/help"],
  ["/faq/", "/help"],
  ["/media-kit", "/press"],
  ["/calendar/offices.ics", "/calendar.ics"],
  ["/media-kit/", "/press"],
]);

// A month archive with a trailing slash: `/calendar/2026-12/` is the same page
// as `/calendar/2026-12`, so it redirects rather than 404s. It is a pattern
// rather than a list because the months are generated.
const ARCHIVE_SLASH = /^\/calendar\/(\d{4}-\d{2})(\/daily)?\/$/;

/** Hand this request's bindings to the code that expects Netlify's shape. */
function wireBindings(env) {
  if (typeof process !== "undefined" && process.env) {
    for (const [key, value] of Object.entries(env)) {
      // Bindings that are not plain strings (D1, assets) have no environment
      // variable equivalent and are wired deliberately below.
      if (typeof value === "string") process.env[key] = value;
    }
  }
  if (env.DB) db.setDatabase(env.DB);
}

/** Build the event the functions are written against out of this request. */
async function toEvent(request, url) {
  const headers = {};
  for (const [name, value] of request.headers) headers[name.toLowerCase()] = value;
  // Cloudflare owns CF-Connecting-IP. Copy it over Netlify's header even when
  // the caller supplied one: otherwise a request can choose its own throttle
  // bucket by sending X-Nf-Client-Connection-Ip.
  if (headers["cf-connecting-ip"]) {
    headers["x-nf-client-connection-ip"] = headers["cf-connecting-ip"];
  } else {
    delete headers["x-nf-client-connection-ip"];
  }
  const method = request.method;
  const event = {
    httpMethod: method,
    headers,
    queryStringParameters: Object.fromEntries(url.searchParams),
  };
  if (method !== "GET" && method !== "HEAD") event.body = await request.text();
  return event;
}

const jsonError = (status, message) =>
  new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

/** The paths that are data for a script, not a page for an index. */
function isMachinePath(pathname) {
  return pathname.startsWith("/.netlify/functions/") ||
    /^\/data\/.+\.json$/.test(pathname) ||
    pathname === "/status.json" ||
    pathname === "/calendar-feed.json" ||
    pathname === "/feed.xml" ||
    pathname === "/calendar.ics" ||
    /^\/calendar\/[a-z0-9-]+\.ics$/.test(pathname);
}

/** Add `X-Robots-Tag: noindex` without disturbing the body or the other headers. */
function noindex(response) {
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/* ── DOCUMENT NEGOTIATION ────────────────────────────────────────────────────
 * The pages of this site are HTML files painted by app.js, and the text an
 * agent wants is in `_documents.js`. Every request that is not a function
 * route passes through serveDocument(), which chooses between the two
 * representations from the request's Accept header and always says so with
 * Vary: Accept - without that header a shared cache is free to hand a browser
 * the Markdown blob, or an agent the HTML, because it keyed the entry on the
 * URL alone.
 *
 * The `.md` addresses (/index.md, /about.md, …) are Markdown by definition and
 * need no negotiation; the llms.txt proposal asks for them so a linker has a
 * stable Markdown URL to point at.
 *
 * A 404 is negotiated too. The status is still 404 - an agent must be able to
 * tell a missing page from an empty one - and the body explains the miss and
 * links the sitemap and llms.txt for recovery.
 */
const MARKDOWN_TYPE = "text/markdown; charset=utf-8";
const HTML_TYPE = "text/html; charset=utf-8";
const SITE_ORIGIN = "https://contenttrackerdashboard.pages.dev";

/** Append Accept to a response's Vary, without dropping what is already there. */
function addVary(headers) {
  const current = headers.get("Vary");
  if (!current) headers.set("Vary", "Accept");
  else if (!/(^|,)\s*accept\s*(,|$)/i.test(current)) headers.set("Vary", current + ", Accept");
}

/** An ISO timestamp as an HTTP date, or "" when it cannot be one. */
function httpDate(stamp) {
  const date = new Date(stamp);
  return Number.isNaN(date.getTime()) ? "" : date.toUTCString();
}

/**
 * The date this page's *source* last changed, as an HTTP date.
 *
 * A data view does not use this: its content is the data, so its modification
 * time is the data's own (see `stampFor` in `_snapshot.js`), and where that is
 * unknown the header is omitted rather than filled with a commit date that
 * would let a false 304 hide a changed page.
 */
function lastModifiedFor(canonical) {
  return httpDate((canonical && BUILD.pages[canonical]) || BUILD.builtAt);
}

/**
 * A strong ETag for the exact bytes being served.
 *
 * The hash is taken over the body this function is about to send, not over the
 * asset on disk, because negotiation and the Link header make two different
 * responses for the same URL. A client that sends the tag back gets 304 from
 * the same bytes it already has - which is also why a data view needs no
 * Last-Modified to be revalidated safely: its body, and therefore its tag,
 * moves when the data does.
 */
async function etagFor(body) {
  const bytes = new TextEncoder().encode(body);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  return `"${hex.slice(0, 32)}"`;
}

/** Whether this request already has the representation described by the headers. */
function isNotModified(request, headers) {
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch) {
    const current = headers.get("ETag");
    return ifNoneMatch.split(",").some(tag => {
      const value = tag.trim();
      return value === "*" || value === current || value === `W/${current}`;
    });
  }
  // If-Modified-Since is only consulted when If-None-Match is absent (RFC 9110
  // §13.1.3). HTTP dates have second resolution, so compare at that resolution.
  const ifModifiedSince = request.headers.get("if-modified-since");
  const lastModified = headers.get("Last-Modified");
  if (!ifModifiedSince || !lastModified) return false;
  const since = Date.parse(ifModifiedSince);
  const modified = Date.parse(lastModified);
  return (
    Number.isFinite(since) &&
    Number.isFinite(modified) &&
    Math.floor(modified / 1000) <= Math.floor(since / 1000)
  );
}

function notModifiedResponse(headers) {
  const next = new Headers(headers);
  // A 304 carries no body; these describe the representation that was matched.
  next.delete("Content-Length");
  return new Response(null, { status: 304, headers: next });
}

/**
 * The Link header for an HTML document: its Markdown alternate, the llms.txt
 * that describes it, and the two image hosts the app paints posters from.
 * Preconnect as a header reaches the browser before it parses `<link>` tags, and
 * the in-document tags in index.html cover the case where this function is not
 * in front of a cached copy.
 */
function documentLinks(canonical) {
  return [
    documentLinkHeader(canonical),
    `<https://image.tmdb.org>; rel=preconnect`,
    `<https://static.tvmaze.com>; rel=preconnect`,
  ].join(", ");
}

/** The hints a generated page (an archive) sends, which has no Markdown twin. */
const GENERATED_LINKS = [
  `</llms.txt>; rel="describedby"`,
  `<https://image.tmdb.org>; rel=preconnect`,
  `<https://static.tvmaze.com>; rel=preconnect`,
].join(", ");

/** A body this function produced, with the cache validators every page needs. */
async function documentResponse(request, body, {
  status = 200,
  type = HTML_TYPE,
  canonical = null,
  seed = {},
  extra = {},
  // undefined: the page's source stamp. null: knowingly unknown, so no header.
  lastModified,
} = {}) {
  const headers = new Headers(seed);
  headers.set("Content-Type", type);
  const stamp = lastModified === undefined ? lastModifiedFor(canonical) : lastModified;
  if (stamp) headers.set("Last-Modified", stamp);
  else headers.delete("Last-Modified");
  headers.set("ETag", await etagFor(body));
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  addVary(headers);
  if (isNotModified(request, headers)) return notModifiedResponse(headers);
  return new Response(request.method === "HEAD" ? null : body, { status, headers });
}

/** Fetch one asset as a GET, keeping this request's headers for the lookup. */
function assetAt(request, env, pathname) {
  // Always GET: a HEAD lookup would give this function an empty body, and then
  // its ETag could not describe the representation a GET returns.
  return env.ASSETS.fetch(
    new Request(new URL(pathname, request.url), {
      method: "GET",
      headers: request.headers,
      // Pages canonicalises /about.html to /about and /index.html to / with a
      // 308. The lookup wants the asset, so it follows that hop internally
      // rather than handing the redirect to the client.
      redirect: "follow",
    })
  );
}

/** Escape a value written into an HTML attribute. */
function escapeHead(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * The page-specific graph for a view or an archive.
 *
 * The shell carries the homepage's graph: Organization, Person, WebSite, a
 * Home-only BreadcrumbList and SoftwareApplication. A view
 * that shipped that graph unchanged told a crawler it *was* the homepage, one
 * breadcrumb step deep. So this keeps the site identity nodes (they are true of
 * every page), replaces the breadcrumb with Home > this page, and adds the page
 * node with the canonical URL and - when the data gives one - a real
 * dateModified.
 *
 * Returns null when the shell's JSON-LD cannot be parsed; the caller then
 * leaves the shell's graph alone rather than shipping a broken block.
 */
function pageGraph(shell, { canonical, title, description, breadcrumb, collection = false, stamp = "", extraNodes = [], withIdentity = true }) {
  const block = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(shell);
  if (!block) return null;
  let parsed;
  try {
    parsed = JSON.parse(block[1]);
  } catch {
    return null;
  }
  const nodes = Array.isArray(parsed["@graph"]) ? parsed["@graph"] : [parsed];
  const url = SITE_ORIGIN + canonical;
  const breadcrumbId = `${url}#breadcrumb`;
  const identity = nodes.filter(node =>
    !["BreadcrumbList", "WebPage", "CollectionPage", "ItemList"].includes(node["@type"]));
  // The site identity is true of every page; `withIdentity: false` is for a
  // caller that wants a narrower graph.
  const siteNodes = identity;

  const itemListElement = [{ "@type": "ListItem", position: 1, name: "Home", item: SITE_ORIGIN + "/" }];
  if (canonical !== "/") {
    itemListElement.push({ "@type": "ListItem", position: 2, name: breadcrumb || title, item: url });
  }

  const page = {
    "@type": collection ? "CollectionPage" : "WebPage",
    "@id": `${url}#webpage`,
    url,
    name: title,
    description,
    inLanguage: "en",
    isPartOf: { "@id": `${SITE_ORIGIN}/#website` },
    about: { "@id": `${SITE_ORIGIN}/#application` },
    breadcrumb: { "@id": breadcrumbId },
    publisher: { "@id": `${SITE_ORIGIN}/#organization` },
  };
  const day = stamp ? String(stamp).slice(0, 10) : "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) page.dateModified = day;

  return {
    "@context": "https://schema.org",
    "@graph": [
      ...(withIdentity ? siteNodes : []),
      page,
      { "@type": "BreadcrumbList", "@id": breadcrumbId, itemListElement },
      ...extraNodes,
    ],
  };
}

/** An ItemList of the releases an archive page shows. */
// A sample, not a second copy of the list: 20 entries say what the page is
// about and keep the structured data from doubling a month's weight.
const ITEM_LIST_CAP = 20;
function releasesNode(items, canonical) {
  const shown = items.slice(0, ITEM_LIST_CAP);
  return {
    "@type": "ItemList",
    "@id": `${SITE_ORIGIN}${canonical}#releases`,
    name: "Releases this month",
    numberOfItems: shown.length,
    itemListOrder: "https://schema.org/ItemListOrderAscending",
    itemListElement: shown.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.title,
      url: item.url,
    })),
  };
}

/**
 * Rewrite a page's head and main element for one address.
 *
 * The SPA views share one HTML shell, and an archive borrows it too -
 * after archiveShell() has turned it into a document. A direct request must not
 * keep the home page's title, description or canonical URL: that is what makes
 * /current and /data index as the same page. Only the head tags, the static
 * main element and the structured data change here; the caller decides whether
 * the application's scripts belong.
 */
function renderPage(body, {
  canonical,
  title,
  description,
  mainHtml,
  markdown,
  nav,
  noindex = false,
  structured = null,
  modulePreload = "",
}) {
  const url = SITE_ORIGIN + canonical;
  // `markdown: false` means the page has no Markdown twin (a month archive):
  // advertising one that 404s would be worse than advertising none.
  const md = markdown === false ? "" : (markdown || canonical + ".md");
  const replacements = [
    [/<title>[\s\S]*?<\/title>/, `<title>${escapeHead(title)}</title>`],
    [/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escapeHead(description)}">`],
    [/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url}">`],
    [/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${escapeHead(title)}">`],
    [/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${escapeHead(description)}">`],
    [/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${url}">`],
    [/<meta name="twitter:title" content="[^"]*">/, `<meta name="twitter:title" content="${escapeHead(title)}">`],
    [/<meta name="twitter:description" content="[^"]*">/, `<meta name="twitter:description" content="${escapeHead(description)}">`],
  ];
  let rendered = body.replace(/<main id="app"[^>]*>[\s\S]*?<\/main>/, `<main id="app" tabindex="-1">${mainHtml}</main>`);
  for (const [pattern, replacement] of replacements) rendered = rendered.replace(pattern, replacement);

  if (md) {
    rendered = rendered.replace(
      /<link rel="alternate" type="text\/markdown" href="[^"]*"[^>]*>/,
      `<link rel="alternate" type="text/markdown" href="${md}" title="${escapeHead(title)} as Markdown">`,
    );
  } else {
    rendered = rendered.replace(/<link rel="alternate" type="text\/markdown" href="[^"]*"[^>]*>\s*/, "");
  }

  if (nav) {
    // The static nav is part of the shell. Point its active tab at this page so
    // a no-JS reader does not see the Readme tab active on another view.
    rendered = rendered.replace(
      '<a class="nav-tab active" href="/" data-page="readme">',
      '<a class="nav-tab" href="/" data-page="readme">',
    );
    rendered = rendered.replace(
      `<a class="nav-tab" href="${nav.href}" data-page="${nav.page}">`,
      `<a class="nav-tab active" href="${nav.href}" data-page="${nav.page}" aria-current="page">`,
    );
  }

  if (modulePreload) {
    // Start the route's module at parse time with the shell's other preloads,
    // not after app.js has downloaded and executed: on a 4G phone the dynamic
    // import used to start ~1.6 s in and delayed the calendar's first fetch.
    if (!rendered.includes(`rel="modulepreload" href="${modulePreload}"`)) {
      rendered = rendered.replace("</head>", `  <link rel="modulepreload" href="${modulePreload}">\n</head>`);
    }
  }
  if (noindex) rendered = rendered.replace(/<\/title>/, '</title>\n<meta name="robots" content="noindex">');
  if (structured) {
    rendered = rendered.replace(
      /<script type="application\/ld\+json">[\s\S]*?<\/script>/,
      // Minified: the graph is machine data, and an indented block on every
      // archive was a measurable share of the page (the month's list is the
      // content). A parser does not need the pretty print.
      `<script type="application/ld+json">\n${JSON.stringify(structured)}\n  </script>`,
    );
  }
  return rendered;
}

/**
 * The static main element for a view: the snapshot the data supports, or - when
 * the read failed or the view has none - the honest paragraph that says so.
 */
function viewMain(meta, markdown, snapshotHtml) {
  const hero =
    `<div class="readme-hero"><div class="readme-top"><div>` +
    `<h1>${escapeHead(meta.heading)}</h1>` +
    `<p class="readme-desc">${escapeHead(meta.description)}</p>` +
    `</div></div></div>`;
  if (snapshotHtml) {
    return hero +
      `<div class="readme-main static-doc"><div>${snapshotHtml}` +
      `<p class="static-note"><a href="${markdown}">Read this view as Markdown</a>` +
      ` · <a href="/">Every view on one page</a> · <a href="/llms.txt">llms.txt</a></p>` +
      `</div></div>`;
  }
  return hero +
    `<div class="readme-main static-doc"><div>` +
    `<h2>About this view</h2>` +
    `<p>${escapeHead(meta.detail || meta.description)}</p>` +
    `<p>The live dashboard fills in the figures in your browser, and a summary of them is ` +
    `published here too. <a href="${markdown}">Read this view as Markdown</a>.</p>` +
    `</div></div>`;
}

/** The built shell's per-view kit CSS file, or "" when the source page is unbundled. */
function pageKitCss(body, page) {
  const match = body.match(/<script type="application\/json" id="route-css-map">([\s\S]*?)<\/script>/);
  if (!match) return "";
  try {
    const map = JSON.parse(match[1]);
    return map[page] || map.all || "";
  } catch {
    return "";
  }
}

/** Each view: its head, its static body and its place in the graph. */
function applyViewHead(body, canonical, snapshot) {
  const meta = viewMetaFor(canonical);
  if (!meta) return body;
  const markdown = meta.markdown || canonical + ".md";
  const structured = pageGraph(body, {
    canonical,
    title: meta.title,
    description: meta.description,
    breadcrumb: meta.heading,
    collection: canonical !== "/submit",
    stamp: snapshot ? snapshot.stamp : "",
  });
  const page = ViewRoutes.pageFromPath(canonical);
  const rendered = renderPage(body, {
    canonical,
    title: meta.title,
    description: meta.description,
    mainHtml: viewMain(meta, markdown, snapshot ? snapshot.html : ""),
    markdown,
    nav: { href: canonical, page: canonical.replace(/^\//, "") },
    noindex: Boolean(meta.noindex),
    structured,
    modulePreload: page ? "/" + ViewRoutes.viewModule(page) : "",
  });
  // The staged page links the readme kit bundle by default; point it at this
  // view's kit bundle so a direct load downloads only this view's component CSS.
  // The source tree has no route-css link or map, so this is a no-op there.
  const kit = pageKitCss(body, page);
  if (!kit) return rendered.replace(/<link rel="stylesheet" id="route-css"[^>]*>\s*/, "");
  return rendered.replace(
    /<link rel="stylesheet" id="route-css"[^>]*>/,
    `<link rel="stylesheet" id="route-css" data-route-css="${page}" href="${kit}">`,
  );
}

/**
 * Turn the app shell into a document shell for a month archive.
 *
 * `/calendar/YYYY-MM` borrows index.html's head, nav and footer, but it is not
 * a view: app.js would boot, fail to match the path and repaint the homepage
 * over the archive. The shell's asset URLs are also relative, and this page is
 * one directory deep, so every one of them would 404 under `/calendar/`. Keep
 * the theme init - the one script a document needs - make the rest absolute,
 * and let doc-page.css hide the loader and the theme toggle, which has no
 * script left to drive it.
 */
function archiveShell(shell) {
  let html = shell
    .replace('<html lang="en" class="no-js">', '<html lang="en" class="no-js archive">')
    // Inter-tag whitespace only: the month list is the page's weight, and the
    // shell's indentation (head, nav, footer) was another 2 KB of the same
    // archive on every request. Text nodes are untouched.
    .replace(/>\s+</g, '><')
    // An archive does not boot the app and has none of the app's widget kits,
    // so it drops the per-view kit CSS and its filename map. The shared core
    // bundle (styles.css, gooey-nav, date-picker, doc-page) stays.
    .replace(/<link rel="stylesheet" id="route-css"[^>]*>/g, '')
    .replace(/<script type="application\/json" id="route-css-map">[\s\S]*?<\/script>/g, '')
    // An archive does not boot the app: no <use> references the icon sprite,
    // and doc-page.css already hides the theme toggle. Dropping the unused
    // blocks keeps the busiest month under the weight target without changing
    // anything a reader sees.
    .replace(/<svg class="icon-sprite"[\s\S]*?<\/svg>/, '')
    .replace(/<button class="theme-toggle"[\s\S]*?<\/button>/, '')
    // A static month has no posters and no custom select/radio components, so
    // the image preconnects, their two app stylesheets and the homepage's
    // verification tag are dead requests and dead bytes here. The stylesheet
    // bundle stays: linking its two source files instead measured 12.7 KB
    // heavier, because the bundle strips their comments and one compressed
    // response beats two (see the item 58 measurement).
    .replace(/<link rel="preconnect"[^>]*>/g, '')
    .replace(/<link rel="stylesheet" href="(?:glide-select|jelly-radio)\.css"[^>]*>/g, '')
    .replace(/<meta name="google-site-verification"[^>]*>\s*/g, '')
    .replace(/<script src="([^"]*)"[^>]*><\/script>\s*/g, (tag, src) =>
      /(?:^|\/)theme-init(?:\.[^/"]*)?\.js(?:\?[^"]*)?$/.test(src) ? tag : "")
    .replace(/(src|href)="(?![/#]|[a-z][a-z0-9+.-]*:)([^"]+)"/gi, '$1="/$2"');
  // The tab strip's icons are hidden at every width on an archive; keep the
  // labels and drop the SVGs so the shell is valid and lighter.
  html = html.replace(
    /(<a class="nav-tab[^"]*"[^>]*>)([\s\S]*?)(<\/a>)/g,
    (match, open, inner, close) => open + inner.replace(/<svg[\s\S]*?<\/svg>/g, '') + close,
  );
  // A document still gets the app's tab strip, so it needs the one function
  // app.js would otherwise provide: bringing the active tab into view.
  return html.replace('</body>', '<script src="/archive-nav.js" defer></script>\n</body>');
}

/** A month archive: its own head, its own body, no Markdown twin. */
function applyArchiveHead(shell, month, html, items, canonical, { daily = false, dailyEpisodes = 0, dailyShows = 0 } = {}) {
  const title = daily
    ? `Daily strips in ${month.label} - Content Tracker`
    : `${month.label} releases - Content Tracker`;
  const description = daily
    ? `Every episode of the daily shows in ${month.label}: ${dailyEpisodes} episodes of ${dailyShows} shows, day by day. They are kept out of the main archive's list so it stays readable.`
    : `Films and TV episodes releasing in ${month.label} on the streaming services this watchlist follows, day by day.`;
  // The page's one date is the month it covers, shown to the reader and readable
  // by a machine. `archiveDate()` is the same value the graph and the sitemap
  // carry, so the three cannot drift, and no rebuild can move it. The wording is
  // unchanged: only the month itself is wrapped in `<time>`.
  const day = archiveDate(month.key);
  const heading = daily
    ? `Daily strips in <time datetime="${day}">${escapeHead(month.label)}</time>`
    : `<time datetime="${day}">${escapeHead(month.label)}</time> releases`;
  return renderPage(shell, {
    canonical,
    title,
    description,
    mainHtml:
      `<div class="readme-hero"><div class="readme-top"><div>` +
      `<h1>${heading}</h1>` +
      `<p class="readme-desc">${escapeHead(description)}</p>` +
      `</div></div></div>` +
      `<div class="readme-main static-doc"><div class="archive-list">${html}</div></div>`,
    markdown: false,
    nav: { href: "/calendar", page: "calendar" },
    // A month with too few releases is a thin page: it stays reachable and
    // useful, but it must not enter an index as content.
    noindex: !isSubstantive(items),
    structured: pageGraph(shell, {
      canonical,
      title,
      description,
      breadcrumb: daily ? `Daily strips in ${month.label}` : month.label,
      collection: true,
      // `dateModified` is the month's own date, not the day this page was built.
      stamp: day,
      // The identity nodes are true of this page too; the ItemList is a
      // 20-item sample, not a second copy of the month.
      withIdentity: true,
      extraNodes: [releasesNode(items, canonical)],
    }),
  });
}

/** `/calendar/YYYY-MM` - one month of releases, from the calendar handler. */
async function serveArchive(request, env, month) {
  const shellResponse = await assetAt(request, env, "/index.html");
  const shell = archiveShell(await shellResponse.text());
  const canonical = month.daily ? `/calendar/${month.key}/daily` : `/calendar/${month.key}`;
  const now = new Date();
  // The shell is an asset, so it carries the site's CSP and the other `_headers`
  // values. A response rebuilt here is not an asset and would otherwise be sent
  // without them; seed every branch from the shell's own headers.
  const shellHeaders = new Headers(shellResponse.headers);
  shellHeaders.delete("Content-Length");
  shellHeaders.delete("Content-Encoding");

  try {
    const { items, dailyItems, dailyShows, dailyEpisodes } = await loadArchive(month, env);
    const shown = month.daily ? dailyItems : items;
    const html = applyArchiveHead(
      shell,
      month,
      renderArchiveBody(month, shown, now, { dailyShows, dailyEpisodes }, { dailyPage: month.daily }),
      shown,
      canonical,
      { daily: month.daily, dailyEpisodes, dailyShows },
    );
    const seed = new Headers(shellHeaders);
    // A fixed month does not change, but a source that failed earlier may
    // fill it in later, so an hour rather than immutable.
    seed.set("Cache-Control", "public, max-age=0, must-revalidate");
    seed.set("CDN-Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
    return documentResponse(request, html, {
      canonical,
      seed,
      extra: { Link: GENERATED_LINKS },
      // The site does not record when the sources last answered for this month,
      // so there is no honest date to send. The strong ETag does the revalidating.
      lastModified: null,
    });
  } catch (error) {
    console.error(`Calendar archive ${month.key} failed:`, (error && error.stack) || error);
    const html = renderPage(shell, {
      canonical,
      title: month.daily ? `Daily strips temporarily unavailable - Content Tracker` : `Releases temporarily unavailable - Content Tracker`,
      description: `The release sources for ${month.label} could not be read just now.`,
      mainHtml:
        `<div class="readme-main static-doc"><div><h1>${escapeHead(month.daily ? `Daily strips in ${month.label}` : `${month.label} releases`)}</h1>` +
        `<p>The release sources could not be read when this page was requested. This is a ` +
        `failure at the source, not an empty month: the page will be rebuilt on the next request.</p>` +
        `<p><a href="/calendar">Release Calendar</a> · <a href="/feed.xml">RSS</a> · ` +
        `<a href="/llms.txt">llms.txt</a></p></div></div>`,
      markdown: false,
      nav: { href: "/calendar", page: "calendar" },
      noindex: true,
    });
    const seed = new Headers(shellHeaders);
    seed.set("Cache-Control", "no-store");
    seed.delete("CDN-Cache-Control");
    return documentResponse(request, html, {
      status: 503,
      canonical: null,
      seed,
      extra: { Link: GENERATED_LINKS, "Retry-After": "900" },
      lastModified: null,
    });
  }
}

/**
 * `/status`, `/status.md` and `/status.json` - one read of the store, three
 * representations. HTML is the written shell with a live block injected;
 * Markdown and JSON are built from the same facts, so a count cannot differ
 * between the page a reader sees and the file a monitor reads.
 */
async function serveStatus(request, env, pathname) {
  const now = new Date();
  let facts = null;
  try {
    facts = await loadStatus(now);
  } catch (error) {
    console.error("Status read failed:", (error && error.stack) || error);
    facts = null;
  }
  const stamp = facts && facts.watchlistUpdated ? httpDate(facts.watchlistUpdated) : null;

  if (pathname === STATUS_JSON_PATH) {
    return documentResponse(request, JSON.stringify(statusJson(facts)), {
      status: facts ? 200 : 503,
      type: "application/json; charset=utf-8",
      canonical: null,
      seed: { "Cache-Control": facts ? "public, max-age=60, must-revalidate" : "no-store" },
      lastModified: stamp,
    });
  }

  const mdAddress = pathname === STATUS_MARKDOWN_PATH;
  const choice = mdAddress ? "markdown" : negotiateRepresentation(request.headers.get("accept"));
  if (mdAddress || choice === "markdown") {
    return documentResponse(request, renderStatusMarkdown(facts), {
      type: MARKDOWN_TYPE,
      canonical: STATUS_PATH,
      seed: {
        "Cache-Control": "public, max-age=0, must-revalidate",
        "X-Content-Type-Options": "nosniff",
      },
      extra: { Link: `</llms.txt>; rel="describedby"`, "X-Robots-Tag": "noindex" },
      lastModified: stamp,
    });
  }
  if (choice === "none") {
    const headers = new Headers({
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    addVary(headers);
    return new Response(request.method === "HEAD" ? null : notAcceptableBody(pathname), {
      status: 406,
      headers,
    });
  }

  const asset = await assetAt(request, env, "/status.html");
  if (asset.status !== 200) {
    return documentResponse(request, "The status page is unavailable right now.", {
      status: 503,
      type: "text/plain; charset=utf-8",
      canonical: null,
      seed: { "Cache-Control": "no-store" },
      lastModified: null,
    });
  }
  const shell = await asset.text();
  const body = shell.replace(
    /<!--status-live:start-->[\s\S]*?<!--status-live:end-->/,
    `<!--status-live:start-->${renderStatusSections(facts)}<!--status-live:end-->`,
  );
  // The shell is an asset and carries the site's CSP and the other `_headers`;
  // this response is rebuilt, so those headers have to travel with the seed.
  const seed = new Headers(asset.headers);
  seed.set("Cache-Control", "public, max-age=0, must-revalidate");
  seed.delete("Content-Length");
  seed.delete("Content-Encoding");
  return documentResponse(request, body, {
    canonical: STATUS_PATH,
    seed,
    extra: { Link: documentLinks(STATUS_PATH) },
    lastModified: stamp,
  });
}

async function serveDocument(request, env, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return env.ASSETS.fetch(request);

  const pathname = url.pathname;
  const canonical = canonicalPath(pathname);
  const markdown = markdownFor(pathname);
  const htmlAsset = htmlAssetFor(pathname);
  const mdAddress = isMarkdownPath(pathname) || /\.md$/i.test(pathname);
  const choice = mdAddress ? "markdown" : negotiateRepresentation(request.headers.get("accept"));

  // A Markdown address is always Markdown; an unknown one is a 404 in Markdown.
  if (markdown && (mdAddress || choice === "markdown")) {
    return documentResponse(request, markdown, {
      type: MARKDOWN_TYPE,
      canonical,
      seed: {
        "Cache-Control": "public, max-age=0, must-revalidate",
        "X-Content-Type-Options": "nosniff",
      },
      extra: { Link: `</llms.txt>; rel="describedby"`, "X-Robots-Tag": "noindex" },
    });
  }

  if (choice === "none") {
    const headers = new Headers({
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    addVary(headers);
    return new Response(request.method === "HEAD" ? null : notAcceptableBody(pathname), {
      status: 406,
      headers,
    });
  }

  const response = await assetAt(request, env, htmlAsset || pathname);

  // An asset that is not a document is passed through untouched. Reading its
  // body first and returning the same Response would hand back a disturbed
  // stream, which the runtime reports as a 500 - that is how sitemap.xml,
  // llms.txt and the IndexNow key briefly stopped being served.
  if (!htmlAsset && response.status !== 404) return response;

  const body = await response.text();

  if (response.status === 404) {
    if (mdAddress || choice === "markdown") {
      return documentResponse(request, notFoundMarkdown(pathname), {
        status: 404,
        type: MARKDOWN_TYPE,
        canonical,
        seed: {
          "Cache-Control": "public, max-age=0, must-revalidate",
          "X-Content-Type-Options": "nosniff",
        },
        extra: { Link: `</llms.txt>; rel="describedby"`, "X-Robots-Tag": "noindex" },
      });
    }
    return documentResponse(request, body, {
      status: 404,
      seed: response.headers,
      extra: { "X-Robots-Tag": "noindex" },
    });
  }

  // Only the pages this module knows about get the alternate/describedby links;
  // every other asset (CSS, JS, images, robots.txt) is served untouched.
  if (!htmlAsset) return response;

  // The data a view is about, rendered server-side. A failed read is null and
  // the shell's honest paragraph is served instead of a page of zeroes.
  let snapshot = null;
  if (viewMetaFor(canonical)) {
    // A document request never went through wireBindings(), and the snapshot
    // cannot read anything until the D1 binding is attached.
    if (env.DB) db.setDatabase(env.DB);
    try {
      snapshot = await snapshotFor(canonical, { env });
    } catch (error) {
      console.error(`Snapshot for ${canonical} failed:`, (error && error.stack) || error);
      snapshot = null;
    }
  }

  const rendered = applyViewHead(body, canonical, snapshot);
  const headers = new Headers(response.headers);
  // The rewritten head and body are not the asset the length or encoding
  // described. Drop both rather than sending a Content-Length that truncates
  // the body (or a Content-Encoding the bytes no longer use).
  if (rendered !== body) {
    headers.delete("Content-Length");
    headers.delete("Content-Encoding");
  }
  const pageMeta = viewMetaFor(canonical);
  return documentResponse(request, rendered, {
    canonical,
    seed: headers,
    extra: {
      Link: documentLinks(canonical),
      ...(pageMeta && pageMeta.noindex ? { "X-Robots-Tag": "noindex" } : {}),
    },
    // A rendered snapshot dates the page from its data; the shell's own source
    // stamp is the honest date only when there is no snapshot to date.
    lastModified: snapshot ? httpDate(snapshot.stamp) || null : undefined,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // A `www.` host is a second name for the same site, not a second site.
    // This only runs when the hostname is attached to the Pages project; a
    // hostname that is not attached never reaches the Function at all.
    if (url.hostname.startsWith("www.")) {
      return new Response(null, {
        status: 301,
        headers: {
          Location: `https://${url.hostname.slice(4)}${pathname}${url.search}`,
          "Cache-Control": "public, max-age=86400",
        },
      });
    }

    // Legacy redirects (301 permanent)
    if (LEGACY_REDIRECTS.has(pathname)) {
      const target = LEGACY_REDIRECTS.get(pathname);
      return new Response(null, {
        status: 301,
        // A view's query is its filter state; keep it across a trailing-slash
        // or old-address redirect instead of silently resetting the table.
        headers: { Location: target + url.search, "Cache-Control": "public, max-age=86400" },
      });
    }

    // `/calendar/2026-12/` is `/calendar/2026-12`; the months are generated, so
    // this is a pattern rather than an entry in the map above.
    const archiveSlash = ARCHIVE_SLASH.exec(pathname);
    if (archiveSlash) {
      // A month that has aged out goes straight to /calendar, not through a
      // second redirect at `/calendar/YYYY-MM`.
      const target = archiveMonthRemoved(pathname)
        ? "/calendar"
        : `/calendar/${archiveSlash[1]}${archiveSlash[2] || ''}`;
      return new Response(null, {
        status: 301,
        headers: {
          Location: target + url.search,
          "Cache-Control": "public, max-age=86400",
        },
      });
    }

    const head = request.method === "HEAD";
    if (request.method === "GET" || head) {
      // The status page and its two machine twins read the store themselves.
      if (pathname === STATUS_PATH || pathname === STATUS_MARKDOWN_PATH || pathname === STATUS_JSON_PATH) {
        wireBindings(env);
        const response = await serveStatus(request, env, pathname);
        return pathname === STATUS_JSON_PATH ? noindex(response) : response;
      }

      // Stable data addresses: the same handler the /.netlify/functions/* path
      // calls, so a citation can name /data/watchlist.json and get the body.
      const alias = DATA_ALIASES.get(pathname);
      if (alias) {
        wireBindings(env);
        try {
          const result = await alias.handler(await toEvent(request, url));
          return noindex(new Response(request.method === "HEAD" ? null : result.body, {
            status: result.statusCode || 200,
            headers: result.headers || {},
          }));
        } catch (error) {
          console.error(`${pathname} failed:`, (error && error.stack) || error);
          return jsonError(500, "The service is temporarily unavailable.");
        }
      }

      // Feeds and the calendar answer from the same handler the page uses, so
      // their bindings have to be in place before the handler runs.
      if (FEED_PATHS.has(pathname)) {
        wireBindings(env);
        const { calendarFeedResponse } = await import("./calendar-feed.js");
        return noindex(await calendarFeedResponse(env, request, pathname));
      }
      if (pathname === CALENDAR_PATH) {
        wireBindings(env);
        const { calendarResponse } = await import("./calendar-ics.js");
        return noindex(await calendarResponse(env, { head }));
      }
      const platform = PLATFORM_CALENDAR_PATH.exec(pathname);
      if (platform && PLATFORM_SLUGS.includes(platform[1])) {
        wireBindings(env);
        const { calendarResponse } = await import("./calendar-ics.js");
        return noindex(await calendarResponse(env, { platform: platform[1], head }));
      }

      // The sitemap is generated rather than static, because the views stamped
      // at runtime have to carry the date their *data* changed, not the date
      // their source file was committed. It still reads the static file as its base.
      if (pathname === "/sitemap.xml") {
        wireBindings(env);
        return sitemapResponse(env, request);
      }

      // One month of releases as a real page: `/calendar/YYYY-MM`.
      const month = parseArchivePath(pathname);
      if (month) {
        wireBindings(env);
        return serveArchive(request, env, month);
      }

      // A month that has aged out of the published window keeps its old address
      // working: it redirects to the live calendar instead of 404ing.
      if (archiveMonthRemoved(pathname)) {
        return new Response(null, {
          status: 301,
          headers: { Location: "/calendar" + url.search, "Cache-Control": "public, max-age=86400" },
        });
      }
    }

    const mod = ROUTES[pathname];
    if (!mod) return serveDocument(request, env, url);

    wireBindings(env);

    try {
      const result = await mod.handler(await toEvent(request, url));
      const response = new Response(result.body, {
        status: result.statusCode || 200,
        headers: result.headers || {},
      });
      return isMachinePath(pathname) ? noindex(response) : response;
    } catch (error) {
      console.error(`${pathname} failed:`, (error && error.stack) || error);
      return jsonError(500, "The service is temporarily unavailable.");
    }
  },
};
