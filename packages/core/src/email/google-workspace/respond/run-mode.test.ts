import { describe, expect, it } from 'vitest';

import { resolveDryRun } from './run-mode.js';

describe('resolveDryRun', () => {
  it(
    'honours respond.dryRun and --dry-run',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'Replies are sent although the config asks for a dry run.',
      },
    },
    () => {
      expect(
        resolveDryRun({
          respondDryRun: true,
          reportOnly: false,
          dryRunFlag: false,
        }),
      ).toBe(true);
      expect(
        resolveDryRun({
          respondDryRun: undefined,
          reportOnly: false,
          dryRunFlag: true,
        }),
      ).toBe(true);
    },
  );
});
