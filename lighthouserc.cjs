// Lab budgets for the five deployed pages, run with mobile form factor and
// simulated throttling. A .cjs file (not .json) so the numbers can carry the
// date and the reason they are where they are.
//
// Re-measured 2 January 2027 after the font split and per-view CSS bundles,
// three mobile runs per URL, on the live site:
//   /                LCP 2.2 s, TBT 32 ms, CLS 0.003, 253 KiB (259,350 B)
//   /data            LCP 2.5 s, TBT 38 ms, CLS 0,     348 KiB (356,559 B)
//   /calendar        LCP 2.3 s, TBT 47 ms, CLS 0,     332 KiB (340,150 B)
//   /calendar/2026-12/daily  LCP 2.0 s, TBT 0 ms, CLS 0, 134 KiB (137,651 B)
//   /submit          LCP 2.1 s, TBT 0 ms, CLS 0,      223 KiB (228,227 B)
//
// THESE ARE CEILINGS, NOT TARGETS. They are tightened to those measured mobile
// numbers: LCP was 3500 ms, TBT 200 ms and CLS 0.1. `/calendar/2026-12/daily`
// (the episode page) and `/submit` join the lab list so the pages this pass
// measured stay guarded. The total-byte cap moved from 400,000 to 370,000 B
// (largest after run 356,568 B). Font transfer is capped at 132,000 B (largest
// after run 128,775 B, down from 150,484 B before the split) and stylesheet
// transfer at 39,000 B (largest after run 37,314 B, down from 41,533 B before),
// so the old unsplit deploy fails both new caps on every measured page. Never
// raise a number to hide a regression.
//
// Calendar first-load pass, 2 January 2027: posters now wait for the viewport
// instead of prefetching 300px below it. Live profile (beacon included):
//   390x844   47 req / 350,753 B median -> 45 req / 342,644 B median
//   1280x900  70 req / 506,108 B median -> 57 req / 407,630 B median
// The /calendar matrix entry pins the beacon-blocked mobile run: total
// requests <= 43 (45 before), total bytes <= 336,000 (340,136 B before),
// image requests <= 3 and image bytes <= 16,500 (5 / 23,437 B before).
module.exports = {
  ci: {
    collect: {
      url: [
        'https://contenttrackerdashboard.pages.dev/',
        'https://contenttrackerdashboard.pages.dev/data',
        'https://contenttrackerdashboard.pages.dev/calendar',
        'https://contenttrackerdashboard.pages.dev/calendar/2026-12/daily',
        'https://contenttrackerdashboard.pages.dev/submit',
      ],
      numberOfRuns: 3,
      settings: {
        formFactor: 'mobile',
        throttlingMethod: 'simulate',
        onlyCategories: ['performance'],
        skipAudits: ['canonical', 'is-crawlable'],
        // These are the pages the weekly field job measures, so a lab run must
        // not count as a visitor: the Cloudflare beacon is blocked and the run
        // never reaches RUM. The budgets do not need it.
        blockedUrlPatterns: ['*cloudflareinsights.com*'],
      },
    },
    assert: {
      assertMatrix: [
        {
          matchingUrlPattern: '.*',
          assertions: {
            // Tightened 1 January 2027 to the live mobile medians above. Script
            // transfer had been 123 KB on /calendar before the deploy-time JS
            // minifier; the 90 KB cap fails if an unminified script ships again.
            'largest-contentful-paint': ['error', { maxNumericValue: 3000 }],
            'cumulative-layout-shift': ['error', { maxNumericValue: 0.05 }],
            'total-blocking-time': ['error', { maxNumericValue: 150 }],
            'first-contentful-paint': ['warn', { maxNumericValue: 2500 }],
            'categories:performance': ['error', { minScore: 0.9 }],
            'total-byte-weight': ['error', { maxNumericValue: 370000 }],
            'resource-summary:script:size': ['error', { maxNumericValue: 90000 }],
            // Added 2 January 2027: the split fonts and route CSS must stay below
            // the old full-font/single-bundle transfer on every mobile run.
            'resource-summary:font:size': ['error', { maxNumericValue: 132000 }],
            'resource-summary:stylesheet:size': ['error', { maxNumericValue: 39000 }],
          },
        },
        {
          matchingUrlPattern: '/calendar/?$',
          assertions: {
            'total-byte-weight': ['error', { maxNumericValue: 336000 }],
            'resource-summary:total:count': ['error', { maxNumericValue: 43 }],
            'resource-summary:image:count': ['error', { maxNumericValue: 3 }],
            'resource-summary:image:size': ['error', { maxNumericValue: 16500 }],
          },
        },
      ],
    },
    upload: {
      target: 'temporary-public-storage',
    },
  },
};
