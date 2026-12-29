#!/usr/bin/env node
/**
 * The Ledger design rules, in one reusable module.
 *
 * DESIGN.md is the human-readable contract. This file is the machine-readable
 * half of it: the token values the stylesheet must declare and the checks the
 * site runs against the CSS. It follows the token layering IBM Carbon uses in
 * its design system - base tokens, then component tokens, then page rules - but
 * the values are this site's own Ledger palette, type scale, spacing and motion,
 * never a second palette.
 *
 *   import { auditCssFiles, CORE_TOKENS, RULES } from './tools/design-rules.mjs';
 *
 *   node tools/design-rules.mjs --check
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Base tokens that every page depends on. Values match styles.css exactly. */
export const CORE_TOKENS = {
  light: {
    "--bg": "#f1eee6",
    "--surface": "#f7f3ea",
    "--surface-soft": "#e8e3d6",
    "--green": "#b9442a",
    "--green-mid": "#a83a22",
    "--border": "#cdc6b6",
    "--border-mid": "#b9b09d",
    "--text": "#1b1a16",
    "--text-mid": "#4a4439",
    "--text-soft": "#655f53",
    "--red": "#a83a22",
    "--success": "#2f5d4a",
    "--on-green": "#fff",
    "--card-edge": "transparent",
    "--accent": "var(--green)",
    "--accent-ink": "#a83a22",
    "--serif": '"Newsreader", "Newsreader Fallback", serif',
    "--ui": '"Bricolage Grotesque", sans-serif',
    "--type-body": "16px",
    "--type-label": "12px",
    "--type-caption": "13px",
    "--type-h2": "28px",
    "--type-h3": "20px",
    "--space-1": "8px",
    "--space-2": "16px",
    "--space-3": "24px",
    "--space-4": "32px",
    "--space-5": "48px",
    "--space-6": "64px",
    "--frame": "1360px",
    "--gutter": "32px",
    "--nav-h": "68px",
    "--control-h": "44px",
    "--r": "0",
    "--r-6": "6px",
    "--r-10": "10px",
    "--r-pill": "999px",
    "--r-circle": "50%",
    "--motion-fast": "160ms",
    "--motion-slow": "650ms",
  },
  dark: {
    "--bg": "#111815",
    "--surface": "#18211d",
    "--surface-soft": "#202b26",
    "--green": "#cf9278",
    "--green-mid": "#dba58f",
    "--border": "#33413a",
    "--border-mid": "#46564e",
    "--text": "#e8e3d6",
    "--text-mid": "#c3beb1",
    "--text-soft": "#9f9b8f",
    "--red": "#d99a86",
    "--success": "#8fbea6",
    "--on-green": "#111815",
    "--on-success": "#111815",
    "--on-danger": "#111815",
    "--accent-ink": "#dba58f",
    "--nav-bg": "#0c1210",
    "--card-edge": "rgba(232,227,214,.14)",
  },
};

/** The rules every new component is checked against, mirrored in DESIGN.md. */
export const RULES = [
  { id: "colour", rule: "Body text at least 4.5:1 and large text at least 3:1 on the real rendered background." },
  { id: "accent", rule: "One rust accent for the main action and the current selection; other colours only signal something to act on, and never colour alone." },
  { id: "text-scale", rule: "Three text shades: --text (primary), --text-mid (secondary), --text-soft (muted). No visible text under 12px." },
  { id: "spacing", rule: "One spacing rhythm: 4/8/16/24px inside groups, 32/48/64px between groups; gaps inside a group stay smaller than gaps between groups." },
  { id: "icons", rule: "One SVG icon set at one size per context and one stroke width, picked by meaning; emoji are never used as icons." },
  { id: "states", rule: "Every component designs hover, focus, disabled, loading, error, empty and success states." },
  { id: "space", rule: "Reserve layout space so content arrival does not shift the page (CLS under 0.1)." },
  { id: "access", rule: "Visible focus rings, 44px touch targets (24px minimum for inline links), labels on icon buttons, sequential heading levels." },
  { id: "stress", rule: "Every screen is checked with long names, zero items and many items." },
  { id: "tokens", rule: "Colours, spacing and radius come from tokens; tools/design-rules.mjs --check fails on raw values." },
  { id: "dark", rule: "Dark mode uses the tinted night tokens, never pure #000/#fff, and keeps text at 4.5:1 or more." },
];

