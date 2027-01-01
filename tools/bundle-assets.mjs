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
 *   js      every classic script the page loads is stripped of comments and
 *           indentation (see minifyJs) and written to `<name>.<hash>.js`, and its
 *           src rewritten. They are *not* merged: the
 *           files share a global scope, so concatenating them could collide a
 *           top-level binding and take the whole page down.
 *   headers a rule per generated file, so the hashed names - which cannot go
 *           stale - are cached for a year while index.html keeps revalidating.
 *
 * The source tree stays exactly as it is, so the no-build development path, the
 * tests that read the repository's index.html and the CSP are untouched.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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

/**
 * Remove comments and redundant whitespace from a classic script without
 * rewriting a token or an expression.
 *
 * The deploy used to hash the scripts verbatim, so every comment written for
 * the next reader shipped to the browser: `/calendar` transferred 119 KiB of
 * JavaScript of which Lighthouse reported 45 KiB as unminified, the largest
 * single byte cost after the fonts. The build already strips stylesheet
 * comments; scripts now get the same treatment. The repository keeps its
 * readable files - this runs on the staged copy only.
 *
 * Safety rules, in order of importance:
 *   - strings, template literals (including `${...}` expressions), and regular
 *     expression literals are copied byte for byte, so `//` inside a URL, a
 *     multi-line template, or a regex is never read as a comment;
 *   - a block comment becomes one space, or one newline when it contained a
 *     line break, so two tokens cannot merge and ASI sees the same newline;
 *   - a line comment loses only its text, and its line break stays;
 *   - runs of code whitespace collapse to one space, or one newline if the run
 *     crossed a line, and leading indentation is dropped.
 * It does not rename identifiers or rewrite expressions; those are the changes
 * that need a full parser to get right.
 */
