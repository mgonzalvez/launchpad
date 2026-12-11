# AGENTS.md

## Git
- Branch: `main`, remote: `origin/main`
- `.gitignore` excludes: `AGENTS.md`, `CONTEXT.md`, `.pi/`, `voice-samples/`, `new/`, `upstream/` (browser-saved campaign pages used as scraping input — ~20 MB, would bloat the Pages artifact) and agent scratch dirs (`.code-graph/`, `.memory/`, `.nanocoder/`, `.qwen/`, `.smallcode/`). `blog/` is **not ignored** (the `# blog/` line is commented out — blog posts are tracked in git).
- `uploads/` is tracked, but the `pre-commit` hook only validates `content.json` — it does **not** auto-stage `uploads/`. Always `git add` new/changed image files explicitly, commit them, and push to remote — otherwise images will 404 on the live site.

## Project Overview
Static HTML/CSS/JS site for curated print-and-play board game crowdfunding projects. No build step, no npm, no frameworks. GitHub Pages with custom domain `launchpad.gonzhome.us` (set via `CNAME`).

All pages share `assets/app.js` (core logic + DOM utilities) and `assets/search.js` (client-side search), exported via `window.PNPL`. Each HTML page has an inline script calling `PNPL.loadContent()` → `PNPL.enrichProjects(data)` → render functions.

Pages: `index.html` (home), `live.html`, `upcoming.html`, `preview.html`, `archive.html`, `watchlist.html`, `submit.html`, `designer.html`, `publisher.html`, `blog/index.html`.

## Data Model
All content in `data/content.json`: `{ projects[], designers[], publishers[] }`.

- **Projects** have no manual status field — status is computed from `launchDate`/`endDate` via `projectStatus(p, now)`.
- `designer` (string) is legacy; `designers` (string[]) is modern. `enrichProjects()` resolves both into `designerItems[]`.
- Designer/publisher names in projects must match `name` fields in `designers[]`/`publishers[]` for profile links to resolve.

### Key project fields
| Field | Type | Notes |
|---|---|---|
| `slug` | string | Unique identifier |
| `title` / `summary` | string | Display name; 1-3 sentence description |
| `image` | string | Direct URL or `/uploads/...` |
| `platform` | string | Kickstarter, Gamefound, Itch.io, Crowdfunding, Store, Promo, Backerkit |
| `launchDate` / `endDate` | `YYYY-MM-DD` | ISO; empty = preview |
| `launchTime` / `endTime` | `HH:MM` | Optional time override |
| `primaryUrl` | string | External project URL |
| `isPreview` | boolean | No dates announced |
| `isPromo` | boolean | Promotional listing |
| `isLatePledge` / `hasLatePledge` | boolean | Either works |
| `latePledgeUrl` | string | Late pledge link |
| `isPreOrder` / `hasPreOrder` | boolean | Either works |
| `preOrderUrl` | string | Pre-order link |
| `imagePosition` | string | CSS fit position (e.g. `center 85%`) |

### Status (computed, never stored)
`preview` → `upcoming` → `live` → `late-pledge` / `pre-order` / `archived` / `promo`
- 24h grace period after end date for timezone safety (so a project listed with `endDate: 2026-11-05` stays `live` until 23:59 on 2026-11-06).
- **Exception:** `isArchived: true` forces status `archived` immediately, overriding the date math. Use it when a campaign actually closed earlier than the grace window implies. Only use for ended campaigns — do not set it on live/upcoming projects.

## Rendering Functions (`assets/app.js`)
- `projectCard(p, options)` — full card with badges, countdown, designer/publisher links.
- `projectTile(p)` — compact tile.
- `statusBadge(status, p, now)` / `countdownChip(status, p, now)` — auto-expiring badges.
- `projectIsJustLaunched(p, now)` / `projectIsEndingSoon(p, now)` — same-day detection.
- `personLink(type, name, customSlug)` — generates profile page links.
- `watchButton(project, compact)` — localStorage-backed watchlist (`pnpl_watchlist_v1`), synced via `storage` event.
- `getViewMode(page)` / `setViewMode(mode)` — per-page view preference (`pnpl_view_mode_v1`).- `getSortMode(page)` / `setSortMode(mode)` — per-page sort preference (`pnpl_sort_mode_v1`), also supports URL `?sort=` param.
- Sorting: `byEndAsc`, `byEndDesc`, `byLaunchAsc`, `byLaunchDesc`, `byTitleAsc`, `byTitleDesc`, `byPlatform`, `byStatusCategory`, `byWeekDesc`, `byArchivePriority`.

