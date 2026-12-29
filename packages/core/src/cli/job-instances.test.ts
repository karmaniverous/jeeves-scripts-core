import { describe, expect, it, vi } from 'vitest';

import {
  dispatchDeps,
  labels,
  options,
  root,
  runDeps,
  runs,
  useJobInstancesSandbox,
} from './job-instances.test-helper.js';
import { runJob } from './run.js';

useJobInstancesSandbox();

describe('two jobs running one runnable', () => {
  it(
    'run under their own ids: crash labels, argv, config and worker job ids never shared',
    {
      meta: {
        harm: 'data-loss',
        catches:
          "Two jobs that run the same script share a config, so one writes into the other's folder.",
      },
    },
    async () => {
      for (const id of [
        'acme-brief-industry',
        'acme-brief-clinical',
        'acme-brief',
      ])
        expect(await runJob(root(), id, [], { ...options, runDeps })).toBe(0);
      // waitFor gives up after 1 s by default, too soon on a loaded machine.
      await vi.waitFor(
        () => {
          expect(dispatchDeps.runDispatcher).toHaveBeenCalledTimes(3);
        },
        { timeout: 30_000 },
      );
      expect(labels).toEqual([
        'acme-brief-industry',
        'acme-brief-clinical',
        'acme-brief',
      ]);
      expect(runs).toEqual([
        {
          jobId: 'acme-brief-industry',
          argv: 'acme-brief-industry',
          config: { channel: 'C000EXAMPLE1', recipients: ['jane@example.com'] },
        },
        {
          jobId: 'acme-brief-clinical',
          argv: 'acme-brief-clinical',
          // Arrays replace (Decision 81).
          config: { channel: 'C000EXAMPLE1', recipients: ['john@example.com'] },
        },
        {
          jobId: 'acme-brief',
          argv: 'acme-brief',
          config: { channel: 'C000EXAMPLE1', recipients: ['jane@example.com'] },
        },
      ]);
      expect(
        dispatchDeps.runDispatcher.mock.calls.map(([, o]) => o.jobId),
      ).toEqual(['acme-brief-industry', 'acme-brief-clinical', 'acme-brief']);
    },
  );
});
