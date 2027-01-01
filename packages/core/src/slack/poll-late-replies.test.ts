import fs from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SlackMessage } from './lib/slack-api.js';
import { saveChannelCache } from './lib/slack-cache.js';
import { pollSlack } from './poll.js';
import { usePollFixture } from './poll.test-helper.js';

vi.mock('@karmaniverous/jeeves', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sleepAsync: () => Promise.resolve(),
}));

const { api, deps, files, runner } = usePollFixture();

const HOUR = 3_600_000;

/** C1's messages, replies included; a test adds to it between runs. */
let slack: SlackMessage[];
/** Threads Slack can't read. */
let broken: string[];

const repliesTo = (ts: string) =>
  slack.filter((m) => m.thread_ts === ts && m.ts !== ts);
const ts = (n: number) => `${String(n)}.000001`;
const say = (n: number, over: Partial<SlackMessage> = {}) =>
  slack.push({ ts: ts(n), user: 'U1', text: `m${String(n)}`, ...over });
const reply = (n: number, parent: number, over: Partial<SlackMessage> = {}) =>
  say(n, { thread_ts: ts(parent), ...over });

beforeEach(() => {
  slack = [];
  broken = [];
  fs.rmSync(deps().slackDir, { recursive: true, force: true });
  fs.mkdirSync(deps().slackDir, { recursive: true });
  saveChannelCache({});
  api['conversations.list'] = () => ({
    ok: true,
    channels: [{ id: 'C1', name: 'general', is_member: true }],
  });
  // As Slack does: top-level messages and replies also sent to the channel.
  // A page holds the one just after `oldest`.
  api['conversations.history'] = (q) => {
    const after = slack
      .filter((m) => !m.thread_ts || m.subtype === 'thread_broadcast')
      .filter((m) => Number(m.ts) > Number(q.get('oldest')));
    const messages = after.slice(0, 1).map((m) => {
      const replies = repliesTo(m.ts);
      return replies.length > 0
        ? {
            ...m,
            thread_ts: m.ts,
            reply_count: replies.length,
            latest_reply: replies.at(-1)?.ts,
          }
        : m;
    });
    return { ok: true, messages, has_more: after.length > 1 };
  };
  api['conversations.replies'] = (q) => {
    const parent = q.get('ts') ?? '';
    return broken.includes(parent)
      ? { ok: false, error: 'internal_error' }
      : { ok: true, messages: [{ ts: parent }, ...repliesTo(parent)] };
  };
});

const archived = () =>
  files(deps().slackDir)
    .map((f) => Number(f.replace('.000001.json', '')))
    .sort((a, b) => a - b);
const pollAt = (ms: number) => pollSlack(deps({ now: () => ms }));

describe('pollSlack late replies', () => {
  it(
    'archives a reply written after its thread was read, without moving the read position',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A reply to a message that was already read never reaches the archive.',
      },
    },
    async () => {
      say(100);
      reply(105, 100);
      await pollAt(HOUR);
      reply(200, 100);
      await pollAt(2 * HOUR);
      expect(archived()).toEqual([100, 105, 200]);
      // And again, once the channel has been looked at.
      reply(300, 100);
      await pollAt(3 * HOUR);
      expect(archived()).toEqual([100, 105, 200, 300]);
      expect(runner().state.get('slack|lastTs-C1')).toBe(ts(100));
    },
  );

  it(
    'archives the replies before one that was also sent to the channel',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The newest reply is archived from the channel itself, so the thread counts as read and its earlier replies are lost.',
      },
    },
    async () => {
      say(100);
      await pollAt(HOUR);
      await pollAt(2 * HOUR);
      reply(200, 100);
      reply(201, 100, { subtype: 'thread_broadcast' });
      await pollAt(3 * HOUR);
      expect(archived()).toEqual([100, 200, 201]);
    },
  );

  it(
    'completes, on its first look, a thread an older version archived only in part',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Up to 0.9.2 a reply also sent to the channel was archived without the ones before it, and after the update its thread counts as complete.',
      },
    },
    async () => {
      say(100);
      reply(200, 100);
      reply(201, 100, { subtype: 'thread_broadcast' });
      await pollAt(HOUR);
      const dir = deps().slackDir;
      const lost = fs
        .readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .find((f) => f.endsWith(`${ts(200)}.json`));
      fs.rmSync(path.join(dir, lost ?? 'not archived'));
      await pollAt(2 * HOUR);
      expect(archived()).toEqual([100, 200, 201]);
    },
  );

  it(
    'goes on where the time budget stopped it, and past a thread that fails',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A channel with more threads than fit in one run or one page, or with one thread that fails, never gets the late replies to its newer threads.',
      },
    },
    async () => {
      const parents = [100, 101, 102, 103, 104, 105];
      for (const n of parents) say(n);
      await pollAt(HOUR);
      for (const n of parents) reply(n + 100, n);
      broken = [ts(100)];
      // Each look at the clock takes 25 s, so a channel's 60 s are soon spent.
      let clock = 2 * HOUR;
      const slowly = deps({ now: () => (clock += 25_000) });
      await pollSlack(slowly);
      expect(archived()).not.toContain(205);
      for (let run = 0; run < 5; run++) await pollSlack(slowly);
      expect(archived()).toEqual([...parents, 201, 202, 203, 204, 205]);
    },
  );
});
