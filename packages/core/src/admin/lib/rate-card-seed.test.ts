import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ensureRateCard } from './rate-card-seed.js';

const SEED = {
  updatedAt: '2026-09-28T00:00:00Z',
  source: 'SEED test',
  unit: '$/MTok',
  models: {
    'anthropic/claude-opus-5-5': {
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite: 5,
    },
  },
};

describe('ensureRateCard', () => {
  let dir: string;
  let seedPath: string;
  let ratesPath: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rate-card-seed-'));
    seedPath = path.join(dir, 'seed.json');
    // Nested, not-yet-existing directory, as on a fresh instance.
    ratesPath = path.join(dir, 'state', 'token-metrics', 'token-rates.json');
    fs.writeFileSync(seedPath, JSON.stringify(SEED));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it(
    'never overwrites an existing rate card',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The shipped prices replace the ones that the instance has collected or set by hand.',
      },
    },
    () => {
      fs.mkdirSync(path.dirname(ratesPath), { recursive: true });
      const live = { ...SEED, source: 'live card' };
      fs.writeFileSync(ratesPath, JSON.stringify(live));

      expect(ensureRateCard(ratesPath, seedPath)).toEqual({ seeded: false });
      expect(JSON.parse(fs.readFileSync(ratesPath, 'utf8'))).toEqual(live);
    },
  );
});
