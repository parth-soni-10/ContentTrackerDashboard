// Lab budgets for the three deployed pages, run with mobile form factor and
// simulated throttling. A .cjs file (not .json) so the numbers can carry the
// date and the reason they are where they are.
//
// Measured 11 December 2026, three runs per URL, after the layout rebuild:
//   /          LCP 4.0-4.7 s, CLS 0.00-0.21, TBT 21-37 ms
//   /data      LCP 5.0-5.3 s, CLS 0.07,      TBT 59-80 ms
//   /calendar  LCP 4.7-5.2 s, CLS 0.07-0.21, TBT 71-77 ms
//
// THESE ARE CEILINGS, NOT TARGETS. LCP must come down to 2500 ms and CLS to
// 0.1 - the budgets only keep the weekly check honest and green while that
// work is outstanding. Tighten each number as soon as its page beats it; never
// raise one to hide a regression.
module.exports = {
  ci: {
    collect: {
      url: [
        'https://contenttrackerdashboard.pages.dev/',
        'https://contenttrackerdashboard.pages.dev/data',
        'https://contenttrackerdashboard.pages.dev/calendar',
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
        // Tightened in the December 2026 speed pass after the live mobile lab
        // measured home LCP 2.9s, calendar LCP 3.0s, episode LCP 2.6s,
        // TBT 0-97 ms and CLS 0-0.006.
        'largest-contentful-paint': ['error', { maxNumericValue: 3500 }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
        'total-blocking-time': ['error', { maxNumericValue: 200 }],
        'first-contentful-paint': ['warn', { maxNumericValue: 3000 }],
        'categories:performance': ['warn', { minScore: 0.75 }],
      },
    },
    upload: {
      target: 'temporary-public-storage',
    },
  },
};
