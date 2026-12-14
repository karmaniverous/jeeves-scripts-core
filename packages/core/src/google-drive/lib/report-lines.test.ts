/**
 * The end-of-run ENUM-ERROR and GUARD lines (#97): grouping, caps and gog
 * command compaction.
 */

import { describe, expect, it } from 'vitest';

import { errorLines, guardLines } from './report.js';

const ID_A = '1AbCdEfGhIjKlMnOpQrStUvWxYz0';
const ID_B = '1ZyXwVuTsRqPoNmLkJiHgFeDcBa9';

describe('errorLines', () => {
  it('groups errors that differ only in Drive ids, counting the rest', () => {
    expect(
      errorLines([
        `resolve path of ${ID_A} as a@x.com: Error: /opt/gog drive raw ${ID_A} --fields id failed (exit 10): OAuth client credentials missing`,
        `resolve path of ${ID_B} as a@x.com: Error: /opt/gog drive raw ${ID_B} --fields id failed (exit 10): OAuth client credentials missing`,
        'list member drives: boom',
      ]),
    ).toEqual([
      `ENUM-ERROR resolve path of ${ID_A} as a@x.com: gog drive raw (exit 10): OAuth client credentials missing (+1 more like it)`,
      'ENUM-ERROR list member drives: boom',
    ]);
  });

  it('cuts a line at 300 characters, keeping the group count', () => {
    const [plain] = errorLines([`x: ${'e'.repeat(400)}`]);
    expect(plain).toHaveLength(300);
    expect(plain?.endsWith('…')).toBe(true);
    const [grouped] = errorLines([
      `x ${ID_A}: ${'e'.repeat(400)}`,
      `x ${ID_B}: ${'e'.repeat(400)}`,
    ]);
    expect(grouped).toHaveLength(300);
    expect(grouped?.endsWith('… (+1 more like it)')).toBe(true);
  });

  it('prints at most 20 groups, then one line counting the rest', () => {
    const lines = errorLines(
      Array.from({ length: 23 }, (_, i) => `context ${String(i)}: err`),
    );
    expect(lines).toHaveLength(21);
    expect(lines[19]).toBe('ENUM-ERROR context 19: err');
    expect(lines[20]).toBe(
      'ENUM-ERROR … 3 more distinct errors (run state run:<account>, enumerationErrors)',
    );
  });

  it('prints nothing without errors', () => {
    expect(errorLines([])).toEqual([]);
  });
});

describe('guardLines', () => {
  const tripped = { tripped: true, reason: 'mass-deletion', blocked: 812 };

  it('breaks blocked deletions down by root, largest first', () => {
    expect(
      guardLines({
        guard: tripped,
        blockedDeletes: ['B/x.md', 'A/1.md', 'A/2.md', 'A/sub/', 'B/y/'],
      }),
    ).toEqual([
      'GUARD mass-deletion blocked=812: A/ files=2 dirs=1',
      'GUARD mass-deletion blocked=812: B/ files=1 dirs=1',
    ]);
  });

  it('prints at most 10 roots, then one line counting the rest', () => {
    const lines = guardLines({
      guard: tripped,
      blockedDeletes: Array.from(
        { length: 12 },
        (_, i) => `R${String(i).padStart(2, '0')}/f.md`,
      ),
    });
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe(
      'GUARD mass-deletion blocked=812: R00/ files=1 dirs=0',
    );
    expect(lines[10]).toBe('GUARD mass-deletion blocked=812: … 2 more roots');
  });

  it('prints the guard alone when nothing is listed, and nothing when it did not trip', () => {
    expect(
      guardLines({
        guard: { tripped: true, reason: null, blocked: 0 },
        blockedDeletes: [],
      }),
    ).toEqual(['GUARD tripped blocked=0']);
    expect(
      guardLines({
        guard: { tripped: false, reason: null, blocked: 0 },
        blockedDeletes: ['A/x.md'],
      }),
    ).toEqual([]);
  });
});
