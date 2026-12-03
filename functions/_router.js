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

// Legacy addresses the page or an old link may still use. A fragment is part of
// a URL, never a request, so these point at the real path the router serves.
const LEGACY_REDIRECTS = new Map([
  ["/readme", "/"],
  ["/readme/", "/"],
  ["/current-year", "/current"],
  ["/all-time", "/alltime"],
  ["/watchlist", "/data"],
  ["/current/", "/current"],
  ["/alltime/", "/alltime"],
  ["/data/", "/data"],
  ["/timeline/", "/timeline"],
  ["/calendar/", "/calendar"],
  ["/suggestions/", "/suggestions"],
  ["/submit/", "/submit"],
  ["/admin/", "/admin"],
  ["/faq", "/help"],
  ["/faq/", "/help"],
  ["/media-kit", "/press"],
  ["/calendar/offices.ics", "/calendar.ics"],
  ["/media-kit/", "/press"],
]);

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

/** The date this page's source last changed, as an HTTP date. */
function lastModifiedFor(canonical) {
  const stamp = (canonical && BUILD.pages[canonical]) || BUILD.builtAt;
  const date = new Date(stamp);
  return Number.isNaN(date.getTime()) ? "" : date.toUTCString();
}

/**
 * A strong ETag for the exact bytes being served.
 *
 * The hash is taken over the body this function is about to send, not over the
 * asset on disk, because negotiation and the Link header make two different
 * responses for the same URL. A client that sends the tag back gets 304 from
 * the same bytes it already has.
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

/** A body this function produced, with the cache validators every page needs. */
async function documentResponse(request, body, {
  status = 200,
  type = HTML_TYPE,
  canonical = null,
  seed = {},
  extra = {},
} = {}) {
  const headers = new Headers(seed);
  headers.set("Content-Type", type);
  headers.set("Last-Modified", lastModifiedFor(canonical));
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
 * The seven SPA views share one HTML shell, but each has its own address. A
 * direct request must not keep the home page's title, description or canonical
 * URL: that is what makes /current and /data index as the same page. Rewrite
 * only the head tags, leaving the app shell and its scripts untouched.
 */
function applyViewHead(body, canonical) {
  const meta = viewMetaFor(canonical);
  if (!meta) return body;
  const url = SITE_ORIGIN + canonical;
  const markdown = meta.markdown || canonical + ".md";
  // The shared shell carries the Readme's static introduction. Replace it for
  // a view so a crawler or a no-JS visitor gets the page the title and
  // canonical URL promise, not a second copy of the homepage. app.js replaces
  // this main element when it paints the live dashboard.
  const staticMain = `<main id="app" tabindex="-1">` +
    `<div class="readme-hero"><div class="readme-top"><div>` +
    `<h1>${escapeHead(meta.heading)}</h1>` +
    `<p class="readme-desc">${escapeHead(meta.description)}</p>` +
    `</div></div></div>` +
    `<div class="readme-main static-doc"><div>` +
    `<h2>About this view</h2>` +
    `<p>${escapeHead(meta.detail || meta.description)}</p>` +
    `<p>The live dashboard fills in the figures in your browser. ` +
    `<a href="${markdown}">Read this view as Markdown</a>.</p>` +
    `</div></div></main>`;
  const replacements = [
    [/<title>[\s\S]*?<\/title>/, `<title>${escapeHead(meta.title)}</title>`],
    [/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escapeHead(meta.description)}">`],
    [/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url}">`],
    [/<link rel="alternate" type="text\/markdown" href="[^"]*"[^>]*>/, `<link rel="alternate" type="text/markdown" href="${markdown}" title="${escapeHead(meta.title)} as Markdown">`],
    [/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${escapeHead(meta.title)}">`],
    [/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${escapeHead(meta.description)}">`],
    [/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${url}">`],
    [/<meta name="twitter:title" content="[^"]*">/, `<meta name="twitter:title" content="${escapeHead(meta.title)}">`],
    [/<meta name="twitter:description" content="[^"]*">/, `<meta name="twitter:description" content="${escapeHead(meta.description)}">`],
  ];
  let rendered = body.replace(/<main id="app"[^>]*>[\s\S]*?<\/main>/, staticMain);
  for (const [pattern, replacement] of replacements) rendered = rendered.replace(pattern, replacement);
  // The static nav is part of the shell. Point its active tab at this view so a
  // no-JS reader does not see Current Year content under an active Readme tab.
  const page = canonical.replace(/^\//, "");
  const nav = `<a class="nav-tab" href="${canonical}" data-page="${page}">`;
  rendered = rendered.replace(
    '<a class="nav-tab active" href="/" data-page="readme">',
    '<a class="nav-tab" href="/" data-page="readme">',
  );
  rendered = rendered.replace(nav, `<a class="nav-tab active" href="${canonical}" data-page="${page}" aria-current="page">`);
  if (meta.noindex) rendered = rendered.replace(/<\/title>/, '</title>\n<meta name="robots" content="noindex">');
  return rendered;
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
      extra: { Link: `</llms.txt>; rel="describedby"` },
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
        extra: { Link: `</llms.txt>; rel="describedby"` },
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

  const rendered = applyViewHead(body, canonical);
  const headers = new Headers(response.headers);
  // The rewritten head and view intro are not the asset the length or encoding
  // described. Drop both rather than sending a Content-Length that truncates
  // the body (or a Content-Encoding the bytes no longer use).
  if (rendered !== body) {
    headers.delete("Content-Length");
    headers.delete("Content-Encoding");
  }
  return documentResponse(request, rendered, {
    canonical,
    seed: headers,
    extra: { Link: documentLinks(canonical) },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;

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

    // Feeds and the calendar answer from the same handler the page uses, so
    // their bindings have to be in place before the handler runs.
    const head = request.method === "HEAD";
    if (request.method === "GET" || head) {
      if (FEED_PATHS.has(pathname)) {
        wireBindings(env);
        const { calendarFeedResponse } = await import("./calendar-feed.js");
        return calendarFeedResponse(env, request, pathname);
      }
      if (pathname === CALENDAR_PATH) {
        wireBindings(env);
        const { calendarResponse } = await import("./calendar-ics.js");
        return calendarResponse(env, { head });
      }
      const platform = PLATFORM_CALENDAR_PATH.exec(pathname);
      if (platform && PLATFORM_SLUGS.includes(platform[1])) {
        wireBindings(env);
        const { calendarResponse } = await import("./calendar-ics.js");
        return calendarResponse(env, { platform: platform[1], head });
      }
    }

    const mod = ROUTES[pathname];
    if (!mod) return serveDocument(request, env, url);

    wireBindings(env);

    try {
      const result = await mod.handler(await toEvent(request, url));
      return new Response(result.body, {
        status: result.statusCode || 200,
        headers: result.headers || {},
      });
    } catch (error) {
      console.error(`${pathname} failed:`, (error && error.stack) || error);
      return jsonError(500, String((error && error.message) || error));
    }
  },
};

export { SITE_ORIGIN };
