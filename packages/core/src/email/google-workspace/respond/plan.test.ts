import { describe, expect, it } from 'vitest';

import { candidate, CONFIG, SENDER } from './orchestrate.fixtures.js';
import { selectForRun } from './plan.js';

describe('selectForRun', () => {
  it(
    'selects at most one message per thread per run, the oldest',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'Two mails in one conversation get two replies in the same run.',
      },
    },
    () => {
      const planned = (messageId: string, threadId: string, ms: number) => ({
        kind: 'candidate' as const,
        candidate: candidate({ messageId, threadId, internalDateMs: ms }),
        sender: { name: 'Jane', email: SENDER },
      });
      const { selected } = selectForRun(
        [
          planned('m2', 't1', 2000),
          planned('m1', 't1', 1000),
          planned('m3', 't2', 3000),
        ],
        CONFIG,
        () => 0,
        10_000,
      );
      expect(selected.map((i) => i.candidate.messageId)).toEqual(['m1', 'm3']);
    },
  );
});
