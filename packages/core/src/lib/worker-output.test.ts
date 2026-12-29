import { describe, expect, it, vi } from 'vitest';

import { readWorkerFinalText } from './worker-output.js';

const KEY = 'agent:main:subagent:3b1f0c2e-1111-4222-8333-944455556666';
const STDOUT = [
  '[2026-09-28T05:37:00.000Z] Spawning worker for job refresh-',
  '[2026-09-28T05:39:10.000Z] Worker completed successfully',
  `WORKER_RESULT:${JSON.stringify({ sessionKey: KEY, tokens: 1234, durationMs: 130000 })}`,
  '',
].join('\n');

/** Messages shaped like OpenClaw 2026.9 chat.history output. */
const MESSAGES = [
  { role: 'user', content: [{ type: 'text', text: 'task' }] },
  {
    role: 'assistant',
    stopReason: 'toolUse',
    content: [
      { type: 'text', text: 'Fetching pricing…' },
      { type: 'toolCall', id: 't1', name: 'web_fetch', arguments: {} },
    ],
  },
  {
    role: 'toolResult',
    toolCallId: 't1',
    content: [{ type: 'text', text: '…' }],
  },
  {
    role: 'assistant',
    stopReason: 'stop',
    content: [
      { type: 'thinking', thinking: 'drafting' },
      { type: 'text', text: 'All rates verified.' },
      { type: 'text', text: 'RESULT: unchanged' },
    ],
    __openclaw: { id: 'm4', seq: 4 },
  },
  { role: 'custom', customType: 'openclaw.nested-tool.v1', content: [] },
];

/** A worker-slack reply longer than the old 4000-char sessions_history cap. */
const LONG_REPLY = [
  `Summary: ${'agenda line. '.repeat(400)}`,
  '```slack-posts',
  JSON.stringify([{ channel: 'channel:C000EXAMPLE1', text: 'x'.repeat(3000) }]),
  '```',
].join('\n');

function historyWith(message: Record<string, unknown>) {
  return { messages: [MESSAGES[0], message] };
}

describe('readWorkerFinalText', () => {
  it(
    'fails loudly when the gateway still truncated the reply',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          "A worker's answer is cut off and used as if it were complete.",
      },
    },
    async () => {
      const rpc = vi.fn().mockResolvedValue(
        historyWith({
          role: 'assistant',
          content: [
            {
              type: 'text',
              text: `${LONG_REPLY.slice(0, 4000)}\n...(truncated)...`,
            },
          ],
          __openclaw: { id: 'm2', truncated: true, reason: 'display-cap' },
        }),
      );
      await expect(readWorkerFinalText(STDOUT, rpc)).rejects.toThrow(
        `worker reply truncated by gateway (session ${KEY}: display-cap)`,
      );
      rpc.mockResolvedValue(
        historyWith({
          role: 'assistant',
          content: '[chat.history omitted: message too large]',
        }),
      );
      await expect(readWorkerFinalText(STDOUT, rpc)).rejects.toThrow(
        /message too large/,
      );
    },
  );
});
