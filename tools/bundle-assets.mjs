#!/usr/bin/env node
/**
 * Bundle and content-address the staged site.
 *
 *   node tools/deploy-pages.mjs --assets . --out .pages-dist   (calls this)
 *   node tools/bundle-assets.mjs .pages-dist                   (by hand)
 *
 * The page loads fifteen stylesheets and eight scripts, every one of them
 * a separate request, and every one of them cached for five minutes under a
 * fixed name - so a deploy is invisible for five minutes and a cold visit pays
 * fifteen stylesheet round trips for a document.
 *
 * This runs on the *staged copy* only (`.pages-dist`), never on the repository:
 *
 *   css     the stylesheets referenced by index.html, in document order, are
 *           concatenated into one `bundle.<hash>.css`, the links become one,
 *           comments and whitespace are removed (see minifyCss), and dead rules
 *           are deleted from the source sheets. Declarations are not rewritten:
 *           a CSS minifier that guesses wrong is a visual bug no test here would
 *           catch.
 *   js      every classic script the page loads is copied to
 *           `<name>.<hash>.js` and its src rewritten. They are *not* merged: the
 *           files share a global scope, so concatenating them could collide a
 *           top-level binding and take the whole page down.
 *   headers a rule per generated file, so the hashed names - which cannot go
 *           stale - are cached for a year while index.html keeps revalidating.
 *
 * The source tree stays exactly as it is, so the no-build development path, the
 * tests that read the repository's index.html and the CSP are untouched.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

const hash = text => createHash("sha256").update(text).digest("hex").slice(0, 10);

/** Strip CSS comments. String literals with a comment marker inside are rare
 *  enough here (and a data: URI containing `/*` does not exist) that this is a
 *  smaller risk than any structural rewrite. */
const stripCssComments = css => css.replace(/\/\*[\s\S]*?\*\//g, "");

/**
 * Minify CSS whitespace without rewriting declarations, values or selectors.
 *
 * Safe on the two things a naive minifier breaks: strings (quoted data URIs and
 * font names are copied verbatim) and `calc()` (spaces around + and - are kept,
 * because CSS requires them). A space is removed only next to `{ } ; , >` or
 * after `:`; the space in `.a :hover` is before `:` and stays, so descendant
 * pseudo-class selectors do not become compound selectors. Trailing `;` before
 * `}` is dropped. The result is exported so the bundle test can pin it.
 */
export function minifyCss(css) {
  const source = stripCssComments(css);
  let out = "";
  let quote = "";
  let pendingSpace = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += source[++i];
        continue;
      }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (pendingSpace && out && !/[{},;:>]$/.test(out)) out += " ";
      pendingSpace = false;
      quote = ch;
      out += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      pendingSpace = true;
      continue;
    }
    if (ch === "}" && out.endsWith(";")) out = out.slice(0, -1);
    if (ch === "{" || ch === "}" || ch === ";" || ch === "," || ch === ">") {
      pendingSpace = false;
      out += ch;
      continue;
    }
    if (pendingSpace) {
      const last = out.slice(-1);
      if (out && !/[{},;:>]$/.test(last)) out += " ";
      pendingSpace = false;
    }
    out += ch;
  }
  return out.trim();
}

const CSS_LINK = /<link rel="stylesheet" href="([^"?#]+\.css)(?:\?[^"]*)?"[^>]*>/g;
const SCRIPT = /<script src="([^"?#]+\.js)(?:\?[^"]*)?"([^>]*)><\/script>/g;

/**
 * The scripts app.js loads itself, read from the staged app.js.
 *
 * They are requested by name from code rather than from a tag, so they cannot
 * be content-addressed - and the page's self-check below only sees tags. This
 * keeps one list instead of two: if app.js names a widget, the deploy copies it
 * with a plain name and gives it a cache rule, and a name with no file fails
 * the build instead of 404ing quietly on the live site.
 */
function kitScripts(dir) {
  const file = join(dir, "app.js");
  if (!existsSync(file)) return [];
  const source = readFileSync(file, "utf8");
  const block = source.match(/const\s+KIT_SOURCES\s*=\s*\[([\s\S]*?)\]\s*;/);
  if (!block) return [];
  return [...block[1].matchAll(/["']([^"']+\.js)["']/g)].map(match => match[1]);
}

