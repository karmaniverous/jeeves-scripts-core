import { describe, expect, it } from 'vitest';

import { parseUsageLine } from './usage-parser.js';

describe('parseUsageLine', () => {
  it(
    'counts a call that summarized the chat once, also after a rewrite',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'The tokens OpenClaw used to summarize a long chat are missing from the metrics, or counted again for each copy of their record.',
      },
    },
    () => {
      const summary = {
        type: 'custom',
        customType: 'openclaw.compaction-attempt',
        timestamp: '2026-06-15T10:30:00Z',
        data: {
          usage: { input: 1011, output: 111, totalTokens: 1122 },
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
        },
      };

      expect(parseUsageLine(JSON.stringify(summary))).toMatchObject({
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        rawUsage: { input: 1011, output: 111 },
      });
      expect(
        parseUsageLine(JSON.stringify({ ...summary, supersedesEntryId: 'e1' })),
      ).toBeNull();
    },
  );
});
