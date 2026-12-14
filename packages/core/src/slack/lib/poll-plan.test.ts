import { describe, expect, it } from 'vitest';

import type { ChannelInfo } from './channel-info.js';
import { planPoll } from './poll-plan.js';

const DAY = 86_400_000;
const NOW = 400 * DAY;
const now = () => NOW;
const iso = (ms: number) => new Date(ms).toISOString();
const quiet = { quietAfterDays: 30, quietPollHours: 24 };
const ch = (over: Partial<ChannelInfo> = {}): ChannelInfo => ({
  name: 'c',
  type: 'channel',
  ...over,
});

describe('planPoll', () => {
  it.each<[string, ChannelInfo, boolean, 'read' | 'skipped' | 'quiet']>([
    ['active', ch(), false, 'read'],
    [
      'inactive, not due',
      ch({ status: 'inactive', nextRecheckAt: iso(NOW + 1) }),
      false,
      'skipped',
    ],
    [
      'inactive, just went (final read)',
      ch({ status: 'inactive', nextRecheckAt: iso(NOW + DAY) }),
      true,
      'read',
    ],
    [
      'unreachable, due',
      ch({ status: 'unreachable', nextRecheckAt: iso(NOW) }),
      false,
      'read',
    ],
    [
      'quiet, polled an hour ago',
      ch({ lastPolledAt: iso(NOW - 3_600_000) }),
      false,
      'quiet',
    ],
    [
      'quiet, polled a day ago',
      ch({ lastPolledAt: iso(NOW - DAY) }),
      false,
      'read',
    ],
    [
      'unreachable and quiet, due (quietness is for active channels only)',
      ch({
        status: 'unreachable',
        nextRecheckAt: iso(NOW),
        lastPolledAt: iso(NOW - 3_600_000),
      }),
      false,
      'read',
    ],
  ])('%s', (_name, info, wentInactive, expected) => {
    const lastTs = `${String((NOW - 60 * DAY) / 1000)}.000000`;
    const plan = planPoll(
      { C1: info },
      { C1: lastTs },
      new Set(wentInactive ? ['C1'] : []),
      quiet,
      now,
      ['default'],
    );
    const outcome =
      plan.byAccount.size > 0 ? 'read' : plan.skipped > 0 ? 'skipped' : 'quiet';
    expect(outcome).toBe(expected);
    expect(plan.skipped + plan.quiet).toBe(outcome === 'read' ? 0 : 1);
  });

  it('groups by account (untagged or unconfigured under the first account), never-polled first, then oldest lastPolledAt', () => {
    const plan = planPoll(
      {
        A: ch({ _account: 'work', lastPolledAt: iso(NOW - 2 * DAY) }),
        B: ch({ _account: 'work', lastPolledAt: iso(NOW - 3 * DAY) }),
        C: ch({ _account: 'work' }),
        D: ch(),
        E: ch({ _account: 'main', lastPolledAt: iso(NOW - DAY) }),
        F: ch({ _account: 'gone', lastPolledAt: iso(NOW - 4 * DAY) }),
      },
      {},
      new Set(),
      quiet,
      now,
      ['main', 'work'],
    );
    expect(Object.fromEntries(plan.byAccount)).toEqual({
      work: ['C', 'B', 'A'],
      main: ['D', 'F', 'E'],
    });
  });
});
