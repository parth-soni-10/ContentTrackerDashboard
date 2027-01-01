// Lab budgets for the five deployed pages, run with mobile form factor and
// simulated throttling. A .cjs file (not .json) so the numbers can carry the
// date and the reason they are where they are.
//
// Re-measured 1 January 2027, three mobile runs per URL, on the live site:
//   /                LCP 2.3 s, TBT 22-33 ms, CLS 0.004, 324-332 KiB
//   /data            LCP 2.8 s, TBT 41-89 ms, CLS 0,     418 KiB
//   /calendar        LCP 2.6 s, TBT 38-97 ms, CLS 0,     414 KiB
//   /calendar/2026-12/daily  LCP 2.3 s, TBT 0 ms, CLS 0, 200 KiB
//   /submit          LCP 2.4 s, TBT 0-19 ms, CLS 0-0.023, 284 KiB
//
// THESE ARE CEILINGS, NOT TARGETS. They are tightened to those measured mobile
// numbers: LCP was 3500 ms, TBT 200 ms and CLS 0.1. `/calendar/2026-12/daily`
// (the episode page) and `/submit` join the lab list so the pages this pass
// measured stay guarded. Never raise a number to hide a regression.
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
      assertions: {
        // Tightened 1 January 2027 to the live mobile medians above. Script
        // transfer had been 123 KB on /calendar before the deploy-time JS
        // minifier; the 90 KB cap fails if an unminified script ships again.
        'largest-contentful-paint': ['error', { maxNumericValue: 3000 }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.05 }],
        'total-blocking-time': ['error', { maxNumericValue: 150 }],
        'first-contentful-paint': ['warn', { maxNumericValue: 2500 }],
        'categories:performance': ['error', { minScore: 0.9 }],
        'total-byte-weight': ['error', { maxNumericValue: 400000 }],
        'resource-summary:script:size': ['error', { maxNumericValue: 90000 }],
      },
    },
    upload: {
      target: 'temporary-public-storage',
    },
  },
};
