import { describe, expect, it, vi } from 'vitest';

import { createGogRunner } from './gog.js';

describe('gog', () => {
  describe('createGogRunner', () => {
    const transient = () =>
      new Error(
        'gog drive ls failed (exit 1): oauth2: cannot fetch token: 500 Internal Server Error',
      );

    /** A runner whose `run` answers from `outcomes` in turn (an Error throws). */
    const runner = (outcomes: (string | Error)[]) => {
      const sleeps: number[] = [];
      const lines: string[] = [];
      const run = vi.fn((_cmd: string, _args: string[], _opts?: object) => {
        const next = outcomes.shift() ?? transient();
        if (next instanceof Error) throw next;
        return next;
      });
      const gog = createGogRunner({
        run,
        sleep: (ms) => sleeps.push(ms),
        log: (line) => lines.push(line),
        bin: () => 'gog',
      });
      return { gog, run, sleeps, lines };
    };

    it(
      'honours retries 0 (a send is never repeated)',
      {
        meta: {
          harm: 'unwanted-run',
          catches:
            'A mail that timed out while being sent is sent a second time.',
        },
      },
      () => {
        const r = runner([transient()]);
        expect(() => r.gog(['gmail', 'send'], { retries: 0 })).toThrow();
        expect(r.run).toHaveBeenCalledTimes(1);
      },
    );
  });
});
