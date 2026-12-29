import { describe, expect, it } from 'vitest';

import { card, deps, r } from './refresh-rates-run.fixtures.js';
import { runRefreshTokenRates } from './refresh-rates-run.js';

describe('manual entries', () => {
  it(
    'skips a manual entry: not fetched, not failed, left unchanged',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A price set by hand is overwritten by the next refresh.',
      },
    },
    async () => {
      const hand = { ...r(5, 25), manual: true };
      const d = deps(card({ 'a/m': r(2, 10), 'z/private': hand }), {
        'a/m': r(2, 10),
        'z/private': null,
      });
      await expect(runRefreshTokenRates(d)).resolves.toMatchObject({
        outcome: 'unchanged',
        models: 2,
      });
      expect(d.fetchRates).toHaveBeenCalledTimes(1);
      expect(d.fetchRates).toHaveBeenCalledWith('a/m');
    },
  );
});
