/**
 * The one writer for a sitemap URL's `<lastmod>` element.
 *
 * Two callers date the sitemap: the build tool stamps the written pages from
 * their source commits, and the router stamps the data views from the data.
 * They own different URLs, but neither should edit the element with its own
 * regex - two editors is how one can strip or contradict the other. Each caller
 * answers one question per URL and this module writes the element.
 */

const LOC = /<loc>([^<]+)<\/loc>/;
const LASTMOD = /<lastmod>[^<]*<\/lastmod>/;

/** The canonical path a sitemap URL names, or "" when the URL is unusable. */
export function sitemapPath(loc) {
  try {
    return new URL(String(loc).trim()).pathname.replace(/\/$/, "") || "/";
  } catch {
    return "";
  }
}

/**
 * Rewrite each `<url>` block's `<lastmod>` from `dayFor(path)`:
 *   "keep" or undefined  leave the block untouched
 *   "YYYY-MM-DD"         write that day
 *   ""                   drop the element, leaving no whitespace behind
 */
export function writeLastmod(xml, dayFor) {
  return xml.replace(/<url>([\s\S]*?)<\/url>/g, block => {
    const loc = (LOC.exec(block) || [])[1];
    if (!loc) return block;
    const path = sitemapPath(loc);
    if (!path) return block;
    const day = dayFor(path);
    if (day === "keep" || day === undefined) return block;
    if (!day) return block.replace(/\s*<lastmod>[^<]*<\/lastmod>/, "");
    if (LASTMOD.test(block)) return block.replace(LASTMOD, `<lastmod>${day}</lastmod>`);
    return block.replace(LOC, `$1\n    <lastmod>${day}</lastmod>`);
  });
}
