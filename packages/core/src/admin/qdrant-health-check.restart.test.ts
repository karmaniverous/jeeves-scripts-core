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

// ── restart execution ─────────────────────────────────────────────────────────

describe('runHealthCheck — restart execution', () => {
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
    'logs error and sets exitCode=1 when restart fails, without throwing',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'The restart fails, but the check is recorded as ok.',
      },
    },
    async () => {
      vi.mocked(execSync).mockImplementationOnce(() => {
        throw new Error('Unit qdrant.service not found.');
      });

      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(healthzResponse())
          .mockResolvedValueOnce(collectionsResponse(['vectors']))
          .mockResolvedValueOnce(detailResponse({ status: 'red' })),
      );

      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);

      await expect(runHealthCheck(TEST_URL)).resolves.not.toThrow();

      expect(process.exitCode).toBe(1);
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to restart'),
      );

      consoleErrorSpy.mockRestore();
    },
  );
});