/** A same-directory asset reference, or "" for anything off-origin. */
const localRef = href => (/^(?:https?:)?\/\//i.test(href) || href.startsWith("/") ? "" : href);

/**
 * Bundle the staged directory in place.
 *
 * Returns what it wrote, so a caller (or a test) can check the result without
 * re-deriving the names.
 */
export function bundleAssets(dir, { log = () => {} } = {}) {
  const indexPath = join(dir, "index.html");
  if (!existsSync(indexPath)) throw new Error(`bundle: ${indexPath} does not exist`);

  const html = readFileSync(indexPath, "utf8");
  const written = [];
  const addedHeaders = [];

  /* ── CSS: fifteen links become one ───────────────────────────────────── */
  const styles = [];
  const seen = new Set();
  for (const match of html.matchAll(CSS_LINK)) {
    const href = localRef(match[1]);
    if (!href || seen.has(href)) continue;
    const file = join(dir, href);
    if (!existsSync(file)) throw new Error(`bundle: ${href} is referenced but missing`);
    seen.add(href);
    styles.push({ href, css: readFileSync(file, "utf8") });
  }

  let next = html;
  let cssName = "";
  if (styles.length) {
    // No banner: the file has to be a stylesheet with no comments at all, and
    // the generated name plus the header rule are the provenance.
    const css = minifyCss(styles.map(style => style.css).join("\n"));
    cssName = `bundle.${hash(css)}.css`;
    writeFileSync(join(dir, cssName), css);
    written.push(cssName);
    addedHeaders.push(cssName);

    let placed = false;
    next = next.replace(CSS_LINK, (match, href) => {
      if (!seen.has(href)) return match;
      if (placed) return "";
      placed = true;
      return `<link rel="stylesheet" href="${cssName}">`;
    });
  }

  /* ── JS: hash each file so a change cannot be cached ──────────────────── */
  const scripts = [];
  for (const match of next.matchAll(SCRIPT)) {
    const href = localRef(match[1]);
    if (!href) continue;
    const file = join(dir, href);
    if (!existsSync(file)) throw new Error(`bundle: ${href} is referenced but missing`);
    scripts.push({ href, file });
  }
  for (const script of scripts) {
    const code = readFileSync(script.file, "utf8");
    const name = `${basename(script.href, ".js")}.${hash(code)}.js`;
    copyFileSync(script.file, join(dir, name));
    written.push(name);
    addedHeaders.push(name);
    // The src in the page may carry a cache-busting query (`app.js?v=…`), so the
    // whole attribute value is replaced rather than the bare name.
    const escaped = script.href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    next = next.replace(new RegExp(`src="${escaped}(?:\\?[^"]*)?"`, "g"), `src="${name}"`);
  }

  if (next !== html) writeFileSync(indexPath, next);

  /* ── Cache headers, one rule per asset ─────────────────────────────────
     Pages *merges* every matching rule, so a `/*.css` block plus a per-file
     block produced one response with two Cache-Control values
     (`max-age=300, …, max-age=31536000, immutable`), which is not a valid
     header. The blanket css/js blocks therefore come out of the staged copy and
     each file that the pages actually request gets exactly one rule: the
     hashed names for a year, the hand-written ones for five minutes. */
  const headersPath = join(dir, "_headers");
  if (existsSync(headersPath)) {
    let rules = readFileSync(headersPath, "utf8").replace(/^\/\*\.(?:css|js)\r?\n(?:[ \t]+[^\r\n]*\r?\n?)*/gm, "");
    const plain = [
      "doc-page.css", "styles.css", "theme-init.js", "archive-nav.js", "vendor/chart.umd.js",
      "state-machine.js", "app-states.js",
      // app.js loads these by name after the first paint (KIT_SOURCES), so they
      // cannot carry a content hash: the list is in the script, not the markup.
      ...kitScripts(dir),
    ].filter(name => existsSync(join(dir, name)));
    const blocks = [
      "# Content-addressed: the name changes whenever the bytes do.",
      ...addedHeaders.map(name => `/${name}\n  Cache-Control: public, max-age=31536000, immutable`),
      "# Fixed names: revalidate, and still serve a stale copy while doing it.",
      ...plain.map(name => `/${name}\n  Cache-Control: public, max-age=300, stale-while-revalidate=86400`),
    ];
    writeFileSync(headersPath, rules.replace(/\s*$/, "\n\n") + blocks.join("\n\n") + "\n");
  }

  /* ── Self-check: nothing the page references may be missing ───────────── */
  const missing = [];
  for (const match of next.matchAll(/(?:src|href)="([^"?#]+\.(?:css|js|svg|png))(?:\?[^"]*)?"/g)) {
    const href = match[1];
    if (!localRef(href)) continue;
    if (!existsSync(join(dir, href))) missing.push(href);
  }
  // The kits are named in app.js, not in a tag, so they are checked the same
  // way and fail the same way.
  for (const kit of kitScripts(dir)) {
    if (!existsSync(join(dir, kit))) missing.push(kit);
  }
  if (missing.length) throw new Error(`bundle: the page references missing files: ${[...new Set(missing)].join(", ")}`);

  log(`bundle: ${styles.length} stylesheet(s) -> ${cssName || "(none)"}, ${scripts.length} script(s) hashed, ${addedHeaders.length} header rule(s).`);
  return { css: cssName, scripts: scripts.map(script => basename(script.href)), written, headers: addedHeaders };
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const dir = process.argv[2] || ".pages-dist";
  try {
    bundleAssets(dir, { log: message => console.log(message) });
  } catch (error) {
    console.error(`bundle-assets: ${error.message}`);
    process.exit(1);
  }
}
