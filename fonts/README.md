# Ledger fonts

- `bricolage-grotesque-latin.woff2` - Bricolage Grotesque, variable 400-700, Latin subset.
  Source: Google Fonts (`fonts.gstatic.com`). Licence: SIL Open Font License 1.1, see `OFL-Bricolage.txt`.
- `newsreader-latin.woff2` - Newsreader, variable 400-500, Latin subset.
  Source: Google Fonts (`fonts.gstatic.com`). Licence: SIL Open Font License 1.1, see `OFL-Newsreader.txt`.

Both are self-hosted because the deployed CSP is `font-src 'self'`. The site loads them through `@font-face` in `styles.css`; no request leaves the origin.

## The subset

Both files were cut down with fontTools (`pyftsubset` plus `varLib.instancer`)
from the Google Fonts Latin variable files. The character set is the text of
every HTML page, `app.js`, the two stylesheets and the rendered watchlist and
calendar titles, plus ASCII and Latin-1 as a safety margin for a title typed
later. The `opsz` (optical size) axis is pinned to the face's own default -
Newsreader 18, Bricolage Grotesque 96 - and the `wght` axis is limited to the
range the CSS declares (400-500 and 400-700). A browser no longer varies the
optical cut by size, which is the trade that took the pair from 204 KB to 62 KB.
A character the font does not carry (a CJK title, for example) falls back to the
system font exactly as it did before.

To regenerate from the Google Fonts files:

```sh
pyftsubset newsreader-latin.woff2 --text-file=site-chars.txt \
  --layout-features='kern,liga,clig,calt,ccmp,mark,mkmk,rlig,rvrn' \
  --flavor=woff2 --output-file=newsreader-latin.subset.woff2
```

and pin the axes first with `fontTools.varLib.instancer` (`opsz=18`,
`wght=400:500`; Bricolage: `opsz=96`, `wght=400:700`).
