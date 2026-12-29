import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { collect, collectDeps } from './collect-token-metrics.js';

beforeEach(() => {
  process.exitCode = undefined;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
});

describe('collect', () => {
  it(
    'sets the exit code only when the run fails',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'The token collection fails, but its job is recorded as ok.',
      },
    },
    async () => {
      await collect(collectDeps(), () => Promise.resolve(0));
      expect(process.exitCode).toBeUndefined();
      await collect(collectDeps(), () => Promise.resolve(2));
      expect(process.exitCode).toBe(2);
    },
  );
});
