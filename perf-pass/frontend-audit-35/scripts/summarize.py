#!/usr/bin/env python3
"""Summarise the real Lighthouse raw JSON into medians and run ranges."""
import glob, json, os, statistics, sys

ROOT = '/workspace/chats/78dddb2fc29335ad22a5c057/ContentTrackerDashboard'
RAW = f'{ROOT}/perf-pass/frontend-audit-35/raw'
ROUTES = [('/', 'home'), ('/current', 'current'), ('/alltime', 'alltime'), ('/data', 'data'), ('/calendar', 'calendar'), ('/timeline', 'timeline'), ('/about', 'about'), ('/help', 'help')]

def med(v, k):
    return statistics.median(x[k] for x in v)

def rng(v, k):
    return (min(x[k] for x in v), max(x[k] for x in v))

def run_stats(path):
    j = json.load(open(path))
    a = j['audits']
    reqs = a['network-requests']['details']['items']
    return {
        'perf': round(j['categories']['performance']['score'] * 100),
        'a11y': round(j['categories']['accessibility']['score'] * 100),
        'bp': round(j['categories']['best-practices']['score'] * 100),
        'seo': round(j['categories']['seo']['score'] * 100),
        'LCP': round(a['largest-contentful-paint']['numericValue']),
        'CLS': round(a['cumulative-layout-shift']['numericValue'], 4),
        'TBT': round(a['total-blocking-time']['numericValue'], 1),
        'FCP': round(a['first-contentful-paint']['numericValue']),
        'SI': round(a['speed-index']['numericValue']),
        'requests': len(reqs),
        'transfer': sum(x['transferSize'] for x in reqs),
        'decoded': sum(x.get('resourceSize', 0) for x in reqs),
    }

summary = {}
for target in ['live', 'local']:
    for device in ['mobile', 'desktop']:
        key = f'{target}-{device}'
        summary[key] = {}
        for route, slug in ROUTES:
            runs = []
            for i in range(1, 4):
                p = f'{RAW}/lighthouse-{target}/{slug}-{device}-{i}.json'
                if os.path.exists(p):
                    runs.append(run_stats(p))
            if not runs:
                continue
            summary[key][route] = {
                'runs': runs,
                'median': {k: med(runs, k) for k in runs[0]},
                'minmax': {k: rng(runs, k) for k in ['perf', 'LCP', 'CLS', 'TBT', 'requests', 'transfer', 'decoded']},
            }
json.dump(summary, open(f'{ROOT}/perf-pass/frontend-audit-35/raw/lighthouse-summary.json', 'w'), indent=2)

# Plain-text table for the report
lines = []
for key, routes in summary.items():
    lines.append(f'\n== {key} (3 runs per route, medians; min-max in brackets)')
    lines.append('| Route | Perf | A11y | BP | SEO | LCP ms | CLS | TBT ms | FCP ms | Requests | Transfer B | Decoded B |')
    lines.append('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
    for route, _ in ROUTES:
        if route not in routes:
            continue
        r = routes[route]
        m, mm = r['median'], r['minmax']
        lines.append(f"| `{route}` | {m['perf']} | {m['a11y']} | {m['bp']} | {m['seo']} | {m['LCP']} ({mm['LCP'][0]}-{mm['LCP'][1]}) | {m['CLS']} ({mm['CLS'][0]}-{mm['CLS'][1]}) | {m['TBT']} ({mm['TBT'][0]}-{mm['TBT'][1]}) | {m['FCP']} | {m['requests']} ({mm['requests'][0]}-{mm['requests'][1]}) | {m['transfer']} ({mm['transfer'][0]}-{mm['transfer'][1]}) | {m['decoded']} ({mm['decoded'][0]}-{mm['decoded'][1]}) |")
text = '\n'.join(lines)
open(f'{ROOT}/perf-pass/frontend-audit-35/raw/commands/lighthouse-summary.txt', 'w').write(text)
print(text)
