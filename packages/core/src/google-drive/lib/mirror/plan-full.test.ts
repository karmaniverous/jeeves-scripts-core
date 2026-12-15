/**
 * The mass-deletion guard: a share of the baseline (never against an
 * empty one) and an absolute count, either tripping it.
 */

import { describe, expect, it } from 'vitest';

import { guardTrips } from './plan-full.js';

describe('guardTrips', () => {
  it.each<[string, number | null, number | null, number, number, boolean]>([
    ['within the share', 0.2, null, 10, 2, false],
    ['over the share', 0.2, null, 10, 3, true],
    ['an empty baseline never trips the share', 0.2, null, 0, 3, false],
    ['within the count', null, 5, 100, 5, false],
    ['over the count', null, 5, 100, 6, true],
    ['the count alone trips it', 0.9, 5, 100, 6, true],
    ['no limits', null, null, 1, 1000, false],
  ])('%s', (_name, share, count, baseline, deletes, trips) => {
    expect(
      guardTrips(
        { maxDeleteShare: share, maxDeleteCount: count },
        baseline,
        deletes,
      ),
    ).toBe(trips);
  });
});
