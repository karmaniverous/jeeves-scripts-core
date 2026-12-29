import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { postQueued, readPending } from './pending.js';

const file = (): string =>
  join(mkdtempSync(join(tmpdir(), 'pl-pending-')), 'state', 'pending.json');

describe('pending notifications', () => {
  it(
    'keeps the failed message and everything after it for the next run',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'Slack does not answer, and the message about a finished item is never sent.',
      },
    },
    async () => {
      const f = file();
      const postUntil =
        (down: string) =>
        (m: string): Promise<void> =>
          m === down
            ? Promise.reject(new Error('slack down'))
            : Promise.resolve();
      await expect(
        postQueued(f, ['a', 'b', 'c'], postUntil('a')),
      ).rejects.toThrow('slack down');
      expect(readPending(f)).toEqual(['a', 'b', 'c']);
      await expect(postQueued(f, [], postUntil('b'))).rejects.toThrow(
        'slack down',
      );
      expect(readPending(f)).toEqual(['b', 'c']);
    },
  );
});
