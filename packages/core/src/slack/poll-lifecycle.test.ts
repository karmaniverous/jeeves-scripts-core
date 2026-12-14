/**
 * Slack poller channel lifecycle, token fallback and run budget (#16, #87,
 * #88, #89): inactive and unreachable channels, re-checks, reactivation,
 * quiet channels, per-account reading and the whole-run deadline.
 * Fixture: `poll.test-helper`.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { accountTeamsFile } from './lib/account-teams.js';
import { CursorStoreError } from './lib/cursors.js';
import { loadChannelCache, saveChannelCache } from './lib/slack-cache.js';
import { pollSlack } from './poll.js';
import { c1History, pollConfig, usePollFixture } from './poll.test-helper.js';

vi.mock('@karmaniverous/jeeves', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sleepAsync: () => Promise.resolve(),
}));

// Workspace T2's silo, to show where a re-tagged channel's messages land.
const SILO2 = fs.mkdtempSync(path.join(os.tmpdir(), 'slack-silo2-'));
afterAll(() => {
  fs.rmSync(SILO2, { recursive: true, force: true });
});

const { api, deps, fake, histories, runner } = usePollFixture({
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
const listing =
  (...ids: string[]) =>
  () => ({
    ok: true,
    channels: ids.map((id) => ({
      id,
      name: id.toLowerCase(),
      is_member: true,
    })),
  });
const emptyHistory = () => ({ ok: true, messages: [] });
const at = (ms: number) => deps({ now: () => ms });

describe('pollSlack channel lifecycle', () => {
  it('reads a channel gone from every listing once more, skips it until its re-check, and reactivates it when it is listed again', async () => {
    fs.mkdirSync(deps().slackDir, { recursive: true });
    api['conversations.history'] = emptyHistory;
    api['conversations.list'] = listing('C1', 'C2');
    await pollSlack(at(NOW));

    reset();
    api['conversations.list'] = listing('C1');
    await pollSlack(at(NOW));
    expect(read()).toContain('C2');
    expect(loadChannelCache().C2).toMatchObject({
      status: 'inactive',
      nextRecheckAt: new Date(NOW + DAY).toISOString(),
    });

    reset();
    await pollSlack(at(NOW + 1000));
    expect(read()).toEqual(['C1']);
    expect(console.log).toHaveBeenCalledWith(
      'skipped 1 inactive/unreachable channel(s) (see channels.json)',
    );

    reset();
    await pollSlack(at(NOW + DAY));
    expect(read()).toContain('C2');
    expect(loadChannelCache().C2).toMatchObject({
      status: 'inactive',
      nextRecheckAt: new Date(NOW + 2 * DAY).toISOString(),
    });

    reset();
    api['conversations.list'] = listing('C1', 'C2');
    await pollSlack(at(NOW + DAY + 1000));
    expect(console.log).toHaveBeenCalledWith('REACTIVATED C2 (c2)');
    expect(read()).toContain('C2');
    expect(loadChannelCache().C2?.status).toBeUndefined();
  });

  it('marks a listed channel unreachable after unreachableAfter permanent failures, skips it, and recovers it on a re-probe', async () => {
    fs.mkdirSync(deps().slackDir, { recursive: true });
    // C1 reads nothing, so it never turns quiet; C2 is never readable.
    api['conversations.history'] = (q) =>
      q.get('channel') === 'C2'
        ? { ok: false, error: 'not_in_channel' }
        : emptyHistory();
    for (let run = 0; run < 3; run++) await pollSlack(at(NOW));
    expect(console.warn).toHaveBeenCalledWith(
      'UNREACHABLE C2 (broken): 3 consecutive not_in_channel',
    );
    expect(loadChannelCache().C2).toMatchObject({
      status: 'unreachable',
      consecutiveFailures: 3,
      lastErrorCode: 'not_in_channel',
    });

    reset();
    await pollSlack(at(NOW));
    expect(read()).toEqual(['C1']);

    reset();
    api['conversations.history'] = emptyHistory;
    await pollSlack(at(NOW + DAY));
    expect(console.log).toHaveBeenCalledWith('RECOVERED C2 (broken)');
    expect(loadChannelCache().C2?.status).toBeUndefined();
    expect(loadChannelCache().C2?.consecutiveFailures).toBeUndefined();
  });

  it('logs a transient read error without counting it', async () => {
    fs.mkdirSync(deps().slackDir, { recursive: true });
    api['conversations.history'] = (q) =>
      q.get('channel') === 'C2'
        ? { ok: false, error: 'internal_error' }
        : emptyHistory();
    await pollSlack(at(NOW));
    expect(console.error).toHaveBeenCalledWith(
      'ERROR C2: Slack conversations.history failed: internal_error',
    );
    expect(loadChannelCache().C2?.consecutiveFailures).toBeUndefined();
  });

  it('marks nothing inactive when an account’s listing fails', async () => {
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
  });

  it('re-tags a channel to the account whose token reads it (fallback) and reads both accounts', async () => {
    fs.mkdirSync(deps().slackDir, { recursive: true });
    api['conversations.list'] = (_q, token) =>
      token === 'xa'
        ? {
            ok: true,
            channels: [{ id: 'C1', name: 'general', is_member: true }],
          }
        : {
            ok: true,
            channels: [
              { id: 'C1', name: 'general', is_member: true },
              { id: 'C4', name: 'other', is_member: true },
            ],
          };
    api['conversations.history'] = (q, token) =>
      q.get('channel') === 'C1' && token === 'xa'
        ? { ok: false, error: 'not_in_channel' }
        : { ok: true, messages: [] };
    await pollSlack(
      deps({ now: () => NOW, tokens: () => ({ default: 'xa', work: 'xb' }) }),
    );
    expect(console.log).toHaveBeenCalledWith(
      'RETAG C1 (general): default -> work (fallback after not_in_channel)',
    );
    expect(loadChannelCache().C1?._account).toBe('work');
    expect(loadChannelCache().C1?.consecutiveFailures).toBeUndefined();
    expect(read()).toContain('C4');
  });
});

describe('pollSlack fallback re-tag placement and store failures', () => {
  it('looks a re-tagged channel’s workspace up again with the token that reads it, writing to that silo', async () => {
    fs.mkdirSync(deps().slackDir, { recursive: true });
    const team = (token: string) => (token === 'xb' ? 'T2' : 'T1');
    api['auth.test'] = (_q, token) => ({ ok: true, team_id: team(token) });
    api['conversations.info'] = (q, token) => ({
      ok: true,
      channel: { id: q.get('channel'), context_team_id: team(token) },
    });
    api['conversations.list'] = listing('C1');
    api['conversations.history'] = (q, token) =>
      token === 'xa'
        ? { ok: false, error: 'not_in_channel' }
        : { ok: true, messages: [{ ts: '100.1', user: 'U1', text: 'hi' }] };
    await pollSlack(
      deps({ now: () => NOW, tokens: () => ({ default: 'xa', work: 'xb' }) }),
    );
    expect(loadChannelCache().C1).toMatchObject({
      _account: 'work',
      teamId: 'T2',
    });
    expect(
      fs
        .readdirSync(SILO2, { recursive: true })
        .map(String)
        .some((f) => f.endsWith('100.1.json')),
    ).toBe(true);
  });

  it('aborts the run on a store failure while the other account’s loop finishes', async () => {
    fs.mkdirSync(deps().slackDir, { recursive: true });
    api['conversations.list'] = (_q, token) =>
      token === 'xa' ? listing('C1')() : listing('C4', 'C5')();
    api['conversations.history'] = (q) => ({
      ok: true,
      messages: [{ ts: '100.1', user: 'U1', text: q.get('channel') }],
    });
    const client = runner().client;
    const setState = client.setState.bind(client);
    let usedAfterClose = false;
    client.setState = (ns, key, value) => {
      usedAfterClose ||= runner().closed();
      if (key === 'lastTs-C1') throw new Error('disk full');
      setState(ns, key, value);
    };
    await expect(
      pollSlack(
        deps({ now: () => NOW, tokens: () => ({ default: 'xa', work: 'xb' }) }),
      ),
    ).rejects.toBeInstanceOf(CursorStoreError);
    expect(runner().state.get('slack|lastTs-C5')).toBe('100.1');
    expect(loadChannelCache().C4?.lastPolledAt).toBeUndefined();
    // The client closes only once every account's loop has settled.
    expect(usedAfterClose).toBe(false);
  });
});

describe('pollSlack run budget and quiet channels', () => {
  it('clamps a channel’s read to the run deadline', async () => {
    fs.mkdirSync(deps().slackDir, { recursive: true });
    api['conversations.list'] = listing('C1');
    let clock = NOW;
    api['conversations.history'] = c1History(450, {}, () => (clock += 30_000));
    await pollSlack(
      deps({
        now: () => clock,
        config: () => pollConfig({ runBudgetSeconds: 20 }),
      }),
    );
    // Page 1 spends the 20 s run budget, so page 2 is never fetched,
    // although the channel's own 60 s budget would allow it.
    expect(read()).toEqual(['C1']);
  });

  it('keeps reading a channel that is catching up a backlog, however old its position', async () => {
    fs.mkdirSync(deps().slackDir, { recursive: true });
    api['conversations.list'] = listing('C1');
    let clock = NOW;
    api['conversations.history'] = c1History(450, {}, () => (clock += 30_000));
    const run = (at: number) =>
      pollSlack(deps({ now: () => (clock = Math.max(clock, at)) }));
    await run(NOW);
    expect(loadChannelCache().C1?.backlog).toBe(true);

    reset();
    await run(clock + 3_600_000);
    expect(read()).toContain('C1');
    expect(console.log).not.toHaveBeenCalledWith(
      expect.stringMatching(/^quiet:/),
    );
  });

  it('stops at the run budget, logs the channels not reached and reads them first next run', async () => {
    fs.mkdirSync(deps().slackDir, { recursive: true });
    api['conversations.list'] = listing('C1', 'C3');
    let clock = NOW;
    api['conversations.history'] = c1History(1, {}, () => (clock += 300_000));
    const run = deps({ now: () => clock, config: () => pollConfig() });
    await pollSlack(run);
    expect(read()).toEqual(['C1']);
    expect(console.log).toHaveBeenCalledWith(
      'run budget spent: 1 channel(s) not reached: C3',
    );

    reset();
    await pollSlack(run);
    expect(read()[0]).toBe('C3');
  });

  it('polls a quiet channel only every quietPollHours, and every run when quietAfterDays is null', async () => {
    fs.mkdirSync(deps().slackDir, { recursive: true });
    await pollSlack(at(NOW));
    expect(read()).toContain('C1');

    reset();
    await pollSlack(at(NOW + 3_600_000));
    expect(read()).toEqual(['C2']);
    expect(console.log).toHaveBeenCalledWith('quiet: 1 channel(s) not due');

    reset();
    await pollSlack(
      deps({
        now: () => NOW + 3_600_000,
        config: () => pollConfig({ quietAfterDays: null }),
      }),
    );
    expect(read()).toContain('C1');

    reset();
    await pollSlack(at(NOW + 25 * 3_600_000));
    expect(read()).toContain('C1');
  });

  it('loads a cache written before the lifecycle fields as all active', async () => {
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
  });
});
