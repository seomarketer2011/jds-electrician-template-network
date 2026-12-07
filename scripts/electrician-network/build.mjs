#!/usr/bin/env node
// Standalone electrician-network builder.
//
// For each row in data/electrician-network/sites.json it copies
// templates/electricain/, replaces the site tokens, then (optionally) runs
// `astro build` and deploys dist/ to Cloudflare Pages with `wrangler`.
//
// Self-contained — depends only on Node built-ins. No content engine.
//
// Usage:
//   node scripts/electrician-network/build.mjs --domain X --dry-run     # substitute only
//   node scripts/electrician-network/build.mjs --domain X --skip-deploy # build, no deploy
//   node scripts/electrician-network/build.mjs                          # build + deploy all
//
// Tokens replaced: {{name}} {{phone}} {{phone_tel}} {{location}} {{city}}
//   {{street}} {{state}} {{postcode}} {{site_title}} {{meta_title}}
//   {{meta_description}} {{last}} {{domain}} {{email}}

import { readFileSync, writeFileSync, existsSync, mkdirSync, cpSync, readdirSync, statSync, rmSync } from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TEMPLATE_DIR = join(ROOT, "templates", "electricain");
const SITES_JSON = join(ROOT, "data", "electrician-network", "sites.json");
const OUTPUT_ROOT = join(ROOT, "output", "electrician-network");

const TEXT_EXTS = new Set([
  ".astro", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".json", ".md", ".html", ".css", ".svg", ".txt",
]);

// Cloudflare Pages config files carry no extension, so TEXT_EXTS misses them.
// They hold per-site values (_redirects does the www -> apex 301), so they must
// be token-substituted too or every site ships the seed site's domain.
const TEXT_BASENAMES = new Set(["_redirects", "_headers"]);

const args = parseArgs(process.argv.slice(2));

if (!existsSync(SITES_JSON)) {
  console.error(`No sites file at ${SITES_JSON}`);
  process.exit(1);
}
let sites = JSON.parse(readFileSync(SITES_JSON, "utf8"));
if (args.domain) sites = sites.filter((s) => s.domain === args.domain);
if (!sites.length) {
  console.error(args.domain ? `No site with domain ${args.domain}` : "sites.json is empty");
  process.exit(1);
}

const results = { ok: [], failed: [] };

for (const site of sites) {
  const cfProject = site.cf_project || site.domain.replace(/\./g, "-");
  console.log(`\n=== ${site.domain} (${cfProject}) ===`);
  const scratch = join(OUTPUT_ROOT, cfProject);
  try {
    prepareScratch(scratch);
    substituteTokens(scratch, site);
    console.log("  tokens substituted");
    if (!args.dry_run) {
      runBuild(scratch);
      if (!args.skip_deploy) { runDeploy(scratch, cfProject); purgeAndWarm(site.domain, join(scratch, "dist")); }
    }
    console.log("  OK");
    results.ok.push({ ...site, cfProject });
  } catch (err) {
    console.error(`  FAIL: ${err.message}`);
    results.failed.push({ ...site, error: err.message });
  }
}

console.log(`\n--- Summary ---`);
console.log(`  Succeeded: ${results.ok.length}`);
console.log(`  Failed:    ${results.failed.length}`);
if (results.failed.length) {
  for (const f of results.failed) console.log(`    FAIL ${f.domain}: ${f.error}`);
  process.exit(1);
}

// ---------- helpers ----------

function parseArgs(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith("--")) {
      const key = tok.slice(2).replace(/-/g, "_");
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) { a[key] = next; i++; }
      else a[key] = true;
    } else a._.push(tok);
  }
  return a;
}

function prepareScratch(scratch) {
  if (existsSync(scratch)) rmSync(scratch, { recursive: true, force: true });
  mkdirSync(scratch, { recursive: true });
  cpSync(TEMPLATE_DIR, scratch, {
    recursive: true,
    filter: (src) => {
      const rel = relative(TEMPLATE_DIR, src);
      if (!rel) return true;
      const first = rel.split("/")[0];
      return !["node_modules", "dist", ".astro", ".vercel", ".turbo"].includes(first)
        && !src.endsWith(".DS_Store");
    },
  });
}

