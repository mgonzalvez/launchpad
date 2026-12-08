# Submission triage — automated review of the submissions sheet

A scheduled Action reads the submissions sheet and opens **one Issue** proposing
what to add. It is a proposal engine, not a publishing pipeline: it never writes
`data/content.json`, never touches images, and never deploys.

```
submission → Apps Script doPost → Submissions sheet
                                         │
                    submission-triage.yml (daily 11:30 UTC, or manual)
                                         │
                   scripts/submission-triage.js classifies each row
                                         │
                        GitHub Issue: "Submission triage"
                                         │
                            YOU approve → add-project.js
```

## Why it does not use the published-CSV pattern

PnPTools syncs from a published Google Sheet CSV. That would be a mistake here:
this sheet has a `submitter_email` column, and a published CSV URL is public and
permanent. Publishing it would expose every submitter's address.

Instead the workflow reads through a read-only `doGet` in the same Apps Script,
which omits `submitter_email` from the payload entirely. No Google Cloud
project, no service account key, nothing published.

## Safety properties

| Property | Why it holds |
|---|---|
| Cannot break the site | Workflow has `issues: write` only — **not** `contents: write`. It has no ability to modify the repo. |
| Cannot publish junk | It never writes `content.json`. Every addition is a human running `add-project.js`. |
| Submitter emails stay private | `doGet` excludes the field; verified by `scripts/gas-doget-test.js`. |
| Endpoint is not open | Gated by a shared token in a GitHub secret. |
| A broken run is quiet | The script catches its own errors, writes a short report, emits `new_count=0` and exits 0 — so a bad day produces "nothing to review", not a red X and a half-written Issue. |
| Duplicates collapse | Rows are de-duplicated by canonical URL before anything is reported, so Dungeon-Kings-three-times becomes one line. |

## What the report contains

- **New** — not on the Launchpad. Each gets its details plus a collapsed
  `<details>` block with a ready-to-run recipe: download the hero image, run
  `add-project.js` with the right flags, then `validate-content.js`.
- **Already listed** — matched to the existing slug. Date disagreements between
  the sheet and the site are flagged inline, e.g.
  ``lands-of-legacy-egypt — end: site 2026-11-17 vs submitted 2026-11-21``.
- **Needs attention** — missing dates, non-direct image URLs, no designer.

## One-time setup

1. **Add the endpoint.** Paste the `doGet` from
   [submission-flow.md](submission-flow.md#triage-endpoint-optional) into
   `Code.gs`, below `doPost`.

2. **Generate a token:**
   ```bash
   openssl rand -hex 24
   ```

3. **Set it in Apps Script** — replace the placeholder:
   ```javascript
   var TRIAGE_TOKEN = 'paste-your-token-here';
   ```
   Then **Deploy → Manage deployments → pencil → New version → Deploy**.

4. **Store the token in GitHub** (from the repo root):
   ```bash
   gh secret set SUBMISSIONS_TRIAGE_TOKEN --repo mgonzalvez/launchpad --body '<token>'
   gh variable set SUBMISSIONS_WEBHOOK_URL --repo mgonzalvez/launchpad \
     --body 'https://script.google.com/macros/s/AKfycb.../exec'
   ```
   The variable is the same `/exec` URL used by `submit.html`; `doGet` and
   `doPost` share one deployment.

5. **Test it once manually:** Actions → *Submission triage* → *Run workflow*.
   Expect either a new Issue or "Nothing new to review".

## Working the report

The Issue lists proposals. For each one you actually want:

1. Copy the recipe out of the `<details>` block.
2. Run it — it downloads the hero image into `uploads/` and calls
   `add-project.js`, which refuses duplicate URLs and titles.
3. `node scripts/validate-content.js`.
4. Commit `data/content.json` **and** `uploads/` together, or the image 404s.
5. Delete the row from the sheet, or close the Issue.

Note `add-project.js` accepts every platform in `content.json`, but requires
`--publisher`. Rows with no publisher are called out in the report.

## Testing locally (no sheet access needed)

```bash
# classify a hand-written fixture
node scripts/submission-triage.js --in=fixture.json
node scripts/submission-triage.js --in=fixture.json --json    # machine-readable
node scripts/submission-triage.js --in=fixture.json --out=report.md

# the Apps Script halves
node scripts/gas-doget-test.js   # doGet: token gate + no email leak
node scripts/gas-domock.js       # doPost: column mapping, dedupe, junk input
```

`--in` accepts either the endpoint's `{ok, submissions}` envelope or a bare
array, so fixtures can be trivial to write.

## Tuning

- **Cadence** — edit the `cron` in `.github/workflows/submission-triage.yml`.
  Daily is deliberate: more often just spams the same Issue.
- **Reported fields** — `TRIAGE_FIELDS` in the `doGet`. Adding a field there is
  the only way to expose more of the sheet, so treat it as an allowlist.
- **Classification rules** — `classify()` in `scripts/submission-triage.js`.