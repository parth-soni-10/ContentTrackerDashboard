#!/usr/bin/env python3
"""Build the two self-hosted WOFF2 subsets from the Google Fonts variable files.

Usage:
  python fonts/build-subsets.py \
    --newsreader path/to/Newsreader[opsz,wght].woff2 \
    --bricolage path/to/BricolageGrotesque[opsz,wght].woff2

The character set is fonts/site-chars.txt. The weight axis is limited to the
range the stylesheet declares; the optical-size (opsz) axis is kept, so the
browser still picks the display/text cut by font size as it did before the
subset. Run this after adding new page copy or a title with a new letter; then
bump the ?v= in styles.css and the preloads so caches take the new files.
"""
from pathlib import Path
import argparse

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools import subset

HERE = Path(__file__).resolve().parent
CHARS = HERE / "site-chars.txt"
FEATURES = ["kern", "liga", "clig", "calt", "ccmp", "mark", "mkmk", "rlig", "rvrn"]


def build(source, out, weight_range):
    font = TTFont(source)
    instantiateVariableFont(font, {"wght": weight_range}, inplace=True)
    options = subset.Options()
    options.layout_features = FEATURES
    options.flavor = "woff2"
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(text=CHARS.read_text(encoding="utf-8"))
    subsetter.subset(font)
    font.flavor = "woff2"
    font.save(out)
    axes = [(a.axisTag, a.minValue, a.defaultValue, a.maxValue) for a in font["fvar"].axes] if "fvar" in font else []
    print(f"{out.name}: {out.stat().st_size:,} bytes, {len(font.getBestCmap())} glyphs, axes {axes}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--newsreader", required=True, help="Newsreader variable WOFF2/TTF source")
    parser.add_argument("--bricolage", required=True, help="Bricolage Grotesque variable WOFF2/TTF source")
    args = parser.parse_args()
    build(args.newsreader, HERE / "newsreader-latin.woff2", (400, 500))
    build(args.bricolage, HERE / "bricolage-grotesque-latin.woff2", (400, 700))


if __name__ == "__main__":
    main()
