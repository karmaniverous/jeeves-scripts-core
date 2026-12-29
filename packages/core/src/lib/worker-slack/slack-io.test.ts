import { describe, expect, it } from 'vitest';

import { assertOk, parseMessages } from './slack-io.js';

/** Result shaped like the 2026.9 gateway message tool (/tools/invoke). */
const toolResult = (payload: unknown) => ({
  content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  details: { status: 'ok' },
});

describe('parseMessages', () => {
  it.each([
    ['null', null],
    ['non-JSON text', { content: [{ type: 'text', text: 'not json' }] }],
    ['ok without messages', toolResult({ ok: true, channelId: 'C1' })],
    ['renamed field', toolResult({ ok: true, items: [] })],
  ])(
    'throws when the messages field is missing (%s)',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          "Slack's messages could not be read, and the worker is told that the channel is empty.",
      },
    },
    (_name, result) => {
      expect(() => parseMessages(result)).toThrow(/no `messages` field/);
    },
  );
});

describe('sentMessageId / assertOk', () => {
  it(
    'throws on ok:false',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'Slack refuses a message, and it counts as posted.',
      },
    },
    () => {
      expect(() =>
        assertOk('send', toolResult({ ok: false, error: 'not_in_channel' })),
      ).toThrow('Slack send failed: not_in_channel');
    },
  );
});
