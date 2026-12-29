import { type ArgSpec, parseRunnableArgs } from '@karmaniverous/jeeves';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  runXQueueAction,
  xQueueActionFlags,
  type XQueueActionOptions,
} from './lib/run-x-queue-action.js';
import {
  captureConsole,
  type XWorld,
  xWorld,
} from './lib/x-deps.test-helper.js';
import { pollFeeds } from './poll-feed.js';

const flagsOf = <S extends ArgSpec>(args: string[], spec: S) =>
  parseRunnableArgs(args, spec);

let w: XWorld;
let logs: string[];
let errors: string[];

beforeEach(() => {
  w = xWorld();
  ({ logs, errors } = captureConsole());
});
afterEach(() => {
  vi.restoreAllMocks();
  w.cleanup();
});

describe('pollFeeds', () => {
  it(
    'fails after trying every handle when one fails',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'One X account can no longer sign in, and the job is recorded as ok or skips the others.',
      },
    },
    async () => {
      const deps = {
        ...w.deps,
        withClient: () => Promise.reject(new Error('down')),
      };
      await expect(pollFeeds([], deps)).rejects.toThrow(
        'poll-feed failed for @example',
      );
      expect(errors).toContain('poll-feed: @example failed: down');
    },
  );
});

describe('runXQueueAction', () => {
  const options = (
    actionFn: XQueueActionOptions['actionFn'] = vi.fn(() =>
      Promise.resolve(true),
    ),
  ) => ({
    scriptName: 'x/like',
    queuePrefix: 'x-like',
    actionLabel: 'like',
    successLabel: 'liked',
    actionFn,
  });

  it(
    'acts on each queued tweet and settles the items',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'The same like or repost is made again at every run.',
      },
    },
    async () => {
      const r = w.runner.client;
      r.enqueue('x-like-example', { tweetId: 't1' });
      r.enqueue('x-like-example', { tweetId: 't2' });
      r.enqueue('x-like-example', { tweetId: 't3' });
      const opts = options((_c, _h, id) => Promise.resolve(id !== 't2'));
      await runXQueueAction(
        ['example', '--maxItems', '2'],
        flagsOf(['example', '--maxItems', '2'], xQueueActionFlags),
        opts,
        w.deps,
      );
      const q = w.runner.queues.get('x-like-example') ?? [];
      expect(q.map((i) => i.status)).toEqual(['done', 'failed', 'pending']);
      expect(logs).toContain('like: @example liked=1, failed=1');
      expect(w.runner.closed()).toBe(true);
    },
  );
});