## submit.html Gotchas
- Submits via `formsubmit.co` to `mgonzalvez@gmail.com` + Google Sheets webhook (`postToGoogleSheets()` before `form.submit()`).
- Image URL must be a direct `.jpg`/`.png` link. Blocked hosts: Google Drive/Docs, Dropbox, OneDrive, iCloud, MEGA, Facebook, itch.io `/s/NNNNN/` paths.
- Required: email, title, URL, designer, summary, image URL. Dates required unless Preview = Yes.
- Late pledge URL required when late pledge is available.
- Submissions POST straight to the Google Apps Script Web App — no email relay. The endpoint URL is hardcoded in `submit.html`; `docs/submission-flow.md` documents the client behaviour and the `doPost` that must live in Apps Script.
- The client sends `Content-Type: text/plain` (CORS-safelisted, so no preflight) with `mode: 'no-cors'` because the Apps Script endpoint sends no CORS headers. Apps Script must parse `e.postData.contents`, **not** `e.parameter`.

## Deployment
- `.github/workflows/deploy-pages.yml` — deploys on push to `main` or manual dispatch. No build step; uploads entire repo root.
- Uses `actions/configure-pages@v5`, `actions/upload-pages-artifact@v3`, `actions/deploy-pages@v4`.

## Blog Workflow
- Posts are static HTML in `blog/` (tracked in git). `blog/index.html` is the blog landing page.
- **Always update `blog/index.html`** after creating a new post — add a new `<article class="blog-post-card blog-post-full">` block at the top.
- **Link every game to its project page on first mention** in body text (not in parenthetical lists or live rail). Use `primaryUrl` from `content.json`.
- Facebook post drafts go in `blog/facebook-post-*.txt` (local-only).
- Collage images go in `uploads/`, referenced as `/uploads/filename.jpg`.
- See `docs/blog-workflow.md` for full structure and HTML template.

## Scripts
- `node scripts/validate-content.js` — validates `content.json`. Exit 0 = valid, 1 = errors. Run before every commit.
- `node scripts/ui-check.js` — static checks for the shared design system + dark mode (tokens, legacy colors, per-page theme bootstrap, toggle wiring, carousel aria, meta/OG coverage). Exit 0 = pass.
- `node scripts/ui-smoke.js` — headless chromium CDP smoke test (renders a page, toggles theme, verifies persistence, checks carousel pause/reduced-motion, search focus trap, tap-target sizes, and that no project image 404s). Skips gracefully if chromium is absent.
- `node scripts/contrast-check.js` — WCAG contrast ratios for every text/surface token pair in both themes. Exit 0 = all ≥ 4.5:1.
- `node scripts/optimize-images.js` — re-encodes oversized uploads (opaque PNG → JPEG, transparent PNG → WebP, big JPEG → re-encoded JPEG, 1600px cap, quality 82) and rewrites every reference. Flags: `--dry-run`, `--verbose`, `--min-size=150000`, `--keep-original`, `--report-unused`.
- `node scripts/localize-images.js` — downloads hotlinked (signed, expiring) project art for all non-archived projects into `uploads/` and rewrites `image` to the local path. Flags: `--dry-run`, `--all`, `--concurrency=6`, `--verbose`. `git add uploads/` afterwards.
- `node scripts/add-project.js --title "..." --designer "..." --publisher "..." --platform Kickstarter --launchDate YYYY-MM-DD --endDate YYYY-MM-DD --image /uploads/file.jpg --primaryUrl https://...` — safe CLI for adding projects.
  - Accepts every platform in use: `Kickstarter, Gamefound, Itch.io, Backerkit, Indiegogo, Crowdfunding, Store, Patreon, Promo, Other`.
  - Refuses to write a duplicate `primaryUrl` (tracking params and trailing slashes are normalised away) or a duplicate title, and warns when a designer/publisher has no profile entry.
  - `--publisher` is required by the script even though it is optional in `content.json`.