/** Remove comments and url(...) values before scanning for raw colours. */
function stripForScan(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/url\([^)]*\)/g, "url()");
}

/**
 * Find raw colour literals outside the two token blocks (:root and html.dark).
 * Returns [{ line, text, match }]. Selectors such as #app are not colour
 * literals because the pattern requires a full hex token after a value boundary.
 */
export function auditCssText(css, name = "styles.css") {
  const violations = [];
  const lines = stripForScan(css).split(/\r?\n/);
  let depth = 0;
  let tokenDepth = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    const opensToken = /^(:root|html\.dark)\s*\{/.test(trimmed);
    if (opensToken) tokenDepth = depth;
    const outsideTokens = tokenDepth === -1;
    if (outsideTokens) {
      // Iterate matches to avoid flagging IDs like #app; a colour literal is
      // preceded by whitespace, a colon, a comma, a paren or the start.
      const re = /(?:^|[\s:,()])(#[0-9a-fA-F]{3,8}\b|(?:rgb|hsl)a?\([^)]*\))/g;
      let match;
      while ((match = re.exec(line))) {
        violations.push({ file: name, line: index + 1, match: match[1], text: trimmed.slice(0, 160) });
      }
    }
    for (const ch of line) {
      if (ch === "{") depth += 1;
      if (ch === "}") {
        depth -= 1;
        if (tokenDepth !== -1 && depth === tokenDepth) tokenDepth = -1;
      }
    }
  }
  return violations;
}

/** Audit every top-level stylesheet (and given extra files) for raw colours. */
export function auditCssFiles(root = ROOT, extraFiles = []) {
  const files = readdirSync(root).filter(name => name.endsWith(".css"));
  const all = [...new Set([...files, ...extraFiles])];
  return all.flatMap(file => auditCssText(readFileSync(join(root, file), "utf8"), file));
}

/**
 * Find raw non-zero radius values outside the :root / html.dark token blocks.
 * `border-radius: 0`, `var(--r-6)` and component hooks that resolve to tokens
 * are allowed; a literal that was not replaced by a token is reported.
 */
export function auditRadiusText(css, name = "styles.css") {
  const violations = [];
  const lines = stripForScan(css).split(/\r?\n/);
  let depth = 0;
  let tokenDepth = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    const opensToken = /^(:root|html\.dark)\s*\{/.test(trimmed);
    if (opensToken) tokenDepth = depth;
    if (tokenDepth === -1) {
      const re = /(?:^|[;{\s])((?:--[a-z0-9-]*radius|border-radius)\s*:\s*([^;!}]+))/g;
      let match;
      while ((match = re.exec(line))) {
        const value = match[2].trim();
        if (/\b(?:[1-9]\d*|\d*\.\d+)(?:px|%)\b/.test(value) && !value.includes("var(")) {
          violations.push({ file: name, line: index + 1, match: value, text: trimmed.slice(0, 160) });
        }
      }
    }
    for (const ch of line) {
      if (ch === "{") depth += 1;
      if (ch === "}") {
        depth -= 1;
        if (tokenDepth !== -1 && depth === tokenDepth) tokenDepth = -1;
      }
    }
  }
  return violations;
}

export function auditRadiusFiles(root = ROOT, extraFiles = []) {
  const files = readdirSync(root).filter(name => name.endsWith(".css"));
  const all = [...new Set([...files, ...extraFiles])];
  return all.flatMap(file => auditRadiusText(readFileSync(join(root, file), "utf8"), file));
}

/**
 * Flag spacing declarations whose px literals are outside the small scale
 * (4/8/16/24/32/48/64). Reported for the UI pass rather than failed: the
 * existing sheets carry one-off values that are named in the report.
 */
export function auditSpacingFiles(root = ROOT) {
  const files = readdirSync(root).filter(name => name.endsWith(".css"));
  const scale = new Set([0, 4, 8, 16, 24, 32, 48, 64]);
  const findings = [];
  for (const file of files) {
    const lines = stripForScan(readFileSync(join(root, file), "utf8")).split(/\r?\n/);
    lines.forEach((line, index) => {
      const re = /(?:^|[;{\s])((?:gap|row-gap|column-gap|padding(?:-[a-z]+)?|margin(?:-[a-z]+)?)\s*:\s*([^;!}]+))/g;
      let match;
      while ((match = re.exec(line))) {
        for (const px of match[2].matchAll(/\b(\d+(?:\.\d+)?)px\b/g)) {
          if (!scale.has(Number(px[1]))) {
            findings.push({ file, line: index + 1, property: match[1].split(":")[0].trim(), value: px[0] });
          }
        }
      }
    });
  }
  return findings;
}

/** WCAG contrast ratio between two hex colours. */
export function contrastRatio(hexA, hexB) {
  const luminance = hex => {
    const clean = hex.replace("#", "");
    const full = clean.length === 3 ? clean.split("").map(ch => ch + ch).join("") : clean;
    const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255)
      .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [luminance(hexA), luminance(hexB)].sort((a, b) => b - a);
  return (x + 0.05) / (y + 0.05);
}

/** Verify styles.css declares the core tokens and DESIGN.md documents them. */
export function auditDesign(root = ROOT) {
  const css = readFileSync(join(root, "styles.css"), "utf8");
  const darkStart = css.indexOf("html.dark {");
  const lightBlock = darkStart > -1 ? css.slice(0, darkStart) : css;
  const darkBlock = darkStart > -1 ? css.slice(darkStart, css.indexOf("\n}", darkStart) + 2) : "";
  const problems = [];
  for (const [token, value] of Object.entries(CORE_TOKENS.light)) {
    if (!new RegExp(`${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:\\s*${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*;`).test(lightBlock)) {
      problems.push(`styles.css is missing ${token}: ${value}`);
    }
  }
  for (const [token, value] of Object.entries(CORE_TOKENS.dark)) {
    if (!new RegExp(`${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:\\s*${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*;`).test(darkBlock)) {
      problems.push(`html.dark is missing ${token}: ${value}`);
    }
  }
  const designPath = join(root, "DESIGN.md");
  if (!existsSync(designPath)) {
    problems.push("DESIGN.md is missing at the repository root");
  } else {
    const doc = readFileSync(designPath, "utf8");
    for (const token of ["--bg", "--text", "--green", "--success", "--space-1", "--space-6", "--type-body", "--motion-fast", "--on-green"]) {
      if (!doc.includes(token)) problems.push(`DESIGN.md does not document ${token}`);
    }
    for (const rule of RULES) {
      if (!doc.includes(rule.id)) problems.push(`DESIGN.md does not include rule ${rule.id}`);
    }
  }
  return problems;
}

export function runCheck(root = ROOT) {
  const violations = auditCssFiles(root);
  const radiusViolations = auditRadiusFiles(root);
  const spacingOneOffs = auditSpacingFiles(root);
  const problems = auditDesign(root);
  return {
    violations,
    radiusViolations,
    spacingOneOffs,
    problems,
    ok: violations.length === 0 && radiusViolations.length === 0 && problems.length === 0,
  };
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const result = runCheck(ROOT);
  if (process.argv.includes("--check")) {
    if (!result.ok) {
      for (const problem of result.problems) console.error(`design: ${problem}`);
      for (const v of result.violations) console.error(`design: raw colour in ${v.file}:${v.line} (${v.match}) ${v.text}`);
      for (const v of result.radiusViolations) console.error(`design: raw radius in ${v.file}:${v.line} (${v.match}) ${v.text}`);
      process.exit(1);
    }
    console.log(`design check passed: ${RULES.length} rules, core tokens match styles.css, 0 raw colour values and 0 raw radius values outside token blocks; ${result.spacingOneOffs.length} spacing one-off value(s) flagged for the UI pass`);
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
}
