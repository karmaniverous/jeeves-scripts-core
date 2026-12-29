import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const runner = vi.hoisted(() => ({ dispatchSession: vi.fn() }));
vi.mock('@karmaniverous/jeeves-runner', () => runner);
vi.mock('../../lib/constants.js', () => ({
  constants: () => ({ SPAWN_WORKER_PATH: '/spawn-worker.js' }),
}));

import { liveHarvestWorker } from './worker.js';

const reportFile = (): string =>
  join(mkdtempSync(join(tmpdir(), 'pl-worker-')), 'run.json');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('liveHarvestWorker', () => {
  it(
    'fails when the worker exits non-zero or writes no report',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'The worker failed, and the harvest counts as done.',
      },
    },
    async () => {
      runner.dispatchSession.mockResolvedValue({ exitCode: 1, stdout: '' });
      await expect(
        liveHarvestWorker('acme-h')('T', reportFile()),
      ).rejects.toThrow('harvest worker exited 1');
      runner.dispatchSession.mockResolvedValue({ exitCode: 0, stdout: '' });
      await expect(
        liveHarvestWorker('acme-h')('T', reportFile()),
      ).rejects.toThrow(/wrote no report/);
    },
  );
});
