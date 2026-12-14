/**
 * The sitemap, with the one thing a static file cannot know: when the data
 * behind a dynamic view actually changed.
 *
 * `<lastmod>` is a hint a crawler is allowed to discount. A page that says it
 * changed because its *source file* was committed, while its numbers moved
 * yesterday, teaches the crawler that the hint is noise. The static
 * `sitemap.xml` still carries the honest source-commit stamps for the written
 * pages; for the seven data views this module replaces those stamps with the
 * data's own timestamps and drops the element entirely when the data has no
 * timestamp to give. A month archive is dated by the month it covers, which the
 * page and its structured data also carry - see `archiveDate()`.
 *
 * It reads the same `stamps` the router's `Last-Modified` uses, so the two
 * cannot disagree about when /current changed.
 *
 * Cost: one small aggregate query per cache miss, cached for five minutes in
 * the isolate. If the read fails the static sitemap is served unchanged - a
 * stale hint is better than a broken sitemap.
 */

import db from "../netlify/functions/lib/db.js";
import { MIN_RELEASES, archiveDate, archiveHref, archiveMonths } from "./_calendar-archive.js";
import { readCalendarIndex } from "./_calendar-store.js";
import { stampFor } from "./_rules.js";
import ViewRoutes from "../view-routes.js";

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map();

/**
 * The view URLs whose date comes from the data, not from git. The views come
 * from view-routes.js, the one view list; /status is a written page whose
 * content the data decides, so it is named here.
 */
const DATA_VIEWS = new Set([...ViewRoutes.dataStampedViews(), "/status"]);

export function clearSitemapCache() {
  cache.clear();
}

/** The one element a URL block describes. */
function locOf(block) {
  const match = /<loc>([^<]+)<\/loc>/.exec(block);
  return match ? match[1].trim() : "";
}

const dayOf = stamp => (stamp ? String(stamp).slice(0, 10) : "");

/**
 * Rewrite the sitemap XML: data-aware `<lastmod>` for the dynamic views, an
 * entry per month archive, and no `<lastmod>` where the date is unknown.
 */
export function renderSitemap(xml, stamps, now = new Date(), monthCounts = null) {
  const withDataStamps = xml.replace(/<url>([\s\S]*?)<\/url>/g, block => {
    const loc = locOf(block);
    if (!loc) return block;
    let pathname = "/";
    try {
      pathname = new URL(loc).pathname.replace(/\/$/, "") || "/";
    } catch {
      return block;
    }
    if (!DATA_VIEWS.has(pathname)) return block;
    const day = dayOf(stampFor(pathname, stamps, now));
    if (!day) {
      // Unknown is not "today": drop the element rather than guess.
      return block.replace(/\s*<lastmod>[^<]*<\/lastmod>/, "");
    }
    if (/<lastmod>/.test(block)) return block.replace(/<lastmod>[^<]*<\/lastmod>/, `<lastmod>${day}</lastmod>`);
    return block.replace(/(<loc>[^<]+<\/loc>)/, `$1\n    <lastmod>${day}</lastmod>`);
  });

  // Month archives are generated, so they are listed here rather than in the
  // static file. Each one is dated by the month it covers (`archiveDate()`),
  // not by the build: the snapshot index's `generatedAt` gave every archive the
  // same build day. The index still decides which months are substantive; it no
  // longer dates them. The one month ahead of the clock is listed without a
  // `<lastmod>` - its first day has not arrived, and a sitemap hint in the
  // future is one a crawler may not trust. Its page and structured data still
  // carry the month's date.
  const listed = new Set([...withDataStamps.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1].trim()));
  const archives = archiveMonths(now)
    // A month below the quality floor is served `noindex,follow`; listing it
    // here would ask a crawler to index a page that tells it not to.
    .filter(month => !monthCounts || Number(monthCounts[month.key] && monthCounts[month.key].count) >= MIN_RELEASES)
    .map(month => {
      const day = archiveDate(month.key);
      return {
        url: `https://contenttrackerdashboard.pages.dev${archiveHref(month.key)}`,
        day: day > dayOf(now.toISOString()) ? "" : day,
      };
    })
    .filter(({ url }) => !listed.has(url))
    .map(({ url, day }) => (day
      ? `  <url><loc>${url}</loc><lastmod>${day}</lastmod></url>`
      : `  <url><loc>${url}</loc></url>`))
    .join("\n");
  if (!archives) return withDataStamps;
  return withDataStamps.replace(/\s*<\/urlset>\s*$/, `\n${archives}\n</urlset>\n`);
}

/**
 * The sitemap as a response. Falls back to the static asset on any failure, and
 * answers HEAD and a conditional request like every other document.
 */
export async function sitemapResponse(env, request, now = new Date()) {
  const asset = await env.ASSETS.fetch(new Request(new URL("/sitemap.xml", request.url), {
    method: "GET",
    headers: request.headers,
    redirect: "follow",
  }));
  if (asset.status !== 200) return asset;
  const xml = await asset.text();

  const cacheKey = `sitemap|${now.toISOString().slice(0, 10)}`;
  const cached = cache.get(cacheKey);
  let body;
  if (cached && cached.expires > now.getTime()) {
    body = cached.body;
  } else {
    let stamps = { entries: "", suggestions: "", calendar: "" };
    if (db.dbEnabled()) {
      try {
        stamps = await db.readDataStamps();
      } catch (error) {
        stamps = { entries: "", suggestions: "", calendar: "" };
      }
    }
    const index = await readCalendarIndex(env, now);
    body = renderSitemap(xml, stamps, now, index ? index.months : null);
    cache.set(cacheKey, { body, expires: now.getTime() + CACHE_TTL_MS });
  }

  const headers = new Headers({
    "Content-Type": "application/xml; charset=utf-8",
    "Cache-Control": "public, max-age=0, must-revalidate",
    "CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
    "X-Content-Type-Options": "nosniff",
  });
  const bytes = new TextEncoder().encode(body);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const etag = `"${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 32)}"`;
  headers.set("ETag", etag);
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && ifNoneMatch.split(",").some(tag => tag.trim() === etag)) {
    headers.delete("Content-Type");
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
}
