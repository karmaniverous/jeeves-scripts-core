import { beforeEach, describe, expect, it, vi } from 'vitest';

import { args, harness } from './regen-run.fixtures.js';
import { runRegen } from './regen-run.js';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('runRegen (scratch)', () => {
  it.each([
    ['set', '2026-09-24T09:00:00Z'],
    ['unset', undefined],
  ])(
    'refuses an --out that is the live store (cutoff %s), touching nothing',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A trial rebuild is pointed at the live metrics and overwrites them.',
      },
    },
    async (_label, cutoff) => {
      const h = harness();
      h.deps.upgradeCutoff = cutoff;
      h.deps.isLiveStore.mockImplementation((dir) => dir === '/live-alias');
      expect(
        await runRegen(
          args({ from: '2026-09-20T00:00:00Z', out: '/live-alias' }),
          h.deps,
        ),
      ).toBe(1);
      expect(console.error).toHaveBeenCalledWith(
        '[regen] --out /live-alias is the live bucket store; scratch runs need a separate directory.',
      );
      expect(h.log).toEqual([]);
      expect(h.deps.openState).not.toHaveBeenCalled();
    },
  );
});
