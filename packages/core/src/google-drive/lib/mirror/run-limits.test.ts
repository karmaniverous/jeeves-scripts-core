import { describe, expect, it } from 'vitest';

import { makeBudget, makeCheckpoint } from './run-limits.js';

describe('makeBudget', () => {
  it('is unset without a budget, and spent once the deadline passes', () => {
    let now = 1000;
    expect(makeBudget(undefined, () => now)).toBeUndefined();
    const budget = makeBudget(500, () => now);
    now = 1499;
    expect(budget?.exhausted()).toBe(false);
    now = 1500;
    expect(budget?.exhausted()).toBe(true);
  });
});

describe('makeCheckpoint', () => {
  it('saves the previous manifest plus every download, at most once an interval', () => {
    let now = 0;
    const saves: Record<string, number>[] = [];
    const cp = makeCheckpoint<number>(
      { a: 1 },
      (m) => saves.push({ ...m }),
      () => now,
      60_000,
    );
    now = 59_999;
    cp.downloaded('b', 2);
    expect(saves).toEqual([]);
    now = 60_000;
    cp.downloaded('c', 3);
    now = 100_000;
    cp.downloaded('d', 4);
    expect(saves).toEqual([{ a: 1, b: 2, c: 3 }]);
  });
});
