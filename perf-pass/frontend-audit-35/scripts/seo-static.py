#!/usr/bin/env python3
"""Real SEO/social/static-asset checks for the 35-point audit."""
import gzip, json, os, re, ssl, subprocess, urllib.request, zlib
from html.parser import HTMLParser

ROOT = '/workspace/chats/78dddb2fc29335ad22a5c057/ContentTrackerDashboard'
OUT = f'{ROOT}/perf-pass/frontend-audit-35/raw'
BASE = 'https://contenttrackerdashboard.pages.dev'
ROUTES = ['/', '/current', '/alltime', '/data', '/calendar', '/timeline', '/about', '/help']

def fetch(url):
    import time
    for attempt in range(4):
        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 audit', 'Connection': 'close'})
        try:
            with urllib.request.urlopen(req, timeout=45) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers), e.read()
        except Exception as e:
            if attempt == 3:
                return 0, {}, str(e).encode()
            time.sleep(1.5)

def meta(html, attr, key):
    # Match either quote style around content, allowing the other quote inside.
    for pat in [
        rf'<meta [^>]*{attr}=["\']{re.escape(key)}["\'][^>]*content="([^"]*)"',
        rf"<meta [^>]*{attr}=[\"']{re.escape(key)}[\"'][^>]*content='([^']*)'",
        rf'<meta [^>]*content="([^"]*)"[^>]*{attr}=["\']{re.escape(key)}["\']',
        rf"<meta [^>]*content='([^']*)'[^>]*{attr}=[\"']{re.escape(key)}[\"']",
    ]:
        m = re.search(pat, html, re.I)
        if m:
            return m.group(1)
    return None

def link(html, rel):
    m = re.search(rf'<link [^>]*rel=["\']{re.escape(rel)}["\'][^>]*>', html, re.I)
    if not m: return None
    hm = re.search(r'href=["\']([^"\']*)["\']', m.group(0), re.I)
    return hm.group(1) if hm else None

