import { describe, expect, it } from 'vitest';

import { SlackApiError } from '../../lib/slack-client.js';
import type { ChannelInfo } from './channel-info.js';
import {
  dueForRecheck,
  isQuietNotDue,
  permanentHistoryErrorCode,
  reconcileListing,
  recordHistoryFailure,
  recordHistorySuccess,
  scheduleRecheck,
} from './channel-status.js';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const now = () => NOW;
const DAY = 86_400_000;
const at = (ms: number) => new Date(ms).toISOString();
const info = (over: Partial<ChannelInfo> = {}): ChannelInfo => ({
  name: 'general',
  type: 'channel',
  ...over,
});
const slackError = (code: string) =>
  new SlackApiError('conversations.history', code);

describe('permanentHistoryErrorCode', () => {
  it.each([
    [slackError('channel_not_found'), 'channel_not_found'],
    [slackError('not_in_channel'), 'not_in_channel'],
    [slackError('is_archived'), 'is_archived'],
    [slackError('ratelimited'), undefined],
    [slackError('internal_error'), undefined],
    [
      new Error('Slack conversations.history failed: channel_not_found'),
      undefined,
    ],
    ['channel_not_found', undefined],
    [
      new SlackApiError('conversations.replies', 'channel_not_found'),
      undefined,
    ],
  ])('%s -> %s', (err, code) => {
    expect(permanentHistoryErrorCode(err)).toBe(code);
  });
});

describe('recordHistoryFailure', () => {
  it('counts permanent failures and marks unreachable the run it crosses the threshold', () => {
    const c = info();
    const fail = () =>
      recordHistoryFailure(c, slackError('not_in_channel'), 3, 2, now);
    expect([fail(), fail()]).toEqual(['failed', 'failed']);
    expect(c.status).toBeUndefined();
    expect(fail()).toBe('unreachable');
    expect(c).toMatchObject({
      status: 'unreachable',
      consecutiveFailures: 3,
      lastErrorCode: 'not_in_channel',
      nextRecheckAt: at(NOW + 2 * DAY),
    });
    // A failed re-probe counts but does not report the crossing again.
    expect(fail()).toBe('failed');
    expect(c.consecutiveFailures).toBe(4);
  });

  it('leaves a transient error uncounted', () => {
    const c = info({ consecutiveFailures: 2 });
    expect(recordHistoryFailure(c, slackError('ratelimited'), 3, 1, now)).toBe(
      'transient',
    );
    expect(c).toEqual(info({ consecutiveFailures: 2 }));
  });

  it('keeps an inactive channel inactive', () => {
    const c = info({ status: 'inactive' });
    expect(
      recordHistoryFailure(c, slackError('channel_not_found'), 1, 1, now),
    ).toBe('failed');
    expect(c.status).toBe('inactive');
  });
});

describe('recordHistorySuccess', () => {
  it('recovers an unreachable channel and clears its failure fields', () => {
    const c = info({
      status: 'unreachable',
      consecutiveFailures: 3,
      lastErrorCode: 'not_in_channel',
      nextRecheckAt: at(NOW),
    });
    expect(recordHistorySuccess(c)).toBe(true);
    expect(c).toEqual(info());
  });

  it('clears the count of an active channel and reports no recovery', () => {
    const c = info({ consecutiveFailures: 2, lastErrorCode: 'is_archived' });
    expect(recordHistorySuccess(c)).toBe(false);
    expect(c).toEqual(info());
  });

  it('keeps an inactive channel inactive: only a listing brings it back', () => {
    const c = info({ status: 'inactive', nextRecheckAt: at(NOW) });
    expect(recordHistorySuccess(c)).toBe(false);
    expect(c.status).toBe('inactive');
  });
});

