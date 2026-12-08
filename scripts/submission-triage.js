#!/usr/bin/env node
/**
 * submission-triage.js — read the submissions sheet and report what needs a
 * human decision. It never writes data/content.json.
 *
 * Source: the Apps Script Web App's doGet, which returns sanitised rows
 * (submitter_email is deliberately excluded — see docs/submission-triage.md).
 * The published-CSV pattern used by PnPTools is NOT usable here because that
 * sheet contains submitter email addresses.
 *
 * Usage:
 *   node scripts/submission-triage.js                      # fetch + report
 *   node scripts/submission-triage.js --in=fixture.json    # offline / test
 *   node scripts/submission-triage.js --json               # machine-readable
 *   node scripts/submission-triage.js --out=report.md
 *
 * Env: SUBMISSIONS_URL, SUBMISSIONS_TOKEN
 * Exit 0 always (the caller branches on the reported counts, not the exit code,
 * so a network hiccup never fails the workflow noisily).
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data', 'content.json');

const args = process.argv.slice(2);
const arg = (name) => {
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  // also accept the space-separated form: --out report.md
  const i = args.indexOf(`--${name}`);
  if (i !== -1 && args[i + 1] && !args[i + 1].startsWith('--')) return args[i + 1];
  return null;
};
const asJson = args.includes('--json');
const inPath = arg('in');
const outPath = arg('out');

// ── helpers ──────────────────────────────────────────────────────

const canon = (v) => {
  let s = String(v || '').trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  s = s.replace(/^www\./, '');
  s = s.split('?')[0].split('#')[0];
  return s.replace(/\/+$/, '');
};
const titleKey = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const iso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const isImage = (v) => {
  try {
    const u = new URL(String(v || ''));
    return /^https?:$/.test(u.protocol) && /\.(png|jpe?g|webp)$/i.test(u.pathname);
  } catch { return false; }
};
const slugify = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Sheets stores date cells as real Date objects, so the endpoint returns
// "2026-02-02T08:00:00.000Z" rather than "2026-02-02". Normalise the date
// fields so downstream ISO checks are not fooled.
function normaliseDateFields(list) {
  for (const s of list) {
    for (const key of ['start_date', 'end_date']) {
      const v = String(s[key] || '');
      const m = v.match(/^(\d{4}-\d{2}-\d{2})/);
      if (m) s[key] = m[1];
    }
  }
  return list;
}

// ── load submissions ──────────────────────────────────────────────

async function loadSubmissions() {
  if (inPath) {
    const raw = JSON.parse(fs.readFileSync(inPath, 'utf8'));
    // Accept both the endpoint envelope and a bare array (hand-written fixtures).
    const list = Array.isArray(raw) ? raw : raw.submissions;
    if (!Array.isArray(list)) throw new Error('--in file has neither an array nor a submissions[] field');
    return list;
  }

  const url = process.env.SUBMISSIONS_URL;
  if (!url) throw new Error('SUBMISSIONS_URL is not set (or pass --in=file.json)');
  // Apps Script exposes query parameters via e.parameter but NOT custom
  // request headers, so the token has to travel in the URL.
  const target = process.env.SUBMISSIONS_TOKEN
    ? `${url}${url.includes('?') ? '&' : '?'}key=${encodeURIComponent(process.env.SUBMISSIONS_TOKEN)}`
    : url;

  const res = await fetch(target, { headers: { Accept: 'application/json' }, redirect: 'follow' });
  if (!res.ok) throw new Error(`submission endpoint returned HTTP ${res.status}`);
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`endpoint returned non-JSON (first 120 chars): ${text.slice(0, 120)}`);
  }
  if (!body || !Array.isArray(body.submissions)) {
    throw new Error(`endpoint returned no submissions array` +
      (body && body.error ? ` — endpoint said: "${body.error}"` : '') +
      ` — is TRIAGE_TOKEN set in Apps Script and does the URL match?`);
  }
  return body.submissions;
}

// ── classify ──────────────────────────────────────────────────────

function classify(subs, projects) {
  const byUrl = new Map();
  const byTitle = new Map();
  for (const p of projects) {
    byUrl.set(canon(p.primaryUrl), p);
    byTitle.set(titleKey(p.title), p);
  }

  const seen = new Set();
  const fresh = [];
  const listed = [];
  const invalid = [];

  for (const s of subs) {
    const key = canon(s.project_url) || `t:${titleKey(s.project_title)}`;
    if (seen.has(key)) continue;          // same campaign submitted repeatedly
    seen.add(key);

    const urlHit = byUrl.get(canon(s.project_url));
    const titleHit = byTitle.get(titleKey(s.project_title));
    if (urlHit || titleHit) {
      const existing = urlHit || titleHit;
      const conflicts = [];
      if (urlHit) {
        if (existing.launchDate && s.start_date && existing.launchDate !== s.start_date) {
          conflicts.push(`launch: site ${existing.launchDate} vs submitted ${s.start_date}`);
        }
        if (existing.endDate && s.end_date && existing.endDate !== s.end_date) {
          conflicts.push(`end: site ${existing.endDate} vs submitted ${s.end_date}`);
        }
      } else {
        conflicts.push('matched on title but not URL');
      }
      listed.push({ s, existing, conflicts });
      continue;
    }

    // Only genuinely new submissions get validity-checked. A row that is
    // already on the site needs no image or dates from us — reporting it as
    // "needs attention" is pure noise.
    const problems = [];
    if (!String(s.project_title || '').trim()) problems.push('no title');
    if (!String(s.project_url || '').trim()) problems.push('no URL');
    if (!isImage(s.image_url)) problems.push('image_url is not a direct image link');
    const preview = String(s.is_preview) === 'Yes';
    if (!preview && (!iso(s.start_date) || !iso(s.end_date))) problems.push('dates missing');
    if (iso(s.start_date) && iso(s.end_date) && s.end_date < s.start_date) problems.push('end date before start');
    if (!String(s.designer || '').trim()) problems.push('no designer');
    if (problems.length) {
      invalid.push({ s, problems });
      continue;
    }

    fresh.push(s);
  }

  return { fresh, listed, invalid };
}

// ── ready-to-run recipe ────────────────────────────────────────────

function recipe(s) {
  const slug = slugify(s.project_title) || 'untitled';
  const ext = (String(s.image_url).match(/\.(png|jpe?g|webp)/i) || [, 'jpg'])[1].toLowerCase();
  const q = (v) => `'${String(v || '').replace(/'/g, "'\\''")}'`;
  return [
    `# 1. fetch the hero image`,
    `curl -sL "${s.image_url}" -o uploads/${slug}.${ext}`,
    ``,
    `# 2. add the project`,
    `node scripts/add-project.js \\`,
    `  --title ${q(s.project_title)} \\`,
    `  --designer ${q(s.designer)} \\`,
    `  --publisher ${q(s.publisher || '')} \\`,
    `  --platform ${s.platform || 'Kickstarter'} \\`,
    `  --launchDate ${s.start_date} --endDate ${s.end_date} \\`,
    `  --image /uploads/${slug}.${ext} \\`,
    `  --summary ${q(String(s.project_summary || '').slice(0, 200))} \\`,
    `  --primaryUrl ${q(s.project_url)}`,
    ``,
    `# 3. verify, then commit content.json AND uploads/ together`,
    `node scripts/validate-content.js`,
  ].join('\n');
}

// ── report ─────────────────────────────────────────────────────────

function markdown(r, fetchedAt) {
  const L = [];
  L.push(`## Submission triage — ${fetchedAt.slice(0, 10)}`);
  L.push('');
  L.push(`**${r.fresh.length} new** · ${r.listed.length} already listed · ${r.invalid.length} need attention`);
  L.push('');
  L.push('> Generated by `submission-triage.yml`. Nothing here has been added to the site — '
    + 'these are proposals for a human to approve.');
  L.push('');

  if (r.fresh.length) {
    L.push(`### New — not on the Launchpad (${r.fresh.length})`);
    L.push('');
    for (const s of r.fresh) {
      const preview = String(s.is_preview) === 'Yes';
      L.push(`#### ${s.project_title}`);
      L.push('');
      L.push(`- **URL:** ${s.project_url}`);
      L.push(`- **Platform:** ${s.platform || 'Kickstarter'} · **${preview ? 'Preview (no dates)' : `${s.start_date} → ${s.end_date}`}**`);
      L.push(`- **Designer:** ${s.designer || '—'} · **Publisher:** ${s.publisher || '—'}`);
      if (!String(s.publisher || '').trim()) {
        L.push('- ⚠️ No publisher given — `add-project.js` requires `--publisher`, so supply one (or the designer name) before running the recipe below.');
      }
      L.push(`- **Type:** ${s.submission_type || '—'}`);
      const sum = String(s.project_summary || '').replace(/\s+/g, ' ').trim();
      if (sum) L.push(`- **Summary:** ${sum.length > 260 ? sum.slice(0, 260) + '…' : sum}`);
      L.push(`- **Image:** ${s.image_url}`);
      L.push(`- **Submitted:** ${String(s.submitted_at || '').slice(0, 10)}`);
      L.push('');
      L.push('<details><summary>Add it</summary>');
      L.push('');
      L.push('```bash');
      L.push(recipe(s));
      L.push('```');
      L.push('');
      L.push('</details>');
      L.push('');
    }
  }

  if (r.listed.length) {
    L.push(`### Already on the Launchpad (${r.listed.length})`);
    L.push('');
    for (const { s, existing, conflicts } of r.listed) {
      const note = conflicts.length
        ? `\n${conflicts.map((c) => `  - ⚠️ \`${c}\``).join('\n')}`
        : '';
      L.push(`- **${s.project_title}** → \`${existing.slug}\`${note}`);
    }
    L.push('');
  }

  if (r.invalid.length) {
    L.push(`### Needs attention (${r.invalid.length})`);
    L.push('');
    for (const { s, problems } of r.invalid) {
      L.push(`- **${s.project_title || '(untitled)'}** — ${problems.join(', ')}`);
    }
    L.push('');
  }

  if (!r.fresh.length && !r.listed.length && !r.invalid.length) {
    L.push('Nothing to review — no submissions in the sheet.');
  }
  return L.join('\n');
}

// ── main ───────────────────────────────────────────────────────────

(async () => {
  let subs, projects, result, err = null;
  try {
    subs = normaliseDateFields(await loadSubmissions());
    projects = JSON.parse(fs.readFileSync(DATA, 'utf8')).projects || [];
    result = classify(subs, projects);
  } catch (e) {
    err = e;
  }

  const fetchedAt = new Date().toISOString();
  const counts = result
    ? { fresh: result.fresh.length, listed: result.listed.length, invalid: result.invalid.length }
    : { fresh: 0, listed: 0, invalid: 0 };

  if (asJson) {
    console.log(JSON.stringify({ fetchedAt, error: err ? String(err.message) : null, counts, result: result || null }, null, 2));
    return;
  }

  if (err) {
    console.error(`\x1b[33mSKIP\x1b[0m  triage could not run — ${err.message}`);
    const msg = `## Submission triage could not run\n\n\`${err.message}\`\n`;
    if (outPath) fs.writeFileSync(outPath, msg);
    // Always emit counts so the workflow can branch safely instead of
    // reading an empty output and failing on a missing report file.
    if (process.env.GITHUB_OUTPUT) {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, 'new_count=0\nlisted_count=0\ninvalid_count=0\n');
    }
    process.exit(0);
  }

  const md = markdown(result, fetchedAt);
  if (outPath) fs.writeFileSync(outPath, md + '\n');
  console.log(md);
  console.error(`new=${counts.fresh} listed=${counts.listed} invalid=${counts.invalid}`);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `new_count=${counts.fresh}\n`);
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `listed_count=${counts.listed}\n`);
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `invalid_count=${counts.invalid}\n`);
  }
})();