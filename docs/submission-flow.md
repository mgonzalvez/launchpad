# Submission flow — how it works and the Apps Script backend

`submit.html` posts directly to the Google Apps Script Web App. There is no
third-party email relay in the path any more.

## Why it was rebuilt (2026-12-08)

The old flow had three failure modes stacked on top of each other:

1. **Delivery was a free relay.** The form POSTed to `formsubmit.co`, which
   rate-limits, routes through shared IPs Gmail frequently junks, and gives
   neither the submitter nor the admin any signal when delivery fails. That was
   the "sometimes the email doesn't arrive" problem.
2. **The raw address was in the page source.** `action="https://formsubmit.co/mgonzalvez@gmail.com"`
   is harvestable by bots, and sustained spam to an address makes Gmail more
   likely to filter your legitimate mail.
3. **The Sheets backup could not fail loudly — and probably wasn't parsing.**
   It sent `Content-Type: application/json` with `mode: 'no-cors'`. That Content
   Type is **not** CORS-safelisted, so the browser drops the header and the body
   arrives as `text/plain`. Under `no-cors` the response is opaque regardless, so
   `await fetch()` resolved happily on a server error and the surrounding
   `catch {}` swallowed the rest. If `doPost` read `e.parameter.*` instead of
   parsing `e.postData.contents`, rows were appended blank.

**A note on CORS, since it is easy to get wrong.** Probing only the OPTIONS
preflight is misleading: it returns `allow: HEAD, GET, POST` with no
`access-control-allow-origin`, which makes it look like the endpoint cannot do
CORS. It can. The POST responds `302` **with** `access-control-allow-origin: *`,
and the `script.googleusercontent.com` hop the browser follows afterwards is
readable too. Verified in headless Chrome: `mode: 'cors'` yields
`status: 200, type: 'cors'` and a readable JSON body. So the client uses `cors`
and reports the real outcome — see "Response handling" below.

## Current behaviour

- One request, `Content-Type: text/plain;charset=utf-8` — CORS-safelisted, so no
  preflight, and the JSON body reaches Apps Script intact.
- 15s timeout via `AbortController`.
- Client-side duplicate guard against live `data/content.json` before sending
  (URL is canonicalised: `www.`, tracking params, trailing slash stripped).
- `client_id` (a UUID) is sent with every submission so the server can dedupe
  double-clicks.

## Response handling

Because the response is readable, the page distinguishes what it actually knows:

| Server said | What the visitor sees |
|---|---|
| `{ok: true}` | "Submission Received" confirmation |
| `{ok: true, duplicate: true}` | "already in the review queue" — no false success |
| `{ok: false, error: "..."}` | "Could not submit: *reason*. **Nothing was saved**" |
| HTTP error status | same, with the status code |
| 200 but non-JSON body | the honest hedge (see below) |
| offline / CORS failure / timeout | the honest hedge |

The hedge is only shown when there is genuinely no answer. In those cases the
request may still have reached Apps Script, so the copy says "may or may not
have gone through" rather than claiming either way. A definite answer never
hedges, and the hedge never claims success.

## The `doPost` to paste into your Apps Script

