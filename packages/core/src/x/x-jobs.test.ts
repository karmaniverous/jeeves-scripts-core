import fs from 'node:fs';
import path from 'node:path';

import { type ArgSpec, parseRunnableArgs } from '@karmaniverous/jeeves';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { drainXQueues, drainXQueuesFlags } from './drain-queues.js';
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
        catches:
          'A like or repost is made again at every run, or one that X refused counts as made.',
      },
    },
    async () => {
      const r = w.runner.client;
      r.enqueue('x-like-example', { tweetId: 't1' });
      r.enqueue('x-like-example', { tweetId: 't2' });
      r.enqueue('x-like-example', { tweetId: 't3' });
      r.enqueue('x-like-example', { tweetId: 't4' });
      const opts = options((_c, _h, id) =>
        id === 't3'
          ? Promise.reject(new Error('HTTP 403'))
          : Promise.resolve(id !== 't2'),
      );
      await runXQueueAction(
        ['example', '--maxItems', '3'],
        flagsOf(['example', '--maxItems', '3'], xQueueActionFlags),
        opts,
        w.deps,
      );
      const q = w.runner.queues.get('x-like-example') ?? [];
      expect(q.map((i) => i.status)).toEqual([
        'done',
        'failed',
        'failed',
        'pending',
      ]);
      expect(logs).toContain('like: @example liked=1, failed=2');
      expect(w.runner.closed()).toBe(true);
    },
  );
});

describe('drainXQueues', () => {
  it(
    'settles an item only once its file is written',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A post counts as saved although its file was not written, or is written again at every run.',
      },
    },
    () => {
      const r = w.runner.client;
      r.enqueue('x-posts-example', { id: '1', raw: { id: '1', text: 'raw' } });
      const file = path.join(w.accountDir, 'posts', '1.json');
      fs.mkdirSync(file, { recursive: true });
      const flags = flagsOf([], drainXQueuesFlags);
      expect(() => {
        drainXQueues(flags, w.deps);
      }).toThrow();
      const items = w.runner.queues.get('x-posts-example') ?? [];
      expect(items.map((i) => i.status)).toEqual(['claimed']);
      fs.rmdirSync(file);
      r.enqueue('x-posts-example', { id: '1', raw: { id: '1', text: 'raw' } });
      drainXQueues(flags, w.deps);
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({
        id: '1',
      });
      expect(items.map((i) => i.status)).toEqual(['claimed', 'done']);
    },
  );
});
