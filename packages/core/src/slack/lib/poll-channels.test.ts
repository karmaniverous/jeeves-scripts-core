import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  slackApi: vi.fn(),
  basePath: '',
}));

vi.mock('./slack-api.js', () => ({
  RATE_LIMIT_MS: 0,
  sleep: () => Promise.resolve(),
  slackApi: mocks.slackApi,
}));
vi.mock('../../config/index.js', () => ({
  getBasePathForSlackWorkspace: () => mocks.basePath,
}));

const { channelTeamId } = await import('./channel-workspace.js');
import type { ChannelInfo } from './channel-info.js';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slack-poll-'));
  mocks.basePath = dir;
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
});

const channel = (over: Partial<ChannelInfo> = {}): ChannelInfo => ({
  name: 'general',
  type: 'channel',
  ...over,
});

describe('channel-workspace', () => {
  it(
    "puts a DM in its reading account's workspace, without Slack and over a cached value",
    {
      meta: {
        harm: 'access',
        catches: "A private conversation is filed in another client's folder.",
      },
    },
    async () => {
      const teams = { default: 'Tp', work: 'Twork' };
      const dm = channel({ type: 'dm', _account: 'work', teamId: 'Tp' });
      await expect(channelTeamId('D1', dm, 't', teams)).resolves.toBe('Twork');
      expect(dm.teamId).toBe('Twork');
      const mpim = channel({ type: 'mpim' });
      await expect(channelTeamId('G1', mpim, 't', teams)).resolves.toBe('Tp');
      expect(mocks.slackApi).not.toHaveBeenCalled();
    },
  );
});