- `node scripts/kicktraq-check.js [--fix] [--verbose]` — cross-references statuses against Kicktraq.
- `node scripts/status-check.js [--fix] [--verbose] [--quiet] [--out report.json]` — the status auditor: for every live/upcoming/preview project it resolves the real campaign state (saved page in `upstream/` → Kicktraq → direct fetch → Wayback), compares it with the status `assets/app.js` computes, and reports/applies date + `isPreview`/`isArchived` corrections. Dry run by default; `--fix` writes `content.json` and backs it up in `.cache/status-check/`. Cached in `.cache/status-check/` (6h TTL). See `docs/status-check.md`.
- `node scripts/lookup-project.js <url>` — extracts title, designer, dates, platform and hero image from a campaign page when Kickstarter/Gamefound/BGG/Reddit are bot-blocked from this machine. Flags: `--file saved.html`, `--save-wayback`, `--out project.json`. Falls back to r.jina.ai / a `LOOKUP_PROXY` worker / Wayback because the corporate egress IP gets a Cloudflare 403. See `docs/project-lookup.md`.
- `node scripts/ingest-upstream.js` — bulk-adds every campaign page saved in `upstream/` (browser → Save Page As…) that is not already in `content.json`, localising hero images into `uploads/`. Flags: `--dry-run`, `--verbose`, `--no-images`, `--dir=new`, `--cleanup` (deletes the ingested saved pages and their orphan `_files` folders). `git add uploads/` afterwards — see `docs/project-lookup.md`.
- `node scripts/add-meta-tags.js [--posts] [--force]` — inserts the meta description / Open Graph / theme-color / canonical block into pages that lack it (safety net for hand-written blog posts).
- `scripts/gas-domock.js` — runs the `doPost` documented in `docs/submission-flow.md` against a fake `SpreadsheetApp` built from the real `Submissions` header row. Catches column-mapping, dedupe and junk-input bugs without touching the live sheet. Run it after editing that doc.
- `scripts/submit-smoke.js` — headless chromium CDP test for `submit.html`: validation paths, the duplicate guard, `text/plain` content type, and that network failure/timeout never fakes a success confirmation. The Apps Script endpoint is stubbed and network-blocked, so it never writes to the real sheet. Skips gracefully if chromium is absent.
- `scripts/submission-triage.js` — classifies submissions into new / already-listed / needs-attention and prints a markdown report with a ready-to-run `add-project.js` recipe per new item. **Never writes `content.json`.** Reads via the Apps Script `doGet` (not a published CSV — that sheet has submitter emails). See `docs/submission-triage.md`.
- `scripts/gas-doget-test.js` — verifies the triage endpoint's token gate and that `submitter_email` never appears in its payload.
- Workflow `.github/workflows/submission-triage.yml` — daily, `issues: write` only, posts/updates a single "Submission triage" Issue.
- Pre-commit hook: `cp scripts/pre-commit .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit`

## Pi Agent Workflow
When adding a new campaign:
1. Get the details from the campaign URL with `node scripts/lookup-project.js <url>`. If it is blocked, save the page from a browser into `upstream/` and run `node scripts/ingest-upstream.js` (or `lookup-project.js --file saved.html`). Do **not** expect plain `curl` to work — see `docs/project-lookup.md`.
2. Run `node scripts/validate-content.js` before committing.
3. Pre-commit hook runs validation automatically (if installed).
4. Verify image URLs match the project — cross-check project URL against image URL.
5. Check for duplicate slugs — update existing entries, don't add duplicates.
6. Verify the project appears in the correct status section by checking dates.
7. **SOP: Any new image added to `uploads/` must be `git add`'d, committed, and pushed to remote in the same commit as `content.json`. Untracked upload files will 404 on the live site.**

