/**
 * iCalendar release feeds:
 *   /calendar.ics               every tracked platform
 *   /calendar/<platform>.ics    one service, e.g. /calendar/netflix.ics
 *
 * RFC 5545 is strict in a few places a calendar client will not forgive:
 *
 *   - lines end with CRLF, not LF;
 *   - no line is longer than 75 octets, and a longer one is folded with a
 *     leading space (this is the one hand-written feeds miss most often, and
 *     the reason a long DESCRIPTION can make a validator reject the file);
 *   - TEXT values escape backslash, semicolon and comma, and a newline is the
 *     two characters `\n`;
 *   - an all-day event uses `DTSTART;VALUE=DATE`, not a midnight date-time;
 *   - every VEVENT has a UID that is stable across fetches, and a DTSTAMP.
 *
 * The feed is generated from the same items as RSS and JSON Feed, so a title
 * cannot be in one and missing from another. A subscription client (Google
 * Calendar, Apple Calendar, Outlook) polls the URL; `REFRESH-INTERVAL` tells it
 * how often, and the HTTP cache behind it does the rest.
 */

import {
  FEED_LANGUAGE,
  FEED_TIME_ZONE,
  FEED_WINDOW_DAYS,
  PLATFORM_SLUGS,
  SITE_URL,
  loadFeedItems,
  platformSlug,
} from "./_feeds.js";

const PRODID = "-//Content Tracker//Release Calendar//EN";
const UID_DOMAIN = "contenttrackerdashboard.pages.dev";

/** Escape a TEXT value per RFC 5545 §3.3.11. */
export function escapeICSText(value) {
  return String(value == null ? "" : value)
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n")
    // Control characters are not allowed in TEXT values.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

/** A UID's local part: stable and ASCII, whatever the title contains. */
function uidPart(value) {
  return String(value || "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "release";
}

/** YYYYMMDD for a VALUE=DATE property. */
function icsDate(day) {
  return String(day).replace(/-/g, "");
}

/** YYYYMMDDTHHMMSSZ for DTSTAMP. */
function icsTimestamp(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/**
 * Fold one content line to 75 octets, splitting on character boundaries so a
 * multi-byte title is never cut in half.
 */
export function foldICSLine(line) {
  const bytes = new TextEncoder().encode(String(line));
  if (bytes.length <= 75) return String(line);
  const parts = [];
  let start = 0;
  let limit = 75;
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length);
    // Do not split inside a UTF-8 sequence: continuation bytes are 10xxxxxx.
    while (end > start && end < bytes.length && (bytes[end] & 0xc0) === 0x80) end -= 1;
    const chunk = new TextDecoder().decode(bytes.slice(start, end));
    parts.push(start === 0 ? chunk : " " + chunk);
    start = end;
    // A folded line begins with a space, so it can carry 74 more octets.
    limit = 74;
  }
  return parts.join("\r\n");
}

/** A valid, empty calendar: what a quiet window (or a service with none) gets. */
export function buildICS(items, {
  name = "Content Tracker - Upcoming Releases",
  description = "Film and television releases on the streaming services this watchlist follows.",
  now = new Date(),
} = {}) {
  const stamp = icsTimestamp(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeICSText(name)}`,
    `X-WR-CALDESC:${escapeICSText(description)}`,
    `X-WR-TIMEZONE:${FEED_TIME_ZONE}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
    "X-PUBLISHED-TTL:PT6H",
    `SOURCE;VALUE=URI:${SITE_URL}/calendar.ics`,
  ];

  for (const item of items) {
    const start = new Date(`${item.date}T00:00:00Z`);
    if (Number.isNaN(start.getTime())) continue;
    const end = new Date(start.getTime() + 86400000);
    const uid = `${item.kind}-${uidPart(item.id)}-${icsDate(item.date)}@${UID_DOMAIN}`;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(item.date)}`,
      `DTEND;VALUE=DATE:${icsDate(end.toISOString().slice(0, 10))}`,
      `SUMMARY:${escapeICSText(item.title)}`,
      `DESCRIPTION:${escapeICSText(`${item.description}\n\n${item.url}`)}`,
      `URL:${item.url}`,
      `CATEGORIES:${escapeICSText([item.kind, ...item.platforms, ...item.genres].filter(Boolean).join(","))}`,
      // A release is an all-day marker, not a busy block in the reader's day.
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }

  lines.push("END:VCALENDAR");
  return lines.map(foldICSLine).join("\r\n") + "\r\n";
}

function icsHeaders(filename) {
  return {
    "Content-Type": "text/calendar; charset=utf-8",
    "Content-Disposition": `inline; filename="${filename}"`,
    "Cache-Control": "public, max-age=1800, stale-while-revalidate=3600",
    "X-Content-Type-Options": "nosniff",
    "Content-Language": FEED_LANGUAGE,
    "Access-Control-Allow-Origin": "*",
  };
}

/**
 * Answer one .ics request. `platform` is a slug for /calendar/<slug>.ics, or
 * null for the combined calendar. The router has already checked the slug
 * against PLATFORM_SLUGS; this re-checks so a direct module call cannot make an
 * arbitrary filename into a route.
 */
export async function calendarResponse(env, { platform = null, head = false } = {}) {
  if (platform && !PLATFORM_SLUGS.includes(platform)) {
    return new Response("Unknown platform calendar", { status: 404 });
  }
  const name = platform
    ? `Content Tracker - ${platform.replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase())} releases`
    : "Content Tracker - Upcoming Releases";

  try {
    const { items } = await loadFeedItems(env, { days: FEED_WINDOW_DAYS });
    const filtered = platform
      ? items.filter(item => item.platforms.some(value => platformSlug(value) === platform))
      : items;
    const body = buildICS(filtered, { name });
    const filename = platform ? `content-tracker-${platform}.ics` : "content-tracker-calendar.ics";
    return new Response(head ? null : body, { status: 200, headers: icsHeaders(filename) });
  } catch (error) {
    console.error(`Calendar .ics (${platform || "all"}) failed:`, (error && error.stack) || error);
    return new Response("The release calendar is temporarily unavailable.\n", {
      status: 502,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Retry-After": "300",
      },
    });
  }
}
