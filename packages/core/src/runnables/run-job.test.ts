import { afterEach, describe, expect, it, vi } from 'vitest';

import { defineRunnable } from './define-runnable.js';
import { type RunJobDeps, runJobModule } from './run-job.js';

const savedArgv = process.argv;
afterEach(() => {
  process.argv = savedArgv;
});

/** Deps that run the body synchronously and record the runScript call. */
const fakeDeps = () => {
  const calls: { name: string; crashDir: string | undefined }[] = [];
  const log = vi.fn<(line: string) => void>();
  const deps: RunJobDeps = {
    runScript: (name, fn, crashDir) => {
      calls.push({ name, crashDir });
      void fn();
    },
    log,
  };
  return { calls, log, deps };
};

describe('runJobModule', () => {
  it(
    'resolves only after an async run has finished',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'A job counts as done while it is still working, and a later error is lost.',
      },
    },
    async () => {
      const order: string[] = [];
      const { deps } = fakeDeps();
      await runJobModule(
        defineRunnable({
          id: 'acme-slow',
          domain: 'acme',
          run: async () => {
            await new Promise((r) => setTimeout(r, 5));
            order.push('ran');
          },
        }),
        [],
        deps,
      );
      order.push('resolved');
      expect(order).toEqual(['ran', 'resolved']);
    },
  );

  it(
    'skips the run with a [skip] line when the prerequisite is not met',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'A job that was never set up runs anyway.',
      },
    },
    async () => {
      const run = vi.fn();
      const { deps, log } = fakeDeps();
      await runJobModule(
        defineRunnable({
          id: 'acme-report',
          domain: 'acme',
          prerequisite: () => 'no acme block in the instance config',
          run,
        }),
        [],
        deps,
      );
      expect(run).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        '[skip] no acme block in the instance config',
      );
    },
  );
});
