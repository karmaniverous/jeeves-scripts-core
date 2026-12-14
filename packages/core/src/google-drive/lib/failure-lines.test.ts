/**
 * The end-of-run ENUM-ERROR and GUARD lines (#97): account prefix, grouping,
 * caps and gog command compaction.
 */

import { describe, expect, it } from 'vitest';

import { errorLines, guardLines } from './failure-lines.js';

const ID_A = '1AbCdEfGhIjKlMnOpQrStUvWxYz0';
const ID_B = '1ZyXwVuTsRqPoNmLkJiHgFeDcBa9';
const account = 'a@x.com';
const errs = (enumerationErrors: string[]) => ({ account, enumerationErrors });

describe('errorLines', () => {
  it('groups errors that differ only in Drive ids, counting the rest', () => {
    expect(
      errorLines(
        errs([
          `resolve path of ${ID_A} as a@x.com: Error: /opt/gog --readonly --account a@x.com drive raw ${ID_A} --fields id failed (exit 10): OAuth client credentials missing`,
          `resolve path of ${ID_B} as a@x.com: Error: /opt/gog --readonly --account a@x.com drive raw ${ID_B} --fields id failed (exit 10): OAuth client credentials missing`,
          'list member drives: boom',
        ]),
      ),
    ).toEqual([
      `[a@x.com] ENUM-ERROR resolve path of ${ID_A} as a@x.com: gog drive raw (exit 10): OAuth client credentials missing (+1 more like it)`,
      '[a@x.com] ENUM-ERROR list member drives: boom',
    ]);
  });

  it('cuts a whole line, account prefix included, at 300 characters, keeping the group count', () => {
    const [plain] = errorLines(errs([`x: ${'e'.repeat(400)}`]));
    expect(plain).toHaveLength(300);
    expect(plain?.startsWith('[a@x.com] ENUM-ERROR x: e')).toBe(true);
    expect(plain?.endsWith('…')).toBe(true);
    const [grouped] = errorLines(
      errs([`x ${ID_A}: ${'e'.repeat(400)}`, `x ${ID_B}: ${'e'.repeat(400)}`]),
    );
    expect(grouped).toHaveLength(300);
    expect(grouped?.endsWith('… (+1 more like it)')).toBe(true);
  });

  it('prints at most 20 groups, then one line naming the run state to read', () => {
    const lines = errorLines(
      errs(Array.from({ length: 23 }, (_, i) => `context ${String(i)}: err`)),
    );
    expect(lines).toHaveLength(21);
    expect(lines[19]).toBe('[a@x.com] ENUM-ERROR context 19: err');
    expect(lines[20]).toBe(
      '[a@x.com] ENUM-ERROR … 3 more distinct errors (run state run:a@x.com, enumerationErrors)',
    );
  });

  it('prints nothing without errors', () => {
    expect(errorLines(errs([]))).toEqual([]);
  });
});

describe('guardLines', () => {
  const tripped = { tripped: true, reason: 'mass-deletion', blocked: 812 };

  it('breaks blocked deletions down by root, largest first', () => {
    expect(
      guardLines({
        account,
        guard: tripped,
        blockedDeletes: ['B/x.md', 'A/1.md', 'A/2.md', 'A/sub/', 'B/y/'],
      }),
    ).toEqual([
      '[a@x.com] GUARD mass-deletion blocked=812: A/ files=2 dirs=1',
      '[a@x.com] GUARD mass-deletion blocked=812: B/ files=1 dirs=1',
    ]);
  });

  it('prints at most 10 roots, then one line counting the rest', () => {
    const lines = guardLines({
      account,
      guard: tripped,
      blockedDeletes: Array.from(
        { length: 12 },
        (_, i) => `R${String(i).padStart(2, '0')}/f.md`,
      ),
    });
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe(
      '[a@x.com] GUARD mass-deletion blocked=812: R00/ files=1 dirs=0',
    );
    expect(lines[10]).toBe(
      '[a@x.com] GUARD mass-deletion blocked=812: … 2 more roots',
    );
  });

  it('prints the guard alone when nothing is listed, and nothing when it did not trip', () => {
    expect(
      guardLines({
        account,
        guard: { tripped: true, reason: null, blocked: 0 },
        blockedDeletes: [],
      }),
    ).toEqual(['[a@x.com] GUARD tripped blocked=0']);
    expect(
      guardLines({
        account,
        guard: { tripped: false, reason: null, blocked: 0 },
        blockedDeletes: ['A/x.md'],
      }),
    ).toEqual([]);
  });
});
