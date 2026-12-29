import { describe, expect, it } from 'vitest';

import { sessionRefresh } from './session-refresh-run.js';
import {
  depsFor,
  useConsoleCapture,
} from './session-refresh-run.test-helper.js';

const out = useConsoleCapture();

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
