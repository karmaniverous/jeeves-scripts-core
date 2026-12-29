import { execSync } from 'node:child_process';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  collectionsResponse,
  detailResponse,
  healthzResponse,
  TEST_URL,
} from './qdrant-health-check.fixtures.js';
import { runHealthCheck } from './qdrant-health-check.js';

// Replace execSync with a controllable mock for all tests in this file.
vi.mock('node:child_process', () => ({
  execSync: vi.fn(),
}));

describe('runHealthCheck — restart decision', () => {
  let savedExitCode: number | undefined;

  beforeEach(() => {
    savedExitCode = process.exitCode as number | undefined;
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.exitCode = savedExitCode;
  });

  it(
    'does not restart when all collections are healthy',
    {
      meta: {
        harm: 'outage',
        catches:
          'The search database is restarted at every check although it is fine.',
      },
    },
    async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(healthzResponse())
          .mockResolvedValueOnce(collectionsResponse(['vectors']))
          .mockResolvedValueOnce(
            detailResponse({ optimizer_status: 'ok', status: 'green' }),
          ),
      );

      await runHealthCheck(TEST_URL);

      expect(execSync).not.toHaveBeenCalled();
    },
  );

  it(
    'restarts when a collection has optimizer_status { error: "..." }',
    {
      meta: {
        harm: 'outage',
        catches:
          'A broken search database is taken for a healthy one and stays broken.',
      },
    },
    async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(healthzResponse())
          .mockResolvedValueOnce(collectionsResponse(['vectors']))
          .mockResolvedValueOnce(
            detailResponse({
              optimizer_status: { error: 'file lock timeout' },
            }),
          ),
      );

      await runHealthCheck(TEST_URL);

      expect(execSync).toHaveBeenCalled();
    },
  );

  it(
    'restarts immediately when /healthz fetch rejects (network error)',
    {
      meta: {
        harm: 'outage',
        catches: 'A search database that does not answer is never restarted.',
      },
    },
    async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValueOnce(new Error('ECONNREFUSED')),
      );

      await runHealthCheck(TEST_URL);

      expect(execSync).toHaveBeenCalled();
    },
  );
});