describe('reconcileListing', () => {
  it('after an incomplete listing, reactivates and stamps only what was listed', () => {
    const channels = {
      A: info(),
      B: info({ status: 'inactive', nextRecheckAt: at(NOW) }),
      C: info({ status: 'unreachable', nextRecheckAt: at(NOW + DAY) }),
    };
    expect(reconcileListing(channels, new Set(['B']), 1, now, false)).toEqual({
      reactivated: ['B'],
      wentInactive: [],
    });
    expect(channels.A).toEqual(info());
    expect(channels.B).toEqual(info({ lastListedAt: at(NOW) }));
    expect(channels.C.status).toBe('unreachable');
  });

  it('reactivates, deactivates and stamps listings', () => {
    const channels = {
      A: info(),
      B: info({
        status: 'inactive',
        consecutiveFailures: 1,
        nextRecheckAt: at(NOW),
      }),
      C: info(),
      D: info({ status: 'unreachable', nextRecheckAt: at(NOW + DAY) }),
      E: info({ status: 'inactive', nextRecheckAt: at(NOW + DAY) }),
      F: info({ status: 'unreachable' }),
    };
    expect(
      reconcileListing(channels, new Set(['A', 'B', 'D']), 1, now),
    ).toEqual({
      reactivated: ['B'],
      wentInactive: ['C', 'F'],
    });
    expect(channels.A).toEqual(info({ lastListedAt: at(NOW) }));
    expect(channels.B).toEqual(info({ lastListedAt: at(NOW) }));
    expect(channels.C).toEqual(
      info({ status: 'inactive', nextRecheckAt: at(NOW + DAY) }),
    );
    // A listed unreachable channel stays unreachable; reads decide.
    expect(channels.D.status).toBe('unreachable');
    // Already inactive and still unlisted: unchanged.
    expect(channels.E).toEqual(
      info({ status: 'inactive', nextRecheckAt: at(NOW + DAY) }),
    );
    expect(channels.F.status).toBe('inactive');
  });
});

describe('dueForRecheck and scheduleRecheck', () => {
  it.each([
    [info(), false],
    [info({ status: 'inactive' }), true],
    [info({ status: 'inactive', nextRecheckAt: at(NOW) }), true],
    [info({ status: 'unreachable', nextRecheckAt: at(NOW + 1) }), false],
  ])('%j -> %s', (c, due) => {
    expect(dueForRecheck(c, now)).toBe(due);
  });

  it('pushes only a non-active channel out', () => {
    const active = info();
    scheduleRecheck(active, 2, now);
    expect(active).toEqual(info());
    const gone = info({ status: 'inactive', nextRecheckAt: at(NOW) });
    scheduleRecheck(gone, 2, now);
    expect(gone.nextRecheckAt).toBe(at(NOW + 2 * DAY));
  });
});

describe('isQuietNotDue (Decision 90)', () => {
  const ts = (ms: number) => `${String(ms / 1000)}.000000`;
  const cfg = { quietAfterDays: 30, quietPollHours: 24 };
  it.each<
    [
      string,
      Partial<ChannelInfo>,
      string | undefined,
      typeof cfg | { quietAfterDays: null; quietPollHours: number },
      boolean,
    ]
  >([
    [
      'throttling off',
      { lastPolledAt: at(NOW) },
      ts(NOW - 90 * DAY),
      { quietAfterDays: null, quietPollHours: 24 },
      false,
    ],
    ['no read position', { lastPolledAt: at(NOW) }, undefined, cfg, false],
    [
      'recent message',
      { lastPolledAt: at(NOW) },
      ts(NOW - 29 * DAY),
      cfg,
      false,
    ],
    ['quiet, never polled', {}, ts(NOW - 31 * DAY), cfg, false],
    [
      'quiet, polled 23 h ago',
      { lastPolledAt: at(NOW - 23 * 3_600_000) },
      ts(NOW - 31 * DAY),
      cfg,
      true,
    ],
    [
      'quiet, polled 24 h ago',
      { lastPolledAt: at(NOW - 24 * 3_600_000) },
      ts(NOW - 31 * DAY),
      cfg,
      false,
    ],
    [
      'old position, but still catching up a backlog',
      { lastPolledAt: at(NOW - 3_600_000), backlog: true },
      ts(NOW - 90 * DAY),
      cfg,
      false,
    ],
    [
      'exactly 30 days',
      { lastPolledAt: at(NOW) },
      ts(NOW - 30 * DAY),
      cfg,
      true,
    ],
  ])('%s', (_what, over, lastTs, settings, skip) => {
    expect(isQuietNotDue(info(over), lastTs, settings, now)).toBe(skip);
  });
});
