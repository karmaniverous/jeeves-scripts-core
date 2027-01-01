/**
 * @module slack/lib/poll-one
 *
 * Read one channel for slack-poll and update its lifecycle (#16, #87,
 * #89): seed a new channel's read position at the lookback, read with
 * token fallback (lib/channel-token), then record the success (logging
 * `RECOVERED`) or the failure (logging `UNREACHABLE` the run it crosses
 * `slack.unreachableAfter`), and then look for late replies to what earlier
 * runs read (lib/late-replies). A runner-store failure aborts the run.
 */

import type { RunnerClient } from '@karmaniverous/jeeves-runner';

import type { SlackConfig } from '../../config/slack-schema.js';
import { resolveChannelDir } from './channel-dir.js';
import type { ChannelInfo } from './channel-info.js';
import {
  recordHistoryFailure,
  recordHistorySuccess,
  scheduleRecheck,
} from './channel-status.js';
import { readWithTokenFallback, resolveChannelToken } from './channel-token.js';
import { CursorStoreError, saveCursor } from './cursors.js';
import { archiveLateReplies, lateRepliesDue } from './late-replies.js';
import { pollChannel } from './read-channel.js';
import { HISTORY_FLOOR } from './slack-api.js';

/** What every channel read in one run shares. */
export interface PollRunContext {
  client: RunnerClient;
  tokensByAccount: Record<string, string>;
  teams: Record<string, string>;
  userMap: Record<string, string>;
  /** Stored read positions by channel id, updated as messages are written. */
  cursors: Record<string, string>;
  config: Pick<
    SlackConfig,
    | 'backfillBudgetSeconds'
    | 'newChannelLookbackDays'
    | 'lateReplyDays'
    | 'unreachableAfter'
    | 'recheckAfterDays'
  >;
  now: () => number;
  /** The run's deadline (epoch ms); no channel reads past it, beyond the one message `pollChannel` always reads. */
  runDeadline: number;
}

/** A Slack ts `days` before `now` (epoch ms), never before {@link HISTORY_FLOOR}. */
const tsDaysBefore = (now: number, days: number): string =>
  `${String(Math.max(Number(HISTORY_FLOOR), Math.floor(now / 1000 - days * 86_400)))}.000000`;

/** When a read started now must stop: the channel's budget, within the run's. */
const channelDeadline = ({ config, now, runDeadline }: PollRunContext) =>
  Math.min(now() + config.backfillBudgetSeconds * 1000, runDeadline);

/** Log a failed read and count it against the channel. */
function recordFailure(
  id: string,
  info: ChannelInfo,
  err: unknown,
  { config, now }: PollRunContext,
): void {
  const msg = err instanceof Error ? err.message : String(err);
  const outcome = recordHistoryFailure(
    info,
    err,
    config.unreachableAfter,
    config.recheckAfterDays,
    now,
  );
  if (outcome === 'transient') console.error(`ERROR ${id}: ${msg}`);
  else if (outcome === 'unreachable')
    console.warn(
      `UNREACHABLE ${id} (${info.name}): ${String(info.consecutiveFailures)} consecutive ${String(info.lastErrorCode)}`,
    );
  else console.warn(`SKIP ${id}: ${msg}`);
}

/**
 * Look for late replies to the messages up to `until`, where this run's
 * reading started, when the channel is due. A failure is logged, isn't
 * counted against the channel, and is tried again next run.
 *
 * @returns The number of replies written.
 */
async function readLateReplies(
  id: string,
  info: ChannelInfo,
  until: string,
  ctx: PollRunContext,
): Promise<number> {
  const { tokensByAccount, teams, userMap, config, now } = ctx;
  if (config.lateReplyDays === 0 || !lateRepliesDue(info, now())) return 0;
  try {
    const token = await resolveChannelToken(id, info, tokensByAccount, teams);
    const written = await archiveLateReplies({
      channelId: id,
      channelInfo: info,
      token,
      userMap,
      channelDir: await resolveChannelDir(id, info, token, teams),
      since: tsDaysBefore(now(), config.lateReplyDays),
      until,
      deadline: channelDeadline(ctx),
      now,
    });
    if (written > 0)
      console.log(`${id} (${info.name}): ${String(written)} late replies`);
    return written;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`ERROR ${id}: late replies: ${msg}`);
    return 0;
  }
}

/**
 * Read `id` and record the outcome on `info` (`lastPolledAt`, status).
 *
 * @returns The number of messages written.
 * @throws CursorStoreError when the runner store fails.
 */
export async function pollOne(
  id: string,
  info: ChannelInfo,
  ctx: PollRunContext,
): Promise<number> {
  const { client, cursors, config, now } = ctx;
  info.lastPolledAt = new Date(now()).toISOString();
  const advance = (ts: string): void => {
    cursors[id] = ts;
    saveCursor(client, id, ts);
  };
  const lookback = config.newChannelLookbackDays;
  let oldest = cursors[id];
  if (oldest === undefined && lookback !== undefined) {
    // Seed the position where the channel was first seen, so a quiet
    // channel keeps that start instead of sliding forward every run and
    // skipping what was posted between runs. A store failure aborts.
    oldest = tsDaysBefore(now(), lookback);
    advance(oldest);
  }
  let written = 0;
  try {
    const { more, ...result } = await readWithTokenFallback(
      id,
      info,
      ctx.tokensByAccount,
      ctx.teams,
      (token, started) =>
        pollChannel({
          channelId: id,
          channelInfo: info,
          token,
          teams: ctx.teams,
          userMap: ctx.userMap,
          oldest: oldest ?? HISTORY_FLOOR,
          advance,
          started,
          deadline: channelDeadline(ctx),
          now,
        }),
    );
    written = result.written;
    if (more) info.backlog = true;
    else delete info.backlog;
    if (recordHistorySuccess(info))
      console.log(`RECOVERED ${id} (${info.name})`);
    if (written > 0)
      console.log(`${id} (${info.name}): ${String(written)} new`);
    if (more)
      console.log(
        `backfilling ${id} (${info.name}): ${String(written)} written, resuming next run`,
      );
    else if (oldest !== undefined)
      written += await readLateReplies(id, info, oldest, ctx);
  } catch (err) {
    if (err instanceof CursorStoreError) throw err;
    recordFailure(id, info, err, ctx);
  }
  scheduleRecheck(info, config.recheckAfterDays, now);
  return written;
}
