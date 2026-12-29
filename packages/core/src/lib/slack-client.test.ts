import { describe, expect, it, vi } from 'vitest';

import { createSlackClient, SlackApiError } from './slack-client.js';

/** A fetch answering each request with the next scripted response. */
const scripted = (...responses: unknown[]) => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const r of responses)
    fetch.mockResolvedValueOnce(
      r instanceof Response ? r : new Response(JSON.stringify(r)),
    );
  return fetch;
};

const client = (
  fetch: typeof globalThis.fetch,
  sleep = vi.fn((ms: number) => Promise.resolve(ms).then(() => undefined)),
  rateLimitAttempts?: number,
) => ({
  sleep,
  slack: createSlackClient({
    token: 'xoxb-test',
    fetch,
    sleep,
    ...(rateLimitAttempts ? { rateLimitAttempts } : {}),
  }),
});

describe('call', () => {
  it(
    'throws a SlackApiError with the Slack error code',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'Slack refuses a message, and it counts as posted.',
      },
    },
    async () => {
      const fetch = scripted({ ok: false, error: 'channel_not_found' });
      const err = await client(fetch)
        .slack.call('conversations.info', { channel: 'C000EXAMPLE1' })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(SlackApiError);
      expect(err).toMatchObject({
        method: 'conversations.info',
        code: 'channel_not_found',
        message: 'Slack conversations.info failed: channel_not_found',
      });
    },
  );
});
