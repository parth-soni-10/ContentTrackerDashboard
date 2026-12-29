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

**Type floor:** no visible text is under 12px. Only `.readme-hero h1 em` uses
uppercase tracking; every other label is sentence case with no label tracking.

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
| `--rule-gap` | `16px` |
| `--nav-h` | `68px` desktop, measured at breakpoints (`80px` mobile) |

### Shape and motion tokens

| Token | Value |
| --- | --- |
| `--r` | `0` |
| `--r-2`, `--r-4`, `--r-5`, `--r-6`, `--r-7`, `--r-8`, `--r-10`, `--r-11`, `--r-12`, `--r-18`, `--r-20`, `--r-22` | radius tokens used by the application and the component sheets |
| `--r-pill` | `999px` |
| `--r-circle` | `50%` |
| `--gs-radius`, `--gs-inner-radius`, `--rs-radius`, `--rs-thumb-radius`, `--gn-radius`, `--stp-radius`, `--sr-radius` | component radius hooks mapped to the tokens above (0px at the root) |
| `--shadow-sm` | `none` |
| `--shadow-md` | `none` light; dark elevation shadow |
| `--motion-fast` | `160ms` |
| `--motion-slow` | `650ms` |
| `--ease-out` | `cubic-bezier(.22, .8, .3, 1)` |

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
  outside the `:root` / `html.dark` blocks fail the check.
- **dark** - dark mode uses the tinted night tokens (`#111815` green-blue paper,
  never pure `#000`/`#fff`), elevates sheets/menus with `--surface` above `--bg`,
  dims the nav with `--nav-bg`, keeps text at 4.5:1 or more, uses softened
  green/red semantic colours, adds `--card-edge` as a thin light top edge on
  cards, dims photos slightly with `brightness(.9)`, and lets the newest-watch
  poster wash into the `.readme-hero` header behind a scrim.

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

## Reusable rules file

`tools/design-rules.mjs` exports:

- `CORE_TOKENS` - the light and dark token values above;
- `RULES` - the rule list checked against `DESIGN.md`;
- `auditCssText` / `auditCssFiles` - scans top-level CSS for raw colour literals
  outside token blocks;
- `auditDesign` - checks `styles.css` declares the core tokens and `DESIGN.md`
  documents every rule and core token;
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
