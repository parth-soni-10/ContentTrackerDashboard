# UI quality pass - 11 strong anti-slop rules

Scope: one UI quality pass on the real code and rendered screens of
Content Tracker, keeping the Ledger look and its Carbon-style tokens. No new
pages or options. JS splitting/TBT, render-blocking/unused CSS, print output
and the clipped calendar title are out of scope and untouched.

Baseline: live `https://contenttrackerdashboard.pages.dev` at `4ba5ce5`.
After: production stage built from this branch (`bundle.6cf121600c.css`), served
locally with the live data endpoints. Live after-merge checks are reported in
the PR and reply.

## Rule verdicts

| # | Rule | Before | After |
| ---: | --- | --- | --- |
| 1 | Contrast 4.5:1 body / 3:1 large on rendered grounds | **fail**: 2 axe violations, `.treemap > .tm-empty` on `/current` 1280 (3.72:1 light, 3.86:1 dark in the 35-point audit; re-measured 3.73:1 / 3.86:1). Axe also found `.stp-unit` `hrs` at 4.08:1 on the goal stepper. | **pass**: `.tm-empty` 5.67:1 light / 5.78:1 dark; `.stp-unit` 8.32:1 light / 9.71:1 dark; 32 axe runs, 0 violations. |
| 2 | One accent for main action/current selection; other colours only for action; never colour alone | pass: `--green` drives the active tab/selection and main actions; selections also carry ink/weight/border and text labels; chart/platform colours encode data. | no change |
| 3 | Three neutral text shades | pass: `--text`, `--text-mid`, `--text-soft`; 0 raw colour literals outside token blocks. | no change; new uses of `--text-mid` for the treemap empty text and stepper unit. Known type steps and line-height pairs left alone (see below). |
| 4 | Small spacing scale; inner gaps < group gaps; flag one-offs | **fail**: `design-rules --check` flagged 11 spacing one-offs. | **pass**: 0 one-offs; inner/group rhythm unchanged. |
| 5 | One icon set, one size/stroke, meaning, no emoji as icons | pass for the shared UI icon set: one inline symbol sprite (`ic()`, all `stroke-width="1.6"`), no emoji-only control. Inline brand/theme/footer marks and the `★`/`✓` rating/status glyphs were left as chosen marks. | no change |
| 6 | Hover, focus, disabled, loading, error, empty, success states | pass: existing state rules and tests; failed reads name the failure and offer retry. | no change; nearest-point hover/focus/disabled states for the taste map keep visible dots, hover ring and focus ring. |
| 7 | Reserve space; one skeleton; no empty-state flash | pass: prior CLS max 0.0032; loading line reserved; no new shift. | no change; `/alltime` page height stays 4583px at 390. |
| 8 | Focus rings, 44px touch targets, icon-button labels, heading order | **fail** on touch targets: 390 light `/alltime` had 400 bubbles at 8.5-17px; home goal stepper was 27px buttons and a 64.9x18.7px value. Focus rings, labels and headings were already passing. | **pass**: all 400 bubbles 44x44px, visible dots stay 8.5-17px; goal stepper buttons 44x44px and value 64.9x44px. |
| 9 | Stress with long names, zero items, many items | pass: 400-title map measured; long/empty/many fixtures covered by the existing browser suite. | pass; new guard exercises the map and the tap path. |
| 10 | Colour, spacing, radius in tokens; build check fails raw values | pass for raw colour/radius/hardcoded spacing; 11 one-offs flagged for this pass. | **pass**: 0 raw values and 0 spacing one-offs; `design-rules --check` exits 0. |
| 11 | Screenshot/critique the worst screen; count tells; turn repeated fixes into a rule/guard | 400 tiny targets on `/alltime` 390; 2 contrast failures; 11 spacing one-offs. | 0 tiny targets, 0 contrast failures, 0 spacing one-offs; guards added (below). |

## Real before / after numbers

