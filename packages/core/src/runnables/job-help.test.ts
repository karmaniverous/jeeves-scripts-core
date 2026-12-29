import { argFlag, argOptional, argValue } from '@karmaniverous/jeeves';
import { describe, expect, it } from 'vitest';

import { defineRunnable } from './define-runnable.js';
import { argsError } from './job-help.js';

const job = defineRunnable({
  id: 'acme-report',
  domain: 'acme',
  description: 'Report on acme.',
  flags: {
    live: argFlag('--live', 'Write changes'),
    max: argValue('--max', '5', { alias: '-m', description: 'Items' }),
    since: argOptional('--since'),
  },
  positionals: '<handle>',
  run: () => undefined,
});

describe('argsError', () => {
  it(
    'never lets a repeated valued option hide an undeclared safety flag',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'A mistyped --dry-run is ignored, and the job runs for real.',
      },
    },
    () => {
      expect(
        argsError(job, ['--max', '3', '--max', '--dryrun', '--live']),
      ).toBe(
        'Unknown option --dryrun for acme-report (see run acme-report --help)',
      );
      expect(argsError(job, ['--max', '3', '--max', '--live'])).toBe(
        '--max requires a value for acme-report (see run acme-report --help)',
      );
    },
  );
});
