/**
 * @module slack/lib/late-replies
 *
 * Find replies written after slack-poll read their thread's first message
 * (#146). Slack doesn't return an old message again when it gets a reply,
 * so about once an hour a channel's history is read again over the last
 * `slack.lateReplyDays` days, and each thread whose newest reply isn't in
 * the archive is read. Calls Slack and writes message files; never moves
 * the channel's read position. Where it stands is kept on the channel's
 * cache entry.
 */

import { archiveThread, type ChannelSource } from './archive-thread.js';
import type { ChannelInfo } from './channel-info.js';
import { isArchived } from './message-writer.js';
import {
  fetchHistoryPage,
  RATE_LIMIT_MS,
  type SlackMessage,
  sleep,
} from './slack-api.js';

/** How long a finished look lasts before the channel is due again. */
const LOOK_EVERY_MS = 3_600_000;

/** One look for late replies in one channel. */
export interface LateReplyRun extends ChannelSource {
  channelDir: string;
  /** Where the look starts (exclusive ts). */
  since: string;
  /** The newest message to look at: where this run's own reading started. */
  until: string;
  /** Epoch ms after which no further page or thread is started. */
  deadline: number;
  now: () => number;
}

/** True when the channel's last finished look is an hour old, or there was none. */
export const lateRepliesDue = (info: ChannelInfo, now: number): boolean =>
  info.lateRepliesAt === undefined ||
  now - Date.parse(info.lateRepliesAt) >= LOOK_EVERY_MS;

/**
 * Whether the thread `msg` starts has replies to fetch. A thread whose
 * first message was never archived (from before the channel's start) is
 * left out. Without Slack's `latest_reply` the thread is read, to be sure.
 */
const hasLateReply = (channelDir: string, msg: SlackMessage): boolean =>
  (msg.reply_count ?? 0) > 0 &&
  isArchived(channelDir, msg.ts) &&
  (msg.latest_reply === undefined || !isArchived(channelDir, msg.latest_reply));

/**
 * Archive the late replies to messages between `since` and `until`, oldest
 * message first. At the deadline the place is saved on the channel
 * (`lateRepliesFrom`) and the next run goes on from there.
 *
 * @returns The number of replies written.
 */
export async function archiveLateReplies(run: LateReplyRun): Promise<number> {
  const { channelId, channelInfo, channelDir, until } = run;
  let written = 0;
  const from = channelInfo.lateRepliesFrom;
  let position =
    from !== undefined && Number(from) > Number(run.since) ? from : run.since;
  let more = Number(position) < Number(until);
  while (more) {
    if (run.now() >= run.deadline) return written;
    await sleep(RATE_LIMIT_MS);
    const page = await fetchHistoryPage(channelId, position, run.token);
    for (const msg of page.messages) {
      if (msg.ts > until) break;
      if (hasLateReply(channelDir, msg)) {
        if (run.now() >= run.deadline) return written;
        written += await archiveThread(run, channelDir, msg.ts);
      }
      position = channelInfo.lateRepliesFrom = msg.ts;
    }
    const last = page.messages.at(-1);
    more = page.hasMore && last !== undefined && last.ts < until;
  }
  delete channelInfo.lateRepliesFrom;
  channelInfo.lateRepliesAt = new Date(run.now()).toISOString();
  return written;
}