Replace your existing `doPost` with this. It parses the raw body (required —
the content type is `text/plain`), maps each field to the sheet's **actual
header names** (so column order and extra columns don't matter), dedupes on
canonical project URL, and notifies.

It is covered by `node scripts/gas-domock.js`, which runs this exact code
against a fake Spreadsheet built from the real `Submissions` header row — run
that after any edit here. Set `NTFY_TOPIC` below if you want a phone push instead of relying on
email alone.

```javascript
var SHEET_NAME = 'Submissions';
var NOTIFY_EMAIL = 'your-inbox@example.com';
var NTFY_TOPIC = '';                   // e.g. 'launchpad-submissions' — optional, '' to skip

// Columns are matched by HEADER NAME, never by position. So the sheet's column
// order doesn't matter, and extra columns (image_uploaded, image_file_name)
// are simply left blank.
var DATE_COLUMN = 'submitted_at';

// Only used if the tab is missing entirely and has to be created.
var FALLBACK_HEADERS = [
  'submitted_at', 'submitter_email', 'project_title', 'project_url',
  'submission_type', 'is_preview', 'start_date', 'end_date', 'designer',
  'publisher', 'late_pledge_available', 'late_pledge_url', 'project_summary',
  'image_url', 'image_uploaded', 'image_file_name'
];

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return json({ ok: false, error: 'busy' });
  }

  try {
    var body = parseBody_(e);

    // Reject empty/malformed posts instead of appending a blank row.
    if (!body || !body.project_title || !body.project_url) {
      return json({ ok: false, error: 'missing project_title or project_url' });
    }

    var sheet = getSheet_();
    var headers = readHeaders_(sheet);

    // Dedupe on canonical project URL — catches double-clicks, retries and
    // resubmissions of a campaign that is already listed.
    var urlIdx = headers.indexOf('project_url');
    var last = sheet.getLastRow();
    if (urlIdx >= 0 && last > 1) {
      var incoming = canonicalUrl_(body.project_url);
      var existing = sheet.getRange(2, urlIdx + 1, last - 1, 1).getValues();
      for (var i = 0; i < existing.length; i++) {
        if (canonicalUrl_(existing[i][0]) === incoming) {
          return json({ ok: true, duplicate: true, row: i + 2 });
        }
      }
    }

    // Build the row in the sheet's own header order, so every value lands in
    // the right column whatever the layout is.
    var row = headers.map(function (name) {
      if (name === DATE_COLUMN) return new Date();
      return body[name] != null ? String(body[name]) : '';
    });
    sheet.appendRow(row);

    notify_(body);
    return json({ ok: true, row: sheet.getLastRow() });

  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function parseBody_(e) {
  // text/plain JSON (no CORS preflight). Fall back to form-encoded params for
  // older submissions.
  if (e && e.postData && e.postData.contents) {
    try {
      return JSON.parse(e.postData.contents);
    } catch (err) {
      return null;
    }
  }
  if (e && e.parameter && Object.keys(e.parameter).length) return e.parameter;
  return null;
}

function getSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.appendRow(FALLBACK_HEADERS);
  }
  return sheet;
}

function readHeaders_(sheet) {
  var last = sheet.getLastRow();
  if (last < 1) {
    sheet.appendRow(FALLBACK_HEADERS);
    last = sheet.getLastRow();
  }
  return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
    .map(function (h) { return String(h).trim().toLowerCase(); });
}

function canonicalUrl_(value) {
  // String parsing only — Apps Script's V8 runtime has no reliable global URL.
  if (!value) return '';
  return String(value).trim().toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')   // scheme
    .replace(/^www\./, '')                     // www
    .replace(/[?#].*$/, '')                    // query string + fragment
    .replace(/\/+$/, '');                      // trailing slash
}

function notify_(body) {
  var title = body.project_title || '(untitled)';
  var lines = [
    'Title: ' + title,
    'URL: ' + (body.project_url || ''),
    'Type: ' + (body.submission_type || ''),
    'Dates: ' + (body.start_date || '?') + ' -> ' + (body.end_date || '?') +
      (String(body.is_preview) === 'Yes' ? ' (preview)' : ''),
    'Designer: ' + (body.designer || ''),
    'Publisher: ' + (body.publisher || ''),
    'From: ' + (body.submitter_email || ''),
    'Summary: ' + String(body.project_summary || '').slice(0, 400)
  ].join('\n');

  // Email is a courtesy — the sheet row is the record of truth, so a failure
  // here must never fail the submission.
  try {
    MailApp.sendEmail({
      to: NOTIFY_EMAIL,
      subject: 'Launchpad submission: ' + title,
      body: lines
    });
  } catch (err) { /* swallowed on purpose */ }

  // Optional instant push. ntfy.sh needs no account: subscribe to the topic in
  // the app and this fires a notification the moment a submission lands.
  if (NTFY_TOPIC) {
    try {
      UrlFetchApp.fetch('https://ntfy.sh/' + NTFY_TOPIC, {
        method: 'post',
        payload: lines,
        headers: { Title: 'Launchpad: ' + title, Priority: '3' },
        muteHttpExceptions: true
      });
    } catch (err) { /* best effort too */ }
  }
}

function json(obj) {
  // The browser reads this to decide what to tell the visitor, and it
  // makes the endpoint directly testable with curl.
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
```

Then: **Deploy → Manage deployments → Edit → New version → Deploy.** A new
version is required for changes to take effect; editing the code alone does
nothing.

## Testing it without polluting the sheet

```bash
curl -s -X POST \
  -H 'Content-Type: text/plain;charset=utf-8' \
  -d '{"client_id":"curl-test-1","project_title":"Curl smoke test","project_url":"https://example.com/x","project_summary":"delete me"}' \
  'https://script.google.com/macros/s/AKfycb.../exec'
# expect {"ok":true,"row":N}; run it twice — the second should return
# {"ok":true,"duplicate":true,...}
```

## Verifying the frontend

```bash
node scripts/submit-smoke.js
```

Drives `submit.html` in headless chromium and stubs/blocks the endpoint, so it
never writes to your sheet. Checks validation, the duplicate guard, the
`text/plain` content type, and that failure/timeout never fake a success screen.

## Remaining upside of a Worker

The response-reading problem is solved. A Cloudflare Worker would still buy:

- Turnstile + rate limiting for abuse
- submissions landing as GitHub Issues rather than only a sheet row
- a GitHub PAT in a Worker **secret** instead of a public write endpoint

It needs a one-time `wrangler login` and a Turnstile widget. Nothing here is
blocked on it.

## Triage endpoint (optional)

`docs/submission-triage.md` describes an automated Issue that proposes new
additions. It reads the sheet through the read-only `doGet` below rather than a
published CSV, because this sheet contains submitter email addresses. It reuses
the existing `json()` and `SHEET_NAME` helpers from `doPost`.

```javascript
// ── Paste below doPost in Code.gs ──────────────────────────────────
// Read-only triage endpoint. Returns the sheet WITHOUT submitter_email —
// email addresses never leave Apps Script. Gated by a shared token.
var TRIAGE_TOKEN = 'REPLACE-WITH-A-LONG-RANDOM-STRING';

// Fields the triage script needs. submitter_email is deliberately absent.
var TRIAGE_FIELDS = [
  'submitted_at', 'project_title', 'project_url', 'submission_type',
  'is_preview', 'start_date', 'end_date', 'designer', 'publisher',
  'project_summary', 'image_url'
];

function doGet(e) {
  var token = (e && e.parameter && e.parameter.key) || '';
  if (token !== TRIAGE_TOKEN) {
    return json({ ok: false, error: 'unauthorized' });
  }

  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  if (!sheet) return json({ ok: false, error: 'no such tab: ' + SHEET_NAME });

  var last = sheet.getLastRow();
  if (last < 2) return json({ ok: true, count: 0, submissions: [] });

  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
    .map(function (h) { return String(h).trim(); });
  var values = sheet.getRange(2, 1, last - 1, headers.length).getValues();
  var wanted = TRIAGE_FIELDS.map(function (f) { return headers.indexOf(f); });

  var submissions = [];
  for (var r = 0; r < values.length; r++) {
    var row = {};
    var empty = true;
    for (var c = 0; c < wanted.length; c++) {
      var idx = wanted[c];
      if (idx < 0) continue;
      var v = values[r][idx];
      var s = (v instanceof Date) ? v.toISOString() : String(v == null ? '' : v);
      if (s.trim()) empty = false;
      row[TRIAGE_FIELDS[c]] = s.trim();
    }
    if (!empty) submissions.push(row);
  }

  return json({ ok: true, count: submissions.length, submissions: submissions });
}
```

The token goes in the GitHub repo secret `SUBMISSIONS_TRIAGE_TOKEN` so the
Action and Apps Script share it without either being public.