| Measure | Before | After |
| --- | --- | --- |
| `.tm-empty` light (`#655f53` -> `#4a4439` on `#cdc6b6`) | 3.73:1 | 5.67:1 |
| `.tm-empty` dark (`#9f9b8f` -> `#c3beb1` on `#33413a`) | 3.86:1 | 5.78:1 |
| Goal stepper `hrs` unit | axe 4.08:1 (existing `color-mix` 58%, missed by the earlier axe run) | 8.32:1 light / 9.71:1 dark (`--text-mid`) |
| Taste-map bubble targets, `/alltime` 390, light and dark | 400 of 400 under 44px; 8.5-17px | 400 of 400 at 44x44px |
| Taste-map visible dot size | 8.5-17px | 8.5-17px (unchanged) |
| Taste-map lane heights and page height, `/alltime` 390 | rows 376/284/261/192/192/123/169/100/100; page 4583px; 0px sideways | identical rows; page 4583px; 0px sideways |
| Taste-map tap target test | - | blocked dense bubble "Challengers" opens `/data?search=Challengers`; "Succession" opens `/data?search=Succession`; fixture guard opens "Alpha" |
| Goal stepper buttons | 27x27px | 44x44px |
| Goal stepper value | 64.9x18.7px | 64.9x44px |
| Goal stepper row height | 48px | 50px (static, no shift) |
| Spacing one-offs in `design-rules --check` | 11 | 0 |
| axe-core 4.10.2, 8 routes x 390/1280 x light/dark | 2 violations (`.tm-empty`; 2,365 contrast passes / 842 incomplete in the 35-point audit) | **32 runs, 0 violations**; 7,006 contrast passes, 1,876 incomplete (gradient/image grounds axe cannot compute) |

The 35-point audit sampled 30 taste-map bubbles at 10.4-11.5px. This pass
measured every rendered bubble on the full 400-title page: 400 bubbles,
8.5-17px before. All 400 were below 44px.

### Spacing one-offs fixed

| File | Before | After |
| --- | --- | --- |
| `date-picker.css` today dot | `margin-left: -1.5px` | `calc(var(--space-3px) / -2)` (same size) |
| `slide-commit.css` label inset | `padding: 0 62px` | `0 var(--space-6)` (64px) |
| `slide-commit.css` knob centring | `margin-top: -23px` | `top: 50%; transform: translateY(-50%)` (same position) |
| `slide-commit.css` small knob | `margin-top: -22px` | removed; same transform centres the 44px knob |
| `styles.css` icon-card gap | `gap: 13px` | `var(--space-12px)` |
| `styles.css` spin button | `padding: 13px` | `var(--space-12px)` |
| `styles.css` admin edit row | `margin: -2px ...` | `calc(var(--space-2px) * -1) ...` (same) |
| `styles.css` page header | `padding: 34px ...` | `var(--space-4) ...` (32px) |
| `styles.css` hero top clamp max | `72px` | `var(--space-6)` (64px) |
| `styles.css` hero bottom clamp max | `42px` | `var(--space-44px)` (44px) |
| `styles.css` brand dot | `margin-left: -6px` | `calc(var(--space-6px) * -1)` (same) |

## Worst screen critique

Worst screen: `/alltime` at 390px light. Screenshots:
[before](before/alltime_390_light.png) and [after](after/alltime_390_light.png).

- Tell before: **400 tiny tap targets** in the taste map (all 400 bubbles 8.5-17px; the single repeated tell on this screen). There is no sideways scroll, no clipping and no console error.
- Tell after: **0 tiny tap targets**; all 400 buttons are 44x44px, the visible dots and lane heights are unchanged, the page height is still 4583px and there is no sideways scroll. Pointer taps go to the nearest dot centre inside the 44px box, so the dense overlap (1,091 overlapping 44px boxes) cannot make a neighbour steal a tap. Keyboard focus stays on the button and keeps the visible focus ring on its dot.
- Other tells fixed outside this screen: 2 contrast failures on `/current` 1280 (light and dark) and 11 spacing one-offs. Full evidence screenshots: [before/current_1280_light.png](before/current_1280_light.png), [after/current_1280_light.png](after/current_1280_light.png), [before/home_390_light.png](before/home_390_light.png), [after/home_390_light.png](after/home_390_light.png), with dark versions beside them.

