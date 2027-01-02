# DESIGN.md - Content Tracker, The Ledger

This is the design contract for **Content Tracker** (`https://contenttrackerdashboard.pages.dev`).
It documents the rules and tokens the site already renders. It is structured with
IBM Carbon's token layering idea - **base tokens -> component tokens -> page rules** -
using this site's own Ledger palette and type; no second palette or framework is
introduced. `tools/design-rules.mjs` is the reusable machine-readable copy of
these rules, and `tests/design.test.mjs` plus `npm run design:check` enforce it.

## Identity

- **The Ledger**: warm paper, ink and one rust accent; rules and type do the work, not cards.
- Type: **Newsreader** for the record and figures, **Bricolage Grotesque** for labels and UI.
  Both are self-hosted under `fonts/` because the CSP is `font-src 'self'`.
- Light: paper `#f1eee6`, ink `#1b1a16`, accent `#b9442a`. Dark: tinted night
  paper `#111815` (green-blue, not neutral black), ink `#e8e3d6` (about 90% white),
  accent `#cf9278`. Success is softened green `#8fbea6` and error/red `#d99a86`,
  both still above 4.5:1 on the night surfaces. Success stays green (`--success`)
  so a positive state never reads as the brand's warning red.

## Base tokens (`:root`)

Colour tokens are in `styles.css`. The core set:

| Token | Light | Dark (`html.dark`) | Use |
| --- | --- | --- | --- |
| `--bg` | `#f1eee6` | `#111815` | page background (night is green-blue tinted, not black) |
| `--nav-bg` | `var(--bg)` | `#0c1210` | nav/sidebar ground, dimmer than the page |
| `--surface` | `#f7f3ea` | `#18211d` | raised surface / header band / sheets and menus |
| `--surface-soft` | `#e8e3d6` | `#202b26` | quiet inset / hover ground |
| `--green` | `#b9442a` | `#cf9278` | accent, main action, current selection |
| `--green-mid` | `#a83a22` | `#dba58f` | pressed / active accent |
| `--border` | `#cdc6b6` | `#33413a` | hairline rules |
| `--border-mid` | `#b9b09d` | `#46564e` | control borders |
| `--text` | `#1b1a16` | `#e8e3d6` | primary text (about 90% white at night) |
| `--text-mid` | `#4a4439` | `#c3beb1` | secondary text |
| `--text-soft` | `#655f53` | `#9f9b8f` | muted text |
| `--red` | `#a83a22` | `#d99a86` | error / destructive, softened at night |
| `--success` | `#2f5d4a` | `#8fbea6` | success only, softened green at night |
| `--on-green` | `#fff` | `#111815` | text on a solid accent fill |
| `--on-success` | `#fff` | `#111815` | text on a solid success fill |
| `--on-danger` | `#fff` | `#111815` | text on a solid danger fill |
| `--card-edge` | `transparent` | `rgba(232,227,214,.14)` | thin light top edge on night cards |
| `--accent` | `var(--green)` | inherits | the one accent alias |
| `--accent-ink` | `#a83a22` | `#dba58f` | accent text on pale ground |

Other base groups: the provider tiles (`--p-netflix` ... `--p-mubi` and their
`--p-*-bg` tints), the component sheet/swipe hooks (`--sc-sheet-bg`,
`--sc-sheet-ink`, `--sc-sheet-muted`, `--sc-sheet-line`, `--sc-sheet-rail`,
`--sc-sheet-accent`, `--sc-sheet-on-accent`, `--sr-surface-bg`, `--sr-pane-bg`,
`--sr-ink`, `--sr-line`, `--sr-danger-bg`, `--sr-danger-ink`, `--sr-accent`),
and the shared overlays/shadows (`--scrim`, `--scrim-soft`, `--ripple`,
`--mask-ink`, `--tint-hover`, `--tint-hover-dark`, `--on-dark-line`,
`--on-dark-tint`, `--shadow-pop`, `--shadow-pop-dark`, `--shadow-menu`,
`--shadow-sheet`, `--shadow-row`, `--shadow-editor`, `--shadow-editor-focus`,
`--shadow-tip`, `--shadow-timeline`).

### Type tokens

