import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGogRunner, gogBin } from './gog.js';

const GOG = 'gog';

describe('gog', () => {
  describe('GOG_HOME', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('is not touched at import', async () => {
      vi.stubEnv('GOG_HOME', undefined);
      vi.resetModules();
      await import('./gog.js');
      expect(process.env.GOG_HOME).toBeUndefined();
    });

    it('defaults to the jeeves-tools gog home on first use', () => {
      vi.stubEnv('GOG_HOME', undefined);
      expect(gogBin()).toBe(GOG);
      expect(process.env.GOG_HOME).toBe(
        path.join('/opt/jeeves', 'config', 'gogcli'),
      );
    });

    it('keeps a GOG_HOME already set by the service unit', () => {
      vi.stubEnv('GOG_HOME', '/srv/gog');
      gogBin();
      expect(process.env.GOG_HOME).toBe('/srv/gog');
    });
  });

  describe('createGogRunner', () => {
    const transient = () =>
      new Error(
        'gog drive ls failed (exit 1): oauth2: cannot fetch token: 500 Internal Server Error',
      );
    const auth = () =>
      new Error('gog gmail search failed (exit 1): invalid_grant');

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

    it('retries a transient error and returns the next success, logging the retry', () => {
      const r = runner([transient(), 'ok']);
      expect(r.gog(['--json', 'drive', 'ls'])).toBe('ok');
      expect(r.sleeps).toEqual([5000]);
      expect(r.lines).toEqual([
        '[gog] retry 1/3 in 5s: drive ls (exit 1): oauth2: cannot fetch token: 500 Internal Server Error',
      ]);
    });

    it('throws the last error after four attempts, waiting 5, 10 and 20 s', () => {
      const last = transient();
      const r = runner([transient(), transient(), transient(), last]);
      expect(() => r.gog(['drive', 'ls'])).toThrow(last);
      expect(r.run).toHaveBeenCalledTimes(4);
      expect(r.sleeps).toEqual([5000, 10_000, 20_000]);
    });

    it('never retries an auth error', () => {
      const r = runner([auth()]);
      expect(() => r.gog(['gmail', 'search'])).toThrow('invalid_grant');
      expect(r.run).toHaveBeenCalledTimes(1);
      expect(r.sleeps).toEqual([]);
    });

    it('honours retries 0 (a send is never repeated)', () => {
      const r = runner([transient()]);
      expect(() => r.gog(['gmail', 'send'], { retries: 0 })).toThrow();
      expect(r.run).toHaveBeenCalledTimes(1);
    });

    it('passes timeoutMs to run as timeout, and no timeout by default', () => {
      const r = runner(['a', 'b']);
      r.gog(['drive', 'ls'], { timeoutMs: 60_000 });
      r.gog(['drive', 'ls']);
      expect(r.run.mock.calls.map((c) => c[2])).toEqual([
        { timeout: 60_000 },
        {},
      ]);
    });

    it('after 3 calls exhaust their retries, later calls get one attempt, said once', () => {
      const r = runner([]);
      for (let i = 0; i < 3; i++)
        expect(() => r.gog(['drive', 'ls'])).toThrow();
      expect(r.run).toHaveBeenCalledTimes(12);
      expect(() => r.gog(['drive', 'ls'])).toThrow();
      expect(() => r.gog(['drive', 'ls'])).toThrow();
      expect(r.run).toHaveBeenCalledTimes(14);
      expect(r.lines.filter((l) => !l.startsWith('[gog] retry '))).toEqual([
        '[gog] 3 calls failed after retries; later gog calls in this run are not retried',
      ]);
    });

    it('does not count an auth failure or a single-attempt call against the budget', () => {
      const r = runner([
        auth(),
        auth(),
        auth(),
        transient(),
        transient(),
        transient(),
        transient(),
        'ok',
      ]);
      for (let i = 0; i < 3; i++)
        expect(() => r.gog(['gmail', 'search'])).toThrow();
      expect(() => r.gog(['gmail', 'send'], { retries: 0 })).toThrow();
      expect(r.gog(['drive', 'ls'])).toBe('ok');
      expect(r.sleeps).toEqual([5000, 10_000, 20_000]);
    });
  });
});
