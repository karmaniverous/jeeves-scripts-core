import { describe, expect, it, vi } from 'vitest';

import {
  type SpawnArgs,
  type SpawnDeps,
  spawnWithRetry,
  workerMain,
  type WorkerMainDeps,
} from './spawn-worker.js';
import type { GatewayResponse } from './worker-session.js';

describe('spawnWithRetry', () => {
  const spawnArgs: SpawnArgs = { task: 't', label: 'worker-x', thread: false };

  const makeDeps = (...responses: (GatewayResponse | Error)[]) => {
    const invoke = vi.fn<SpawnDeps['invoke']>();
    for (const r of responses) {
      if (r instanceof Error) invoke.mockRejectedValueOnce(r);
      else invoke.mockResolvedValueOnce(r);
    }
    const sleep = vi.fn<SpawnDeps['sleep']>().mockResolvedValue(undefined);
    return { invoke, sleep };
  };

  const ok = (key: string): GatewayResponse => ({
    ok: true,
    result: { details: { childSessionKey: key } },
  });

  it(
    'returns the child session key and spawns with the args and no completion handoff',
    {
      meta: {
        harm: 'money',
        catches:
          "Every worker's result also wakes the main chat, which pays for tokens each time.",
      },
    },
    async () => {
      const deps = makeDeps(ok('agent:main:subagent:1'));
      const { sessionKey } = await spawnWithRetry(spawnArgs, deps);
      expect(sessionKey).toBe('agent:main:subagent:1');
      expect(deps.invoke).toHaveBeenCalledWith('sessions_spawn', {
        ...spawnArgs,
        expectsCompletionMessage: false,
      });
      expect(deps.sleep).not.toHaveBeenCalled();
    },
  );

  it(
    'does not try again after an error other than a timeout',
    {
      meta: {
        harm: 'money',
        catches:
          'A worker that started, but whose answer lacks its key, is started again, and each one costs tokens.',
      },
    },
    async () => {
      const deps = makeDeps({ ok: true });
      await expect(spawnWithRetry(spawnArgs, deps)).rejects.toThrow(
        'No sessionKey',
      );
      expect(deps.invoke).toHaveBeenCalledTimes(1);
    },
  );
});

describe('workerMain', () => {
  const run = async (
    argv: string[],
    over: Partial<WorkerMainDeps> = {},
  ): Promise<{ code: number; out: string[]; err: string[] }> => {
    const out: string[] = [];
    const err: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((m: string) => {
      out.push(m);
    });
    const error = vi.spyOn(console, 'error').mockImplementation((m: string) => {
      err.push(m);
    });
    const deps: WorkerMainDeps = {
      readTask: () => Promise.resolve('do it'),
      spawn: () =>
        Promise.resolve({
          result: { ok: true },
          sessionKey: 'agent:main:subagent:9',
        }),
      wait: () =>
        Promise.resolve({
          success: true,
          durationMs: 1500,
          tokens: 42,
          model: 'm',
        }),
      now: () => 0,
      ...over,
    };
    try {
      return { code: await workerMain(argv, deps), out, err };
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  };

  it(
    'exits 1 when the run fails or the spawn throws',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A worker fails, but its job is recorded as ok.',
      },
    },
    async () => {
      const failed = await run(['--job-id=a', '--label=l'], {
        wait: () =>
          Promise.resolve({ success: false, durationMs: 0, tokens: 0 }),
      });
      expect(failed.code).toBe(1);
      const thrown = await run(['--job-id=a'], {
        spawn: () => Promise.reject(new Error('gateway down')),
      });
      expect(thrown.code).toBe(1);
      expect(thrown.err[0]).toMatch(/Worker failed: gateway down$/);
    },
  );
});
