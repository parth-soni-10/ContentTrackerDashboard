# Ledger fonts

- `bricolage-grotesque-latin.woff2` - Bricolage Grotesque, variable 400-700, Latin subset.
  Source: Google Fonts (`fonts.gstatic.com`). Licence: SIL Open Font License 1.1, see `OFL-Bricolage.txt`.
- `newsreader-latin.woff2` - Newsreader, variable 400-500, Latin subset.
  Source: Google Fonts (`fonts.gstatic.com`). Licence: SIL Open Font License 1.1, see `OFL-Newsreader.txt`.

Both are self-hosted because the deployed CSP is `font-src 'self'`. The site loads them through `@font-face` in `styles.css`; no request leaves the origin.
