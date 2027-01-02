// The dark-mode finish pass: tinted night paper, elevation by lightness, softened
// semantic colours, dimmed nav/photos, card top edges and the hero photo wash.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { contrastRatio } from "../tools/design-rules.mjs";

const read = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const css = read("styles.css");
const darkBlock = css.slice(css.indexOf("html.dark {"), css.indexOf("\n}", css.indexOf("html.dark {")) + 2);
const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf("\n}", css.indexOf(":root {")) + 2);
const darkToken = name => {
  const match = new RegExp(`${name}:\\s*([^;]+);`).exec(darkBlock);
  assert.ok(match, `dark token ${name} exists`);
  return match[1].trim();
};
// Resolve a dark-theme token through its var() alias and the :root fallback,
// so component hooks (--sc-sheet-ink, --sr-ink) are checked at their real value.
const resolvedDarkToken = name => {
  const raw = (new RegExp(`${name}:\\s*([^;]+);`).exec(darkBlock) || new RegExp(`${name}:\\s*([^;]+);`).exec(rootBlock))?.[1].trim();
  assert.ok(raw, `token ${name} exists in :root or html.dark`);
  const alias = /^var\((--[a-z0-9-]+)\)$/.exec(raw);
  return alias ? resolvedDarkToken(alias[1]) : raw;
};

test("the dark theme exists and its night paper is tinted, not neutral black", () => {
  assert.ok(darkBlock.length > 100, "the site has a dark theme block");
  const bg = darkToken("--bg");
  assert.equal(bg, "#111815");
  const [r, g, b] = [1, 3, 5].map(i => parseInt(bg.slice(i, i + 2), 16));
  assert.ok(g > r || b > r, "the near-black ground carries a green/blue tint");
  assert.notEqual(bg, "#000000");
  assert.notEqual(bg, "#111111");
  assert.match(css, /html\.dark body \{ background: var\(--bg\); \}/);
  assert.match(read("index.html"), /content="#111815"/, "the browser theme-color follows the tinted paper");
});

test("night text is around 90% white and every semantic text colour clears 4.5:1 on every dark surface", () => {
  const text = darkToken("--text");
  assert.equal(text, "#e8e3d6");
  assert.notEqual(text.toLowerCase(), "#ffffff");
  // Every ground the dark pages actually paint: paper, raised surfaces, the
  // dimmer nav, and all seven tinted header/component pale grounds.
  const surfaces = [
    "--bg", "--surface", "--surface-soft", "--paper-deep", "--nav-bg",
    "--green-pale", "--red-pale", "--gold-pale", "--blue-pale",
    "--rust-pale", "--plum-pale", "--teal-pale",
  ];
  const inks = ["--text", "--text-mid", "--text-soft", "--red", "--success", "--green", "--green-mid", "--accent-ink"];
  for (const fg of inks) {
    for (const bg of surfaces) {
      const ratio = contrastRatio(resolvedDarkToken(fg), resolvedDarkToken(bg));
      assert.ok(ratio >= 4.5, `dark ${fg} (${resolvedDarkToken(fg)}) on ${bg} (${resolvedDarkToken(bg)}) is ${ratio.toFixed(2)}:1`);
    }
  }
  // Solid fills and the component hooks resolve to readable pairs too.
  const pairs = [
    ["--on-green", "--green"], ["--on-success", "--success"], ["--on-danger", "--red"],
    ["--sc-sheet-ink", "--sc-sheet-bg"], ["--sc-sheet-muted", "--sc-sheet-bg"],
    ["--sc-sheet-on-accent", "--sc-sheet-accent"],
    ["--sr-ink", "--sr-surface-bg"], ["--sr-ink", "--sr-pane-bg"], ["--sr-danger-ink", "--sr-danger-bg"],
  ];
  for (const [fg, bg] of pairs) {
    const ratio = contrastRatio(resolvedDarkToken(fg), resolvedDarkToken(bg));
    assert.ok(ratio >= 4.5, `dark ${fg} on ${bg} is ${ratio.toFixed(2)}:1, under 4.5:1`);
  }
  // Softened, not the old saturated pastels.
  assert.equal(darkToken("--success"), "#8fbea6");
  assert.equal(darkToken("--red"), "#d99a86");
  assert.equal(darkToken("--green"), "#cf9278");
});

test("elevation, dimmed nav, card edges, image dimming and lighter headings are shared rules", () => {
  const lum = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  assert.ok(lum(darkToken("--surface")) > lum(darkToken("--bg")), "sheets/surfaces are lighter than the page");
  assert.ok(lum(darkToken("--surface-soft")) > lum(darkToken("--surface")), "hover/inset ground is a step lighter");
  assert.ok(lum(darkToken("--nav-bg")) < lum(darkToken("--bg")), "the nav is dimmer than the main paper");
  assert.equal(darkToken("--sc-sheet-bg"), "var(--surface)", "the slide sheet lifts above the page");
  assert.match(css, /html\.dark nav \{ background: var\(--nav-bg\) !important;/);
  assert.match(css, /html\.dark \.glide-select__menu \{ background: var\(--surface\) !important; \}/);
  assert.match(css, /html\.dark \.cal-drawer-panel \{ background: var\(--surface\) !important; \}/);
  assert.match(css, /html\.dark body \.page-header \{ background: var\(--ph-bg, var\(--surface\)\) !important; \}/,
    "the dark header band must outrank the late Ledger background rule");
  assert.match(css, /html\.dark \.data-filters \{ background: var\(--surface\) !important; \}/,
    "the data filters lift to the dark surface");
  assert.match(css, /html\.dark \.ac-tip \{ background: var\(--surface\) !important; \}/,
    "the chart tooltip lifts to the dark surface");
  assert.match(css, /\.sc-sheet \{[^}]*background: var\(--sc-sheet-bg\) !important;/,
    "the slide sheet keeps the shared sheet hook instead of the page ground");
  assert.match(css, /--card-edge: rgba\(232,227,214,\.14\);/);
  assert.match(css, /html\.dark \.rw-card \{ box-shadow: inset 0 1px 0 var\(--card-edge\); \}/, "the shelf keeps its card top edge without forcing a value");
  assert.match(css, /html\.dark \.info-card,[\s\S]*?html\.dark \.sugg-mood \{ box-shadow: inset 0 1px 0 var\(--card-edge\) !important;/);
  assert.match(css, /html\.dark \.cal-thumb,[\s\S]*?filter: brightness\(\.9\);/);
  assert.match(css, /html\.dark \.readme-hero h1,[\s\S]*?font-weight: 400 !important;/);
});

test("the newest-watch photo washes into the shared hero behind a scrim", () => {
  const readme = read("views/readme.js");
  assert.match(readme, /class="readme-hero-photo" aria-hidden="true"/);
  assert.match(readme, /class="hero-photo"/);
  assert.match(readme, /readme-hero\$\{latest \? ' has-photo' : ''\}/);
  assert.match(readme, /document\.querySelector\('\.readme-hero'\)/);
  assert.match(css, /\.readme-hero-photo \{[^}]*filter: blur\(28px\)/);
  assert.match(css, /\.readme-hero-photo::after \{[^}]*linear-gradient\(90deg, var\(--bg\) 0%, color-mix\(in srgb, var\(--bg\) 91%, transparent\)/);
  assert.match(css, /\.readme-hero-photo \.placeholder \{ display: none; \}/);
});
