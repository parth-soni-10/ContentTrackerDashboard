// Item 323: the shared rules live in one module.
//
// The sitemap used to import the snapshot presenter to date a view, and the
// calendar snapshot build tool used to import the feed builder to turn a
// calendar response into rows. Both rules are in functions/_rules.js now, and
// neither caller imports the presenter it used to reach through.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { itemsFromCalendar, stampFor } from "../functions/_rules.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = name => readFileSync(join(root, name), "utf8");

test("a calendar response becomes sorted, de-duplicated release rows", () => {
  const items = itemsFromCalendar({
    movies: [
      { tmdbId: 1, title: "Second Film", date: "2026-12-11", providers: ["Netflix", "Theater"], rating: 8 },
      { tmdbId: 1, title: "Second Film", date: "2026-12-11", providers: ["Netflix"] },
      { tmdbId: 2, title: "First Film", date: "2026-12-01", providers: [] },
      { tmdbId: 3, title: "Undated Film", date: "", providers: ["Netflix"] },
    ],
    episodes: [
      { id: "e1", title: "A Show", episode: "Pilot", date: "2026-12-05", season: 1, number: 1, platform: "Netflix" },
      { id: "e2", title: "No Platform", date: "2026-12-06" },
    ],
  });
  assert.deepEqual(items.map(item => item.title), ["First Film", "A Show · Pilot", "No Platform · New episode", "Second Film"]);
  assert.equal(items.length, 4, "a duplicate release is one row, an undated one is dropped");
  assert.deepEqual(items[3].platforms, ["Netflix", "Theater"], "every provider label is kept");
  assert.equal(items[3].url, "https://contenttrackerdashboard.pages.dev/calendar");
});

test("the freshness rule still dates a view from its data and its boundary", () => {
  assert.equal(
    stampFor("/current", { entries: "2025-11-01T00:00:00.000Z" }, new Date("2026-06-01T00:00:00Z")),
    "2026-01-01T00:00:00.000Z",
    "a current-year stamp inside the year is the year's start",
  );
  assert.equal(
    stampFor("/calendar", { calendar: "2026-05-30T00:00:00.000Z" }, new Date("2026-06-01T10:00:00Z")),
    "2026-06-01T00:00:00.000Z",
    "the release window starts at midnight",
  );
  assert.equal(stampFor("/data", {}), "", "an unknown date stays unknown");
  assert.equal(stampFor("/status", { entries: "2026-12-02T09:15:00.000Z" }), "2026-12-02T09:15:00.000Z");
});

test("the archive snapshot row has one shape for writer, reader and test", async () => {
  const rules = await import("../functions/_rules.js");
  const row = rules.archiveSnapshotItem({
    kind: "film", id: "tmdb-movie-1", title: " Dune ", date: "2026-12-01",
    platforms: ["Netflix", "", null], rating: "7.4", url: "https://www.imdb.com/title/tt1/",
    genres: ["Sci-Fi"], description: "ignored in the archive projection",
  });
  assert.deepEqual(row, {
    title: " Dune ", date: "2026-12-01", platforms: ["Netflix"], rating: 7.4,
    url: "https://www.imdb.com/title/tt1/",
  });
  assert.deepEqual(Object.keys(row), ["title", "date", "platforms", "rating", "url"],
    "the archive projection keeps exactly the five stored fields");
  assert.deepEqual(rules.archiveSnapshotItem(null), { title: "", date: "", platforms: [], rating: 0, url: "" });
});

test("no caller reaches through a presenter to get a rule", () => {
  const sitemap = read("functions/_sitemap.js");
  assert.match(sitemap, /import \{ stampFor \} from "\.\/_rules\.js"/, "the sitemap imports the rule");
  assert.doesNotMatch(sitemap, /from "\.\/_snapshot\.js"/, "the sitemap no longer imports the snapshot presenter");

  const tool = read("tools/build-calendar-snapshot.mjs");
  assert.match(tool, /import \{[^}]*\bitemsFromCalendar\b[^}]*\} from "\.\.\/functions\/_rules\.js"/, "the build tool imports the rule");
  assert.doesNotMatch(tool, /from "\.\.\/functions\/_feeds\.js"/, "the build tool no longer imports the feed builder");
  assert.doesNotMatch(tool, /^import calendarModule from/m, "the build tool does not import the server handler at load");
  assert.match(tool, /await import\("\.\.\/netlify\/functions\/calendar\.js"\)/, "the handler loads only for local mode");

  const archive = read("functions/_calendar-archive.js");
  assert.match(archive, /import \{[^}]*\bitemsFromCalendar\b[^}]*\} from "\.\/_rules\.js"/, "the archive imports the rule from the rules module");
  assert.doesNotMatch(archive, /from "\.\/_feeds\.js"/, "the archive no longer imports the feed presenter");
  assert.doesNotMatch(archive, /^import calendarModule from/m, "the archive does not import the server handler at load");
  assert.match(archive, /const \{ default: calendarModule \} = await import\("\.\.\/netlify\/functions\/calendar\.js"\)/, "the archive loads the handler only in its fallback");

  const feeds = read("functions/_feeds.js");
  assert.match(feeds, /export \{ SITE_URL, imdbUrlOf, itemsFromCalendar, platformSlug \};/, "the feed builder keeps its public names");
  assert.doesNotMatch(feeds, /^export function itemsFromCalendar/m, "the rule is not defined twice");

  const snapshot = read("functions/_snapshot.js");
  assert.match(snapshot, /export \{ stampFor \};/, "the presenter keeps answering for its callers");
  assert.doesNotMatch(snapshot, /^export function stampFor/m, "the rule is not defined twice");
});

test("the snapshot tool does not load the calendar handler before a local call", () => {
  const tool = pathToFileURL(join(root, "tools/build-calendar-snapshot.mjs")).href;
  const script = `
    import { registerHooks } from "node:module";
    const loaded = [];
    registerHooks({
      resolve(specifier, context, nextResolve) {
        const result = nextResolve(specifier, context);
        if (result.url.includes("/netlify/functions/calendar.js")) loaded.push(result.url);
        return result;
      },
    });
    await import(${JSON.stringify(tool)});
    if (loaded.length) {
      console.error("calendar handler loaded: " + loaded.join(", "));
      process.exit(1);
    }
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: root, stdio: "pipe" });
});
