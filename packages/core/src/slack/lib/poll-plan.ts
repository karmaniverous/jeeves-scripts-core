/**
 * @module slack/lib/poll-plan
 *
 * Which cached channels one slack-poll run reads, and in what order (#88,
 * #89, #16): active channels, channels that just went inactive (one final
 * read) and non-active channels due a re-check, minus quiet channels not
 * due (Decision 90); grouped by account, least-recently-polled first.
 * Pure: no I/O.
 */

import type { ChannelInfo } from './channel-info.js';
import {
  dueForRecheck,
  isQuietNotDue,
  type QuietSettings,
} from './channel-status.js';

/** The run's reading plan. */
export interface PollPlan {
  /** Channel ids to read, by account (an untagged or unconfigured channel under the first account), in order. */
  byAccount: Map<string, string[]>;
  /** Non-active channels left out (not due a re-check). */
  skipped: number;
  /** Quiet active channels left out (polled within `quietPollHours`). */
  quiet: number;
}

/** Never-polled first, then oldest `lastPolledAt`. */
const byLastPolled =
  (channels: Record<string, ChannelInfo>) =>
  (a: string, b: string): number =>
    (channels[a]?.lastPolledAt ?? '').localeCompare(
      channels[b]?.lastPolledAt ?? '',
    );

/**
 * Plan a run.
 *
 * @param cursors - Stored read positions (Slack ts) by channel id.
 * @param wentInactive - Channels that left every listing this run.
 * @param accounts - The configured accounts, first-token account first.
 */
export function planPoll(
  channels: Record<string, ChannelInfo>,
  cursors: Readonly<Record<string, string>>,
  wentInactive: ReadonlySet<string>,
  quiet: QuietSettings,
  now: () => number,
  accounts: readonly string[],
): PollPlan {
  // An untagged channel, or one tagged to an account no longer configured,
  // is usually read with the first token (lib/channel-token), so it joins
  // that account's paced loop.
  const first = accounts[0] ?? 'default';
  const configured = new Set(accounts);
  const byAccount = new Map<string, string[]>();
  let skipped = 0;
  let quietCount = 0;
  for (const [id, info] of Object.entries(channels)) {
    if (
      info.status !== undefined &&
      !wentInactive.has(id) &&
      !dueForRecheck(info, now)
    ) {
      skipped++;
      continue;
    }
    if (
      info.status === undefined &&
      isQuietNotDue(info, cursors[id], quiet, now)
    ) {
      quietCount++;
      continue;
    }
    const account =
      info._account !== undefined && configured.has(info._account)
        ? info._account
        : first;
    byAccount.set(account, [...(byAccount.get(account) ?? []), id]);
  }
  for (const ids of byAccount.values()) ids.sort(byLastPolled(channels));
  return { byAccount, skipped, quiet: quietCount };
}
