/**
 * Tests for refreshing the Slack cache from Slack: channel discovery,
 * users and channel members, with injected Slack calls.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./slack-api.js', () => ({
  RATE_LIMIT_MS: 0,
  sleep: () => Promise.resolve(),
  discoverChannels: vi.fn(),
  fetchMembers: vi.fn(),
  fetchUsers: vi.fn(),
}));

import type { ChannelInfo } from './channel-info.js';
import { loadUserCache, saveUserCache } from './slack-cache.js';
import {
  channelFromSlack,
  discoverAll,
  mergeDiscovered,
  refreshParticipants,
  refreshUsers,
  userFromSlack,
} from './slack-sync.js';

let dir: string;
let usersFile: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slack-sync-'));
  usersFile = path.join(dir, 'users.json');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const now = new Date('2026-10-10T02:00:00Z');

describe('channelFromSlack', () => {
  it('names DMs and MPIMs and maps Slack flags', () => {
    expect(channelFromSlack({ id: 'D1', is_im: true, user: 'U1' })).toEqual({
      name: 'dm-U1',
      type: 'dm',
      isPrivate: true,
      isArchived: false,
    });
    expect(
      channelFromSlack({
        id: 'C1',
        name: 'ext',
        is_private: false,
        is_ext_shared: true,
        shared_team_ids: ['T1', 'T2'],
      }),
    ).toEqual({
      name: 'ext',
      type: 'channel',
      isPrivate: false,
      isArchived: false,
      isSlackConnect: true,
      sharedTeams: ['T1', 'T2'],
    });
    expect(channelFromSlack({ id: 'G1', is_mpim: true }).type).toBe('mpim');
  });
});

describe('mergeDiscovered', () => {
  it('adds readable channels and refreshes known ones, keeping their account and members', () => {
    const channels: Record<string, ChannelInfo> = {
      C1: {
        name: 'old-name',
        type: 'channel',
        isSlackConnect: true,
        participants: ['U1'],
        _account: 'work',
        _autoDiscovered: 'then',
      },
    };
    const added = mergeDiscovered(
      channels,
      [
        { id: 'C1', name: 'new-name', is_member: true },
        { id: 'C2', name: 'joined', is_member: true },
        { id: 'C3', name: 'not-joined', is_member: false },
        { id: 'D1', is_im: true, user: 'U2' },
      ],
      'default',
      now,
    );
    expect(added).toBe(2);
    expect(channels.C1).toEqual({
      name: 'new-name',
      type: 'channel',
      isPrivate: false,
      isArchived: false,
      participants: ['U1'],
      _account: 'work',
      _autoDiscovered: 'then',
    });
    expect(channels.C2).toMatchObject({
      name: 'joined',
      _account: 'default',
      _autoDiscovered: now.toISOString(),
    });
    expect(channels.C3).toBeUndefined();
    expect(channels.D1?.name).toBe('dm-U2');
  });

  it('discoverAll continues past a failing account', async () => {
    const channels: Record<string, ChannelInfo> = {};
    const discover = vi
      .fn()
      .mockRejectedValueOnce(new Error('invalid_auth'))
      .mockResolvedValueOnce([{ id: 'C1', name: 'a', is_member: true }]);
    await expect(
      discoverAll(channels, { bad: 'x', good: 'y' }, discover),
    ).resolves.toEqual({
      added: 1,
      listedIds: new Set(['C1']),
      complete: false,
    });
    expect(channels.C1?._account).toBe('good');
  });
});

describe('discoverAll re-tag (#87)', () => {
  const lists =
    (byToken: Record<string, { id: string; is_member?: boolean }[]>) =>
    (token: string) =>
      Promise.resolve(
        (byToken[token] ?? []).map((c) => ({ ...c, name: c.id.toLowerCase() })),
      );
  const cached = (account: string): Record<string, ChannelInfo> => ({
    C1: { name: 'c1', type: 'channel', _account: account, teamId: 'Tx' },
  });

  it('moves a channel to the account that is a member, clearing teamId, and returns every listed id', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const channels = cached('a');
    const result = await discoverAll(
      channels,
      { a: 'ta', b: 'tb' },
      lists({
        ta: [{ id: 'C1' }, { id: 'C9' }],
        tb: [{ id: 'C1', is_member: true }],
      }),
    );
    expect(result).toEqual({
      added: 0,
      listedIds: new Set(['C1', 'C9']),
      complete: true,
    });
    expect(channels.C1).not.toHaveProperty('teamId');
    expect(channels.C1?._account).toBe('b');
    expect(console.log).toHaveBeenCalledWith(
      'RETAG C1 (c1): a -> b (listed there, not under its tag)',
    );
  });

  it.each<
    [
      string,
      string,
      Record<string, string>,
      Record<string, { id: string; is_member?: boolean }[]>,
    ]
  >([
    [
      'its account is a member',
      'a',
      { a: 'ta', b: 'tb' },
      {
        ta: [{ id: 'C1', is_member: true }],
        tb: [{ id: 'C1', is_member: true }],
      },
    ],
    [
      'no account is a member',
      'a',
      { a: 'ta', b: 'tb' },
      { ta: [{ id: 'C1' }], tb: [{ id: 'C1' }] },
    ],
    [
      'its account’s listing failed',
      'a',
      { a: 'bad', b: 'tb' },
      { tb: [{ id: 'C1', is_member: true }] },
    ],
  ])('keeps the tag when %s', async (_name, account, tokens, byToken) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const channels = cached(account);
    const discover = (t: string) =>
      t === 'bad'
        ? Promise.reject(new Error('invalid_auth'))
        : lists(byToken)(t);
    await discoverAll(channels, tokens, discover);
    expect(channels.C1).toMatchObject({ _account: account, teamId: 'Tx' });
  });

  it('re-tags a channel whose account is no longer configured', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const channels = cached('gone');
    await discoverAll(
      channels,
      { b: 'tb' },
      lists({ tb: [{ id: 'C1', is_member: true }] }),
    );
    expect(channels.C1?._account).toBe('b');
  });

  it('leaves an untagged channel to token resolution', async () => {
    const channels: Record<string, ChannelInfo> = {
      C1: { name: 'c1', type: 'channel' },
    };
    await discoverAll(
      channels,
      { b: 'tb' },
      lists({ tb: [{ id: 'C1', is_member: true }] }),
    );
    expect(channels.C1?._account).toBeUndefined();
  });
});

describe('users', () => {
  it('userFromSlack keeps the handle, real name, email and bot flag', () => {
    expect(
      userFromSlack({
        id: 'U1',
        name: 'ann',
        real_name: 'Ann B',
        profile: { real_name: 'Ann Bee', email: 'a@x' },
      }),
    ).toEqual({
      name: 'ann',
      alias: 'Ann Bee',
      emails: ['a@x'],
      is_bot: false,
    });
    expect(userFromSlack({ id: 'B1', is_bot: true })).toEqual({
      name: 'B1',
      emails: [],
      is_bot: true,
    });
  });

  it('re-reads users when the cache is stale, keeping users no longer listed', async () => {
    saveUserCache(
      { U0: { name: 'gone', emails: [], is_bot: false } },
      usersFile,
    );
    const list = vi.fn().mockResolvedValue([{ id: 'U1', name: 'ann' }]);
    const users = await refreshUsers(
      { default: 't' },
      usersFile,
      0,
      list,
      Date.now() + 1000,
    );
    expect(Object.keys(users).sort()).toEqual(['U0', 'U1']);
    expect(loadUserCache(usersFile).U1?.name).toBe('ann');
  });

  it('uses a fresh cache without asking Slack', async () => {
    saveUserCache(
      { U1: { name: 'ann', emails: [], is_bot: false } },
      usersFile,
    );
    const list = vi.fn();
    await refreshUsers({ default: 't' }, usersFile, 60_000, list);
    expect(list).not.toHaveBeenCalled();
  });

  it('keeps the cache when every account fails', async () => {
    const list = vi.fn().mockRejectedValue(new Error('missing_scope'));
    await expect(
      refreshUsers({ default: 't' }, usersFile, 0, list),
    ).resolves.toEqual({});
    expect(fs.existsSync(usersFile)).toBe(false);
  });
});

describe('refreshParticipants', () => {
  it('reads members when unknown or stale, and not when fresh', async () => {
    const info: ChannelInfo = { name: 'a', type: 'channel' };
    const members = vi.fn().mockResolvedValue(['U1', 'U2']);
    await refreshParticipants('C1', info, 't', 60_000, members, now);
    expect(info).toMatchObject({
      participants: ['U1', 'U2'],
      participantsAt: now.toISOString(),
    });
    await refreshParticipants('C1', info, 't', 60_000, members, now);
    expect(members).toHaveBeenCalledTimes(1);
  });

  it('keeps cached members when Slack refuses', async () => {
    const info: ChannelInfo = {
      name: 'a',
      type: 'channel',
      participants: ['U1'],
    };
    const members = vi.fn().mockRejectedValue(new Error('missing_scope'));
    await refreshParticipants('C1', info, 't', 0, members, now);
    expect(info.participants).toEqual(['U1']);
    expect(info.participantsAt).toBeUndefined();
  });
});
