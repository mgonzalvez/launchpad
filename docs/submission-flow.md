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

The Apps Script endpoint sends **no CORS headers at all** — an OPTIONS preflight
returns `allow: HEAD, GET, POST` with no `access-control-allow-origin`. That is
why the client must use `no-cors`, and it is the one thing a Worker would fix
(a Worker can return real CORS headers, so the page could show genuine success
or failure — see "Upgrade path" below).

## Current behaviour

- One request, `Content-Type: text/plain;charset=utf-8` — CORS-safelisted, so no
  preflight, and the JSON body reaches Apps Script intact.
- 15s timeout via `AbortController`.
- Client-side duplicate guard against live `data/content.json` before sending
  (URL is canonicalised: `www.`, tracking params, trailing slash stripped).
- Failure and timeout show a real error and re-enable the button. **The success
  screen is never shown unless the request settled.** Timeout says "may or may
  not have gone through" because with an opaque response we genuinely can't tell.
- `client_id` (a UUID) is sent with every submission so the server can dedupe
  double-clicks.

## The `doPost` to paste into your Apps Script

Replace your existing `doPost` with this. It parses the raw body (required —
the content type is `text/plain`), dedupes on URL and `client_id`, appends, and
notifies. Set `NTFY_TOPIC` below if you want a phone push instead of relying on
email alone.

```javascript
var SHEET_NAME = 'Submissions';        // tab name
var NOTIFY_EMAIL = 'your-inbox@example.com';
var NTFY_TOPIC = '';                   // e.g. 'launchpad-submissions' — optional, leave '' to skip
var COLUMNS = [
  'received_at', 'client_id', 'source', 'submitter_email', 'project_title',
  'project_url', 'submission_type', 'is_preview', 'start_date', 'end_date',
  'designer', 'publisher', 'late_pledge_available', 'late_pledge_url',
  'project_summary', 'image_url'
];

function doPost(e) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(20000); } catch (err) { return json({ ok: false, error: 'busy' }); }

  try {
    var body = {};

    // The client sends text/plain so the request needs no CORS preflight.
    // Older form-encoded submissions (e.parameter) still work.
    if (e && e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    } else if (e && e.parameter) {
      body = e.parameter;
    }

    var sheet = getSheet_();
    var row = COLUMNS.map(function (c) { return body[c] != null ? String(body[c]) : ''; });

    // Dedupe: same client_id (double-click) or same project URL.
    var last = sheet.getLastRow();
    if (last > 1) {
      var idCol = sheet.getRange(2, COLUMNS.indexOf('client_id') + 1, last - 1, 1).getValues();
      var urlCol = sheet.getRange(2, COLUMNS.indexOf('project_url') + 1, last - 1, 1).getValues();
      var incomingUrl = canonicalUrl_(body.project_url);
      var dupRow = -1;
      if (body.client_id) {
        for (var i = 0; i < idCol.length; i++) {
          if (String(idCol[i][0]) === String(body.client_id)) { dupRow = i + 2; break; }
        }
      }
      if (dupRow === -1 && incomingUrl) {
        for (var j = 0; j < urlCol.length; j++) {
          if (canonicalUrl_(urlCol[j][0]) === incomingUrl) { dupRow = j + 2; break; }
        }
      }
      if (dupRow !== -1) {
        return json({ ok: true, duplicate: true, row: dupRow });
      }
    }

    sheet.appendRow([new Date(),].concat(row));
    notify_(body);
    return json({ ok: true, row: sheet.getLastRow() });

  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function getSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.appendRow(COLUMNS);
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(COLUMNS);
  }
  return sheet;
}

function canonicalUrl_(value) {
  // String parsing only: Apps Script's V8 runtime has no reliable global URL.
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

  // Email is a best-effort courtesy — the sheet row is the record of truth.
  try {
    MailApp.sendEmail({
      to: NOTIFY_EMAIL,
      subject: 'Launchpad submission: ' + title,
      body: lines
    });
  } catch (err) { /* log only; never fail the submission over a notification */ }

  // Optional instant push. ntfy.sh needs no account: subscribe to the topic
  // in the app and you get a notification the moment this fires.
  if (NTFY_TOPIC) {
    try {
      UrlFetchApp.fetch('https://ntfy.sh/' + NTFY_TOPIC, {
        method: 'post',
        payload: lines,
        headers: { Title: 'Launchpad: ' + title, Priority: '3' },
        muteHttpExceptions: true
      });
    } catch (err) { /* same: best effort */ }
  }
}

function json(obj) {
  // Under no-cors the browser can't read this, but it makes the endpoint
  // directly testable with curl.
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

## Upgrade path (if it's still flaky)

The remaining weakness is that `no-cors` makes the response opaque, so the page
can confirm the request *settled* but not that it *succeeded*. A Cloudflare
Worker (you already run Cloudflare for gonzhome.us) removes that:

- real CORS headers → the page can show "Submitted ✓" or a genuine error
- a GitHub PAT in a Worker **secret** instead of a public write endpoint
- Turnstile + rate limiting for abuse
- submissions land as GitHub Issues, so nothing can be junked like email

That needs a one-time `wrangler login` and a Turnstile widget, which is why it
wasn't done in this pass.