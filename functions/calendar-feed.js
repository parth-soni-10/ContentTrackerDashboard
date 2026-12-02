/**
 * Calendar feed endpoints:
 *   /feed.xml          - RSS 2.0 of upcoming releases
 *   /calendar-feed.json - JSON Feed 1.1 of upcoming releases
 *
 * Both show the next 60 days of film and episode releases from the
 * tracked platforms. The JSON Feed includes full item details; the RSS
 * is a minimal representation for broad reader compatibility.
 */

import { tmdbUrl, TMDB_API_KEY } from "./lib/tmdb.js";

const SITE_URL = "https://contenttrackerdashboard.pages.dev";
const FEED_WINDOW_DAYS = 60;

function formatRFC822(date) {
  return date.toUTCString();
}

function formatISO(date) {
  return date.toISOString();
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function fetchCalendarData(env) {
  const today = new Date();
  const from = today.toISOString().slice(0, 10);
  const to = new Date(today.getTime() + FEED_WINDOW_DAYS * 86400000).toISOString().slice(0, 10);
  const url = `https://contenttrackerdashboard.pages.dev/.netlify/functions/calendar?from=${from}&to=${to}&region=US&include=movies,episodes`;

  const response = await fetch(url, {
    headers: { "Accept": "application/json" },
  });

  if (!response.ok) {
    throw new Error(`Calendar fetch failed: ${response.status}`);
  }

  return response.json();
}

function buildRSS(data) {
  const { movies = [], episodes = [] } = data;
  const allItems = [
    ...movies.map(m => ({
      type: "film",
      title: m.title,
      date: m.date,
      platform: m.platforms?.[0] || "Unknown",
      link: m.imdb_id ? `https://www.imdb.com/title/tt${m.imdb_id}/` : `${SITE_URL}/#calendar`,
      description: `${m.title} (${m.date}) on ${m.platforms?.join(", ") || "Unknown platform"} - ${m.rating ? `★ ${m.rating}` : "No rating"}`,
    })),
    ...episodes.map(e => ({
      type: "episode",
      title: `${e.title} - ${e.episode || `S${e.season}E${e.number}`}`,
      date: e.date,
      platform: e.platform || "Unknown",
      link: e.imdb_id ? `https://www.imdb.com/title/tt${e.imdb_id}/` : `${SITE_URL}/#calendar`,
      description: `${e.title} ${e.episode || `S${e.season}E${e.number}`} (${e.date}) on ${e.platform || "Unknown"} - ${e.rating ? `★ ${e.rating}` : "No rating"}`,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  const now = new Date();
  const rssItems = allItems.map(item => `
    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.link)}</link>
      <guid isPermaLink="false">${escapeXml(item.link)}</guid>
      <pubDate>${formatRFC822(new Date(item.date + "T00:00:00Z"))}</pubDate>
      <description>${escapeXml(item.description)}</description>
    </item>
  `).join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Content Tracker - Upcoming Releases</title>
    <link>${SITE_URL}/#calendar</link>
    <description>Upcoming film and TV episode releases on tracked streaming platforms</description>
    <language>en-GB</language>
    <lastBuildDate>${formatRFC822(now)}</lastBuildDate>
    <atom:link href="${SITE_URL}/feed.xml" rel="self" type="application/rss+xml" />
    ${rssItems}
  </channel>
</rss>`;
}

function buildJSONFeed(data) {
  const { movies = [], episodes = [] } = data;
  const allItems = [
    ...movies.map(m => ({
      type: "film",
      id: m.tmdb_id ? `tmdb-movie-${m.tmdb_id}` : `movie-${m.title}-${m.date}`,
      title: m.title,
      date: m.date,
      platform: m.platforms?.[0] || "Unknown",
      url: m.imdb_id ? `https://www.imdb.com/title/tt${m.imdb_id}/` : `${SITE_URL}/#calendar`,
      content_text: `${m.title} (${m.date}) on ${m.platforms?.join(", ") || "Unknown platform"} - ${m.rating ? `★ ${m.rating}` : "No rating"}`,
      tags: ["film", ...(m.platforms || []), ...(m.genres || [])],
      date_published: m.date + "T00:00:00Z",
    })),
    ...episodes.map(e => ({
      type: "episode",
      id: e.tvmaze_id ? `tvmaze-episode-${e.tvmaze_id}` : `episode-${e.title}-${e.date}`,
      title: `${e.title} - ${e.episode || `S${e.season}E${e.number}`}`,
      date: e.date,
      platform: e.platform || "Unknown",
      url: e.imdb_id ? `https://www.imdb.com/title/tt${e.imdb_id}/` : `${SITE_URL}/#calendar`,
      content_text: `${e.title} ${e.episode || `S${e.season}E${e.number}`} (${e.date}) on ${e.platform || "Unknown"} - ${e.rating ? `★ ${e.rating}` : "No rating"}`,
      tags: ["episode", e.platform || "Unknown", ...(e.genres || [])],
      date_published: e.date + "T00:00:00Z",
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  return {
    version: "https://jsonfeed.org/version/1.1",
    title: "Content Tracker - Upcoming Releases",
    home_page_url: `${SITE_URL}/#calendar`,
    feed_url: `${SITE_URL}/calendar-feed.json`,
    description: "Upcoming film and TV episode releases on tracked streaming platforms",
    language: "en-GB",
    items: allItems.map(item => ({
      id: item.id,
      title: item.title,
      url: item.url,
      content_text: item.content_text,
      tags: item.tags,
      date_published: item.date_published,
    })),
  };
}

export async function calendarFeedResponse(env, request, pathname) {
  try {
    const data = await fetchCalendarData(env);

    if (pathname === "/feed.xml") {
      const rss = buildRSS(data);
      return new Response(rss, {
        status: 200,
        headers: {
          "Content-Type": "application/rss+xml; charset=utf-8",
          "Cache-Control": "public, max-age=3600, must-revalidate",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (pathname === "/calendar-feed.json") {
      const jsonFeed = buildJSONFeed(data);
      return new Response(JSON.stringify(jsonFeed), {
        status: 200,
        headers: {
          "Content-Type": "application/feed+json; charset=utf-8",
          "Cache-Control": "public, max-age=3600, must-revalidate",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    return new Response("Not found", { status: 404 });
  } catch (error) {
    console.error("Calendar feed error:", error);
    return new Response("Feed generation failed", { status: 500 });
  }
}