/**
 * Integration tests for scripts/submission-triage.js — run the CLI against
 * fixtures and assert the classification. No network, no sheet access.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'submission-triage.js');

function run(submissions) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'triage-test-'));
  const file = path.join(dir, 'fixture.json');
  fs.writeFileSync(file, JSON.stringify(
    typeof submissions === 'object' && !Array.isArray(submissions)
      ? submissions
      : { ok: true, submissions }
  ));
  try {
    const out = execFileSync('node', [SCRIPT, `--in=${file}`, '--json'], {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    });
    return JSON.parse(out);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const row = (over = {}) => ({
  submitted_at: '2026-12-05T09:00:00Z',
  project_title: 'Test Game',
  project_url: 'https://www.kickstarter.com/projects/t/test-game',
  submission_type: 'Crowdfunding project',
  is_preview: 'No',
  start_date: '2026-12-20',
  end_date: '2027-01-20',
  designer: 'Test Designer',
  publisher: 'Test Publisher',
  project_summary: 'A summary.',
  image_url: 'https://example.com/a.png',
  ...over,
});

describe('classification', () => {
  test('a valid new campaign is reported as new', () => {
    const r = run([row({ project_title: 'Brand New One', project_url: 'https://ks.test/projects/t/brand-new' })]);
    assert.strictEqual(r.counts.fresh, 1);
    assert.strictEqual(r.result.fresh[0].project_title, 'Brand New One');
  });

  test('a campaign already on the site is listed, not duplicated as new', () => {
    // streets-of-rollburg is a real entry in content.json
    const r = run([row({
      project_title: 'Streets of Rollburg',
      project_url: 'https://www.kickstarter.com/projects/964821646/streets-of-rollburg',
      start_date: '2026-12-07',
      end_date: '2026-12-20',
    })]);
    assert.strictEqual(r.counts.listed, 1);
    assert.strictEqual(r.counts.fresh, 0);
    assert.strictEqual(r.result.listed[0].existing.slug, 'streets-of-rollburg');
  });

  test('www / trailing slash / tracking params all match the same campaign', () => {
    const variants = [
      'https://www.kickstarter.com/projects/964821646/streets-of-rollburg/',
      'https://kickstarter.com/projects/964821646/streets-of-rollburg?utm_source=fb',
      'https://www.kickstarter.com/projects/964821646/streets-of-rollburg?ref=abc#frag',
    ];
    for (const url of variants) {
      const r = run([row({ project_title: 'Streets of Rollburg', project_url: url })]);
      assert.strictEqual(r.counts.listed, 1, `should have matched: ${url}`);
      assert.strictEqual(r.counts.fresh, 0, `should not be new: ${url}`);
    }
  });

  test('repeated submissions of one campaign collapse to a single entry', () => {
    const r = run([row(), row({ submitted_at: '2026-12-06T09:00:00Z' }), row()]);
    assert.strictEqual(r.counts.fresh, 1);
  });

  test('date disagreements against the live site are flagged', () => {
    const r = run([row({
      project_title: 'Lands of Legacy: Egypt',
      project_url: 'https://www.kickstarter.com/projects/nukazombee/lands-of-legacy-egypt',
      start_date: '2026-10-27',
      end_date: '2026-11-21',
    })]);
    assert.strictEqual(r.counts.listed, 1);
    const conflicts = r.result.listed[0].conflicts.join(' ');
    assert.match(conflicts, /end: site 2026-11-17 vs submitted 2026-11-21/);
  });

  test('a title match on a different URL is flagged as such', () => {
    const r = run([row({ project_title: 'Zig!_', project_url: 'https://gamefound.test/x/y' })]);
    assert.strictEqual(r.counts.listed, 1);
    assert.match(r.result.listed[0].conflicts.join(' '), /matched on title but not URL/);
  });
});

describe('validity only applies to new submissions', () => {
  test('a new row with problems is invalid, not new', () => {
    const r = run([row({
      project_title: 'Broken One',
      project_url: 'https://ks.test/projects/t/broken',
      designer: '',
      start_date: '',
      end_date: '',
      image_url: 'https://drive.google.com/file/d/1/view',
    })]);
    assert.strictEqual(r.counts.invalid, 1);
    const problems = r.result.invalid[0].problems.join(', ');
    assert.match(problems, /no designer/);
    assert.match(problems, /dates missing/);
    assert.match(problems, /not a direct image link/);
  });

  test('an already-listed row with a bad image is NOT reported as needing attention', () => {
    // Regression: validity used to run first, so site-listed projects with a
    // non-direct image URL flooded the "needs attention" list.
    const r = run([row({
      project_title: 'Streets of Rollburg',
      project_url: 'https://www.kickstarter.com/projects/964821646/streets-of-rollburg',
      image_url: 'https://example.com/page-without-extension',
    })]);
    assert.strictEqual(r.counts.invalid, 0);
    assert.strictEqual(r.counts.listed, 1);
  });
});

describe('Sheets date normalisation', () => {
  test('ISO datetimes from real Date cells are accepted as dates', () => {
    // Sheets stores date cells as Date objects; the endpoint returns
    // "2026-12-20T08:00:00.000Z". Without normalisation every row was
    // falsely reported as "dates missing".
    const r = run([row({
      project_title: 'Date Cell Game',
      project_url: 'https://ks.test/projects/t/date-cell',
      start_date: '2026-12-20T08:00:00.000Z',
      end_date: '2027-01-19T08:00:00.000Z',
    })]);
    assert.strictEqual(r.counts.invalid, 0, `unexpectedly invalid: ${JSON.stringify(r.result.invalid)}`);
    assert.strictEqual(r.counts.fresh, 1);
  });
});

describe('preview handling', () => {
  test('a preview with no dates is valid', () => {
    const r = run([row({
      project_title: 'Preview Game',
      project_url: 'https://ks.test/projects/t/preview-game',
      is_preview: 'Yes',
      start_date: '',
      end_date: '',
    })]);
    assert.strictEqual(r.counts.invalid, 0);
    assert.strictEqual(r.counts.fresh, 1);
  });

  test('a non-preview with no dates is invalid', () => {
    const r = run([row({
      project_title: 'No Dates Game',
      project_url: 'https://ks.test/projects/t/no-dates',
      start_date: '',
      end_date: '',
    })]);
    assert.strictEqual(r.counts.invalid, 1);
  });
});

describe('failure modes', () => {
  test('an unreachable endpoint exits 0 and reports nothing', () => {
    // The workflow must not go red over a flaky Apps Script call.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'triage-fail-'));
    try {
      const res = require('node:child_process').spawnSync(
        'node', [SCRIPT, '--out=out.md'],
        { cwd: dir, encoding: 'utf8', env: { ...process.env, SUBMISSIONS_URL: 'http://127.0.0.1:1/nope' } }
      );
      assert.strictEqual(res.status, 0, 'must exit 0 so the workflow stays green');
      assert.match(res.stderr + res.stdout, /could not run/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a bare array fixture is accepted', () => {
    const r = run([row({ project_title: 'Bare Array Game', project_url: 'https://ks.test/projects/t/bare' })]);
    assert.strictEqual(r.counts.fresh, 1);
  });
});