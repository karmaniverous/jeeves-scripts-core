/**
 * Tests for the modules split out of slack/poll: token resolution
 * (channel-token), file text inlining (file-content) and message files
 * (message-writer). Channel workspaces and directories are in
 * poll-channels.test.ts. Slack and silo routing are mocked.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  slackApi: vi.fn(),
  slackBotTokens: vi.fn(() => ({ default: 'xoxb-d', work: 'xoxb-work' })),
  basePath: '',
}));

vi.mock('./slack-api.js', () => ({
  RATE_LIMIT_MS: 0,
  sleep: () => Promise.resolve(),
  slackApi: mocks.slackApi,
}));
vi.mock('../../lib/openclaw-config.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  slackBotTokens: mocks.slackBotTokens,
}));
vi.mock('../../config/index.js', () => ({
  getBasePathForSlackWorkspace: () => mocks.basePath,
}));

const { getTokens, readWithTokenFallback, resolveChannelToken } =
  await import('./channel-token.js');
const { SlackApiError } = await import('../../lib/slack-client.js');
const { CursorStoreError } = await import('./cursors.js');
const { getTeamId } = await import('./account-teams.js');
const { enrichFileContent } = await import('./file-content.js');
const { writeMessage } = await import('./message-writer.js');
import type { ChannelInfo } from './channel-info.js';
import type { SlackMessage } from './slack-api.js';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slack-poll-'));
  mocks.basePath = dir;
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const channel = (over: Partial<ChannelInfo> = {}): ChannelInfo => ({
  name: 'general',
  type: 'channel',
  ...over,
});

describe('channel-token', () => {
  it('getTokens prefers SLACK_BOT_TOKEN, else the OpenClaw config', () => {
    vi.stubEnv('SLACK_BOT_TOKEN', 'env-token');
    expect(getTokens()).toEqual({ default: 'env-token' });
    vi.stubEnv('SLACK_BOT_TOKEN', '');
    expect(getTokens()).toEqual({ default: 'xoxb-d', work: 'xoxb-work' });
  });

  it('getTeamId returns auth.test team_id and rejects a missing one', async () => {
    mocks.slackApi.mockResolvedValueOnce({ team_id: 'T1' });
    await expect(getTeamId('t')).resolves.toBe('T1');
    expect(mocks.slackApi).toHaveBeenCalledWith('auth.test', {}, 't');
    mocks.slackApi.mockResolvedValueOnce({});
    await expect(getTeamId('t')).rejects.toThrow(
      'auth.test did not return a valid team_id',
    );
  });

  const tokens = { default: 'xoxb-d', work: 'xoxb-work' };
  const teams = { default: 'Tmain', work: 'Twork' };

  it('uses the tagged account first', async () => {
    await expect(
      resolveChannelToken('C1', channel({ _account: 'work' }), tokens, {}),
    ).resolves.toBe('xoxb-work');
    expect(mocks.slackApi).not.toHaveBeenCalled();
  });

  it('then a known sharedTeams workspace, tagging the channel', async () => {
    const info = channel({ sharedTeams: ['Tx', 'Twork'] });
    await expect(resolveChannelToken('C1', info, tokens, teams)).resolves.toBe(
      'xoxb-work',
    );
    expect(info._account).toBe('work');
  });

  it("then the account of the channel's workspace, looked up with the first token", async () => {
    mocks.slackApi.mockResolvedValueOnce({
      channel: { shared_team_ids: ['Twork'] },
    });
    const info = channel();
    await expect(resolveChannelToken('C1', info, tokens, teams)).resolves.toBe(
      'xoxb-work',
    );
    expect(mocks.slackApi).toHaveBeenCalledWith(
      'conversations.info',
      { channel: 'C1' },
      'xoxb-d',
    );
    expect(info).toMatchObject({ _account: 'work', teamId: 'Twork' });
  });

  it('uses a cached workspace without asking Slack', async () => {
    const info = channel({ teamId: 'Twork' });
    await expect(resolveChannelToken('C1', info, tokens, teams)).resolves.toBe(
      'xoxb-work',
    );
    expect(mocks.slackApi).not.toHaveBeenCalled();
  });

  it("falls back to the reading account's workspace when the channel cannot be read", async () => {
    mocks.slackApi.mockRejectedValue(new Error('channel_not_found'));
    const info = channel();
    await expect(resolveChannelToken('C1', info, tokens, teams)).resolves.toBe(
      'xoxb-d',
    );
    expect(info).toMatchObject({ _account: 'default', teamId: 'Tmain' });
  });

  it('throws when there is no token at all', async () => {
    await expect(resolveChannelToken('C1', channel(), {}, {})).rejects.toThrow(
      'No Slack token available for channel C1.',
    );
  });
});

describe('readWithTokenFallback', () => {
  const tokens = { default: 'xoxb-d', work: 'xoxb-work', other: 'xoxb-o' };
  const gone = new SlackApiError('conversations.history', 'not_in_channel');

  it('returns the tagged token’s read without trying another', async () => {
    const read = vi.fn((t: string) => Promise.resolve(t));
    const info = channel({ _account: 'default', teamId: 'Tmain' });
    await expect(
      readWithTokenFallback('C1', info, tokens, {}, read),
    ).resolves.toBe('xoxb-d');
    expect(read).toHaveBeenCalledTimes(1);
    expect(info).toMatchObject({ _account: 'default', teamId: 'Tmain' });
  });

  it('after a permanent error, re-tags the channel to the first other token that reads it, clearing teamId', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const seen: { token: string; teamId: string | undefined }[] = [];
    const info = channel({ _account: 'default', teamId: 'Tmain' });
    const read = (t: string) => {
      seen.push({ token: t, teamId: info.teamId });
      return t === 'xoxb-o' ? Promise.resolve('ok') : Promise.reject(gone);
    };
    await expect(
      readWithTokenFallback('C1', info, tokens, {}, read),
    ).resolves.toBe('ok');
    expect(seen).toEqual([
      { token: 'xoxb-d', teamId: 'Tmain' },
      { token: 'xoxb-work', teamId: undefined },
      { token: 'xoxb-o', teamId: undefined },
    ]);
    expect(info._account).toBe('other');
    expect(info.teamId).toBeUndefined();
    expect(console.log).toHaveBeenCalledWith(
      'RETAG C1 (general): default -> other (fallback after not_in_channel)',
    );
  });

  it('re-throws the first error and restores the tag and teamId when every token fails permanently', async () => {
    const info = channel({ _account: 'work', teamId: 'Twork' });
    const read = vi.fn((t: string) =>
      Promise.reject(
        t === 'xoxb-work'
          ? gone
          : new SlackApiError('conversations.history', 'channel_not_found'),
      ),
    );
    await expect(
      readWithTokenFallback('C1', info, tokens, {}, read),
    ).rejects.toBe(gone);
    expect(read).toHaveBeenCalledTimes(3);
    expect(info).toMatchObject({ _account: 'work', teamId: 'Twork' });
  });

  it.each([
    ['a store failure', new CursorStoreError('store down')],
    [
      'a transient error',
      new SlackApiError('conversations.history', 'ratelimited'),
    ],
    ['a non-Slack error', new Error('Nothing archived for C1')],
  ])(
    'stops at %s from a fallback token, re-throwing it with the tag restored',
    async (_name, err) => {
      const info = channel({ _account: 'work', teamId: 'Twork' });
      const read = vi.fn((t: string) =>
        Promise.reject(t === 'xoxb-work' ? gone : err),
      );
      await expect(
        readWithTokenFallback('C1', info, tokens, {}, read),
      ).rejects.toBe(err);
      expect(read).toHaveBeenCalledTimes(2);
      expect(info).toMatchObject({ _account: 'work', teamId: 'Twork' });
    },
  );

  it('restores a missing teamId as missing', async () => {
    const info = channel({ _account: 'work' });
    const read = () => Promise.reject(gone);
    await expect(
      readWithTokenFallback('C1', info, tokens, {}, read),
    ).rejects.toBe(gone);
    expect(info).not.toHaveProperty('teamId');
    expect(info._account).toBe('work');
  });

  it('does not retry a transient error', async () => {
    const info = channel({ _account: 'default' });
    const transient = new SlackApiError('conversations.history', 'ratelimited');
    const read = vi.fn(() => Promise.reject(transient));
    await expect(
      readWithTokenFallback('C1', info, tokens, {}, read),
    ).rejects.toBe(transient);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('file-content', () => {
  it('inlines text files and fences snippets; skips other types', async () => {
    mocks.slackApi.mockImplementation((_m: string, p: { file: string }) =>
      Promise.resolve({
        file: {
          url_private_download: `https://files/${p.file}`,
          pretty_type: 'Type Script',
        },
      }),
    );
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(new Response('body')));
    vi.stubGlobal('fetch', fetchMock);
    const msg = {
      ts: '1',
      files: [
        { id: 'F1', name: 'a', filetype: 'text', mimetype: 'text/plain' },
        { id: 'F2', name: 'b', filetype: 'snippet', mimetype: 'text/plain' },
        { id: 'F3', name: 'c', filetype: 'png', mimetype: 'image/png' },
      ],
    } as SlackMessage;
    await enrichFileContent(msg, 'tok');
    expect(msg.files?.map((f) => f.markdown)).toEqual([
      'body',
      '```typescript\nbody\n```',
      undefined,
    ]);
    expect(fetchMock).toHaveBeenCalledWith('https://files/F1', {
      headers: { Authorization: 'Bearer tok' },
    });
  });
});

describe('message-writer', () => {
  it('writes the message once, with author, thread, files and reactions', () => {
    const msg = {
      ts: '1700000000.000100',
      user: 'U1',
      text: 'hi',
      thread_ts: '1699999999.000000',
      reply_count: 2,
      reactions: [{ name: 'tada', count: 3, users: ['U2'] }],
      files: [
        {
          id: 'F1',
          name: 'memo',
          filetype: 'm4a',
          mimetype: 'audio/mp4',
          size: 5,
          transcription: { status: 'complete', preview: { content: 'words' } },
        },
      ],
    } as unknown as SlackMessage;
    const info = channel({ participants: ['U1'] });
    expect(writeMessage(dir, 'C1', info, msg, { U1: 'Ann' })).toBe(true);
    const doc = JSON.parse(
      fs.readFileSync(path.join(dir, '1700000000.000100.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(doc).toEqual({
      ts: '1700000000.000100',
      channelId: 'C1',
      channelName: 'general',
      channelType: 'channel',
      user: 'U1',
      userName: 'Ann',
      text: 'hi',
      date: '2023-11-14T22:13:20.000Z',
      participants: ['U1'],
      threadTs: '1699999999.000000',
      replyCount: 2,
      hasFiles: true,
      files: [
        {
          id: 'F1',
          name: 'memo',
          filetype: 'm4a',
          mimetype: 'audio/mp4',
          size: 5,
          transcript: 'words',
        },
      ],
      reactions: [{ name: 'tada', count: 3 }],
    });
    expect(writeMessage(dir, 'C1', info, msg, {})).toBe(false);
  });

  it('names a bot author by its bot id', () => {
    const msg = { ts: '1', bot_id: 'B1' } as SlackMessage;
    writeMessage(dir, 'C1', channel(), msg, {});
    expect(
      JSON.parse(fs.readFileSync(path.join(dir, '1.json'), 'utf8')),
    ).toMatchObject({ user: 'B1', userName: 'B1', botId: 'B1', text: '' });
  });
});
