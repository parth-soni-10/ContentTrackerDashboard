# Ledger fonts

- `bricolage-grotesque-latin.woff2` - Bricolage Grotesque, variable: `wght` 400-700, `opsz` 12-96, Latin subset.
  Source: Google Fonts (`fonts.gstatic.com`). Licence: SIL Open Font License 1.1, see `OFL-Bricolage.txt`.
- `newsreader-latin.woff2` - Newsreader, variable: `wght` 400-500, `opsz` 6-72, Latin subset.
  Source: Google Fonts (`fonts.gstatic.com`). Licence: SIL Open Font License 1.1, see `OFL-Newsreader.txt`.

Both are self-hosted because the deployed CSP is `font-src 'self'`. The site
loads them through `@font-face` in `styles.css`; no request leaves the origin.

## The subset

Both files are cut down with fontTools (`pyftsubset` plus `varLib.instancer`)
from the Google Fonts Latin variable files. The character set is
`site-chars.txt`: the text of every HTML page, `app.js`, the two stylesheets,
the rendered watchlist and calendar titles, plus ASCII and Latin-1 as a safety
margin for a title typed later. A character the Latin font does not carry (a
CJK title, for example) falls back to the system font exactly as it did before.

The optical-size (`opsz`) axis is kept, so the browser still picks the
display/text cut by font size exactly as it did before the subset. The weight
(`wght`) axis is limited to the range the CSS declares (400-500 for Newsreader,
400-700 for Bricolage Grotesque). The pair is **149,504 bytes (146.0 KiB)**,
down from **208,888 bytes (204.0 KiB)**. An earlier cut pinned `opsz` and took
the pair to 62 KiB, but that changed the H1 and body type; this one keeps the
optical cuts.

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

After adding page copy or a title with a new letter, add the character to
`site-chars.txt`, run the builder, and bump the `?v=` in `styles.css` and the
`<link rel="preload">` in the HTML pages so caches take the new files.
