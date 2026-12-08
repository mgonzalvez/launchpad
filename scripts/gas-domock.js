#!/usr/bin/env node
/**
 * gas-domock.js — runs the Apps Script doPost from docs/submission-flow.md
 * against a fake Spreadsheet, using the sheet's REAL header layout, so the
 * script can be verified before it is pasted into Google.
 *
 * Usage: node scripts/gas-domock.js [path-to-script.js]
 * Defaults to the javascript block inside docs/submission-flow.md.
 * Exit 0 = all scenarios pass.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

// The real header row of the "Submissions" tab, as reported from the live sheet.
const REAL_HEADERS = [
  'submitted_at', 'submitter_email', 'project_title', 'project_url',
  'submission_type', 'is_preview', 'start_date', 'end_date', 'designer',
  'publisher', 'late_pledge_available', 'late_pledge_url', 'project_summary',
  'image_url', 'image_uploaded', 'image_file_name'
];

function extractScript() {
  const arg = process.argv[2];
  if (arg) return fs.readFileSync(arg, 'utf8');
  const doc = fs.readFileSync(path.join(ROOT, 'docs/submission-flow.md'), 'utf8');
  const m = doc.match(/```javascript\n([\s\S]*?)\n```/);
  if (!m) throw new Error('no ```javascript block found in docs/submission-flow.md');
  return m[1];
}

/** Minimal SpreadsheetService double backed by a 2-D array. */
function makeSheet(name, headers, rows) {
  // headers === null models an EMPTY sheet, which is what SpreadsheetApp's
  // insertSheet() really produces (getSheet_ then writes the header itself).
  const data = headers ? [headers.slice()] : [];
  (rows || []).forEach((r) => data.push(r.slice()));
  return {
    _name: name,
    _data: data,
    getName: () => name,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValues: () => {
        const out = [];
        for (let r = row - 1; r < Math.min(row - 1 + numRows, data.length); r++) {
          const line = [];
          for (let c = col - 1; c < Math.min(col - 1 + numCols, (data[r] || []).length); c++) {
            line.push(data[r] ? data[r][c] : '');
          }
          out.push(line);
        }
        return out;
      }
    }),
    appendRow: (arr) => { data.push(arr.slice()); }
  };
}

function run(scriptSource, { headers = REAL_HEADERS, existingRows = [], name = 'Submissions' } = {}) {
  const sheet = makeSheet(name, headers, existingRows);
  const sheets = { [name]: sheet };
  const calls = { email: [], fetch: [] };
  const sandbox = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (n) => sheets[n] || null,
        insertSheet: (n) => { sheets[n] = makeSheet(n, null, []); return sheets[n]; }
      })
    },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    MailApp: { sendEmail: (o) => calls.email.push(o) },
    UrlFetchApp: { fetch: (u, o) => { calls.fetch.push({ u, o }); return { getContentText: () => 'ok' }; } },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (t) => ({
        setMimeType: function () { return { getText: () => t }; }
      })
    },
    Logger: { log: () => {} },
    __sheet: sheet,
    __calls: calls
  };
  vm.createContext(sandbox);
  vm.runInContext(scriptSource, sandbox);

  return {
    sandbox,
    calls,
    rowsFor: (tab) => (sheets[tab] || sheet)._data,
    usedTab: () => Object.keys(sheets).find((k) => sheets[k]._data.length > 1) || name,
    post: (body, opts = {}) => {
      const e = opts.empty
        ? {}
        : { postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) }, parameter: {} };
      const res = sandbox.doPost(e);
      // json() returns ContentService.createTextOutput(...).setMimeType(...)
      const text = typeof res.getText === 'function'
        ? res.getText()
        : typeof res.setMimeType === 'function'
          ? res.setMimeType().getText()
          : res;
      return JSON.parse(typeof text === 'string' ? text : JSON.stringify(text));
    },
    rows: () => sheet._data
  };
}

let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

const COL = Object.fromEntries(REAL_HEADERS.map((h, i) => [h, i]));
const cell = (rows, r, header) => {
  const headers = rows[0].map((h) => String(h).trim().toLowerCase());
  return rows[r][headers.indexOf(header)];
};
const isDate = (v) => Object.prototype.toString.call(v) === '[object Date]';

const VALID = {
  submitted_at: 'ignored',
  submitter_email: 'tester@example.com',
  project_title: 'Test Game',
  project_url: 'https://www.kickstarter.com/projects/x/test-game',
  submission_type: 'Crowdfunding project',
  is_preview: 'No',
  start_date: '2026-12-20',
  end_date: '2027-01-20',
  designer: 'Test Designer',
  publisher: 'Test Publisher',
  late_pledge_available: 'No',
  late_pledge_url: '',
  project_summary: 'A summary.',
  image_url: 'https://example.com/a.png'
};

const script = extractScript();

