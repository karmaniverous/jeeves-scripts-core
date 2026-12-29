import { describe, expect, it } from 'vitest';

import { minutesAgo, row } from './session-refresh.fixtures.js';
import { sessionRefresh } from './session-refresh-run.js';
import {
  BIG,
  depsFor,
  dueA,
  dueB,
  useConsoleCapture,
} from './session-refresh-run.test-helper.js';

const out = useConsoleCapture();

describe('sessionRefresh (live)', () => {
  it(
    'skips a session that became busy or changed at the re-check',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A chat that started working after the selection is reset, and its work is lost.',
      },
    },
    async () => {
      const { deps, gateway } = depsFor(
        [dueA, dueB],
        { a: BIG, b: BIG },
        { live: true },
      );
      gateway.describe
        .mockResolvedValueOnce({ ...dueB, hasActiveRun: true })
        .mockResolvedValueOnce({ ...dueA, sessionId: 'new' });
      const s = await sessionRefresh(deps);
      expect(gateway.reset).not.toHaveBeenCalled();
      expect(out.logs).toContain(
        '[session-refresh] skip agent:ops:slack:channel:cb: busy (active run)',
      );
      expect(out.logs).toContain(
        '[session-refresh] skip agent:main:slack:channel:ca: changed',
      );
      expect(s.skipped.get('changed')).toBe(1);
    },
  );

  it(
    'skips a session in the active list when describe omits the busy fields, never resetting it',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A chat that is still working is reset because the gateway left out the busy fields.',
      },
    },
    async () => {
      const { deps, gateway } = depsFor([dueA], { a: BIG }, { live: true });
      gateway.describe.mockResolvedValueOnce({
        key: dueA.key,
        sessionId: 'a',
        lastInteractionAt: minutesAgo(90),
      });
      gateway.active.mockResolvedValueOnce([dueA]);
      const s = await sessionRefresh(deps);
      expect(gateway.reset).not.toHaveBeenCalled();
      expect(deps.notify).not.toHaveBeenCalled();
      expect(out.logs).toContain(
        '[session-refresh] skip agent:main:slack:channel:ca: busy (active run, list)',
      );
      expect(s).toMatchObject({ reset: 0, failed: 0 });
      expect(s.skipped.get('busy')).toBe(1);
    },
  );

  it.each([
    ['spawnedBy', { spawnedBy: dueA.key }],
    ['parentSessionKey', { parentSessionKey: dueA.key }],
  ])(
    'skips a session whose spawned child is in the active list (%s)',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A chat is reset while a worker it started is still running, so the result has nowhere to go.',
      },
    },
    async (_field, lineage) => {
      const { deps, gateway } = depsFor([dueA], { a: BIG }, { live: true });
      gateway.active.mockResolvedValueOnce([
        row({ key: 'agent:main:subagent:x', sessionId: 'x', ...lineage }),
      ]);
      const s = await sessionRefresh(deps);
      expect(gateway.reset).not.toHaveBeenCalled();
      expect(out.logs).toContain(
        '[session-refresh] skip agent:main:slack:channel:ca: busy (child run)',
      );
      expect(s.skipped.get('busy')).toBe(1);
    },
  );

  it(
    'counts a failed active list as a failure and does not reset',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Chats are reset although the gateway could not say which of them are working.',
      },
    },
    async () => {
      const { deps, gateway } = depsFor([dueA], { a: BIG }, { live: true });
      gateway.active.mockRejectedValueOnce(
        new Error('gateway sessions.list returned an unexpected shape'),
      );
      const s = await sessionRefresh(deps);
      expect(gateway.reset).not.toHaveBeenCalled();
      expect(out.errors).toContain(
        '[session-refresh] failed agent:main:slack:channel:ca: gateway sessions.list returned an unexpected shape',
      );
      expect(s).toMatchObject({ reset: 0, failed: 1 });
    },
  );

  it(
    'logs and counts another failure, and tries the next session',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'One chat that cannot be reset stops the run or is not reported.',
      },
    },
    async () => {
      const { deps, gateway } = depsFor(
        [dueA, dueB],
        { a: BIG, b: BIG },
        { live: true },
      );
      gateway.reset.mockRejectedValueOnce(
        new Error('missing scope: operator.admin'),
      );
      const s = await sessionRefresh(deps);
      expect(out.errors).toContain(
        '[session-refresh] failed agent:ops:slack:channel:cb: missing scope: operator.admin',
      );
      expect(s).toMatchObject({ reset: 1, failed: 1 });
      expect(deps.notify).toHaveBeenCalledTimes(1);
      expect(deps.notify).toHaveBeenCalledWith(dueA);
      expect(out.logs.at(-1)).toMatch(/; failed 1; notice failed 0$/);
    },
  );
});
