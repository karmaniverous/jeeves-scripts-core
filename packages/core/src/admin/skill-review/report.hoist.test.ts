/**
 * Tests for the Hoist disposition in the report contract: its target and
 * detail, its meanwhile action and note, and the label forms a worker may
 * write (bolded, plural).
 */

import { describe, expect, it } from 'vitest';

import { HOIST_TARGETS, validateReport } from './report.js';

describe('validateReport: Hoist', () => {
  const hoist = (fields: string) =>
    `### h-1\n\n**Disposition:** Hoist\n\n**Short description:** x\n\n**Recommendation:** y\n\n${fields}\n`;

  it('captures the target, its detail and the meanwhile action', () => {
    expect(
      validateReport(
        hoist(
          '**Hoist to:** jeeves-scripts-core guide: email.md, Adding a mailbox\n\n**Meanwhile:** Decline here — the guide covers it once released',
        ),
        ['h-1'],
      ),
    ).toEqual({
      entries: {
        'h-1': {
          disposition: 'Hoist',
          shortDescription: 'x',
          recommendation: 'y',
          hoist: {
            target: 'jeeves-scripts-core guide',
            detail: 'email.md, Adding a mailbox',
            meanwhile: 'Decline here',
            meanwhileNote: 'the guide covers it once released',
          },
        },
      },
      counts: {
        'Approve as is': 0,
        'Approve with modifications': 0,
        Hoist: 1,
        'Reject or decline': 0,
        'Not reviewed': 0,
      },
    });
  });

  it('accepts a target written as code, in any case, with no detail', () => {
    expect(
      validateReport(
        hoist('**Hoist to:** `Jeeves General`\n\n**Meanwhile:** apply here'),
        ['h-1'],
      ).entries['h-1']?.hoist,
    ).toEqual({ target: 'jeeves general', meanwhile: 'Apply here' });
  });

  it('matches a whole-word target, never one inside a longer word', () => {
    expect(
      validateReport(
        hoist(
          '**Hoist to:** jeeves-scripts-core runnable (gog backfill)\n\n**Meanwhile:** Apply here',
        ),
        ['h-1'],
      ).entries['h-1']?.hoist?.target,
    ).toBe('jeeves-scripts-core runnable');
    expect(() =>
      validateReport(
        hoist('**Hoist to:** jeeves-toolsmith\n\n**Meanwhile:** Apply here'),
        ['h-1'],
      ),
    ).toThrow('h-1: no "**Hoist to:** jeeves general|');
  });

  it.each([
    [
      'a bolded target',
      '**jeeves general**: a new skill',
      'jeeves general',
      'a new skill',
    ],
    [
      'a plural target',
      'jeeves-scripts-core guides/email.md',
      'jeeves-scripts-core guide',
      'email.md',
    ],
    [
      'a plural before a colon',
      'jeeves-runner skills: jobs',
      'jeeves-runner skill',
      'jobs',
    ],
  ])(
    'accepts %s, as a worker is likely to write it',
    (_case, line, target, detail) => {
      expect(
        validateReport(
          hoist(`**Hoist to:** ${line}\n\n**Meanwhile:** Decline here`),
          ['h-1'],
        ).entries['h-1']?.hoist,
      ).toEqual({ target, detail, meanwhile: 'Decline here' });
    },
  );

  it('requires the Meanwhile line even with a valid target', () => {
    expect(() =>
      validateReport(hoist('**Hoist to:** jeeves-tools'), ['h-1']),
    ).toThrow(
      'Invalid review report: h-1: no "**Meanwhile:** Apply here|Decline here" line',
    );
  });

  it('keeps targets unambiguous: none starts another at a word boundary', () => {
    const ambiguous = HOIST_TARGETS.flatMap((a) =>
      HOIST_TARGETS.filter(
        (b) =>
          a !== b &&
          b.startsWith(a) &&
          !/[\p{L}\p{N}-]/u.test(b.charAt(a.length)),
      ).map((b) => `${a} / ${b}`),
    );
    expect(ambiguous).toEqual([]);
  });

  it('requires both lines, naming every allowed value', () => {
    expect(() => validateReport(hoist(''), ['h-1'])).toThrow(
      'Invalid review report: h-1: no "**Hoist to:** jeeves general|jeeves openclaw|jeeves-scripts-core guide|jeeves-scripts-core runnable|jeeves-runner skill|jeeves-watcher skill|jeeves-server skill|jeeves-meta skill|jeeves-tools" line; h-1: no "**Meanwhile:** Apply here|Decline here" line',
    );
  });

  it('rejects an unknown target or meanwhile action', () => {
    expect(() =>
      validateReport(hoist('**Hoist to:** somewhere\n\n**Meanwhile:** Later'), [
        'h-1',
      ]),
    ).toThrow(/h-1: no "\*\*Hoist to:\*\*.*h-1: no "\*\*Meanwhile:\*\*/);
  });

  it('ignores hoist lines on any other disposition', () => {
    const report =
      '### a-1\n\n**Disposition:** Approve as is\n\n**Short description:** x\n\n**Recommendation:** y\n\n**Hoist to:** <Hoist only>\n';
    expect(validateReport(report, ['a-1']).entries['a-1']).toEqual({
      disposition: 'Approve as is',
      shortDescription: 'x',
      recommendation: 'y',
    });
  });
});