| Token | Value |
| --- | --- |
| `--serif` | `"Newsreader", "Newsreader Fallback", serif` |
| `--sans` | `"Newsreader", "Newsreader Fallback", serif` |
| `--ui` | `"Bricolage Grotesque", sans-serif` |
| `--type-display` | `clamp(36px, 4vw, 52px)` |
| `--type-h2` | `28px` |
| `--type-h3` | `20px` |
| `--type-stat` | `clamp(32px, 3vw, 40px)` |
| `--type-body` | `16px` |
| `--type-label` | `12px` |
| `--type-caption` | `13px` |
| `--type-12-5` | `12.5px` |
| `--type-13-5` | `13.5px` |
| `--type-14` | `14px` |
| `--type-14-5` | `14.5px` |
| `--type-15` | `15px` |
| `--type-17` | `17px` |
| `--type-18` | `18px` |
| `--type-19` | `19px` |
| `--type-22` | `22px` |
| `--type-23` | `23px` |
| `--type-24` | `24px` |
| `--type-26` | `26px` |
| `--type-34` | `34px` |

**Type floor:** no visible text is under 12px. Only `.readme-hero h1 em` uses
uppercase tracking; every other label is sentence case with no label tracking.

**Type scale:** the rendered scale runs 12, 12.5, 13, 13.5, 14, 14.5, 15, 16,
17, 18, 19, 20, 22, 23, 24, 26, 28, 34px, plus the fluid display and stat clamps
(`--type-display`, `--type-stat`). Every fixed size used three or more times
is a token above; the remaining raw sizes are one-offs inside a single rule or
clamp (16.5, 21, 30, 31, 32, 36, 38, 44, 46, 48, 64, 68px).

### Spacing tokens

| Token | Value |
| --- | --- |
| `--frame` | `1360px` |
| `--gutter` | `32px` |
| `--page-top` | `24px` |
| `--page-bottom` | `48px` |
| `--control-h` | `44px` |
| `--gap-control` | `12px` |
| `--space-1` | `8px` |
| `--space-2` | `16px` |
| `--space-3` | `24px` |
| `--space-4` | `32px` |
| `--space-5` | `48px` |
| `--space-6` | `64px` |
| `--space-1px` | `1px` |
| `--space-2px` | `2px` |
| `--space-3px` | `3px` |
| `--space-4px` | `4px` |
| `--space-5px` | `5px` |
| `--space-6px` | `6px` |
| `--space-7px` | `7px` |
| `--space-9px` | `9px` |
| `--space-10px` | `10px` |
| `--space-11px` | `11px` |
| `--space-12px` | `12px` |
| `--space-14px` | `14px` |
| `--space-18px` | `18px` |
| `--space-20px` | `20px` |
| `--space-22px` | `22px` |
| `--space-26px` | `26px` |
| `--space-28px` | `28px` |
| `--space-30px` | `30px` |
| `--space-36px` | `36px` |
| `--space-40px` | `40px` |
| `--space-44px` | `44px` |
| `--space-56px` | `56px` |
| `--space-neg-1px` | `-1px` |
| `--space-neg-4px` | `-4px` |
| `--space-full` | `100%` |
| `--rule-gap` | `16px` |
| `--nav-h` | `68px` desktop, measured at breakpoints (`80px` mobile) |

**Spacing scale:** measured spacing steps in the CSS are 1, 2, 3, 4, 5, 6, 7,
8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 36, 40, 44, 48, 56,
64px, plus `-1px`, `-4px` and `100%`. The layout rhythm is `--space-1` to
`--space-6` (8/16/24/32/48/64px); dense component steps are the value-named
`--space-Npx` tokens. No spacing one-offs remain: every margin, padding and gap
resolves to a spacing token (or a `calc()` of one), and `auditSpacingFiles`
reports 0 values. Fluid clamps keep their viewport term (`4vw`, `6vw`) between
two tokens.

### Radius scale

| Token | Value |
| --- | --- |
| `--r` | `0` |
| `--r-2` | `2px` |
| `--r-4` | `4px` |
| `--r-5` | `5px` |
| `--r-6` | `6px` |
| `--r-7` | `7px` |
| `--r-8` | `8px` |
| `--r-10` | `10px` |
| `--r-11` | `11px` |
| `--r-12` | `12px` |
| `--r-18` | `18px` |
| `--r-20` | `20px` |
| `--r-22` | `22px` |
| `--r-pill` | `999px` |
| `--r-circle` | `50%` |
| `--gs-radius`, `--gs-inner-radius`, `--rs-radius`, `--rs-thumb-radius`, `--gn-radius`, `--stp-radius`, `--sr-radius` | component radius hooks mapped to the tokens above (0px at the root) |

The Ledger is square-cornered: `--r` is `0` and is the value used by every
zero-radius reset (`border-radius: var(--r)`); nonzero radius tokens above are
for component sheets and are only used through `var(...)`. Raw colour literals
and raw non-zero radius literals outside `:root` / `html.dark` fail
`npm run design:check`.

### Shadow tokens