When creating blog posts:
1. Gather project data from `data/content.json` (title, designer, platform, dates, `primaryUrl`).
2. Write HTML using `PNPL.header('Blog')` / `PNPL.footer()` for consistent layout.
3. Build a 3x3 collage with ImageMagick + Python/Pillow. **Check the source aspect ratio first** (`identify`): most Kickstarter/Gamefound art is a 16:9 banner, and a square center crop slices the title off the artwork — use the blurred-fill method (cover-crop + Gaussian blur backdrop, whole image fitted to 400px wide on top) for wide sources and the `-resize 400x400^ -gravity center -extent 400x400` center crop only for near-square art. Add a semi-transparent black lower-third bar with the game title in white Helvetica, auto-shrinking below 30pt to fit (Python/Pillow — ImageMagick `-annotate` requires Ghostscript which is not installed), group into 3 rows of 3 with `+append`, stack rows with `-append`, then encode the deliverable as JPEG q88. Use `.png` intermediates. Shorten titles by stripping taglines/subtitles. Always render a downscaled preview and look at it before shipping. See `docs/create-collage.md` for full details.
4. Update `blog/index.html` manually — add as first full card.
5. Write companion `blog/facebook-post-*.txt` draft.
6. Follow `VOICE.md` for tone guidelines.

## Design Standard (adopted 2026-12-11)

Launchpad fully adopted the Gonzhome PnP Design Standard (ratified 2026-12-10, canonical copy at the portfolio root `DESIGN-STANDARD.md`; reference implementation `card_extractor`). All seven checklist steps completed in one day: canonical token block, opaque panels/de-glass, typography pass (mono readouts, `…`, balanced headings), compact intro band with launch-metaphor SVG diagram, hover-lift removal + focus/forced-colors hardening, accessibility baseline, and the full test matrix (390px light/dark + stale-CSS simulation).

Rules that now bind future changes:
- Token names are the standard's (`--surface*`, `--panel-border`, `--text-secondary`, `--accent-solid`…). The legacy alias block in `assets/styles.css` (`--panel`, `--line`, `--ink-secondary`, `--accent-strong`…) is migration scaffolding — prefer new names in new code and delete aliases as old usages get cleaned up.
- No gradients on panels/controls, no violet accents, no blur outside the sticky header + tools dropdown, no hover-lift, no glow halos, radii stay on the 12/9/8/7 scale.
- `scripts/ui-check.js` (374 checks) and `scripts/contrast-check.js` lock all of this in; `ui-smoke.js` covers runtime behavior. Run all three before committing design changes.
- Version-stamp `styles.css`/`app.js`/`search.js` links (`?v=YYYYMMDDx`) whenever CSS or markup structure changes — GitHub Pages caches HTML for 10 minutes.
- Inline SVG must carry light-theme `fill`/`stroke` presentation attributes (stale-CSS safety); dark mode retunes via CSS classes only.

## Other Useful Docs
- `docs/adding-projects.md` — step-by-step guide for adding projects
- `docs/project-lookup.md` — getting campaign details from a URL when the sites are bot-blocked, plus the `upstream/` bulk-ingest workflow
- `docs/status-check.md` — the automated status audit and how to run it on a schedule
- `docs/create-collage.md` — 3x3 image collage instructions
- `docs/ui-improvement-plan.md` — staged design-system work (stages 1–10, all done) and the verification scripts behind them
- `docs/blog-workflow.md` — blog post types, structure, HTML template
- `VOICE.md` — writing voice and tone guide

## Registry & provenance rule (portfolio-wide)

Personal project — completely separate from work.

- `.npmrc` pins `registry=https://registry.npmjs.org`. This machine's default npm config points at a work-internal mirror that GitHub Actions cannot reach; never let it end up in `package-lock.json` (CI fails with `ENOTFOUND` / "Exit handler never called!").
- Audit before pushing: `../scripts/check-registry.sh` (add `--fix` to normalize).
- No work credentials, internal hostnames, proprietary assets, or confidential material in this repo.
