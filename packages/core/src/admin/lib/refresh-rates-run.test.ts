import { describe, expect, it } from 'vitest';

import { card, deps, r } from './refresh-rates-run.fixtures.js';
import {
  refreshTokenRatesMain,
  runRefreshTokenRates,
} from './refresh-rates-run.js';

describe('runRefreshTokenRates', () => {
  it(
    'applies resolvable updates, then fails for unknown or erroring models',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'Models whose price cannot be found keep an old price, and the job is recorded as ok.',
      },
    },
    async () => {
      const d = deps(
        card({ 'a/m': r(1, 1), 'x/gone': r(1, 1), 'y/err': r(1, 1) }),
        {
          'a/m': r(2, 2),
          'x/gone': null,
          'y/err': new Error('HTTP 500'),
        },
      );
      await expect(runRefreshTokenRates(d)).rejects.toThrow(
        /could not verify 2 model\(s\): x\/gone: not found on OpenRouter; y\/err: HTTP 500/,
      );
      expect(d.written[0]?.models['a/m']).toEqual(r(2, 2));
    },
  );
});

describe('refreshTokenRatesMain', () => {
  it(
    '--dry-run reports changes without seeding or writing',
    {
      meta: { harm: 'data-loss', catches: 'A dry run writes the new prices.' },
    },
    async () => {
      const d = deps(card({ 'a/m': r(1, 1) }), { 'a/m': r(2, 2) });
      const res = await refreshTokenRatesMain({ dryRun: true }, d);
      expect(res.outcome).toBe('dry-run');
      expect(res.changes).toHaveLength(1);
      expect(d.write).not.toHaveBeenCalled();
      expect(d.ensure).not.toHaveBeenCalled();
    },
  );
});
