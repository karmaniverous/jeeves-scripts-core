import { describe, expect, it } from 'vitest';

import {
  isSessionCompleted,
  waitForWorkerCompletion,
} from './worker-session.js';

describe('isSessionCompleted', () => {
  const row = (status?: string) => ({ key: 'k', status });

  it(
    'is running while status is running, however long it has been quiet',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'A worker that is quiet for a while counts as finished, and its result is missing.',
      },
    },
    () => {
      const quiet = { ...row('running'), updatedAt: Date.now() - 600_000 };
      expect(isSessionCompleted(quiet)).toEqual({ completed: false });
    },
  );

  it.each(['failed', 'killed', 'timeout'])(
    'fails on status %s',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A worker that failed or was stopped counts as finished.',
      },
    },
    async (status) => {
      expect(isSessionCompleted(row(status))).toEqual({
        completed: true,
        error: `Worker run ended: status=${status}`,
      });
      await expect(
        waitForWorkerCompletion('k', 0, {
          sleep: () => Promise.resolve(),
          findSession: () => Promise.resolve(row(status)),
          tokensFor: () => 0,
          now: () => 0,
        }),
      ).rejects.toThrow(`status=${status}`);
    },
  );
});
