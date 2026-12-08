/**
 * Characterisation tests for the project-status logic in assets/app.js.
 *
 * These assert the behaviour documented in AGENTS.md — status is computed from
 * launchDate/endDate, never stored, with a 24h grace period and an isArchived
 * override. The point is to make a refactor of that logic safe: if you change
 * projectStatus and one of these fails, you have changed documented behaviour.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert');
const { projectStatus, projectIsJustLaunched, projectIsEndingSoon } = require('../scripts/lib/status');

// A fixed "now" so nothing here depends on the wall clock.
const NOW = new Date('2026-12-08T12:00:00');

const status = (project) => projectStatus(project, NOW);

describe('status is computed from dates, never stored', () => {
  test('no dates at all is a preview', () => {
    assert.strictEqual(status({ launchDate: '', endDate: '' }), 'preview');
  });

  test('isPreview:true forces preview even with dates', () => {
    assert.strictEqual(
      status({ launchDate: '2026-12-01', endDate: '2026-12-20', isPreview: true }),
      'preview'
    );
  });

  test('future launch date is upcoming', () => {
    assert.strictEqual(status({ launchDate: '2026-12-20', endDate: '2027-01-15' }), 'upcoming');
  });

  test('a date range containing now is live', () => {
    assert.strictEqual(status({ launchDate: '2026-12-01', endDate: '2026-12-20' }), 'live');
  });

  test('launching and ending on the same day is live', () => {
    assert.strictEqual(status({ launchDate: '2026-12-08', endDate: '2026-12-08' }), 'live');
  });

  test('a range entirely in the past is archived', () => {
    assert.strictEqual(status({ launchDate: '2026-09-01', endDate: '2026-09-30' }), 'archived');
  });
});

describe('the 24h grace period after endDate', () => {
  test('still live on the day after endDate', () => {
    assert.strictEqual(status({ launchDate: '2026-11-01', endDate: '2026-12-07' }), 'live');
  });

  test('archived once the grace window has passed', () => {
    assert.strictEqual(status({ launchDate: '2026-11-01', endDate: '2026-12-05' }), 'archived');
  });

  test('endDate exactly one day ago is still live (timezone safety)', () => {
    assert.strictEqual(status({ launchDate: '2026-11-01', endDate: '2026-12-07' }), 'live');
  });
});

describe('isArchived overrides the date maths', () => {
  test('beats live', () => {
    assert.strictEqual(
      status({ launchDate: '2026-12-01', endDate: '2026-12-20', isArchived: true }),
      'archived'
    );
  });

  test('but isPreview still wins over isArchived', () => {
    assert.strictEqual(
      status({ launchDate: '', endDate: '', isPreview: true, isArchived: true }),
      'preview'
    );
  });
});

describe('late pledge and pre-order', () => {
  const ended = { launchDate: '2026-11-01', endDate: '2026-11-20' };

  test('late-pledge after ending', () => {
    assert.strictEqual(status({ ...ended, isLatePledge: true, latePledgeUrl: 'https://x.test/y' }), 'late-pledge');
  });

  test('hasLatePledge alias works too', () => {
    assert.strictEqual(status({ ...ended, hasLatePledge: true, latePledgeUrl: 'https://x.test/y' }), 'late-pledge');
  });

  test('a latePledgeUrl alone is enough', () => {
    assert.strictEqual(status({ ...ended, latePledgeUrl: 'https://x.test/y' }), 'late-pledge');
  });

  test('pre-order after ending', () => {
    assert.strictEqual(status({ ...ended, hasPreOrder: true, preOrderUrl: 'https://x.test/y' }), 'pre-order');
  });

  test('late-pledge takes precedence over pre-order', () => {
    assert.strictEqual(
      status({ ...ended, isLatePledge: true, latePledgeUrl: 'https://x.test/y', hasPreOrder: true, preOrderUrl: 'https://x.test/z' }),
      'late-pledge'
    );
  });

  test('a still-live project with a late-pledge flag is just live', () => {
    assert.strictEqual(
      status({ launchDate: '2026-12-01', endDate: '2026-12-20', isLatePledge: true, latePledgeUrl: 'https://x.test/y' }),
      'live'
    );
  });
});

describe('promo', () => {
  test('isPromo while live reports promo', () => {
    assert.strictEqual(status({ launchDate: '2026-12-01', endDate: '2026-12-20', isPromo: true }), 'promo');
  });

  test('isPromo after ending does not resurrect a promo', () => {
    assert.strictEqual(status({ launchDate: '2026-11-01', endDate: '2026-11-20', isPromo: true }), 'archived');
  });
});

describe('time overrides', () => {
  test('endTime keeps a campaign live through its final day', () => {
    const now = new Date('2026-12-20T09:00:00');
    assert.strictEqual(
      projectStatus({ launchDate: '2026-12-01', endDate: '2026-12-20', endTime: '23:59' }, now),
      'live'
    );
  });

  test('launchTime delays the flip to live', () => {
    const now = new Date('2026-12-20T09:00:00');
    assert.strictEqual(
      projectStatus({ launchDate: '2026-12-20', endDate: '2027-01-15', launchTime: '18:00' }, now),
      'upcoming'
    );
  });
});

describe('edge cases worth pinning down', () => {
  test('launchDate with no endDate stays live rather than archiving', () => {
    // Documented here because it is easy to mistake for "ended": with no
    // endDate there is no end to compare against, so the grace window never
    // elapses. Pantori and Boss Bash are in this state until their end dates
    // are confirmed.
    assert.strictEqual(status({ launchDate: '2026-12-08', endDate: '' }), 'live');
  });

  test('an unknown future launch is upcoming, not preview', () => {
    assert.strictEqual(status({ launchDate: '2027-02-15', endDate: '' }), 'upcoming');
  });

  test('endDate with no launchDate is live once that date passes', () => {
    assert.strictEqual(status({ launchDate: '', endDate: '2027-01-10' }), 'live');
  });
});

describe('just-launched and ending-soon helpers', () => {
  test('projectIsJustLaunched is true only on the launch day', () => {
    assert.strictEqual(projectIsJustLaunched({ launchDate: '2026-12-08', endDate: '2026-12-20' }, NOW), true);
    assert.strictEqual(projectIsJustLaunched({ launchDate: '2026-12-01', endDate: '2026-12-20' }, NOW), false);
    assert.strictEqual(projectIsJustLaunched({ launchDate: '2026-12-20', endDate: '2027-01-10' }, NOW), false);
  });

  test('projectIsJustLaunched is false for previews with no launch date', () => {
    assert.strictEqual(projectIsJustLaunched({ launchDate: '', endDate: '', isPreview: true }, NOW), false);
  });

  test('projectIsEndingSoon is true on the final day', () => {
    assert.strictEqual(projectIsEndingSoon({ launchDate: '2026-12-01', endDate: '2026-12-08' }, NOW), true);
  });

  test('projectIsEndingSoon is false well before the end', () => {
    assert.strictEqual(projectIsEndingSoon({ launchDate: '2026-12-01', endDate: '2026-12-20' }, NOW), false);
  });

  test('projectIsEndingSoon needs a valid endDate', () => {
    assert.strictEqual(projectIsEndingSoon({ launchDate: '2026-12-01', endDate: '' }, NOW), false);
  });
});

describe('real catalogue sanity', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const projects = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'data', 'content.json'), 'utf8')
  ).projects;

  test('every project resolves to a known status', () => {
    const known = new Set(['preview', 'upcoming', 'live', 'late-pledge', 'pre-order', 'archived', 'promo']);
    const bad = projects
      .map((p) => ({ slug: p.slug, s: status(p) }))
      .filter((x) => !known.has(x.s));
    assert.deepStrictEqual(bad, [], `unexpected status for: ${JSON.stringify(bad.slice(0, 5))}`);
  });

  test('no live project has an endDate in the far past beyond the grace window', () => {
    const wrong = projects
      .filter((p) => status(p) === 'live')
      .filter((p) => p.endDate && p.endDate < '2026-11-01')
      .map((p) => p.slug);
    assert.deepStrictEqual(wrong, [], `stale live projects: ${wrong.join(', ')}`);
  });

  test('archived projects are not marked isArchived while still live', () => {
    // isArchived is only meaningful for campaigns that already closed.
    const wrong = projects
      .filter((p) => p.isArchived && p.launchDate && p.endDate && status(p) !== 'archived')
      .map((p) => p.slug);
    assert.deepStrictEqual(wrong, [], `isArchived set on a non-archived project: ${wrong.join(', ')}`);
  });
});