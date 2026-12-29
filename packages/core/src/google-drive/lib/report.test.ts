import { describe, expect, it } from 'vitest';

import { emptySummary, exitCodeFor } from './summary.js';

describe('summary', () => {
  it(
    'exits non-zero only for guard trips and enumeration errors',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'Drive could not be listed or deletions were held back, but the job is recorded as ok.',
      },
    },
    () => {
      const ok = {
        ...emptySummary('a', true),
        failed: 4,
        parked: 2,
        heldLocks: ['x'],
      };
      expect(exitCodeFor([ok])).toBe(0);
      expect(exitCodeFor([ok, { ...ok, enumerationErrors: ['boom'] }])).toBe(2);
      expect(
        exitCodeFor([
          { ...ok, guard: { tripped: true, reason: 'x', blocked: 1 } },
        ]),
      ).toBe(2);
    },
  );
});
