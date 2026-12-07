#!/usr/bin/env node
// Purge + warm after a deploy (Dec 2026). The zones in sites.json cache HTML at the Cloudflare edge for 30 days
// (zone-speed.mjs), so EVERY deploy must purge, or visitors keep getting the old pages.
//   purge: by hostname (only the deployed site; a brand zone holds ~10 sites), falls back to purge_everything.
//   warm:  requests every sitemap page + the assets the home page references, so the first visitor / Googlebot
//          gets a HIT in this machine's Cloudflare data centre and in the Smart Tiered Cache upper tier.
// Only purges zones that carry our cache rule (others are left alone, e.g. the 10 old city lock* sites).
// Needs CLOUDFLARE_EMAIL + CLOUDFLARE_API_KEY for the purge (exit 1 without them); the warm needs nothing.
// Usage: node purge-warm.mjs <host> --dist <dir>   (wait until the live origin serves <dir>, then purge + warm)
//        node purge-warm.mjs <host...>            (purge + warm now)
//        node purge-warm.mjs --warm-only <host...> | --list <file>   (one host per line)
// Exit 1 if any warmed URL is not 200.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
const API = "https://api.cloudflare.com/client/v4";
// On this Windows PC the key lives in the USER env vars but is sometimes missing from a shell: read it from there.
for (const k of ["CLOUDFLARE_EMAIL", "CLOUDFLARE_API_KEY"]) if (!process.env[k] && process.platform === "win32") {
  try { process.env[k] = execFileSync("powershell", ["-NoProfile", "-Command", `[Environment]::GetEnvironmentVariable('${k}','User')`], { encoding: "utf8" }).trim(); } catch {}
}
const H = { "X-Auth-Email": process.env.CLOUDFLARE_EMAIL, "X-Auth-Key": process.env.CLOUDFLARE_API_KEY, "Content-Type": "application/json" };
const UA = { "User-Agent": "Mozilla/5.0 (compatible; cache-warm/1.0)", "Accept-Encoding": "gzip, deflate, br" };
const DESC_PREFIX = "Cache HTML + assets at the edge";

