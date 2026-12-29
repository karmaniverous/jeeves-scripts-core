import fs from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { pollSlack } from './poll.js';
import { usePollFixture } from './poll.test-helper.js';

vi.mock('@karmaniverous/jeeves', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sleepAsync: () => Promise.resolve(),
}));

const { deps, files, runner } = usePollFixture();

describe('pollSlack', () => {
  it(
    'writes new messages and replies, saves read positions and carries on past a failing channel',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'One channel that fails keeps the others from being read, or its messages are skipped for good.',
      },
    },
    async () => {
      fs.mkdirSync(deps().slackDir, { recursive: true });
      await pollSlack(deps());
      const written = files(deps().slackDir);
      expect(
        written.filter((f) => f.endsWith('.json')).length,
      ).toBeGreaterThanOrEqual(3);
      expect(console.warn).toHaveBeenCalledWith(
        'SKIP C2: Slack conversations.history failed: not_in_channel',
      );
      expect(console.log).toHaveBeenCalledWith('Total: 3 new messages');
      expect(runner().state.get('slack|lastTs-C1')).toBe('100.2');
      expect(runner().closed()).toBe(true);

      vi.mocked(console.log).mockClear();
      await pollSlack(deps());
      expect(console.log).not.toHaveBeenCalledWith(
        expect.stringMatching(/^Total:/),
      );
    },
  );
});
