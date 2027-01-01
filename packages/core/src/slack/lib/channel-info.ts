/**
 * @module slack/lib/channel-info
 *
 * What the poller knows about a channel, all of it read from Slack and
 * kept in the Slack cache (`{stateDir}/slack/channels.json`). Decisions we
 * make about a channel (project, home directory) are config, in
 * `slack.channels` (channel-config), never here.
 */

export interface ChannelInfo {
  name: string;
  /** `channel`, `dm` or `mpim`. */
  type: string;
  isPrivate?: boolean;
  isArchived?: boolean;
  isSlackConnect?: boolean;
  sharedTeams?: string[];
  /** Member user ids (`conversations.members`). */
  participants?: string[];
  /** When `participants` was last read from Slack (ISO). */
  participantsAt?: string;
  /** When the poller first saw the channel (ISO). */
  _autoDiscovered?: string;
  /** Gateway Slack account whose token reads the channel. */
  _account?: string;
  /** The channel's workspace (team id), for silo routing; see channel-workspace. */
  teamId?: string;
  /** The lifecycle state (channel-status); absent means active. */
  status?: 'inactive' | 'unreachable';
  /** Consecutive permanent `conversations.history` errors since the last success. */
  consecutiveFailures?: number;
  /** The last permanent error code counted (`channel_not_found`, `not_in_channel`, `is_archived`). */
  lastErrorCode?: string;
  /** The last run that saw the channel in any account's `conversations.list` (ISO). */
  lastListedAt?: string;
  /** When a non-active channel is next tried (ISO). */
  nextRecheckAt?: string;
  /** The last run that tried to read the channel (ISO), for fair order. */
  lastPolledAt?: string;
  /** The last read stopped at its budget with more to read; such a channel is never quiet. */
  backlog?: boolean;
  /** When the last complete look for late replies ended (ISO); see late-replies. */
  lateRepliesAt?: string;
  /** The message (ts) an unfinished look for late replies got to. */
  lateRepliesFrom?: string;
}
