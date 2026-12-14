#!/usr/bin/env node
/**
 * Regenerate `functions/_build-meta.js` from git.
 *
 *   node tools/build-meta.mjs
 *   node tools/build-meta.mjs --check     # exit 1 when the file is stale
 *
 * Each page's Last-Modified is the last commit that touched the file that
 * renders it, not the build clock. That is the honest date for a conditional
 * request: re-deploying unchanged HTML must not tell a client its copy is old,
 * and editing index.html must. The Pages build runs this before staging; when
 * there is no git history (a source archive, a shallow export) the committed
 * file is left alone rather than overwritten with "now". A shallow clone keeps
 * those stamps for a deploy, but `--check` fails rather than claiming they are
 * current.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import ViewRoutes from "../view-routes.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = join(ROOT, "functions", "_build-meta.js");
const SITEMAP = join(ROOT, "sitemap.xml");

/**
 * A shallow clone has only HEAD, so `git log -1 -- file` reports HEAD for every
 * file and a deploy would restamp every page as changed. The committed stamps
 * are the full history's answer; keep them instead.
 */
function shallowClone() {
  try {
    return execFileSync("git", ["rev-parse", "--is-shallow-repository"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim() === "true";
  } catch {
    return true;
  }
}

const check = process.argv.includes("--check");
// A test imports renderSitemap. Only the script may read git, write files or exit.
const invokedDirectly = Boolean(process.argv[1]) && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly && shallowClone()) {
  if (check) {
    console.error("build-meta: a shallow clone cannot verify the committed stamps; fetch the full history first.");
    process.exit(1);
  }
  console.warn("build-meta: shallow git history; keeping the committed stamps.");
  process.exit(0);
}

/** The written pages: their own files decide their stamp. */
const WRITTEN_SOURCES = {
  "/about": ["about.html"],
  "/contact": ["contact.html"],
  "/privacy": ["privacy.html"],
  "/help": ["help.html"],
  "/press": ["press.html"],
  "/terms": ["terms.html"],
  "/status": ["status.html", "functions/_status.js"],
};

/**
 * Every indexable page and the files that decide its content. The views come
 * from view-routes.js, the one view list, so a view's address and its sources
 * cannot disagree with the shell's.
 */
export const PAGE_SOURCES = { ...WRITTEN_SOURCES, ...ViewRoutes.pageSources() };

function gitDate(file) {
  try {
    const value = execFileSync("git", ["log", "-1", "--format=%cI", "--", file], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : "";
  } catch {
    return "";
  }
}

export function buildMeta() {
  const pages = {};
  let builtAt = "";
  for (const [page, files] of Object.entries(PAGE_SOURCES)) {
    const dates = files.map(gitDate).filter(Boolean).sort();
    if (dates.length) {
      pages[page] = dates[dates.length - 1];
      if (pages[page] > builtAt) builtAt = pages[page];
    }
  }
  return { builtAt, pages };
}

/** The canonical page a sitemap URL belongs to. */
function canonicalOf(loc) {
  const pathname = new URL(loc).pathname.replace(/\/$/, "") || "/";
  return pathname;
}

/**
 * The URLs whose `<lastmod>` the router writes from the data
 * (functions/_sitemap.js). One element has one writer: this tool must not
 * stamp them, or a build that ran before the data moved would strip or
 * contradict the date the data itself gives.
 */
export const RUNTIME_STAMPED = new Set([...ViewRoutes.dataStampedViews(), "/status"]);

/**
 * Rewrite the `<lastmod>` of page URLs from the page stamps. A feed has no
 * page of its own and changes without a page commit, so it carries no lastmod
 * rather than a misleading one. A data view is left exactly as it is.
 */
export function renderSitemap(xml, meta) {
  return xml.replace(/<url>([\s\S]*?)<\/url>/g, (block) => {
    const loc = (block.match(/<loc>([^<]+)<\/loc>/) || [])[1];
    if (!loc) return block;
    const canonical = canonicalOf(loc);
    if (RUNTIME_STAMPED.has(canonical)) return block;
    const stamp = meta.pages[canonical];
    if (!stamp) return block.replace(/<lastmod>[^<]*<\/lastmod>/, "").replace(/\s+<\/url>/, "</url>");
    const day = stamp.slice(0, 10);
    if (/<lastmod>[^<]*<\/lastmod>/.test(block)) {
      return block.replace(/<lastmod>[^<]*<\/lastmod>/, `<lastmod>${day}</lastmod>`);
    }
    return block.replace(/(<loc>[^<]+<\/loc>)/, `$1\n    <lastmod>${day}</lastmod>`);
  });
}

function render(meta) {
  const rows = Object.entries(meta.pages)
    .map(([page, stamp]) => `    ${JSON.stringify(page)}: ${JSON.stringify(stamp)},`)
    .join("\n");
  return `/**
 * Stamps that the deployed HTML can carry as Last-Modified and that the
 * sitemap can carry as <lastmod>.
 *
 * This file is generated - do not hand-edit it:
 *
 *   node tools/build-meta.mjs
 *
 * Each date is the last commit that touched the page's own source, read from
 * git. The tool runs as part of the Pages build (\`tools/deploy-pages.mjs\`) and
 * falls back to this committed copy when the build has no git history, so a
 * deploy never ships a date it cannot justify. It is a build stamp, not a
 * promise that the bytes changed: a re-deploy with no source change keeps the
 * same date, which is exactly what a conditional GET wants.
 */

export const BUILD = {
  builtAt: ${JSON.stringify(meta.builtAt || new Date().toISOString())},
  pages: {
${rows}
  },
};
`;
}

function main() {
const meta = buildMeta();
if (!meta.builtAt) {
  console.warn("build-meta: no git history available; keeping the committed stamps.");
  process.exit(0);
}

const next = render(meta);
const currentText = (() => {
  try { return readFileSync(TARGET, "utf8"); } catch { return ""; }
})();
// A Windows checkout hands the file CRLF while the generator writes LF. Compare
// the text, not the line endings, or `--check` is red on every fresh clone.
const current = currentText.replace(/\r\n/g, "\n");

const sitemapBefore = readFileSync(SITEMAP, "utf8");
const sitemapNext = renderSitemap(sitemapBefore, meta);

if (check) {
  if (current !== next) {
    console.error("build-meta: functions/_build-meta.js is stale. Run: node tools/build-meta.mjs");
    process.exit(1);
  }
  if (sitemapBefore !== sitemapNext) {
    console.error("build-meta: sitemap.xml lastmod is stale. Run: node tools/build-meta.mjs");
    process.exit(1);
  }
  console.log(`build-meta: current (${Object.keys(meta.pages).length} pages).`);
} else {
  // Keep the working copy's own line endings; git normalises the committed blob.
  writeFileSync(TARGET, currentText.includes("\r\n") ? next.replace(/\n/g, "\r\n") : next);
  if (sitemapBefore !== sitemapNext) writeFileSync(SITEMAP, sitemapNext);
  console.log(`build-meta: wrote ${Object.keys(meta.pages).length} page stamps.`);
}
}

if (invokedDirectly) main();
