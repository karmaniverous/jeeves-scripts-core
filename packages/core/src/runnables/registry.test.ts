import { describe, expect, it, vi } from 'vitest';

const runScript = vi.hoisted(() => vi.fn());
vi.mock('@karmaniverous/jeeves', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runScript,
}));

import { coreJobs, loadJob } from './registry.js';

describe('core runnable registry', () => {
  it(
    'loads every runnable without running it, and each declares its flags',
    {
      timeout: 120_000,
      meta: {
        harm: 'unwanted-run',
        catches:
          'Listing the jobs starts one, or a job without declared flags ignores a mistyped --dry-run and runs for real.',
      },
    },
    async () => {
      const undeclared: string[] = [];
      for (const e of coreJobs)
        if (!(await loadJob(e)).flags) undeclared.push(e.id);
      expect(undeclared).toEqual([]);
      expect(runScript).not.toHaveBeenCalled();
    },
  );
});
