/**
 * Stamps that the deployed HTML can carry as Last-Modified and that the
 * sitemap can carry as <lastmod>.
 *
 * This file is generated - do not hand-edit it:
 *
 *   node tools/build-meta.mjs
 *
 * Each date is the last commit that touched the page's own source, read from
 * git. The tool runs as part of the Pages build (`tools/deploy-pages.mjs`) and
 * falls back to this committed copy when the build has no git history, so a
 * deploy never ships a date it cannot justify. It is a build stamp, not a
 * promise that the bytes changed: a re-deploy with no source change keeps the
 * same date, which is exactly what a conditional GET wants.
 */

export const BUILD = {
  builtAt: "2026-12-18T19:25:40.000Z",
  pages: {
    "/about": "2026-12-17T16:11:11.000Z",
    "/contact": "2026-12-17T16:11:11.000Z",
    "/privacy": "2026-12-18T19:25:40.000Z",
    "/help": "2026-12-18T19:25:40.000Z",
    "/press": "2026-12-18T19:25:40.000Z",
    "/terms": "2026-12-17T16:11:11.000Z",
    "/status": "2026-12-17T16:11:11.000Z",
    "/": "2026-12-17T16:11:11.000Z",
    "/current": "2026-12-17T16:11:11.000Z",
    "/alltime": "2026-12-17T16:11:11.000Z",
    "/data": "2026-12-17T16:11:11.000Z",
    "/timeline": "2026-12-17T16:11:11.000Z",
    "/calendar": "2026-12-17T16:11:11.000Z",
    "/perhour": "2026-12-17T16:11:11.000Z",
    "/suggestions": "2026-12-17T16:11:11.000Z",
    "/submit": "2026-12-17T16:11:11.000Z",
  },
};
