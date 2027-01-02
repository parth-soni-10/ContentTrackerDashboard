#!/usr/bin/env python3
"""Build the two self-hosted WOFF2 pairs from the Google Fonts variable files.

Usage:
  python fonts/build-subsets.py \
    --newsreader path/to/Newsreader[opsz,wght].woff2 \
    --bricolage path/to/BricolageGrotesque[opsz,wght].woff2

Each family ships as two faces with disjoint `unicode-range` values in
styles.css:

- `*-latin.woff2` (base): printable ASCII, NBSP, and the few symbols the site
  uses in its own copy. This is preloaded and covers every ordinary page.
- `*-latin-ext.woff2` (extended): every other glyph the full Latin subset had
  (Latin-1 letters, curly quotes, combining marks and other typographic
  symbols). It is not preloaded; the browser fetches it only when a title or
  label actually uses one of those characters.

Together the two files still carry every character in `site-chars.txt` that
the original subset did, so no title loses its font. The weight and optical
size (`opsz`) axes are kept, so the type renders exactly as before. Rebuild
after changing `base-chars.txt` or `site-chars.txt`, then bump `?v=` in
styles.css and the preload links in the HTML pages.
"""
from pathlib import Path
import argparse

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools import subset

HERE = Path(__file__).resolve().parent
CHARS = HERE / "site-chars.txt"
BASE_CHARS = HERE / "base-chars.txt"
FEATURES = ["kern", "liga", "clig", "calt", "ccmp", "mark", "mkmk", "rlig", "rvrn"]


def subset_font(source, out, chars, weight_range=None):
    font = TTFont(source)
    if weight_range:
        instantiateVariableFont(font, {"wght": weight_range}, inplace=True)
    options = subset.Options()
    options.layout_features = FEATURES
    options.flavor = "woff2"
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(text="".join(chars))
    subsetter.subset(font)
    font.flavor = "woff2"
    font.save(out)
    axes = [(a.axisTag, a.minValue, a.defaultValue, a.maxValue) for a in font["fvar"].axes] if "fvar" in font else []
    print(f"{out.name}: {out.stat().st_size:,} bytes, {len(font.getBestCmap())} cmap chars, axes {axes}")


def build(source, prefix, weight_range):
    base = sorted(set(BASE_CHARS.read_text(encoding="utf-8")) - {"\n", "\r"})
    all_chars = sorted(set(CHARS.read_text(encoding="utf-8")) - {"\n", "\r"})
    ext = [ch for ch in all_chars if ch not in set(base)]
    subset_font(source, HERE / f"{prefix}-latin.woff2", base, weight_range)
    subset_font(source, HERE / f"{prefix}-latin-ext.woff2", ext, weight_range)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--newsreader", required=True, help="Newsreader variable WOFF2/TTF source")
    parser.add_argument("--bricolage", required=True, help="Bricolage Grotesque variable WOFF2/TTF source")
    args = parser.parse_args()
    build(args.newsreader, "newsreader", (400, 500))
    build(args.bricolage, "bricolage-grotesque", (400, 700))


if __name__ == "__main__":
    main()
