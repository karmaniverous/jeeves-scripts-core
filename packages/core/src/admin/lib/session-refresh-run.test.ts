import { describe, expect, it } from 'vitest';

import { minutesAgo, turn } from './session-refresh.fixtures.js';
import { sessionRefresh } from './session-refresh-run.js';
import {
  BIG,
  depsFor,
  dueA,
  dueB,
  useConsoleCapture,
} from './session-refresh-run.test-helper.js';

const out = useConsoleCapture();

describe('sessionRefresh (dry run)', () => {
  it(
    'logs every would-reset and calls nothing that writes',
    { meta: { harm: 'unwanted-run', catches: 'A dry run resets chats.' } },
    async () => {
      const { deps, gateway } = depsFor([dueA, dueB], {
        a: BIG,
        b: turn({ input: 150_000 }, minutesAgo(300)),
      });
      const s = await sessionRefresh(deps);
      expect(gateway.describe).not.toHaveBeenCalled();
      expect(gateway.active).not.toHaveBeenCalled();
      expect(gateway.reset).not.toHaveBeenCalled();
      expect(deps.notify).not.toHaveBeenCalled();
      expect(out.logs).toContain(
        '[session-refresh] dry run: threshold 150000, idle 60 min, 1 excluded key(s)',
      );
      expect(out.logs).toContain(
        '[session-refresh] would reset agent:main:slack:channel:ca (context 200000, idle 90 min, session a)',
      );
      expect(out.logs).toContain(
        '[session-refresh] would reset agent:ops:slack:channel:cb (context 150000, idle 300 min, session b)',
      );
      expect(s).toMatchObject({
        listed: 2,
        inScope: 2,
        due: 2,
        reset: 0,
        failed: 0,
      });
      expect(deps.usage).toHaveBeenCalledWith('ops', 'b');
    },
  );
});

describe('sessionRefresh failures that fail the run', () => {
  it(
    'throws on a failed list and never says nothing to do',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'The gateway is down, and the job reports that there is nothing to do.',
      },
    },
    async () => {
      const { deps } = depsFor([]);
      deps.gateway.list = () => Promise.reject(new Error('gateway down'));
      await expect(sessionRefresh(deps)).rejects.toThrow('gateway down');
      expect([...out.logs, ...out.errors].join('\n')).not.toMatch(
        /nothing to do/i,
      );
    },
  );
});
