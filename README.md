# JDS Electrician Template Network

Standalone, templated pipeline for building and deploying a network of
electrician websites to Cloudflare Pages. Each site is produced by
token-replacing a shared Astro template (`templates/electricain`) with
per-site business data.

**Fully self-contained** — the builder uses only Node built-ins and has no
dependency on the content engine it was extracted from.

Seeded with the original **JDS Electricians Fulham** site
(`jdselectriciansfulham.co.uk`).

## Layout

| Path | What |
|------|------|
| `data/electrician-network/sites.json` | The site list (name, phone, address, meta, logo, CF project) |
| `templates/electricain/` | The shared electrician Astro template |
| `scripts/electrician-network/build.mjs` | Build / deploy orchestrator |
| `output/` | Per-site build output (git-ignored, regenerated) |

## Build & deploy

`scripts/electrician-network/build.mjs` copies the template for each row in
`data/electrician-network/sites.json`, replaces the site tokens, runs
`astro build`, and deploys `dist/` with `wrangler pages deploy`.

```bash
# Substitute tokens only — no build/deploy (fastest check)
node scripts/electrician-network/build.mjs --domain jdselectriciansfulham.co.uk --dry-run

# Build a single site, don't deploy
node scripts/electrician-network/build.mjs --domain jdselectriciansfulham.co.uk --skip-deploy

# Build + deploy every site in sites.json
node scripts/electrician-network/build.mjs
```

### Tokens replaced

`{{name}}` `{{phone}}` `{{phone_tel}}` `{{email}}` `{{location}}` `{{city}}`
`{{street}}` `{{state}}` `{{postcode}}` `{{site_title}}` `{{meta_title}}`
`{{meta_description}}` `{{last}}` `{{domain}}`

### Adding a site

Append an object to `data/electrician-network/sites.json` and drop the brand
logo into `templates/electricain/src/assets/` (matching `logo_url`), then run
the builder for that `--domain`.

## Required env (for real deploys)

Copy `.env.example` to `.env` and fill in your Cloudflare credentials:

```
CLOUDFLARE_ACCOUNT_ID=...
CLOUDFLARE_API_TOKEN=...          # or CLOUDFLARE_EMAIL + CLOUDFLARE_API_KEY
```

## Provenance

The template was extracted (fresh snapshot, no history) from the
`auto_html_creator` monorepo branch `claude/jds-electrician-template-lAuDY`.
The JDS Fulham site data was recovered from that repo's build records. The
original build used the legacy CSV/dashboard engine; this repo replaces that
with the self-contained `build.mjs` above.

## Edge cache (Dec 2026)
The jdselectriciansfulham.co.uk zone caches every page at the Cloudflare edge for 30 days (Cache Rule + Smart
Tiered Cache + TLS 1.2, set by `Desktop/Ehsan Khan/20 Edge Speed/zone-speed.mjs`). `build.mjs` therefore runs
`tools/purge-warm.mjs <domain>` after each deploy (needs CLOUDFLARE_EMAIL + CLOUDFLARE_API_KEY). The 6-hourly US
warm for this site runs from the `edge-cache-warm` repo.
