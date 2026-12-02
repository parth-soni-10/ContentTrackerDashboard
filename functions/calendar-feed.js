/**
 * Release feeds, as text:
 *   /feed.xml           RSS 2.0
 *   /calendar-feed.json JSON Feed 1.1
 *
 * Both carry the next 60 days of film and episode releases from the platforms
 * the watchlist tracks. The item list comes from `_feeds.js`, which calls the
 * calendar handler directly - the same data the Calendar page renders.
 *
 * A feed is a promise to a reader that did not ask twice, so it is never
 * published empty when the source failed: the handler answers 502 and says so.
 * A genuinely quiet window still returns a valid, empty feed.
 */

import {
  FEED_LANGUAGE,
  FEED_TIME_ZONE,
  FEED_WINDOW_DAYS,
  SITE_URL,
  loadFeedItems,
} from "./_feeds.js";

const FEED_TITLE = "Content Tracker - Upcoming Releases";
const FEED_DESCRIPTION =
  "Upcoming film and television releases on the streaming services this watchlist follows.";

export function escapeXml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** RFC 822 date for RSS, at UTC midnight of the release day. */
export function rssDate(day) {
  return new Date(`${day}T00:00:00Z`).toUTCString();
}

/** Build the RSS document. Exported so the tests can validate it directly. */
export function buildRSS(items, { now = new Date(), self = `${SITE_URL}/feed.xml` } = {}) {
  const entries = items.map(item => {
    const categories = [item.kind, ...item.platforms, ...item.genres]
      .filter(Boolean)
      .map(name => `      <category>${escapeXml(name)}</category>`)
      .join("\n");
    return `    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.url)}</link>
      <guid isPermaLink="false">${escapeXml(`${item.kind}:${item.id}:${item.date}`)}</guid>
      <pubDate>${rssDate(item.date)}</pubDate>
      <description>${escapeXml(item.description)}</description>
${categories}
    </item>`;
  }).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(FEED_TITLE)}</title>
    <link>${SITE_URL}/#calendar</link>
    <description>${escapeXml(FEED_DESCRIPTION)}</description>
    <language>${FEED_LANGUAGE}</language>
    <lastBuildDate>${now.toUTCString()}</lastBuildDate>
    <generator>Content Tracker</generator>
    <ttl>360</ttl>
    <atom:link href="${escapeXml(self)}" rel="self" type="application/rss+xml" />
${entries}
  </channel>
</rss>
`;
}

/** Build the JSON Feed 1.1 document. */
export function buildJSONFeed(items, { self = `${SITE_URL}/calendar-feed.json` } = {}) {
  return {
    version: "https://jsonfeed.org/version/1.1",
    title: FEED_TITLE,
    home_page_url: `${SITE_URL}/#calendar`,
    feed_url: self,
    description: FEED_DESCRIPTION,
    language: FEED_LANGUAGE,
    items: items.map(item => ({
      id: `${item.kind}:${item.id}:${item.date}`,
      url: item.url,
      title: item.title,
      content_text: item.description,
      date_published: `${item.date}T00:00:00Z`,
      tags: [item.kind, ...item.platforms, ...item.genres].filter(Boolean),
      _content_tracker: {
        kind: item.kind,
        release_date: item.date,
        platforms: item.platforms,
        rating: item.rating || null,
      },
    })),
  };
}

const feedHeaders = contentType => ({
  "Content-Type": contentType,
  // A feed reader may ask often; the calendar behind it already caches for
  // fifteen minutes, so matching that keeps a poll cheap without pinning a
  // stale window for long.
  "Cache-Control": "public, max-age=900, stale-while-revalidate=3600",
  "X-Content-Type-Options": "nosniff",
  "Content-Language": FEED_LANGUAGE,
  "Access-Control-Allow-Origin": "*",
});

export async function calendarFeedResponse(env, request, pathname) {
  try {
    const { items } = await loadFeedItems(env, { days: FEED_WINDOW_DAYS });
    const head = request.method === "HEAD";

    if (pathname === "/feed.xml") {
      return new Response(head ? null : buildRSS(items), {
        status: 200,
        headers: feedHeaders("application/rss+xml; charset=utf-8"),
      });
    }
    if (pathname === "/calendar-feed.json") {
      return new Response(head ? null : JSON.stringify(buildJSONFeed(items), null, 2), {
        status: 200,
        headers: feedHeaders("application/feed+json; charset=utf-8"),
      });
    }
    return new Response("Not found", { status: 404 });
  } catch (error) {
    console.error(`Release feed ${pathname} failed:`, (error && error.stack) || error);
    // No cached copy of a failure: the next request should try the source again.
    return new Response(`The release feed is temporarily unavailable.\n${String((error && error.message) || error)}\n`, {
      status: 502,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Retry-After": "300",
      },
    });
  }
}

export { FEED_TIME_ZONE };