async function zoneFor(host) {
  const parts = host.split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const r = await fetch(`${API}/zones?name=${parts.slice(i).join(".")}`, { headers: H }).then((r) => r.json());
    if (r.result?.[0]) return r.result[0].id;
  }
}
export async function purge(host) {
  if (!H["X-Auth-Key"]) return `PURGE FAILED: CLOUDFLARE_EMAIL / CLOUDFLARE_API_KEY not in env (pages stay stale for up to 30 days)`;
  const z = await zoneFor(host); if (!z) return `PURGE FAILED: no zone for ${host}`;
  const rs = await fetch(`${API}/zones/${z}/rulesets/phases/http_request_cache_settings/entrypoint`, { headers: H }).then((r) => r.json());
  if (!(rs.result?.rules || []).some((r) => (r.description || "").startsWith(DESC_PREFIX))) return `purge skipped (zone has no edge-cache rule)`;
  let r = await fetch(`${API}/zones/${z}/purge_cache`, { method: "POST", headers: H, body: JSON.stringify({ hosts: [host] }) }).then((r) => r.json());
  if (!r.success) r = await fetch(`${API}/zones/${z}/purge_cache`, { method: "POST", headers: H, body: '{"purge_everything":true}' }).then((r) => r.json());
  return r.success ? "purged" : `PURGE FAILED ${JSON.stringify(r.errors)}`;
}
// --dist mode. Pages rolls a deployment out file by file, so checking only the home page is not enough
// (London-Electricians-173, 7 Dec 2026: home new, service pages still old when the warm ran).
// distPages(): every dist/**/index.html (-> /path/) plus the root sitemap file.
export function distPages(dist) {
  const out = [];
  const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!e.name.startsWith("_") && !e.name.startsWith(".")) walk(path.join(d, e.name), rel + e.name + "/"); }
    else if (e.name === "index.html") out.push({ url: "/" + rel, file: path.join(d, e.name) }); } };
  walk(dist, "");
  const sm = fs.readdirSync(dist).filter((f) => /^sitemap.*\.xml$/.test(f)).sort((a, b) => (b.includes("index") - a.includes("index")))[0];
  if (sm) out.push({ url: "/" + sm, file: path.join(dist, sm) });
  return out;
}
// Compare every page with dist. bust=true fetches with a cache-busting query (a different cache key, so it always
// reaches the live Pages deployment); bust=false reads what the edge serves visitors. 8 at a time.
export async function compareWithDist(host, pages, bust) {
  const bad = []; let i = 0;
  await Promise.all(Array.from({ length: 8 }, async () => { while (i < pages.length) { const p = pages[i++];
    const u = `https://${host}${p.url}${bust ? `?v=${Date.now()}` : ""}`;
    try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(20000) }); const b = Buffer.from(await r.arrayBuffer());
      if (r.status !== 200 || !b.equals(fs.readFileSync(p.file))) bad.push(`${r.status} ${r.headers.get("cf-cache-status") || ""} age=${r.headers.get("age") || 0} ${p.url}`); }
    catch (e) { bad.push(`ERR ${p.url}`); } } }));
  return bad;
}
// Before purging: poll until the live origin serves EVERY page of dist (every 3 s, up to 180 s).
export async function waitForBuild(host, dist, maxMs = 180000) {
  const pages = distPages(dist); const t0 = Date.now(); let bad = [];
  while (Date.now() - t0 < maxMs) {
    bad = await compareWithDist(host, pages, true);
    if (!bad.length) return `new build live on all ${pages.length} pages after ${Math.round((Date.now() - t0) / 1000)} s`;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return `WAIT TIMED OUT after ${maxMs / 1000} s: ${bad.length}/${pages.length} pages still differ from ${dist} (e.g. ${bad.slice(0, 3).join(", ")}); purging anyway`;
}

async function get(u) {
  for (let t = 0; t < 2; t++) {
    try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(30000) }); const b = await r.text(); return { u, s: r.status, c: r.headers.get("cf-cache-status") || "", b }; }
    catch (e) { if (t) return { u, s: 0, c: String(e).slice(0, 60), b: "" }; }
  }
}
export async function warm(host) {
  const base = "https://" + host;
  const robots = (await get(base + "/robots.txt")).b;
  let maps = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
  if (!maps.length) maps = [base + "/sitemap-index.xml", base + "/sitemap.xml"];
  const urls = new Set([base + "/", base + "/robots.txt"]); const seen = new Set();
  while (maps.length) {
    const m = maps.shift(); if (seen.has(m)) continue; seen.add(m);
    const x = await get(m); if (x.s !== 200) continue; urls.add(m);
    const locs = [...x.b.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((k) => k[1].replace(/&amp;/g, "&"));
    if (/<sitemapindex/i.test(x.b)) maps.push(...locs); else locs.forEach((l) => urls.add(l));
  }
  const home = await get(base + "/");
  for (const a of home.b.matchAll(/(?:src|href|srcset)="(\/[^"#?\s]+\.(?:css|js|woff2?|webp|avif|png|svg|jpe?g|ico))/g)) urls.add(base + a[1]);
  const list = [...urls]; const out = []; let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (i < list.length) { const r = await get(list[i++]); out.push({ u: r.u, s: r.s, c: r.c }); } }));
  return { host, total: out.length, bad: out.filter((r) => r.s !== 200), hitBefore: out.filter((r) => r.c === "HIT").length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const warmOnly = args.includes("--warm-only");
  const di = args.indexOf("--dist"); const dist = di >= 0 ? args[di + 1] : null;
  if (dist) args.splice(di, 2);
  let hosts = args.filter((a) => !a.startsWith("--"));
  const li = args.indexOf("--list"); if (li >= 0) { hosts = hosts.filter((h) => h !== args[li + 1]); hosts.push(...fs.readFileSync(args[li + 1], "utf8").split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith("#"))); }
  const colo = (await (await fetch("https://www.cloudflare.com/cdn-cgi/trace")).text()).match(/colo=(\w+)/)?.[1];
  console.log(`warming via Cloudflare data centre ${colo}, ${hosts.length} host(s)`);
  let n = 0, bad = 0, k = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (k < hosts.length) {
      const h = hosts[k++];
      if (dist && !warmOnly) console.log(`${h}: ${await waitForBuild(h, dist)}`);
      const p = warmOnly ? "" : await purge(h);
      if (p.includes("no edge-cache rule")) { console.log(`${h}: ${p}, not warmed`); continue; }
      if (p === "purged") await new Promise((r) => setTimeout(r, 2000));
      if (p.startsWith("PURGE FAILED")) bad++;
      let r = await warm(h);
      if (dist && !warmOnly) {   // after the warm: the edge must now serve exactly dist, else purge + warm once more, then fail
        const pages = distPages(dist); let stale = await compareWithDist(h, pages, false);
        if (stale.length) { console.log(`${h}: ${stale.length} pages stale at the edge after warm (${stale.slice(0, 3).join(", ")}); purging + warming again`);
          await purge(h); await new Promise((q) => setTimeout(q, 2000)); r = await warm(h); stale = await compareWithDist(h, pages, false); }
        console.log(`${h}: edge check ${stale.length ? `FAILED, ${stale.length}/${pages.length} pages differ from dist: ${stale.slice(0, 5).join(", ")}` : `all ${pages.length} pages match dist`}`);
        bad += stale.length;
      }
      n += r.total; bad += r.bad.length;
      console.log(`${h}: ${p ? p + ", " : ""}${r.total} URLs warmed${r.bad.length ? `, ${r.bad.length} NOT 200: ` + r.bad.slice(0, 5).map((b) => `${b.s} ${b.u}`).join(" ") : ""}`);
    }
  }));
  console.log(`done: ${n} URLs, ${bad} not 200`);
  process.exit(bad ? 1 : 0);
}
