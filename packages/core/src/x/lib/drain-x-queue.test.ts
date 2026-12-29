import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { drainXQueue } from './drain-x-queue.js';

const labels = { actionLabel: 'like', successLabel: 'liked' };

function fakeClient(payloads: unknown[]) {
  return {
    dequeue: vi.fn(() =>
      payloads.map((payload, i) => ({ id: i + 1, payload })),
    ),
    done: vi.fn(),
    fail: vi.fn(),
  };
}

let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('drainXQueue', () => {
  it(
    'fails, not acks, an item whose action returns false',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A like or repost that failed counts as done.',
      },
    },
    async () => {
      const client = fakeClient([{ tweetId: 't1' }, { tweetId: 't2' }]);
      const act = vi.fn((id: string) => Promise.resolve(id === 't2'));

      const result = await drainXQueue(client, 'q', 5, act, labels, 'ghost');

      expect(client.fail).toHaveBeenCalledWith(
        1,
        '@ghost did not resolve to an X user',
      );
      expect(client.done.mock.calls).toEqual([[2]]);
      expect(result).toEqual({ succeeded: 1, failed: 1 });
      expect(log).toHaveBeenLastCalledWith('like: @ghost liked=1, failed=1');
    },
  );

  it(
    'fails an item whose action throws, with the error message',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A like or repost that failed counts as done.',
      },
    },
    async () => {
      const client = fakeClient([{ tweetId: 't1' }]);
      const act = vi.fn(() => Promise.reject(new Error('429 Too Many')));

      const result = await drainXQueue(client, 'q', 5, act, labels, 'k');

      expect(client.fail).toHaveBeenCalledWith(1, '429 Too Many');
      expect(client.done).not.toHaveBeenCalled();
      expect(result).toEqual({ succeeded: 0, failed: 1 });
    },
  );
});
