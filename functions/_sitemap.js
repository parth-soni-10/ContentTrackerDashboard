/**
 * The sitemap, with the one thing a static file cannot know: when the data
 * behind a dynamic view actually changed.
 *
 * `<lastmod>` is a hint a crawler is allowed to discount. A page that says it
 * changed because its *source file* was committed, while its numbers moved
 * yesterday, teaches the crawler that the hint is noise. The static
 * `sitemap.xml` still carries the honest source-commit stamps for the written
 * pages; for the views stamped at runtime from data, this module replaces
 * those stamps with the data's own timestamps and drops the element entirely
 * when the data has no timestamp to give. A month archive is dated by the month
 * it covers, which the page and its structured data also carry - see
 * `archiveDate()`.
 *
 * It reads the same `stamps` the router's `Last-Modified` uses, so the two
 * cannot disagree about when /current changed.
 *
 * Cost: one small aggregate query per cache miss, cached for five minutes in
 * the isolate. If the read fails the static sitemap is served unchanged - a
 * stale hint is better than a broken sitemap.
 */

import db from "../netlify/functions/lib/db.js";
import { MIN_RELEASES, archiveDate, archiveHref, archiveMonths, withoutDailyStrips } from "./_calendar-archive.js";
import { readArchiveSnapshot, readCalendarIndex } from "./_calendar-store.js";
import { stampFor } from "./_rules.js";
import { writeLastmod } from "./_sitemap-stamp.js";
import ViewRoutes from "../view-routes.js";

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map();

export function clearSitemapCache() {
  cache.clear();
}

const dayOf = stamp => (stamp ? String(stamp).slice(0, 10) : "");

/**
 * Rewrite the sitemap XML: data-aware `<lastmod>` for the dynamic views, an
 * entry per substantive month archive and its substantive daily page, and no
 * `<lastmod>` where the date is unknown. The element itself is written by
 * functions/_sitemap-stamp.js, the one writer.
 */
export function renderSitemap(xml, stamps, now = new Date(), monthCounts = null) {
  const runtimeStamped = new Set(ViewRoutes.runtimeStampedPaths());
  const withDataStamps = writeLastmod(xml, pathname => {
    if (!runtimeStamped.has(pathname)) return "keep";
    // Unknown is not "today": drop the element rather than guess.
    return dayOf(stampFor(pathname, stamps, now));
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
  const archiveDays = new Map();
  const archives = archiveMonths(now)
    .flatMap(month => {
      const counts = monthCounts && monthCounts[month.key];
      const day = archiveDate(month.key);
      const stamp = day > dayOf(now.toISOString()) ? "" : day;
      const entries = [];
      // A month or daily page below the quality floor is served `noindex,follow`;
      // listing it here would ask a crawler to index a page that tells it not to.
      if (!monthCounts || Number(counts && counts.count) >= MIN_RELEASES) {
        entries.push({ url: `https://contenttrackerdashboard.pages.dev${archiveHref(month.key)}`, day: stamp });
      }
      if (monthCounts && Number(counts && counts.dailyCount) >= MIN_RELEASES) {
        entries.push({ url: `https://contenttrackerdashboard.pages.dev${archiveHref(month.key)}/daily`, day: stamp });
      }
      return entries;
    })
    .filter(({ url }) => !listed.has(url))
    .map(({ url, day }) => {
      if (day) archiveDays.set(new URL(url).pathname, day);
      return `  <url><loc>${url}</loc></url>`;
    })
    .join("\n");
  if (!archives) return withDataStamps;
  const combined = withDataStamps.replace(/\s*<\/urlset>\s*$/, `\n${archives}\n</urlset>\n`);
  return writeLastmod(combined, pathname => archiveDays.get(pathname) || "keep");
}

/**
 * The month counts for the window, from the index and from any snapshot the
 * index has not caught up with yet.
 *
 * The index is written when the snapshot builder runs, so on the first day of a
 * month its manifest can still end at the previous month: the new month-ahead
 * (2027-02 on 1 January 2027) was a feed-only month at build time. The page is
 * served from that month's snapshot, but the sitemap read no count for it and
 * left it out. Read the snapshot for any window month the index does not name,
 * so the list follows the data the pages actually serve. A month with no index
 * entry and no snapshot stays out, as before.
 */
async function withSnapshotMonths(env, now, months) {
  const counts = { ...months };
  let added = false;
  for (const month of archiveMonths(now)) {
    if (counts[month.key]) continue;
    const snapshot = await readArchiveSnapshot(env, month.key, now);
    if (!snapshot) continue;
    counts[month.key] = {
      label: month.label,
      count: snapshot.items.length,
      dailyCount: withoutDailyStrips(snapshot.items).dailyItems.length,
    };
    added = true;
  }
  return added ? counts : months;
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
    const monthCounts = index ? await withSnapshotMonths(env, now, index.months) : null;
    body = renderSitemap(xml, stamps, now, monthCounts);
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
