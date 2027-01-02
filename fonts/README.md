# Ledger fonts

Each family ships as two self-hosted WOFF2 faces:

- `*-latin.woff2` - **base**: printable ASCII, NBSP and the few symbols the
  site uses in its own copy (105 characters). Preloaded in every HTML page.
  This is all an ordinary page downloads.
- `*-latin-ext.woff2` - **extended**: every other glyph of the original Latin
  subset (Latin-1 letters, curly quotes, combining marks and typographic
  symbols, 118 characters). It is not preloaded; the browser fetches it only
  when a title or label uses a character outside the base range.

`styles.css` gives the two faces disjoint `unicode-range` values, so the
browser picks the right file for every character. No glyph was dropped: the
base and extended files together still cover the full original character set,
including all Latin-1 as a safety margin for a title typed later.

- `bricolage-grotesque-latin.woff2` - base, variable `wght` 400-700, `opsz` 12-96.
- `bricolage-grotesque-latin-ext.woff2` - extended, same axes.
- `newsreader-latin.woff2` - base, variable `wght` 400-500, `opsz` 6-72.
- `newsreader-latin-ext.woff2` - extended, same axes.

Source: Google Fonts (`fonts.gstatic.com`). Licence: SIL Open Font License 1.1,
see `OFL-Bricolage.txt` / `OFL-Newsreader.txt`.

Both families are self-hosted because the deployed CSP is `font-src 'self'`.
The site loads them through `@font-face` in `styles.css`; no request leaves the
origin.

## Measured size

The original single-file Latin pair was **149,504 bytes (146.0 KiB)**, loaded
in full on every page. The split is:

| File | Bytes |
| --- | ---: |
| `newsreader-latin.woff2` (base) | 52,468 |
| `bricolage-grotesque-latin.woff2` (base) | 42,188 |
| **base pair (preloaded)** | **94,656** |
| `newsreader-latin-ext.woff2` | 32,280 |
| `bricolage-grotesque-latin-ext.woff2` | 22,460 |
| **base + extended** | **149,396** |

A page that shows only base characters transfers 54,848 fewer font bytes
(94,656 instead of 149,504) and never requests the extended files. A title
with an accented or curly-quoted character triggers only the extended file for
the family that paints it.

## Character sets

- `fonts/base-chars.txt` - the 105 base characters: printable ASCII plus NBSP
  and the symbols `· × – — “ ” … € −`.
- `fonts/site-chars.txt` - the full Latin safety set. The extended face is
  built from the characters here that are not in `base-chars.txt`.

## Rebuild

```sh
python fonts/build-subsets.py \
  --newsreader path/to/Newsreader[opsz,wght].woff2 \
  --bricolage path/to/BricolageGrotesque[opsz,wght].woff2
```

The source files are the Latin variable WOFF2 that the Google Fonts CSS API
serves for these requests:

- `https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,200..800&display=swap`
- `https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,200..800&display=swap`

The builder writes both faces per family using `fonts/base-chars.txt` and
`fonts/site-chars.txt`. After adding page copy or a title with a new letter,
add the character to `site-chars.txt` (or `base-chars.txt` for the base face),
run the builder, regenerate the `unicode-range` values in `styles.css` from the
new cmap sets, and bump `?v=` in `styles.css` and the `<link rel="preload">`
tags in the HTML pages so caches take the new files.