| Token | Value |
| --- | --- |
| `--shadow-sm` | `none` (flat; the token for `box-shadow: none`) |
| `--shadow-md` | `none` light; dark elevation shadow |
| `--shadow-pop`, `--shadow-pop-dark`, `--shadow-menu`, `--shadow-sheet`, `--shadow-row`, `--shadow-editor`, `--shadow-editor-focus`, `--shadow-tip`, `--shadow-timeline` | overlay and component shadows declared in `:root` |

### Motion durations

| Token | Value |
| --- | --- |
| `--motion-100` | `100ms` |
| `--motion-110` | `110ms` |
| `--motion-120` | `120ms` |
| `--motion-140` | `140ms` |
| `--motion-150` | `150ms` |
| `--motion-fast` | `160ms` |
| `--motion-180` | `180ms` |
| `--motion-190` | `190ms` |
| `--motion-200` | `200ms` |
| `--motion-380` | `380ms` |
| `--motion-600` | `600ms` |
| `--motion-slow` | `650ms` |
| `--ease-out` | `cubic-bezier(.22, .8, .3, 1)` |

**Motion rule:** durations come from the tokens above; `160ms` is the standard
quick transition and `650ms` the slow one. Remaining raw durations (for example
`220ms`, `230ms`, `.45s`) are one-off transitions in component sheets; the
`prefers-reduced-motion: reduce` block turns off transitions and animations.

## Rules (checked by `tools/design-rules.mjs --check`)

- **colour** - contrast 4.5:1 on body text and 3:1 on large text, measured on the
  real rendered backgrounds.
- **accent** - one accent colour (`--green`) for the main action and the current
  selection; other colours only when they signal something to act on, never
  colour alone.
- **text-scale** - one neutral text scale with three shades: primary `--text`,
  secondary `--text-mid`, muted `--text-soft`. No visible text under 12px.
- **spacing** - one small spacing scale (4/8/16/24px inside groups, 32/48/64px
  between); gaps inside a group stay smaller than gaps between groups. One-off
  values are flagged rather than copied.
- **icons** - one SVG icon set at one size per context and stroke width, picked by
  meaning; emoji are never used as icons. The nav and brand marks are inline SVGs.
- **states** - hover, focus, disabled, loading, error, empty and success states are
  designed for every component; a failed read is never rendered as content.
- **space** - reserve layout space so content arrival does not shift the page;
  target CLS under 0.1.
- **access** - visible focus rings, 44px touch targets (24px minimum for inline
  links), labels on icon buttons, sequential heading levels that never skip.
- **stress** - every screen is checked with long names, zero items and many items.
- **tokens** - colours, spacing and radius come from tokens. Raw colour literals
  and raw non-zero radius literals outside the `:root` / `html.dark` blocks fail
  the check. Raw spacing literals in `margin`/`padding`/`gap` fail when they
  match a declared spacing token value or appear three or more times across the
  CSS; `0`, keywords, `var(...)` fallbacks and true one-offs are allowed, and
  one-offs are still reported by `auditSpacingFiles`.
- **dark** - dark mode uses the tinted night tokens (`#111815` green-blue paper,
  never pure `#000`/`#fff`), elevates sheets/menus with `--surface` above `--bg`,
  dims the nav with `--nav-bg`, keeps text at 4.5:1 or more, uses softened
  green/red semantic colours, adds `--card-edge` as a thin light top edge on
  cards, dims photos slightly with `brightness(.9)`, and lets the newest-watch
  poster wash into the `.readme-hero` header behind a scrim. The late Ledger
  `!important` rules keep the dark hooks: `html.dark body .page-header` stays on
  `--ph-bg`, `.data-filters` and `.ac-tip` use `--surface`, `.sc-sheet` reads
  `--sc-sheet-bg` (dark `--surface`), and the goal, quick-pick and written cards
  all keep `--card-edge`.

## State rules (hover, focus, selected, disabled)

