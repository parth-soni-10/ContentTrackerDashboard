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
 * file is left alone rather than overwritten with "now".
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = join(ROOT, "functions", "_build-meta.js");

/** The sources that decide each indexable page's content. */
export const PAGE_SOURCES = {
  "/": ["index.html", "app.js"],
  "/about": ["about.html"],
  "/contact": ["contact.html"],
  "/privacy": ["privacy.html"],
  "/help": ["help.html"],
  "/press": ["press.html"],
  // The hash views are painted by app.js from the same shell, so a change to
  // either is a change to every one of them.
  "/current": ["index.html", "app.js"],
  "/alltime": ["index.html", "app.js"],
  "/data": ["index.html", "app.js"],
  "/timeline": ["index.html", "app.js"],
  "/calendar": ["index.html", "app.js"],
  "/suggestions": ["index.html", "app.js"],
  "/submit": ["index.html", "app.js"],
};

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

const check = process.argv.includes("--check");
const meta = buildMeta();
if (!meta.builtAt) {
  console.warn("build-meta: no git history available; keeping the committed stamps.");
  process.exit(0);
}

const next = render(meta);
const current = (() => {
  try { return readFileSync(TARGET, "utf8"); } catch { return ""; }
})();

if (check) {
  if (current !== next) {
    console.error("build-meta: functions/_build-meta.js is stale. Run: node tools/build-meta.mjs");
    process.exit(1);
  }
  console.log(`build-meta: current (${Object.keys(meta.pages).length} pages).`);
} else {
  writeFileSync(TARGET, next);
  console.log(`build-meta: wrote ${Object.keys(meta.pages).length} page stamps.`);
}
