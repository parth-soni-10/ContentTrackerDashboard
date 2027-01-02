#!/usr/bin/env python3
"""Extract per-route audit details (unused CSS/JS, render blocking, third-party,
resource budgets, images, font, cache, DOM, main-thread) from raw LH JSON."""
import glob, json, os, statistics

ROOT = '/workspace/chats/78dddb2fc29335ad22a5c057/ContentTrackerDashboard'
RAW = f'{ROOT}/perf-pass/frontend-audit-35/raw'
ROUTES = [('/', 'home'), ('/current', 'current'), ('/alltime', 'alltime'), ('/data', 'data'), ('/calendar', 'calendar'), ('/timeline', 'timeline'), ('/about', 'about'), ('/help', 'help')]

def num(a, k, default=0):
    v = a.get(k, {})
    return v.get('numericValue', default) if v.get('numericValue') is not None else default

def detail_items(a, k):
    return a.get(k, {}).get('details', {}).get('items', [])

out = {}
for target in ['live', 'local']:
    for device in ['mobile', 'desktop']:
        key = f'{target}-{device}'
        out[key] = {}
        for route, slug in ROUTES:
            runs = []
            for i in range(1, 4):
                p = f'{RAW}/lighthouse-{target}/{slug}-{device}-{i}.json'
                if not os.path.exists(p): continue
                j = json.load(open(p)); a = j['audits']
                res = {x['resourceType']: x for x in detail_items(a, 'resource-summary')}
                def rsum(t, f='transferSize'):
                    x = res.get(t) or res.get('total' if t == 'total' else t, {})
                    return x.get(f, 0)
                items_unused_css = detail_items(a, 'unused-css-rules')
                items_unused_js = detail_items(a, 'unused-javascript')
                items_rb = detail_items(a, 'render-blocking-resources')
                items_tp = detail_items(a, 'third-party-summary')
                items_cache = detail_items(a, 'uses-long-cache-ttl')
                items_img = detail_items(a, 'uses-responsive-images')
                items_modern = detail_items(a, 'modern-image-formats')
                items_unsized = detail_items(a, 'unsized-images')
                items_legacy = detail_items(a, 'legacy-javascript')
                items_offscreen = detail_items(a, 'offscreen-images')
                reqs = detail_items(a, 'network-requests')
                hosts = sorted({r['url'].split('/')[2] for r in reqs if '://' in r['url']})
                runs.append({
                    'unusedCssBytes': sum(x.get('wastedBytes', 0) for x in items_unused_css),
                    'unusedCssRawBytes': sum(x.get('totalBytes', 0) for x in items_unused_css),
                    'unusedJsBytes': sum(x.get('wastedBytes', 0) for x in items_unused_js),
                    'unusedJsItems': len(items_unused_js),
                    'renderBlockingCount': len(items_rb),
                    'renderBlockingMs': sum(x.get('wastedMs', 0) for x in items_rb),
                    'renderBlockingUrls': [x.get('url', '') for x in items_rb],
                    'thirdPartyEntities': [{'entity': x.get('entity'), 'transferSize': x.get('transferSize'), 'mainThreadTime': round(x.get('mainThreadTime', 0))} for x in items_tp],
                    'longCacheTtlItems': [{'url': x.get('url', '')[:120], 'cacheLifetimeMs': x.get('cacheLifetimeMs')} for x in items_cache],
                    'legacyJsBytes': sum(x.get('wastedBytes', 0) for x in items_legacy),
                    'responsiveImageItems': len(items_img),
                    'modernImageItems': len(items_modern),
                    'unsizedImageItems': len(items_unsized),
                    'offscreenImageItems': len(items_offscreen),
                    'scriptTransfer': rsum('script'),
                    'scriptCount': rsum('script', 'requestCount'),
                    'fontTransfer': rsum('font'),
                    'stylesheetTransfer': rsum('stylesheet'),
                    'stylesheetCount': rsum('stylesheet', 'requestCount'),
                    'imageTransfer': rsum('image'),
                    'imageCount': rsum('image', 'requestCount'),
                    'documentTransfer': rsum('document'),
                    'totalTransfer': rsum('total'),
                    'totalRequests': rsum('total', 'requestCount'),
                    'domSize': num(a, 'dom-size'),
                    'mainThreadMs': num(a, 'mainthread-work-breakdown'),
                    'bootupMs': num(a, 'bootup-time'),
                    'serverResponseMs': num(a, 'server-response-time'),
                    'hosts': hosts,
                    'failedAudits': {
                        cat: [ref['id'] for ref in j['categories'][cat]['auditRefs'] if ref.get('weight', 0) > 0 and a.get(ref['id'], {}).get('score') is not None and a[ref['id']]['score'] < 1]
                        for cat in ['performance', 'accessibility', 'best-practices', 'seo']
                    },
                })
            if not runs: continue
            def med(k):
                vals = [r[k] for r in runs]
                return statistics.median(vals)
            out[key][route] = {
                'runs': runs,
                'median': {k: med(k) for k in runs[0] if isinstance(runs[0][k], (int, float))},
            }

json.dump(out, open(f'{RAW}/lighthouse-audits-summary.json', 'w'), indent=2)
lines = []
for key in ['live-mobile', 'live-desktop', 'local-mobile', 'local-desktop']:
    lines.append(f'\n== {key} audit details (median of 3 runs)')
    lines.append('| Route | Unused CSS B | Unused JS B | Render-block ms (n) | Script B (n) | Font B | CSS B (n) | Image B (n) | DOM | Main thread ms | Legacy JS B | 3rd-party entities | Prefix |')
    lines.append('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |')
    for route, _ in ROUTES:
        if route not in out[key]: continue
        d = out[key][route]; m = d['median']; r0 = d['runs'][0]
        tp = ', '.join(x['entity'] or '?' for x in r0['thirdPartyEntities'])
        lines.append(f"| `{route}` | {m['unusedCssBytes']:.0f} | {m['unusedJsBytes']:.0f} | {m['renderBlockingMs']:.0f} ({m['renderBlockingCount']:.0f}) | {m['scriptTransfer']:.0f} ({m['scriptCount']:.0f}) | {m['fontTransfer']:.0f} | {m['stylesheetTransfer']:.0f} ({m['stylesheetCount']:.0f}) | {m['imageTransfer']:.0f} ({m['imageCount']:.0f}) | {m['domSize']:.0f} | {m['mainThreadMs']:.0f} | {m['legacyJsBytes']:.0f} | {tp} | {', '.join(r0['hosts'])} |")
text = '\n'.join(lines)
open(f'{RAW}/commands/lighthouse-audit-details.txt', 'w').write(text)
print(text[:6000])
