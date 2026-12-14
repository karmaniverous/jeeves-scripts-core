/**
 * Tests for `readWithTokenFallback` (#87): a channel its tagged token can't
 * read is tried with every other token and re-tagged to the first that
 * reads it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SlackApiError } from '../../lib/slack-client.js';
import type { ChannelInfo } from './channel-info.js';
import { readWithTokenFallback } from './channel-token.js';
import { CursorStoreError } from './cursors.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const channel = (over: Partial<ChannelInfo> = {}): ChannelInfo => ({
  name: 'general',
  type: 'channel',
  ...over,
});

describe('readWithTokenFallback', () => {
  const tokens = { default: 'xoxb-d', work: 'xoxb-work', other: 'xoxb-o' };
  const gone = new SlackApiError('conversations.history', 'not_in_channel');
  const revoked = () =>
    new SlackApiError('conversations.history', 'invalid_auth');
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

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

  it.each<[string, () => Error]>([
    ['a store failure', () => new CursorStoreError('store down')],
    ['a non-Slack error', () => new Error('Nothing archived for C1')],
    [
      'a transient Slack error',
      () => new SlackApiError('conversations.history', 'ratelimited'),
    ],
  ])(
    'stops at %s from a fallback token, re-throwing it with the tag restored',
    async (_name, make) => {
      const err = make();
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

  it('tries the next token past a token-level Slack error, re-tagging to the one that reads', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const info = channel({ _account: 'work' });
    const read = vi.fn((t: string) =>
      t === 'xoxb-o'
        ? Promise.resolve('ok')
        : Promise.reject(t === 'xoxb-work' ? gone : revoked()),
    );
    await expect(
      readWithTokenFallback('C1', info, tokens, {}, read),
    ).resolves.toBe('ok');
    expect(info._account).toBe('other');
    expect(console.warn).toHaveBeenCalledWith(
      'FALLBACK C1 (general): default failed with invalid_auth after work failed with not_in_channel',
    );
  });

  it('re-throws the tagged error past token-level errors, so a channel no working token reads is counted', async () => {
    const info = channel({ _account: 'work', teamId: 'Twork' });
    const read = vi.fn((t: string) =>
      Promise.reject(t === 'xoxb-work' ? gone : revoked()),
    );
    await expect(
      readWithTokenFallback('C1', info, tokens, {}, read),
    ).rejects.toBe(gone);
    expect(read).toHaveBeenCalledTimes(3);
    expect(info).toMatchObject({ _account: 'work', teamId: 'Twork' });
  });

  it('does not fall back from an error after the tagged token’s first page', async () => {
    const info = channel({ _account: 'work', teamId: 'Twork' });
    const read = vi.fn((_t: string, started: () => void) => {
      started();
      return Promise.reject(gone);
    });
    await expect(
      readWithTokenFallback('C1', info, tokens, {}, read),
    ).rejects.toBe(gone);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('keeps a fallback token’s tag and stops when it fails after its first page', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const info = channel({ _account: 'work', teamId: 'Twork' });
    const read = vi.fn((t: string, started: () => void) => {
      if (t === 'xoxb-work') return Promise.reject(gone);
      started();
      return Promise.reject(revoked());
    });
    await expect(
      readWithTokenFallback('C1', info, tokens, {}, read),
    ).rejects.toMatchObject({ code: 'invalid_auth' });
    expect(read).toHaveBeenCalledTimes(2);
    expect(info._account).toBe('default');
    expect(info.teamId).toBeUndefined();
    expect(console.log).toHaveBeenCalledWith(
      'RETAG C1 (general): work -> default (fallback after not_in_channel)',
    );
  });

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
