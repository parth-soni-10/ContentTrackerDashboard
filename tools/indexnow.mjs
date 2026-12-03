#!/usr/bin/env node
/**
 * Tell IndexNow (Bing, Yandex and the other participants) about this site's
 * URLs. Google ignores IndexNow, so this complements the sitemap and Search
 * Console rather than replacing either.
 *
 *   node tools/indexnow.mjs                 # dry run: what would be sent
 *   node tools/indexnow.mjs --send          # submit the sitemap's URLs
 *   node tools/indexnow.mjs --send --only=help,press
 *
 * The key is public by design: it must be served at /<key>.txt on the same
 * host. This repository keeps it at the root, and the script refuses to send
 * unless that file exists and contains the key. `--only` matches a path or a
 * path fragment, which is how a single deploy of one page is submitted.
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENDPOINT = "https://api.indexnow.org/indexnow";

function findKey() {
  const file = readdirSync(ROOT).find(name => /^[a-f0-9]{32}\.txt$/i.test(name));
  if (!file) throw new Error("No IndexNow key file (32 hex characters + .txt) at the repository root.");
  const value = readFileSync(join(ROOT, file), "utf8").trim();
  const expected = file.replace(/\.txt$/i, "");
  if (value !== expected) throw new Error(`${file} does not contain its own key.`);
  return { key: value, file };
}

function sitemapUrls() {
  const xml = readFileSync(join(ROOT, "sitemap.xml"), "utf8");
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1].trim());
  // IndexNow takes full URLs; a fragment is not a separate address to crawl.
  // The sitemap now uses paths, but stripping a fragment keeps an old caller
  // from publishing /#data and / as two URLs.
  return [...new Set(urls.map(url => url.replace(/#.*$/, "")))];
}

const args = process.argv.slice(2);
const send = args.includes("--send");
const only = (args.find(arg => arg.startsWith("--only=")) || "").slice("--only=".length);

let key;
try {
  key = findKey();
} catch (error) {
  console.error(`indexnow: ${error.message}`);
  process.exit(1);
}

const host = new URL(sitemapUrls()[0]).host;
const keyLocation = `https://${host}/${key.file}`;
let urls = sitemapUrls();
if (only) urls = urls.filter(url => only.split(",").some(part => url.includes(part.trim())));
if (!urls.length) {
  console.error("indexnow: no URLs matched.");
  process.exit(1);
}

console.log(`IndexNow host: ${host}`);
console.log(`Key: ${key.key} (served at ${keyLocation})`);
console.log(`${urls.length} URL(s):`);
for (const url of urls) console.log(`  ${url}`);

if (!send) {
  console.log("\nDry run. Re-run with --send to submit.");
  process.exit(0);
}

// Confirm the key file is actually published before claiming the URL list is
// verifiable; a key that 404s makes the submission fail at the other end.
try {
  const response = await fetch(keyLocation, { signal: AbortSignal.timeout(15000) });
  const body = response.ok ? (await response.text()).trim() : "";
  if (!response.ok || body !== key.key) {
    console.error(`indexnow: ${keyLocation} answered ${response.status} or the wrong body; not submitting.`);
    process.exit(1);
  }
} catch (error) {
  console.error(`indexnow: could not read ${keyLocation}: ${error.message}`);
  process.exit(1);
}

const response = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host, key: key.key, keyLocation, urlList: urls }),
  signal: AbortSignal.timeout(20000),
});
console.log(`\nIndexNow answered ${response.status} ${response.statusText}.`);
if (response.status >= 400) {
  console.error((await response.text()).slice(0, 500));
  process.exit(1);
}
