import { describe, expect, it, vi } from 'vitest';

import {
  candidate,
  CONFIG,
  MAILBOX,
  makeDeps,
} from './orchestrate.fixtures.js';
import { runEmailRespond } from './orchestrate.js';

const OPTIONS = { dryRun: false, mailbox: MAILBOX, label: 'assistant-replied' };

describe('runEmailRespond outcomes', () => {
  it(
    'holds a thread at its hourly cap for a later run',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'The assistant and another robot answer each other without end.',
      },
    },
    async () => {
      const deps = makeDeps({ threadReplyCountSince: vi.fn(() => 3) });
      const summary = await runEmailRespond(
        CONFIG,
        [candidate()],
        deps,
        OPTIONS,
      );
      expect(summary).toMatchObject({ capped: 1, attempted: 0 });
      expect(deps.log).toHaveBeenCalledWith(
        expect.stringMatching(/at its hourly reply cap; m1 held/),
      );
      expect(deps.dispatch).not.toHaveBeenCalled();
    },
  );

  it(
    'retries a failed dispatch, then fails it permanently',
    {
      meta: {
        harm: 'money',
        catches:
          'A mail that always fails starts a paid worker at every run, for ever.',
      },
    },
    async () => {
      const failing = () => Promise.resolve({ exitCode: 1, stdout: '' });
      const first = makeDeps({ dispatch: vi.fn(failing) });
      const retry = await runEmailRespond(
        CONFIG,
        [candidate()],
        first,
        OPTIONS,
      );
      expect(retry.failedRetrying).toEqual(['m1']);
      expect(retry.failedPermanently).toEqual([]);

      const second = makeDeps({
        dispatch: vi.fn(failing),
        getMessageState: vi.fn(() => ({
          status: 'failed' as const,
          attempts: 1,
          at: 'x',
          threadId: 't1',
        })),
      });
      const final = await runEmailRespond(
        CONFIG,
        [candidate()],
        second,
        OPTIONS,
      );
      expect(final.failedPermanently).toEqual(['m1']);
    },
  );
});