| State | How it looks | Tokens and selectors |
| --- | --- | --- |
| **hover** | On pointer devices (`@media (hover: hover)`), controls shift their border or ground instead of moving: border to `--border-mid`, `--green-mid` or `--green-lite`; ground to `--surface-soft`, `--green-pale` or the `--tint-hover` wash (dark: `--tint-hover-dark`). Destructive actions use `--red` on `--red-pale`; primary buttons brighten with `filter: brightness(1.08)`; links move to `--green` and underline; rows use `--green-pale`. Active press feedback is transform/filter only, never a layout shift. | `:hover`, `:hover:not(:disabled)`, `--tint-hover`, `--tint-hover-dark`, `--green-pale`, `--red-pale`, `--motion-*` |
| **focus** | Keyboard focus always draws a visible ring: `:focus-visible { outline: 2px solid var(--green); outline-offset: 2px; }`. Filter and search fields use the same 2px ring in `--gold`; spin/submit buttons use `--text`; calendar tiles use offset 0 and the admin name button offset 1px. `#app` (the programmatic view region) is the only outline removed. | `:focus-visible`, `--green`, `--gold`, `--text` |
| **selected** | Current state is marked by the accent and a second cue, never colour alone: the active nav tab has `--text` ink, a 2px `--green` bottom border and weight 600; active month and scope tabs have a 2px `--green` bottom border and `--text` ink, with `--green-mid` fill and `--on-green` text in dark mode for the active month; picker options use the accent tint and check mark. Hooks are `.active`, `aria-selected`, `aria-pressed` and `aria-current`. | `.nav-tab.active`, `.cal-month-tab.active`, `.cal-scope-tab.active`, `.cal-fy.active`, `[aria-selected='true']` |
| **disabled** | Disabled controls drop to 0.3-0.6 opacity and do not offer a pointer action: `cursor: not-allowed` (or `default` for inert admin/calendar controls). Hover and press transforms are scoped with `:not(:disabled)`, so a disabled button never moves or brightens. | `:disabled`, `:not(:disabled)`, `--green` |

Loading, error, empty and success states keep the `states` rule: a failed read
names the failure and offers retry instead of painting an empty state, and a
success tick is only painted after the store or response backs it.

## Component rules

- Pages load `styles.css`; written pages add `doc-page.css`. Component kits
  (`glide-select.css`, `jelly-radio.css`, `rubber-segment.css`, `slide-commit.css`,
  `swipe-row.css`, `inline-menu.css`, `inline-table.css`, `date-picker.css`,
  `pager.css`, `tooltip.css`, `meter.css`, ...) use the `--*-*` component tokens
  set in `styles.css` or their own `var(--token, var(--fallback))` hooks.
- The nav is one row on desktop; at <=900px it becomes a two-row grid with every
  tab visible. `--nav-h` matches the measured nav height at each breakpoint.
- The calendar grid is the desktop view (>900px); at <=900px the agenda is the
  view so every title, poster, meta line and action stays readable.
- The home page is readable without JavaScript and replaces the static
  introduction without moving the layout. There is no loading overlay.
- A failed read says so with a retry instead of painting the empty state. A
  success tick is only painted after the store or response backs it.
- The taste map keeps each bubble button at the 44px `--control-h` target around
  a dot sized by screentime. Pointer taps go to the nearest dot centre inside that
  box, so dense targets cannot cover each other; keyboard focus uses the button.
- The treemap empty state uses `--text-mid` because its ground is `--border`.
  The home goal stepper buttons and value are 44px (`--control-h`).

## Reusable rules file

`tools/design-rules.mjs` exports:

- `CORE_TOKENS` - the light and dark token values above;
- `SCALE_TOKENS` - the fine spacing, type and motion tokens added for the
  repeated literals, checked against `styles.css` and `DESIGN.md`;
- `RULES` - the rule list checked against `DESIGN.md`;
- `auditCssText` / `auditCssFiles` - scans top-level CSS for raw colour literals
  outside token blocks;
- `auditRadiusText` / `auditRadiusFiles` - scans for raw non-zero radius literals;
- `auditHardcodedSpacingText` / `auditHardcodedSpacingFiles` - scans margin,
  padding and gap declarations for raw spacing values that match a token value
  or repeat three or more times;
- `auditDesign` - checks `styles.css` declares the core and scale tokens and
  `DESIGN.md` documents every rule and token;
- `runCheck` - combined result used by `npm run design:check` and
  `tests/design.test.mjs`.

Run it with:

```sh
npm run design:check
```

## Screenshot checks

Screenshot checks capture the real rendered pages at 390, 768 and 1280px in both
themes and inspect the actual pixels, not a mock. The repository's reference set
is under `ui-check-shots/` (48 full-page screenshots of the eight views at 390 /
768 / 1280 in light and dark, with the before/after reports). For a new pass:

```sh
node tools/design-screenshots.mjs --url https://contenttrackerdashboard.pages.dev --out _audit/design-shots
```

`tools/design-screenshots.mjs` drives the installed Chrome headlessly and writes
`<page>_<width>_<theme>.png` plus a JSON report (HTTP status, horizontal overflow,
theme applied). Compare the worst screen before and after, count the visible
tells, and turn every fix that was needed twice into a rule in this file or a
guard in `tools/design-rules.mjs` / `tests/`.