## Guards added (fixes needed twice)

- `tests/layout-overflow.test.mjs`: browser guard checks every fixture taste-map button is at least 44px with a dot under 44px, a real pointer click on a bubble opens Data for the nearest title, and the three goal-stepper controls are at least 44px.
- `tests/design.test.mjs`: spacing one-offs must be 0; `--text-mid` on the treemap `--border` ground must clear 4.5:1 in both themes; `.tm-empty` must use `--text-mid`; taste-map and goal-stepper target rules must use `--control-h`; the stepper unit must use `--text-mid`.
- `DESIGN.md`: documents the 44px taste-map target/nearest-tap rule, the 44px goal stepper, the treemap empty ink and 0 spacing one-offs.

## Type steps and line-height pairs

Left unchanged: the 12.5-15px type steps and repeated line-height pairs that the
earlier type audit left alone. They are documented in `DESIGN.md` as the chosen
Ledger type scale, and the current `design-rules --check` does not report them.
This pass applies the 11 strong rules only and does not redo that type audit.

## Checks

Run with the capture browser variables exported:

```sh
LD_LIBRARY_PATH=/tmp/uitools/sysroot/usr/lib/x86_64-linux-gnu:/tmp/uitools/sysroot/lib/x86_64-linux-gnu
CHROME_PATH=/tmp/uitools/browsers/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell
npm test
node tools/design-rules.mjs --check
node tools/build-meta.mjs --check
node tools/deploy-pages.mjs --assets . --out .pages-dist
```

Real tail (full log in [raw/gates.txt](raw/gates.txt)):

```text
ℹ tests 461
ℹ pass 461
ℹ fail 0
TEST_EXIT=0
design check passed: 11 rules, core tokens match styles.css, 0 raw colour values, 0 raw radius values and 0 hardcoded spacing values outside token blocks; 0 spacing one-off value(s) flagged for the UI pass
DESIGN_EXIT=0
build-meta: current (15 pages).
META_EXIT=0
build-meta: wrote 15 page stamps.
bundle: 19 stylesheet(s) -> bundle.6cf121600c.css + 9 kit bundle(s) + docs.f0c04eda8b.css document bundle, 9 script(s) hashed, 20 header rule(s).
Staged 133 files into .pages-dist.
BUILD_EXIT=0
```

## Not checked

- Real phone touch hardware, VoiceOver and TalkBack activation. Pointer routing was tested in Chromium with mobile emulation and real mouse events; the fixture guard uses the repo's CDP browser.
- Field INP/CrUX (not part of this pass).
- 1,876 axe colour-contrast nodes that sit on gradients or images and cannot be computed automatically.
- Admin, Submit and Random Pick screens were not re-captured in this pass; the existing suite covers their layout and state tests.
- Text scale/line-height cleanup (see above).

## Raw evidence

- [raw/before-live.json](raw/before-live.json) - live baseline computed styles, boxes and sizes.
- [raw/after-local.json](raw/after-local.json) - after build computed styles, boxes and sizes.
- [raw/after-capture.json](raw/after-capture.json) - after screenshot metrics (targets, dot sizes, page heights, overflow, console errors).
- [raw/axe-local-after.json](raw/axe-local-after.json) and [raw/axe-local-after.log](raw/axe-local-after.log) - 32 axe runs, 0 violations.
- [raw/axe-home-after-unit-fix.json](raw/axe-home-after-unit-fix.json) - targeted home recheck after the unit-ink fix.
- [raw/gates.txt](raw/gates.txt) - full checks output.
