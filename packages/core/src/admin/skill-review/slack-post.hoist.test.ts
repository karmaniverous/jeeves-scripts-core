/**
 * Tests for a hoist's line in the Slack post: its own section after
 * Approve with modifications, the target and its detail, the meanwhile
 * action and its note (escaped), and the reply hint that says what
 * applying a hoist means.
 */

import { describe, expect, it } from 'vitest';

import type { Reconciled } from './reconcile.js';
import type { ValidReport } from './report.js';
import { buildReviewPost, type ReviewedProposal } from './slack-post.js';

const REPORT: ValidReport = {
  entries: {
    'b-2': {
      disposition: 'Approve with modifications',
      shortDescription: 'Rewrites the setup section.',
      recommendation: 'Apply, but keep the old examples.',
    },
    'h-5': {
      disposition: 'Hoist',
      shortDescription: 'Adds gog keyring pitfalls',
      recommendation: 'Fold the two bullets into step 2',
      hoist: {
        target: 'jeeves-scripts-core guide',
        detail: 'email.md, Adding a mailbox <@U123>',
        meanwhile: 'Decline here',
        meanwhileNote: 'the guide <!channel> covers it once released',
      },
    },
    'h-6': {
      disposition: 'Hoist',
      shortDescription: 'A spec habit',
      recommendation: 'Generalize the channel names',
      hoist: { target: 'jeeves general', meanwhile: 'Apply here' },
    },
    'c-3': {
      disposition: 'Reject or decline',
      shortDescription: 'Duplicates skill d.',
      recommendation: 'Decline; d already covers this',
    },
  },
  counts: {
    'Approve as is': 0,
    'Approve with modifications': 1,
    Hoist: 2,
    'Reject or decline': 1,
    'Not reviewed': 0,
  },
};

const PROPOSALS: ReviewedProposal[] = [
  { id: 'b-2', skillName: 'setup-skill', kind: 'update' },
  { id: 'h-5', skillName: 'email-gog', kind: 'update' },
  { id: 'h-6', skillName: 'spec-habit', kind: 'create' },
  { id: 'c-3', skillName: 'dup-skill', kind: 'create' },
];

const state: Reconciled = {
  current: PROPOSALS,
  revised: [],
  added: [],
  decided: 0,
  snapshot: false,
};

describe('buildReviewPost: hoists', () => {
  const post = buildReviewPost(REPORT, state, '<https://x.example|report>', []);

  it('lists hoists after modifications, with target, detail and meanwhile action', () => {
    expect(post).toContain(
      [
        '*Approve with modifications*',
        '1. `setup-skill` (update, id `b-2`): Rewrites the setup section. Apply, but keep the old examples.',
        '',
        '*Hoist*',
        '2. `email-gog` (update, id `h-5`): Adds gog keyring pitfalls. Hoist to *jeeves-scripts-core guide* (email.md, Adding a mailbox &lt;@U123&gt;). Meanwhile: decline here — the guide &lt;!channel&gt; covers it once released. Fold the two bullets into step 2.',
        '3. `spec-habit` (new, id `h-6`): A spec habit. Hoist to *jeeves general*. Meanwhile: apply here. Generalize the channel names.',
        '',
        '*Reject or decline*',
        '4. `dup-skill` (new, id `c-3`): Duplicates skill d. Decline; d already covers this.',
      ].join('\n'),
    );
  });

  it('warns on Apply here for a skill a package ships, and only then', () => {
    const packaged = new Map([
      ['h-6', 'jeeves'],
      ['h-5', 'jeeves-scripts-core'],
    ]);
    const warned = buildReviewPost(
      REPORT,
      state,
      '<https://x.example|report>',
      [],
      packaged,
    );
    expect(warned).toContain(
      'Meanwhile: apply here. ⚠ jeeves ships a skill of this name: a Workshop copy would hide it, so decline it here. Generalize the channel names.',
    );
    // h-5 is Decline here: no warning even though a package ships it.
    expect(warned.match(/⚠/g)).toHaveLength(1);
    expect(post).not.toContain('⚠');
  });

  it('names a non-Jeeves owner in the warning', () => {
    expect(
      buildReviewPost(
        REPORT,
        state,
        '<https://x.example|report>',
        [],
        new Map([['h-6', 'an OpenClaw plugin']]),
      ),
    ).toContain(
      '⚠ an OpenClaw plugin ships a skill of this name: a Workshop copy would hide it, so decline it here.',
    );
  });

  it('says what applying a hoist means', () => {
    expect(post).toContain(
      'For a hoist, applying it means doing its meanwhile action here and opening the hoist on the target package.',
    );
  });
});