routes = {}
for route in ROUTES:
    status, headers, body = fetch(BASE + route)
    html = body.decode('utf-8', 'replace')
    lds = re.findall(r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', html, re.S | re.I)
    ld_types = []
    ld_valid = []
    for raw in lds:
        try:
            obj = json.loads(raw)
            ld_valid.append(True)
            if '@graph' in obj:
                ld_types += [n.get('@type') for n in obj['@graph'] if isinstance(n, dict)]
            else:
                ld_types.append(obj.get('@type'))
        except Exception as e:
            ld_valid.append(False)
    h1s = [re.sub(r'<[^>]+>', '', h).strip() for h in re.findall(r'<h1[^>]*>(.*?)</h1>', html, re.S | re.I)]
    img = meta(html, 'property', 'og:image')
    img_status = img_bytes = img_type = None
    if img:
        s, h, b = fetch(img)
        img_status, img_bytes, img_type = s, len(b), h.get('Content-Type')
    routes[route] = {
        'status': status,
        'finalContentType': headers.get('Content-Type') or headers.get('content-type'),
        'contentEncoding': headers.get('Content-Encoding') or headers.get('content-encoding'),
        'title': (re.search(r'<title>(.*?)</title>', html, re.S | re.I) or [None, None])[1],
        'titleLen': len((re.search(r'<title>(.*?)</title>', html, re.S | re.I) or [None, ''])[1] or ''),
        'description': meta(html, 'name', 'description'),
        'descriptionLen': len(meta(html, 'name', 'description') or ''),
        'canonical': link(html, 'canonical'),
        'robotsMeta': meta(html, 'name', 'robots'),
        'lang': (re.search(r'<html[^>]*lang=["\']([^"\']+)', html, re.I) or [None, None])[1],
        'viewport': meta(html, 'name', 'viewport'),
        'ogTitle': meta(html, 'property', 'og:title'),
        'ogDescription': meta(html, 'property', 'og:description'),
        'ogUrl': meta(html, 'property', 'og:url'),
        'ogImage': img,
        'ogImageWidth': meta(html, 'property', 'og:image:width'),
        'ogImageHeight': meta(html, 'property', 'og:image:height'),
        'ogImageAlt': meta(html, 'property', 'og:image:alt'),
        'twitterCard': meta(html, 'name', 'twitter:card'),
        'twitterImage': meta(html, 'name', 'twitter:image'),
        'jsonLdBlocks': len(lds),
        'jsonLdValid': ld_valid,
        'jsonLdTypes': ld_types,
        'h1Count': len(h1s),
        'h1': h1s[:3],
        'shareImageStatus': img_status,
        'shareImageBytes': img_bytes,
        'shareImageType': img_type,
        'htmlBytes': len(body),
    }

# robots, sitemap, 404, sitemap URL statuses
robots = fetch(BASE + '/robots.txt')
sitemap = fetch(BASE + '/sitemap.xml')
sm_html = sitemap[2].decode('utf-8', 'replace')
locs = re.findall(r'<loc>([^<]+)</loc>', sm_html)
sm_status = []
for loc in locs:
    path = loc.replace(BASE, '') or '/'
    s, h, b = fetch(loc)
    sm_status.append({'path': path, 'status': s, 'bytes': len(b), 'contentType': h.get('Content-Type')})
notfound = fetch(BASE + '/definitely-not-a-page')
nf_html = notfound[2].decode('utf-8', 'replace')
seo = {
    'routes': routes,
    'robots': {'status': robots[0], 'bytes': len(robots[2]), 'body': robots[2].decode('utf-8', 'replace')},
    'sitemap': {'status': sitemap[0], 'bytes': len(sitemap[2]), 'urlCount': len(locs), 'urlStatuses': sm_status},
    '404': {'status': notfound[0], 'bytes': len(notfound[2]), 'title': (re.search(r'<title>(.*?)</title>', nf_html, re.S | re.I) or [None, None])[1], 'robotsMeta': meta(nf_html, 'name', 'robots'), 'hasH1': bool(re.search(r'<h1[^>]*>', nf_html, re.I))},
}
json.dump(seo, open(f'{OUT}/commands/seo-routes-live.json', 'w'), indent=2)

# Static source facts: staged asset bytes, compression, fonts, print, deps.
dist = f'{ROOT}/.pages-dist'
def sizes(name):
    p = f'{dist}/{name}'
    if not os.path.exists(p): return None
    raw = open(p, 'rb').read()
    br = subprocess.run(['node', '-e', "const fs=require('fs'),z=require('zlib');const b=fs.readFileSync(process.argv[1]);process.stdout.write(String(z.brotliCompressSync(b).length))", p], capture_output=True, text=True)
    return {'file': name, 'raw': len(raw), 'gzip': len(gzip.compress(raw, 9)), 'br': int(br.stdout or 0)}
assets = []
for name in ['bundle.0fa5884ee1.css', 'docs.53ffd93e6b.css', 'app.ffd377b0d4.js', 'shared.e06cb9c9e9.js', 'theme-init.70e47c91eb.js', 'view-routes.1376775c56.js', 'view-meta.9ec3a597b6.js', 'view-filters.8844e13e69.js', 'polish.025fc0cc73.js', 'gooey-nav.00d1a041e7.js', 'admin-write.1b1a3adaf6.js']:
    s = sizes(name)
    if s: assets.append(s)
pkg = json.load(open(f'{ROOT}/package.json'))
idx = open(f'{dist}/index.html', encoding='utf-8').read()
css = open(f'{dist}/bundle.0fa5884ee1.css', encoding='utf-8').read()
static = {
    'stagedAssets': assets,
    'packageDependencies': pkg.get('dependencies', {}),
    'devDependencies': pkg.get('devDependencies', {}),
    'fontFaces': re.findall(r'@font-face\{[^}]+\}', css)[:6],
    'fontDisplay': sorted(set(re.findall(r'font-display:\s*([^;}]+)', css))),
    'printRules': [l.strip()[:200] for l in subprocess.run(['grep', '-rn', '@media print', '--include=*.css', '--exclude-dir=perf-pass', '--exclude-dir=.pages-dist', ROOT], capture_output=True, text=True).stdout.splitlines()],
    'indexStylesheets': re.findall(r'<link[^>]*rel=["\']stylesheet["\'][^>]*>', idx),
    'indexPreloads': re.findall(r'<link[^>]*rel=["\']preload["\'][^>]*>', idx),
    'indexScripts': re.findall(r'<script[^>]*src=["\']([^"\']+)', idx),
    'indexHasStaticShell': 'class="no-js"' in idx and 'id="app"' in idx,
}
json.dump(static, open(f'{OUT}/commands/static-analysis.json', 'w'), indent=2)
print(json.dumps({
    'routes': {k: {kk: v[kk] for kk in ['status', 'titleLen', 'descriptionLen', 'canonical', 'jsonLdBlocks', 'jsonLdTypes', 'h1Count', 'ogImage', 'shareImageStatus', 'shareImageBytes']} for k, v in routes.items()},
    'sitemap': {'urlCount': len(locs), 'all200': all(x['status'] == 200 for x in sm_status), 'bad': [x for x in sm_status if x['status'] != 200]},
    '404': seo['404'],
    'static': {'assets': assets, 'fontDisplay': static['fontDisplay'], 'printRules': static['printRules'], 'indexScripts': static['indexScripts'], 'indexStylesheets': static['indexStylesheets']},
}, indent=2))
