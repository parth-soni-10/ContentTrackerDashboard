// DESIGN.md and tools/design-rules.mjs are the design contract.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CORE_TOKENS,
  RULES,
  SCALE_TOKENS,
  auditCssFiles,
  auditCssText,
  auditDesign,
  auditHardcodedSpacingFiles,
  auditHardcodedSpacingText,
  auditRadiusFiles,
  auditRadiusText,
  auditSpacingFiles,
  contrastRatio,
  runCheck,
} from "../tools/design-rules.mjs";

test("DESIGN.md exists, carries the identity and every rule id", () => {
  const doc = readFileSync(new URL("../DESIGN.md", import.meta.url), "utf8");
  assert.match(doc, /^# DESIGN\.md/m);
  assert.match(doc, /The Ledger/);
  assert.match(doc, /IBM Carbon/);
  assert.ok(doc.length > 3000, "the design document is substantive");
  for (const token of ["--bg", "--text", "--green", "--success", "--space-1", "--space-6", "--type-body", "--motion-fast", "--on-green"]) {
    assert.ok(doc.includes(token), `DESIGN.md documents ${token}`);
  }
  for (const rule of RULES) {
    assert.ok(doc.includes(rule.id), `DESIGN.md includes rule ${rule.id}`);
  }
});

test("styles.css declares the light and dark core tokens DESIGN.md documents", () => {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  for (const [token, value] of Object.entries(CORE_TOKENS.light)) {
    assert.match(css, new RegExp(`${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:\\s*${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*;`), `light ${token}`);
  }
  for (const [token, value] of Object.entries(CORE_TOKENS.dark)) {
    assert.ok(css.includes(`${token}: ${value};`), `dark ${token}`);
  }
  // The old palette tokens were kept as aliases so the whole site resolves to
  // one palette while the docs name the real values.
  assert.match(css, /html\.dark \{[\s\S]*?--bg: #111815;[\s\S]*?--text: #e8e3d6;/);
});

test("no raw colour literals live outside the :root / html.dark token blocks", () => {
  const violations = auditCssFiles();
  assert.deepEqual(violations, [], `raw colour values found:\n${violations.map(v => `${v.file}:${v.line} ${v.text}`).join("\n")}`);
  // The scanner must actually bite: a fake raw hex in a rule is reported.
  const caught = auditCssText(".x { color: #ff0000; }\n:root { --x: #fff; }\n.y { background: rgba(0,0,0,.5); }", "probe.css");
  assert.equal(caught.length, 2, "the guard flags raw values in rules, not tokens");
});

test("the design check passes and has no doc/token drift", () => {
  const result = runCheck();
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.radiusViolations, []);
  assert.deepEqual(result.spacingViolations, []);
  assert.deepEqual(auditDesign(), []);
  assert.ok(Object.keys(SCALE_TOKENS).length >= 40, "the fine scale tokens are declared");
  assert.deepEqual(result.spacingOneOffs, [], `spacing one-off values remain: ${JSON.stringify(result.spacingOneOffs)}`);
});

test("no hardcoded spacing values live outside the token blocks", () => {
  assert.deepEqual(auditHardcodedSpacingFiles(), []);
  const caught = auditHardcodedSpacingText(".x { padding: 10px 0; margin: 0 auto; gap: var(--space-2, 10px); }", "probe.css");
  assert.equal(caught.length, 1, "a token-scale spacing literal is caught; 0, auto and a var() fallback are not");
  assert.equal(caught[0].match, "10px");
  const repeated = auditHardcodedSpacingText(".a { margin-top: 17px; } .b { padding-left: 17px; } .c { gap: 17px; }", "probe.css");
  assert.equal(repeated.length, 3, "a raw spacing value repeated three times is caught before it has a token");
  assert.deepEqual(auditHardcodedSpacingText(".a { margin: -1.5px 0; padding: 0 62px; }", "probe.css"), [], "true one-offs stay allowed");
});

test("no raw radius literals live outside the token blocks", () => {
  assert.deepEqual(auditRadiusFiles(), []);
  const caught = auditRadiusText(".x { border-radius: 9px; }\n:root { --r-9: 9px; }", "probe.css");
  assert.equal(caught.length, 1, "the guard flags a raw radius in a rule, not a token");
});

test("body and secondary text tokens meet 4.5:1 on the real surfaces in both themes", () => {
  const tokens = { ...CORE_TOKENS.light, ...CORE_TOKENS.dark };
  for (const [theme, group] of Object.entries({ light: CORE_TOKENS.light, dark: CORE_TOKENS.dark })) {
    for (const fg of ["--text", "--text-mid", "--text-soft"]) {
      for (const bg of ["--bg", "--surface", "--surface-soft"]) {
        const ratio = contrastRatio(group[fg] || tokens[fg], group[bg] || tokens[bg]);
        assert.ok(ratio >= 4.5, `${theme} ${fg} on ${bg} is ${ratio.toFixed(2)}:1, under 4.5:1`);
      }
    }
  }
  for (const [theme, group] of Object.entries({ light: CORE_TOKENS.light, dark: CORE_TOKENS.dark })) {
    const ratio = contrastRatio(group["--text-mid"], group["--border"]);
    assert.ok(ratio >= 4.5, `${theme} --text-mid on the treemap --border ground is ${ratio.toFixed(2)}:1, under 4.5:1`);
  }
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /\.tm-empty \{[^}]*color: var\(--text-mid\) !important;/,
    "the treemap empty state uses the secondary ink on its --border ground");
  assert.match(css, /\.taste-map \.taste-bubble \{[^}]*width: var\(--control-h\);[^}]*height: var\(--control-h\);/,
    "the taste map buttons use the 44px control height as their target");
  assert.match(css, /\.goal-edit \.stp \.stp-btn \{[^}]*width: var\(--control-h\);[^}]*height: var\(--control-h\);/,
    "the goal stepper buttons use the 44px control height");
  assert.match(css, /\.goal-edit \.stp \{[^}]*--stp-unit-ink: var\(--text-mid\);/,
    "the goal stepper unit uses the secondary ink, not a washed currentColor mix");
  assert.match(css, /\.timeline \.tlc-count \{ color: var\(--text\);/,
    "the one measured contrast failure (tlc-count at 3.44:1 on green-pale) uses the primary ink");
  assert.match(css, /--control-h: 44px;/, "the shared control height is the 44px touch target");
  assert.match(css, /\.cal-credits a \{[^}]*min-width: 24px;/);
  const timelineCss = readFileSync(new URL("../timeline-calendar.css", import.meta.url), "utf8");
  assert.match(timelineCss, /\.tlc-trigger \{[^}]*min-height: var\(--control-h\);/);
});
