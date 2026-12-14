/**
 * @module slack/lib/channel-status
 *
 * A cached channel's lifecycle for slack-poll (#16, #89): active (no
 * `status`), `inactive` (absent from every account's `conversations.list`)
 * or `unreachable` (listed, but `conversations.history` failed with a
 * permanent code `slack.unreachableAfter` runs in a row on every token).
 * Also when a quiet active channel is due (Decision 90). Pure: every rule
 * reads and writes the `ChannelInfo` it is given, with an injectable clock.
 */

import { SlackApiError } from '../../lib/slack-client.js';
import type { ChannelInfo } from './channel-info.js';

/** Permanent `conversations.history` error codes; anything else is transient. */
export const PERMANENT_HISTORY_ERROR_CODES = [
  'channel_not_found',
  'not_in_channel',
  'is_archived',
] as const;

const PERMANENT: ReadonlySet<string> = new Set(PERMANENT_HISTORY_ERROR_CODES);
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const iso = (ms: number): string => new Date(ms).toISOString();

/** The permanent `conversations.history` error code in `err`, else `undefined` (transient, another method, or not a Slack error). */
export function permanentHistoryErrorCode(err: unknown): string | undefined {
  return err instanceof SlackApiError &&
    err.method === 'conversations.history' &&
    PERMANENT.has(err.code)
    ? err.code
    : undefined;
}

/** Forget the counted failures. */
const clearFailures = (info: ChannelInfo): void => {
  delete info.consecutiveFailures;
  delete info.lastErrorCode;
};

/**
 * Clear the failure fields after a successful read. An `unreachable`
 * channel becomes active again; an `inactive` one stays inactive, since
 * only reappearing in a listing brings it back.
 *
 * @returns Whether the channel was `unreachable` (now recovered).
 */
export function recordHistorySuccess(info: ChannelInfo): boolean {
  clearFailures(info);
  if (info.status !== 'unreachable') return false;
  delete info.status;
  delete info.nextRecheckAt;
  return true;
}

/**
 * Count a permanent failure; an active channel becomes `unreachable` at
 * `unreachableAfter`, re-checked `recheckAfterDays` out. A transient error
 * is not counted and leaves `info` alone.
 *
 * @returns `'transient'`, `'unreachable'` the run the threshold is crossed,
 *   else `'failed'`.
 */
export function recordHistoryFailure(
  info: ChannelInfo,
  err: unknown,
  unreachableAfter: number,
  recheckAfterDays: number,
  now: () => number = Date.now,
): 'transient' | 'failed' | 'unreachable' {
  const code = permanentHistoryErrorCode(err);
  if (code === undefined) return 'transient';
  const failures = (info.consecutiveFailures ?? 0) + 1;
  info.consecutiveFailures = failures;
  info.lastErrorCode = code;
  if (info.status !== undefined || failures < unreachableAfter) return 'failed';
  info.status = 'unreachable';
  info.nextRecheckAt = iso(now() + recheckAfterDays * DAY_MS);
  return 'unreachable';
}

/**
 * Reconcile every cached channel with this run's listings: a listed
 * channel records `lastListedAt` and, if `inactive`, becomes active; an
 * unlisted channel that wasn't `inactive` becomes so, re-checked
 * `recheckAfterDays` out. When some account's listing failed (`complete`
 * false), an unlisted channel is left as it is.
 *
 * @returns The ids that changed state, so the poll can give a channel
 *   that just went inactive its one final read.
 */
export function reconcileListing(
  channels: Record<string, ChannelInfo>,
  listedIds: ReadonlySet<string>,
  recheckAfterDays: number,
  now: () => number = Date.now,
  complete = true,
): { reactivated: string[]; wentInactive: string[] } {
  const reactivated: string[] = [];
  const wentInactive: string[] = [];
  const at = now();
  for (const [id, info] of Object.entries(channels)) {
    if (listedIds.has(id)) {
      info.lastListedAt = iso(at);
      if (info.status !== 'inactive') continue;
      delete info.status;
      delete info.nextRecheckAt;
      clearFailures(info);
      reactivated.push(id);
    } else if (complete && info.status !== 'inactive') {
      info.status = 'inactive';
      info.nextRecheckAt = iso(at + recheckAfterDays * DAY_MS);
      wentInactive.push(id);
    }
  }
  return { reactivated, wentInactive };
}

/** True when a non-active channel's `nextRecheckAt` has passed (or is unset). */
export function dueForRecheck(
  info: ChannelInfo,
  now: () => number = Date.now,
): boolean {
  if (info.status === undefined) return false;
  return (
    info.nextRecheckAt === undefined || Date.parse(info.nextRecheckAt) <= now()
  );
}

/** Push a non-active channel's next re-check out after it was tried. */
export function scheduleRecheck(
  info: ChannelInfo,
  recheckAfterDays: number,
  now: () => number = Date.now,
): void {
  if (info.status !== undefined)
    info.nextRecheckAt = iso(now() + recheckAfterDays * DAY_MS);
}

/** Quiet-channel settings (`slack.quietAfterDays`, `slack.quietPollHours`). */
export interface QuietSettings {
  quietAfterDays: number | null;
  quietPollHours: number;
}

/**
 * True for an active channel that is quiet (its read position older than
 * `quietAfterDays`) and was polled within the last `quietPollHours`, so
 * this run skips it (Decision 90). A channel with no read position, one
 * still catching up a backlog (its position is old only because reading
 * hasn't reached the present), or with `quietAfterDays` null, is never
 * skipped.
 *
 * @param lastTs - The channel's stored read position (a Slack ts).
 */
export function isQuietNotDue(
  info: ChannelInfo,
  lastTs: string | undefined,
  { quietAfterDays, quietPollHours }: QuietSettings,
  now: () => number = Date.now,
): boolean {
  if (quietAfterDays === null || lastTs === undefined || info.backlog)
    return false;
  const at = now();
  if (at - Number(lastTs) * 1000 < quietAfterDays * DAY_MS) return false;
  if (info.lastPolledAt === undefined) return false;
  return at - Date.parse(info.lastPolledAt) < quietPollHours * HOUR_MS;
}