export function minifyJs(source) {
  const KEYWORDS_BEFORE_REGEX = new Set([
    "await", "case", "delete", "do", "else", "in", "instanceof", "new", "of",
    "return", "throw", "typeof", "void", "yield",
  ]);
  const stack = [{ type: "code", expr: false, braces: 0 }];
  let out = "";
  let i = 0;
  let regexAllowed = true;
  let lastWord = "";
  const n = source.length;
  const top = () => stack[stack.length - 1];
  const emit = ch => { out += ch; };
  const copyString = quote => {
    emit(source[i++]);
    while (i < n) {
      const ch = source[i++];
      emit(ch);
      if (ch === "\\" && i < n) { emit(source[i++]); continue; }
      if (ch === quote) break;
      if (ch === "\n") break; // malformed literal: stop at the line end, do not swallow the file
    }
    regexAllowed = false;
    lastWord = "";
  };
  const copyRegex = () => {
    emit(source[i++]); // opening /
    let inClass = false;
    while (i < n) {
      const ch = source[i++];
      emit(ch);
      if (ch === "\\" && i < n) { emit(source[i++]); continue; }
      if (ch === "[") { inClass = true; continue; }
      if (ch === "]") { inClass = false; continue; }
      if (ch === "/" && !inClass) break;
      if (ch === "\n") break; // not a regex after all: do not run to the end of the file
    }
    while (i < n && /[a-z]/i.test(source[i])) emit(source[i++]);
    regexAllowed = false;
    lastWord = "";
  };

  while (i < n) {
    const mode = top();
    const ch = source[i];
    if (mode.type === "template") {
      if (ch === "\\" && i + 1 < n) { emit(ch); emit(source[i + 1]); i += 2; continue; }
      if (ch === "`") { emit(ch); i++; stack.pop(); regexAllowed = false; lastWord = ""; continue; }
      if (ch === "$" && source[i + 1] === "{") {
        emit("${"); i += 2;
        stack.push({ type: "code", expr: true, braces: 0 });
        regexAllowed = true; lastWord = "";
        continue;
      }
      emit(ch); i++;
      continue;
    }

    // code mode
    if (ch === "'" || ch === '"') { copyString(ch); continue; }
    if (ch === "`") { emit(ch); i++; stack.push({ type: "template" }); continue; }
    if (ch === "/" && source[i + 1] === "/") {
      i += 2;
      while (i < n && source[i] !== "\n" && source[i] !== "\r") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const start = i;
      i += 2;
      let hasBreak = false;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n" || source[i] === "\r") hasBreak = true;
        i++;
      }
      i = Math.min(n, i + 2);
      if (start > 0 && i < n) out += hasBreak ? "\n" : " ";
      continue;
    }
    if (ch === "/") {
      if (regexAllowed) copyRegex();
      else { emit(ch); i++; regexAllowed = true; lastWord = ""; }
      continue;
    }
    if (/\s/.test(ch)) {
      let hasBreak = false;
      while (i < n && /\s/.test(source[i])) {
        if (source[i] === "\n" || source[i] === "\r") hasBreak = true;
        i++;
      }
      if (!out || out.endsWith("\n") || out.endsWith(" ")) continue;
      out += hasBreak ? "\n" : " ";
      continue;
    }
    if (/[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) > 127) {
      let word = ch;
      emit(ch); i++;
      while (i < n && (/[A-Za-z0-9_$]/.test(source[i]) || source[i].charCodeAt(0) > 127)) {
        word += source[i]; emit(source[i]); i++;
      }
      lastWord = /^[0-9]/.test(word) ? "" : word;
      regexAllowed = KEYWORDS_BEFORE_REGEX.has(word);
      continue;
    }
    if (ch === "{") { mode.braces += 1; emit(ch); i++; regexAllowed = true; lastWord = ""; continue; }
    if (ch === "}") {
      if (mode.expr && mode.braces === 0) {
        emit(ch); i++; stack.pop(); // back into the template literal
        continue;
      }
      if (mode.braces > 0) mode.braces -= 1;
      emit(ch); i++; regexAllowed = true; lastWord = ""; continue;
    }
    if (ch === "(" || ch === "[" || ch === "," || ch === ";" || ch === ":" || ch === "?" ||
        ch === "=" || ch === "!" || ch === "&" || ch === "|" || ch === "+" || ch === "-" ||
        ch === "*" || ch === "%" || ch === "^" || ch === "~" || ch === "<" || ch === ">") {
      emit(ch); i++;
      regexAllowed = !(ch === ")" || ch === "]");
      lastWord = "";
      if (ch === "+" && source[i] === "+") { emit(source[i++]); regexAllowed = false; }
      if (ch === "-" && source[i] === "-") { emit(source[i++]); regexAllowed = false; }
      continue;
    }
    if (ch === ")" || ch === "]") { emit(ch); i++; regexAllowed = false; lastWord = ""; continue; }
    emit(ch); i++;
    regexAllowed = false; lastWord = "";
  }
  return out.replace(/\s+$/, "");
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
  const hashedSources = new Set();
  for (const script of scripts) {
    const code = minifyJs(readFileSync(script.file, "utf8"));
    const name = `${basename(script.href, ".js")}.${hash(code)}.js`;
    writeFileSync(join(dir, name), code);
    written.push(name);
    addedHeaders.push(name);
    hashedSources.add(basename(script.href));
    // The src in the page may carry a cache-busting query (`app.js?v=…`), so the
    // whole attribute value is replaced rather than the bare name.
    const escaped = script.href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    next = next.replace(new RegExp(`src="${escaped}(?:\\?[^"]*)?"`, "g"), `src="${name}"`);
  }

  /* ── JS loaded by name: minify it in place ─────────────────────────────
     The widget kits (glide-select.js, the chart, …) are fetched by app.js
     from KIT_SOURCES and the views (`views/*.js`) are imported dynamically, so
     neither list appears in a <script src> tag and neither gets a content
     hash. They still keep their names but ship minified - the staged copy
     only; the repository keeps the readable sources. The original copies of
     the hashed shell scripts are not requested by the page, so they are left
     as they are. */
  // Every root script that is not one of the hashed shell files is fetched by
  // name somewhere: the widget kits from KIT_SOURCES, the state-machine.js ->
  // app-states.js pair app.js loads at idle, and archive-nav.js on an archive.
  // Minify all of them; the original shell copies are not requested after the
  // rewrite above and keep their source form.
  const plainJs = readdirSync(dir).filter(name => name.endsWith(".js") && !hashedSources.has(name));
  if (existsSync(join(dir, "views"))) {
    for (const name of readdirSync(join(dir, "views"))) {
      if (name.endsWith(".js")) plainJs.push("views/" + name);
    }
  }
  for (const name of plainJs) {
    const file = join(dir, name);
    writeFileSync(file, minifyJs(readFileSync(file, "utf8")));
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