// ── 1. Happy path: values land in the right columns ──────────────
{
  const h = run(script);
  const res = h.post(VALID);
  const rows = h.rows();
  check('new submission appends exactly one row', res.ok === true && !res.duplicate && rows.length === 2, JSON.stringify(res));
  check('project_title lands in the project_title column', cell(rows, 1, 'project_title') === 'Test Game', String(cell(rows, 1, 'project_title')));
  check('project_url lands in the project_url column', cell(rows, 1, 'project_url') === VALID.project_url);
  check('submitter_email lands in the submitter_email column', cell(rows, 1, 'submitter_email') === VALID.submitter_email);
  check('submitted_at gets a Date, not the payload string', isDate(rows[1][COL.submitted_at]));
  check('columns absent from the payload stay blank', cell(rows, 1, 'image_uploaded') === '' && cell(rows, 1, 'image_file_name') === '');
  check('sends a notification email', h.calls.email.length === 1, `to=${h.calls.email[0] && h.calls.email[0].to}`);
}

// ── 2. Dedupe ────────────────────────────────────────────────────
{
  const h = run(script);
  h.post(VALID);
  const again = h.post(VALID);
  check('identical URL is rejected as duplicate', again.ok === true && again.duplicate === true, JSON.stringify(again));
  check('duplicate does not append a row', h.rows().length === 2, `rows=${h.rows().length}`);

  const variants = [
    'https://kickstarter.com/projects/x/test-game',
    'https://www.kickstarter.com/projects/x/test-game/',
    'https://WWW.Kickstarter.com/projects/x/test-game?utm_source=fb#frag',
    'HTTP://kickstarter.com/projects/x/test-game/?ref=abc'
  ];
  let allDup = true;
  variants.forEach((u) => {
    const r = h.post({ ...VALID, project_url: u });
    if (!r.duplicate) allDup = false;
  });
  check('www / trailing slash / utm / case variants all dedupe', allDup);
  check('no extra rows after 4 variant resubmissions', h.rows().length === 2, `rows=${h.rows().length}`);

  const other = h.post({ ...VALID, project_url: 'https://kickstarter.com/projects/x/a-different-game' });
  check('a genuinely different campaign is accepted', other.ok === true && !other.duplicate, JSON.stringify(other));
  check('and is appended', h.rows().length === 3);
}

// ── 3. Junk input must not create rows ───────────────────────────
{
  const h = run(script);
  const empty = h.post(null, { empty: true });
  check('empty POST is rejected', empty.ok === false, JSON.stringify(empty));
  const noUrl = h.post({ project_title: 'no url here' });
  check('POST without project_url is rejected', noUrl.ok === false && h.rows().length === 1, `rows=${h.rows().length}`);
  const badJson = h.post('{not json');
  check('malformed JSON is rejected', badJson.ok === false && h.rows().length === 1);
  check('still exactly the header row after all three', h.rows().length === 1);
}

// ── 4. Robustness ────────────────────────────────────────────────
{
  // Scrambled + extra columns: mapping is by name, so order must not matter.
  const shuffled = ['project_url', 'image_file_name', 'project_title', 'designer', 'submitted_at'];
  const h = run(script, { headers: shuffled });
  const res = h.post(VALID);
  const rows = h.rows();
  check('works with a scrambled column order', res.ok === true && !res.duplicate, JSON.stringify(res));
  check('  project_url still lands correctly', cell(rows, 1, 'project_url') === VALID.project_url);
  check('  project_title still lands correctly', cell(rows, 1, 'project_title') === 'Test Game');
  check('  dedupe works on a scrambled sheet', h.post(VALID).duplicate === true);
}

{
  // Missing tab entirely → created from FALLBACK_HEADERS.
  const h = run(script, { name: 'NoSuchTab' });
  const res = h.post(VALID);
  const created = h.rowsFor(h.usedTab());
  check('creates the tab when it is missing',
    res.ok === true && created.length === 2 && created[0][0] === 'submitted_at',
    `${JSON.stringify(res)} tab=${h.usedTab()} rows=${created.length}`);
}

{
  // ntfy push fires only when a topic is set.
  const withTopic = script.replace("var NTFY_TOPIC = '';", "var NTFY_TOPIC = 'launchpad-test';");
  const h = run(withTopic);
  h.post(VALID);
  check('ntfy push fires when NTFY_TOPIC is set', h.calls.fetch.length === 1 && /ntfy\.sh\/launchpad-test/.test(h.calls.fetch[0].u));

  const h2 = run(script);
  h2.post(VALID);
  check('no ntfy call when NTFY_TOPIC is empty', h2.calls.fetch.length === 0);
}

{
  // A broken MailApp must never fail the submission.
  const broken = script.replace(
    'MailApp.sendEmail({',
    'MailApp.sendEmail = function () { throw new Error("quota"); }; MailApp.sendEmail({'
  );
  const h = run(broken);
  const res = h.post(VALID);
  check('a notification failure still yields ok:true', res.ok === true && !res.duplicate, JSON.stringify(res));
  check('  and the row is still written', h.rows().length === 2);
}

console.log(failures ? `\n\x1b[31m${failures} check(s) failed\x1b[0m` : '\n\x1b[32mall gas doPost checks passed\x1b[0m');
process.exit(failures ? 1 : 0);