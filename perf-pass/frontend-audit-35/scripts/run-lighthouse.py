#!/usr/bin/env python3
"""Run real Lighthouse 12.8.2 profiles and keep raw JSON.

Usage: run-lighthouse.py <live|local> <mobile|desktop> <runs> [pages...]
Mobile is Lighthouse's default mobile profile (4x CPU slowdown, simulated
throttled 4G: 150 ms RTT, 1.6 Mbps down). Desktop uses --preset=desktop.
Cloudflare's beacon is NOT blocked, so live numbers include the real
third-party script the site ships.
"""
import json, os, subprocess, sys, time

ROOT = '/workspace/chats/78dddb2fc29335ad22a5c057'
REPO = f'{ROOT}/ContentTrackerDashboard'
OUT = f'{REPO}/perf-pass/frontend-audit-35/raw'
LH = f'{ROOT}/perf-pass/node_modules/lighthouse/cli/index.js'
PAGES = ['/', '/current', '/alltime', '/data', '/calendar', '/timeline', '/about', '/help']
SLUG = {'/': 'home', '/current': 'current', '/alltime': 'alltime', '/data': 'data', '/calendar': 'calendar', '/timeline': 'timeline', '/about': 'about', '/help': 'help'}

target, device, runs = sys.argv[1], sys.argv[2], int(sys.argv[3])
pages = sys.argv[4:] or PAGES
base = 'https://contenttrackerdashboard.pages.dev' if target == 'live' else 'http://127.0.0.1:8899'
outdir = f'{OUT}/lighthouse-{target}'
os.makedirs(outdir, exist_ok=True)

for page in pages:
    for i in range(1, runs + 1):
        out = f'{outdir}/{SLUG[page]}-{device}-{i}.json'
        cmd = ['node', LH, base + page, '--output=json', f'--output-path={out}', '--quiet',
               '--only-categories=performance,accessibility,best-practices,seo',
               '--chrome-flags=--headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage']
        if device == 'desktop':
            cmd.append('--preset=desktop')
        t = time.time()
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0 or not os.path.exists(out):
            print('FAIL', page, device, i, r.stderr[-800:], flush=True)
            sys.exit(1)
        j = json.load(open(out))
        a = j['audits']
        reqs = a['network-requests']['details']['items']
        print(json.dumps({
            'target': target, 'route': page, 'device': device, 'run': i,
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
            'sec': round(time.time() - t, 1),
        }), flush=True)