function substituteTokens(scratch, site) {
  const addr = site.address || {};
  const tokens = {
    "{{name}}": site.name || "",
    "{{phone}}": site.phone || "",
    "{{phone_tel}}": telHref(site.phone),
    "{{email}}": site.email || "",
    "{{location}}": site.location || addr.city || "",
    "{{city}}": addr.city || site.location || "",
    "{{street}}": addr.street || "",
    "{{state}}": addr.state || "",
    "{{postcode}}": addr.postcode || "",
    "{{site_title}}": site.site_title || site.name || "",
    "{{meta_title}}": site.meta_title || site.site_title || site.name || "",
    "{{meta_description}}": site.meta_description || "",
    "{{last}}": site.last || "",
    "{{domain}}": site.domain || "",
  };
  // Dotted aliases. about.astro uses {{address.city}}/{{address.state}}; without
  // these the token survives substitution and Astro parses the leftover
  // {address.city} as a JS expression, failing every build with
  // 'Expected "}" but found "."'.
  tokens["{{address.street}}"] = tokens["{{street}}"];
  tokens["{{address.city}}"] = tokens["{{city}}"];
  tokens["{{address.state}}"] = tokens["{{state}}"];
  tokens["{{address.postcode}}"] = tokens["{{postcode}}"];
  walk(scratch, (file) => {
    const dot = file.lastIndexOf(".");
    const ext = dot === -1 ? "" : file.slice(dot).toLowerCase();
    const base = file.slice(file.replace(/\\/g, "/").lastIndexOf("/") + 1);
    if (!TEXT_EXTS.has(ext) && !TEXT_BASENAMES.has(base)) return;
    let content = readFileSync(file, "utf8");
    let changed = false;
    for (const [tok, val] of Object.entries(tokens)) {
      if (content.includes(tok)) { content = content.split(tok).join(val); changed = true; }
    }
    if (changed) writeFileSync(file, content);
  });
}

function walk(dir, fn) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, fn);
    else fn(full);
  }
}

function telHref(phone) {
  const digits = (phone || "").replace(/\D/g, "");
  if (digits.startsWith("0")) return `+44${digits.slice(1)}`;
  if (digits.startsWith("44")) return `+${digits}`;
  return digits ? `+44${digits}` : "";
}

function runBuild(scratch) {
  console.log("  installing deps (npm install --no-audit --no-fund)…");
  sh("npm", ["install", "--no-audit", "--no-fund", "--no-package-lock"], scratch);
  console.log("  building (astro build)…");
  sh("npx", ["astro", "build"], scratch);
  if (!existsSync(join(scratch, "dist"))) throw new Error("dist/ not produced by build");
}

function runDeploy(scratch, project) {
  console.log(`  deploying to CF Pages project '${project}'…`);
  sh("npx", ["wrangler", "pages", "deploy", "dist",
    "--project-name", project, "--branch", "main", "--commit-dirty=true"], scratch);
}

// The zone caches every page at the Cloudflare edge for 30 days (Dec 2026, tools/purge-warm.mjs):
// purge this host and re-warm its pages after a deploy, or visitors keep the old build. Never fails the deploy.
function purgeAndWarm(domain, dist) {
  const r = spawnSync(process.execPath, [join(ROOT, "tools", "purge-warm.mjs"), domain, "--dist", dist], { stdio: "inherit", env: process.env });
  if (r.status !== 0) console.warn(`  purge/warm reported problems for ${domain}`);
}

function sh(cmd, cmdArgs, cwd) {
  const r = spawnSync(cmd, cmdArgs, { cwd, stdio: "inherit", env: process.env });
  if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs.join(" ")} exited ${r.status}`);
}
