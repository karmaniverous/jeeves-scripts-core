import fs from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { pollSlack } from './poll.js';
import { c1History, pollConfig, usePollFixture } from './poll.test-helper.js';

vi.mock('@karmaniverous/jeeves', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sleepAsync: () => Promise.resolve(),
}));

const { api, deps, fake, histories, runner } = usePollFixture();

/** Serve C1 `n` messages, Slack-ordered (see `c1History`). */
const backlog = (
  n: number,
  extra: Record<string, unknown> = {},
  onFetch?: () => void,
) => {
  api['conversations.history'] = c1History(n, extra, onFetch);
};

/** Record every C1 read position written to runner state. */
const recordSaves = (failOn?: number) => {
  const saves: string[] = [];
  const client = runner().client;
  const setState = client.setState.bind(client);
  client.setState = (ns, key, value) => {
    if (key === 'lastTs-C1') {
      saves.push(value);
      if (saves.length === failOn) throw new Error('killed');
    }
    setState(ns, key, value);
  };
  return { saves, restore: () => (client.setState = setState) };
};

const oldestFor = (channel: string) =>
  histories()
    .filter((u) => u.searchParams.get('channel') === channel)
    .map((u) => u.searchParams.get('oldest'));

describe('pollSlack backlogs', () => {
  it(
    'saves the read position after each message, oldest first, so a killed run resumes there',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A run is stopped halfway, and the messages it had not yet saved are never fetched.',
      },
    },
    async () => {
      fs.mkdirSync(deps().slackDir, { recursive: true });
      backlog(5);
      const { saves, restore } = recordSaves(3);
      await expect(pollSlack(deps())).rejects.toThrow(
        'Slack read positions unavailable',
      );
      expect(saves).toEqual(['200.000001', '201.000001', '202.000001']);
      expect(runner().state.get('slack|lastTs-C1')).toBe('201.000001');

      restore();
      fake().calls.length = 0;
      await pollSlack(deps({ config: () => pollConfig({ lateReplyDays: 0 }) }));
      expect(oldestFor('C1')).toEqual(['201.000001']);
      expect(runner().state.get('slack|lastTs-C1')).toBe('204.000001');
    },
  );

  it(
    'never saves a reply ts, even when it is newer than unread messages',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A reply moves the read position past messages that were not read yet.',
      },
    },
    async () => {
      fs.mkdirSync(deps().slackDir, { recursive: true });
      backlog(3, { reply_count: 1 });
      api['conversations.replies'] = (q) => ({
        ok: true,
        messages: [
          { ts: q.get('ts') },
          { ts: '999.000001', user: 'U1', text: 'late reply' },
        ],
      });
      const { saves } = recordSaves();
      await pollSlack(deps());
      expect(saves).toEqual(['200.000001', '201.000001', '202.000001']);
    },
  );

  it(
    'stops a channel at its budget, logs the backfill and still polls the channels after it',
    {
      meta: {
        harm: 'outage',
        catches:
          'One channel with a long history keeps all others from being read.',
      },
    },
    async () => {
      fs.mkdirSync(deps().slackDir, { recursive: true });
      backlog(10);
      api['conversations.list'] = () => ({
        ok: true,
        channels: [
          { id: 'C1', name: 'general', is_member: true },
          { id: 'C3', name: 'after', is_member: true },
        ],
      });
      let clock = 0;
      await pollSlack(deps({ now: () => (clock += 20_000) }));
      expect(console.log).toHaveBeenCalledWith(
        expect.stringMatching(
          /^backfilling C1 \(general\): \d+ written, resuming next run$/,
        ),
      );
      expect(runner().state.get('slack|lastTs-C1')).toBe('202.000001');
      expect(oldestFor('C3')).toHaveLength(1);
    },
  );
});
