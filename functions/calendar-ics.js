/**
 * Calendar .ics endpoints:
 *   /calendar.ics              - single calendar with all upcoming releases
 *   /calendar/offices.ics      - rolling webcal feed for all offices (legacy path)
 */

const SITE_URL = "https://contenttrackerdashboard.pages.dev";
const FEED_WINDOW_DAYS = 60;

function formatICSDate(date) {
  // ICS format: YYYYMMDDTHHMMSSZ
  return date.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
}

function formatICSDuration(date) {
  // One day duration
  return "P1D";
}

function escapeICSText(str) {
  return String(str)
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "");
}

async function fetchCalendarData() {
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

function buildICS(data, calendarName) {
  const { movies = [], episodes = [] } = data;
  const allItems = [
    ...movies.map(m => ({
      type: "film",
      uid: `tmdb-movie-${m.tmdb_id || m.title}-${m.date}@contenttrackerdashboard`,
      title: m.title,
      date: m.date,
      platform: m.platforms?.[0] || "Unknown",
      description: `${m.title} (${m.date}) on ${m.platforms?.join(", ") || "Unknown platform"}${m.rating ? ` - ★ ${m.rating}` : ""}`,
      url: m.imdb_id ? `https://www.imdb.com/title/tt${m.imdb_id}/` : `${SITE_URL}/#calendar`,
    })),
    ...episodes.map(e => ({
      type: "episode",
      uid: `tvmaze-episode-${e.tvmaze_id || e.title}-${e.date}@contenttrackerdashboard`,
      title: `${e.title} - ${e.episode || `S${e.season}E${e.number}`}`,
      date: e.date,
      platform: e.platform || "Unknown",
      description: `${e.title} ${e.episode || `S${e.season}E${e.number}`} (${e.date}) on ${e.platform || "Unknown"}${e.rating ? ` - ★ ${e.rating}` : ""}`,
      url: e.imdb_id ? `https://www.imdb.com/title/tt${e.imdb_id}/` : `${SITE_URL}/#calendar`,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  const now = new Date();
  const dtstamp = formatICSDate(now);

  const events = allItems.map(item => {
    const dtstart = formatICSDate(new Date(item.date + "T00:00:00Z"));
    const dtend = formatICSDate(new Date(new Date(item.date + "T00:00:00Z").getTime() + 86400000));
    const summary = escapeICSText(item.title);
    const desc = escapeICSText(item.description + "\n\n" + item.url);

    return `BEGIN:VEVENT
UID:${item.uid}
DTSTAMP:${dtstamp}
DTSTART:${dtstart}
DTEND:${dtend}
SUMMARY:${summary}
DESCRIPTION:${desc}
URL:${item.url}
END:VEVENT`;
  }).join("\n");

  return `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Content Tracker//Calendar Feed//EN
CALSCALE:GREGORIAN
METHOD:PUBLISH
X-WR-CALNAME:${calendarName}
X-WR-TIMEZONE:UTC
${events}
END:VCALENDAR`;
}

export async function calendarResponse(now, headOnly) {
  try {
    const data = await fetchCalendarData();
    const ics = buildICS(data, "Content Tracker - Upcoming Releases");

    if (headOnly) {
      return new Response(null, {
        status: 200,
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Cache-Control": "public, max-age=3600, must-revalidate",
        },
      });
    }

    return new Response(ics, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="content-tracker-calendar.ics"',
        "Cache-Control": "public, max-age=3600, must-revalidate",
      },
    });
  } catch (error) {
    console.error("Calendar .ics error:", error);
    return new Response("Calendar generation failed", { status: 500 });
  }
}

export async function officesCalendarResponse(env, request) {
  try {
    const data = await fetchCalendarData();
    const ics = buildICS(data, "Content Tracker - All Offices");

    return new Response(ics, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="content-tracker-offices.ics"',
        "Cache-Control": "public, max-age=3600, must-revalidate",
      },
    });
  } catch (error) {
    console.error("Offices calendar .ics error:", error);
    return new Response("Calendar generation failed", { status: 500 });
  }
}