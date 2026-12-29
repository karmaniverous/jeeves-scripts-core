import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { accountTeamsFile } from './lib/account-teams.js';
import { loadChannelCache, saveChannelCache } from './lib/slack-cache.js';
import { pollSlack } from './poll.js';
import { usePollFixture } from './poll.test-helper.js';

vi.mock('@karmaniverous/jeeves', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sleepAsync: () => Promise.resolve(),
}));

// Workspace T2's silo, to show where a re-tagged channel's messages land.
const SILO2 = fs.mkdtempSync(path.join(os.tmpdir(), 'slack-silo2-'));
afterAll(() => {
  fs.rmSync(SILO2, { recursive: true, force: true });
});

const { api, deps, fake, histories } = usePollFixture({
  siloRouting: { silos: { two: { basePath: SILO2, slackWorkspaces: ['T2'] } } },
});

// The suite shares one state folder: start each test with no cached
// channels or account workspaces.
beforeEach(() => {
  saveChannelCache({});
  fs.rmSync(accountTeamsFile(), { force: true });
});

const DAY = 86_400_000;
const NOW = 400 * DAY;

/** Channels whose history was read since the last reset, in order. */
const read = () => histories().map((u) => u.searchParams.get('channel'));
const reset = () => {
  fake().calls.length = 0;
  vi.mocked(console.log).mockClear();
  vi.mocked(console.warn).mockClear();
};
const emptyHistory = () => ({ ok: true, messages: [] });
const at = (ms: number) => deps({ now: () => ms });

describe('pollSlack channel lifecycle', () => {
  it(
    'marks nothing inactive when an account’s listing fails',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'Slack does not answer once, and channels are no longer read.',
      },
    },
    async () => {
      fs.mkdirSync(deps().slackDir, { recursive: true });
      api['conversations.history'] = emptyHistory;
      await pollSlack(at(NOW));
      reset();
      api['conversations.list'] = () => ({ ok: false, error: 'ratelimited' });
      await pollSlack(at(NOW));
      expect(console.warn).toHaveBeenCalledWith(
        'Channel listing incomplete: no channel marked inactive this run',
      );
      expect(read().sort()).toEqual(['C1', 'C2']);
      expect(loadChannelCache().C2?.status).toBeUndefined();
    },
  );
});

describe('pollSlack run budget and quiet channels', () => {
  it(
    'loads a cache written before the lifecycle fields as all active',
    {
      meta: {
        harm: 'broken-upgrade',
        catches: 'After an update the stored channel list cannot be read.',
      },
    },
    async () => {
      fs.mkdirSync(deps().slackDir, { recursive: true });
      saveChannelCache({
        C1: { name: 'general', type: 'channel', _account: 'default' },
      });
      api['conversations.history'] = emptyHistory;
      await pollSlack(at(NOW));
      expect(read()).toContain('C1');
      expect(loadChannelCache().C1?.lastPolledAt).toBe(
        new Date(NOW).toISOString(),
      );
    },
  );
});
