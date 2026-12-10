/**
 * Tests for the report contract (one section with a disposition, short
 * description and recommendation per proposal).
 */

import { describe, expect, it } from 'vitest';

import { HOIST_TARGETS, validateReport } from './report.js';

const REPORT = `# Skill Workshop review

## Summary

Two approve, one approve-with-mods, one reject.

## Proposals

### a-1

**Skill:** a (create)

**Disposition:** Approve as is

**Short description:** Adds a step.

**Recommendation:** Apply as is.

### \`b.2\`

**Skill:** b (update)

**Disposition:** **Approve with modifications**

**Short description:** Rewrites the intro.

**Recommendation:** Apply, but trim the last paragraph.

### c-3

**Skill:** c (create)

**Disposition:** reject or decline

**Short description:** Duplicates skill d.

**Recommendation:** Decline; d already covers this.

### d-4

Text first.

**Disposition:** Not reviewed

**Short description:** Ran out of time to judge this one.

**Recommendation:** Cover it next run.
`;

describe('validateReport', () => {
  it('captures disposition, short description and recommendation per proposal', () => {
    expect(validateReport(REPORT, ['a-1', 'b.2', 'c-3', 'd-4'])).toEqual({
      entries: {
        'a-1': {
          disposition: 'Approve as is',
          shortDescription: 'Adds a step.',
          recommendation: 'Apply as is.',
        },
        'b.2': {
          disposition: 'Approve with modifications',
          shortDescription: 'Rewrites the intro.',
          recommendation: 'Apply, but trim the last paragraph.',
        },
        'c-3': {
          disposition: 'Reject or decline',
          shortDescription: 'Duplicates skill d.',
          recommendation: 'Decline; d already covers this.',
        },
        'd-4': {
          disposition: 'Not reviewed',
          shortDescription: 'Ran out of time to judge this one.',
          recommendation: 'Cover it next run.',
        },
      },
      counts: {
        'Approve as is': 1,
        'Approve with modifications': 1,
        Hoist: 0,
        'Reject or decline': 1,
        'Not reviewed': 1,
      },
    });
  });

  it('reads fields only inside their own section', () => {
    const report =
      '### a-1\n\nNo disposition.\n\n### b-2\n\n**Disposition:** Approve as is\n\n**Short description:** x\n\n**Recommendation:** y\n';
    expect(() => validateReport(report, ['a-1', 'b-2'])).toThrow(
      'a-1: no "**Disposition:** Approve as is|Approve with modifications|Hoist|Reject or decline|Not reviewed" line',
    );
  });

  it('lists every problem', () => {
    const report = '### a-1\n\n**Disposition:** Maybe\n';
    expect(() => validateReport(report, ['a-1', 'x'])).toThrow(
      'Invalid review report: a-1: no "**Disposition:** Approve as is|Approve with modifications|Hoist|Reject or decline|Not reviewed" line; a-1: no "**Short description:**" line; a-1: no "**Recommendation:**" line; no "### x" section',
    );
  });

  it.each([
    [
      'short description and recommendation',
      '**Disposition:** Approve as is\n',
      'a-1: no "**Short description:**" line; a-1: no "**Recommendation:**" line',
    ],
    [
      'recommendation',
      '**Disposition:** Approve as is\n\n**Short description:** x\n',
      'a-1: no "**Recommendation:**" line',
    ],
    [
      'disposition (an unknown label) and short description',
      '**Disposition:** Maybe\n\n**Recommendation:** y\n',
      'a-1: no "**Disposition:** Approve as is|Approve with modifications|Hoist|Reject or decline|Not reviewed" line; a-1: no "**Short description:**" line',
    ],
  ])('reports every missing field together: %s', (_case, body, problems) => {
    expect(() => validateReport(`### a-1\n\n${body}`, ['a-1'])).toThrow(
      `Invalid review report: ${problems}`,
    );
  });

  it.each([
    [
      'an empty short description',
      '**Short description:**\n**Recommendation:** y',
      'Short description',
    ],
    [
      'a blank recommendation',
      '**Short description:** x\n**Recommendation:**   \n**Flags:** none',
      'Recommendation',
    ],
  ])(
    'treats %s as missing, never capturing the next line',
    (_c, fields, label) => {
      const report = `### a-1\n\n**Disposition:** Approve as is\n${fields}\n`;
      expect(() => validateReport(report, ['a-1'])).toThrow(
        `Invalid review report: a-1: no "**${label}:**" line`,
      );
    },
  );

  it.each([
    ['a glob', 'Keep scripts/*.ts as is', 'Keep scripts/*.ts as is'],
    ['code with an asterisk', 'Use `import * as fs`', 'Use `import * as fs`'],
    ['bold wrapping', '**Apply as is**', 'Apply as is'],
    ['italic wrapping', '*Apply as is*', 'Apply as is'],
  ])(
    'keeps inner asterisks and strips only outer emphasis: %s',
    (_c, raw, kept) => {
      const report = `### a-1\n\n**Disposition:** **Approve as is**\n\n**Short description:** x\n\n**Recommendation:** ${raw}\n`;
      expect(validateReport(report, ['a-1']).entries['a-1']).toEqual({
        disposition: 'Approve as is',
        shortDescription: 'x',
        recommendation: kept,
      });
    },
  );

  describe('Hoist', () => {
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
        validateReport(
          hoist('**Hoist to:** somewhere\n\n**Meanwhile:** Later'),
          ['h-1'],
        ),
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

  it('rejects a duplicate section for one proposal', () => {
    const report =
      '### a-1\n\n**Disposition:** Approve as is\n\n### `a-1`\n\n**Disposition:** Reject or decline\n';
    expect(() => validateReport(report, ['a-1'])).toThrow(
      'Invalid review report: 2 "### a-1" sections',
    );
  });

  it('rejects an empty report', () => {
    expect(() => validateReport('  ', [])).toThrow('the report is empty');
  });

  it('does not match an id as a prefix of another', () => {
    expect(() =>
      validateReport('### a-10\n\n**Disposition:** Approve as is\n', ['a-1']),
    ).toThrow('no "### a-1" section');
  });
});
