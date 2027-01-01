/**
 * @module config/slack-schema
 *
 * The `slack` config block: what this instance decides about Slack
 * channels (Decision 9), plus the optional `slack.channelMeta` block of
 * `slack-refresh-channel-meta` (spec 2.6, #49). Everything Slack itself
 * knows about a channel or user (name, type, privacy, members, emails) is
 * read from Slack and cached in the state folder, never configured here.
 * A present `channelMeta` block missing a required key, or one whose
 * report has no directory (`config/slack-channel-meta-schema`
 * `reportDirIssue`, checked on the whole config by `config/schema`, so
 * this schema has no refinement and `.pick()`/`.omit()` work on it), fails `config check` and every run
 * (Decision 76); with no block the runnable skips.
 */

import { z } from 'zod';

import { isAbsolutePath } from './absolute-path.js';
import { slackChannelIdSchema } from './slack-channel-id.js';
import { slackChannelMetaSchema } from './slack-channel-meta-schema.js';

export {
  type SlackChannelMetaBlock,
  slackChannelMetaSchema,
} from './slack-channel-meta-schema.js';

/** What we decide about one channel. */
export const slackChannelConfigSchema = z.strictObject({
  /** Project the channel belongs to; tags its indexed messages. */
  project: z.string().min(1).optional(),
  /**
   * The channel's home directory: where the assistant reads and writes the
   * files a conversation in this channel is about. Absolute path.
   */
  homeDir: z
    .string()
    .min(1)
    .refine(isAbsolutePath, { error: 'homeDir must be an absolute path' })
    .optional(),
});

/** What we decide about one channel. */
export type SlackChannelConfig = z.infer<typeof slackChannelConfigSchema>;

export { slackChannelIdSchema } from './slack-channel-id.js';

/** `slack.backfillBudgetSeconds` when unset. */
const SLACK_BACKFILL_BUDGET_SECONDS = 60;

/** The `slack` block. */
export const slackConfigSchema = z.object({
  /** Per-channel decisions, keyed by channel id. */
  channels: z
    .record(slackChannelIdSchema, slackChannelConfigSchema)
    .default({}),
  /**
   * `slack-poll`: the most time one channel's new messages may take in a
   * run, and again its look for late replies. A channel
   * with a larger backlog saves its read position and resumes next run, so
   * it can't starve the channels after it. Keep it well under the job's
   * timeout.
   */
  backfillBudgetSeconds: z
    .number()
    .int()
    .positive()
    .default(SLACK_BACKFILL_BUDGET_SECONDS),
  /**
   * `slack-poll`: how far back to read a channel with no read position yet
   * (newly joined or discovered). `0` starts from now; unset reads its
   * full history.
   */
  newChannelLookbackDays: z.number().nonnegative().optional(),
  /**
   * `slack-poll`: the whole run's time budget. Channels not started by then
   * are logged and come first next run. Keep it at least 30 s under the
   * job's `timeout_seconds` (300 in the shipped manifest).
   */
  runBudgetSeconds: z.number().int().positive().max(3600).default(240),
  /**
   * `slack-poll`: consecutive permanent read errors (on every token) before
   * a still-listed channel is marked `unreachable` and skipped.
   */
  unreachableAfter: z.number().int().positive().default(3),
  /** `slack-poll`: days between re-checks of an `inactive` or `unreachable` channel. */
  recheckAfterDays: z.number().int().positive().default(1),
  /**
   * `slack-poll`: days since a channel's last message before it counts as
   * quiet and is polled only every `quietPollHours`; `null` polls every
   * active channel every run.
   */
  quietAfterDays: z.number().int().positive().nullable().default(30),
  /** `slack-poll`: the longest a quiet channel goes unpolled (1 to 168 hours). */
  quietPollHours: z.number().int().min(1).max(168).default(24),
  /**
   * `slack-poll`: how many days back to look, about once an hour, for
   * replies written after their thread's first message was read. Counted
   * from that first message; `0` turns the look off.
   */
  lateReplyDays: z.number().int().nonnegative().default(30),
  /** `slack-refresh-channel-meta` (spec 2.6); absent: it skips. */
  channelMeta: slackChannelMetaSchema.optional(),
});

/** The `slack` block. */
export type SlackConfig = z.infer<typeof slackConfigSchema>;
