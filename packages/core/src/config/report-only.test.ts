import { describe, expect, it } from 'vitest';

import { reportOnlyFor } from './report-only.js';

const config = (
  global: boolean,
  accounts: Record<string, boolean | undefined>,
) => ({
  emailConfig: { reportOnly: global },
  accounts: Object.entries(accounts).map(([email, reportOnly]) => ({
    email,
    ...(reportOnly === undefined ? {} : { reportOnly }),
  })),
});

describe('reportOnlyFor', () => {
  it.each([
    // global, account flag, effective
    [false, undefined, false],
    [false, false, false],
    [false, true, true],
    [true, undefined, true],
    [true, false, true],
    [true, true, true],
  ])(
    'global %s and account %s resolve to %s',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'Mail is labelled and archived in an account that is set to be left alone.',
      },
    },
    (global, flag, expected) => {
      const policy = reportOnlyFor(
        config(global, { 'a@example.com': flag, 'b@example.com': undefined }),
      );
      expect(policy('a@example.com')).toBe(expected);
      // The other account follows the global flag only.
      expect(policy('b@example.com')).toBe(global);
    },
  );
});
