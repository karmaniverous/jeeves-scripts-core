/**
 * @module slack/poll
 *
 * Polls Slack channels for new messages across configured workspaces.
 *
 * Called by jeeves-runner on a schedule. Discovers the channels each bot
 * can read, fetches history and thread replies via the Slack API, and
 * writes individual JSON files per message to silo-routed directories.
 * Skips when `SLACK_DOMAIN_DIR` does not exist; each account's workspace
 * (lib/account-teams) and each channel's (lib/channel-workspace) are
 * cached in the Slack cache.
 *
 * Channel and user facts come from Slack and are cached in the state
 * folder (lib/slack-cache, refreshed by lib/slack-sync). Read positions
 * (newest `ts` per channel) are in the jeeves-runner state store
 * (lib/cursors), saved after each message so a run killed mid-channel
 * resumes there; an unreachable store fails the run. A channel stops at
 * `slack.backfillBudgetSeconds` per run, so one backlog can't starve the
 * others; a channel with no read position starts `slack.newChannelLookbackDays`
 * back (unset: full history). Decisions about a
 * channel (project, home dir) are config: `slack.channels`.
 *
 * Each channel has a lifecycle (lib/channel-status): one gone from every
 * listing turns `inactive`, one that keeps failing reads `unreachable`;
 * both are skipped until a re-check is due. The run reads the planned
 * channels (lib/poll-plan) per account concurrently, each account at
 * Slack's pace, least-recently-polled first, until `slack.runBudgetSeconds`
 * is spent.
 */

import fs from 'node:fs';

import {
  getRunnerClient,
  type RunnerClient,
} from '@karmaniverous/jeeves-runner';

import { loadConfig } from '../config/loader.js';
import type { SlackConfig } from '../config/slack-schema.js';
import { constants } from '../lib/constants.js';
import { defineRunnable } from '../runnables/define-runnable.js';
import { accountTeams } from './lib/account-teams.js';
import type { ChannelInfo } from './lib/channel-info.js';
import { reconcileListing } from './lib/channel-status.js';
import { getTokens } from './lib/channel-token.js';
import { loadPollCursors } from './lib/cursors.js';
import { pollOne, type PollRunContext } from './lib/poll-one.js';
import { planPoll } from './lib/poll-plan.js';
import { RATE_LIMIT_MS, sleep } from './lib/slack-api.js';
import {
  loadChannelCache,
  saveChannelCache,
  userNames,
} from './lib/slack-cache.js';
import { discoverAll, refreshUsers } from './lib/slack-sync.js';

/** The `slack` config keys slack-poll reads. */
export type SlackPollConfig = Pick<
  SlackConfig,
  | 'backfillBudgetSeconds'
  | 'newChannelLookbackDays'
  | 'runBudgetSeconds'
  | 'unreachableAfter'
  | 'recheckAfterDays'
  | 'quietAfterDays'
  | 'quietPollHours'
>;

/** Reconcile the cache with this run's listings, logging reactivations. */
function reconcile(
  channels: Record<string, ChannelInfo>,
  listing: { listedIds: Set<string>; complete: boolean },
  recheckAfterDays: number,
  now: () => number,
): Set<string> {
  // A failed listing can't show a channel gone: count every channel not
  // already inactive as listed, so only reactivation applies this run.
  const listed = listing.complete
    ? listing.listedIds
    : new Set([
        ...listing.listedIds,
        ...Object.keys(channels).filter(
          (id) => channels[id]?.status !== 'inactive',
        ),
      ]);
  const { reactivated, wentInactive } = reconcileListing(
    channels,
    listed,
    recheckAfterDays,
    now,
  );
  for (const id of reactivated)
    console.log(`REACTIVATED ${id} (${String(channels[id]?.name)})`);
  return new Set(wentInactive);
}

/**
 * Read one account's channels in order, one at a time at Slack's pace,
 * until they run out or the shared deadline passes.
 *
 * @returns The messages written and the ids not reached.
 */
async function pollAccount(
  ids: readonly string[],
  channels: Record<string, ChannelInfo>,
  ctx: PollRunContext,
  deadline: number,
): Promise<{ written: number; notReached: string[] }> {
  let written = 0;
  for (const [i, id] of ids.entries()) {
    const info = channels[id];
    if (info === undefined) continue;
    if (ctx.now() >= deadline) return { written, notReached: ids.slice(i) };
    await sleep(RATE_LIMIT_MS);
    written += await pollOne(id, info, ctx);
  }
  return { written, notReached: [] };
}

async function pollAll(
  client: RunnerClient,
  tokensByAccount: Record<string, string>,
  config: SlackPollConfig,
  now: () => number,
): Promise<void> {
  const accountNames = Object.keys(tokensByAccount);
  console.log(
    `Loaded ${String(accountNames.length)} Slack account(s): ${accountNames.join(', ')}`,
  );

  // Each account's workspace (auth.test, cached in state).
  const teams = await accountTeams(tokensByAccount);
  for (const [account, teamId] of Object.entries(teams))
    console.log(`Account "${account}" -> workspace ${teamId}`);

  const channels = loadChannelCache();
  const listing = await discoverAll(channels, tokensByAccount);
  if (!listing.complete)
    console.warn(
      'Channel listing incomplete: no channel marked inactive this run',
    );
  saveChannelCache(channels);
  const wentInactive = reconcile(
    channels,
    listing,
    config.recheckAfterDays,
    now,
  );
  const userMap = userNames(await refreshUsers(tokensByAccount));
  // Read positions for the full channel set, after discovery.
  const cursors = loadPollCursors(client, Object.keys(channels));

  const plan = planPoll(channels, cursors, wentInactive, config, now);
  if (plan.skipped > 0)
    console.log(
      `skipped ${String(plan.skipped)} inactive/unreachable channel(s) (see channels.json)`,
    );
  if (plan.quiet > 0)
    console.log(`quiet: ${String(plan.quiet)} channel(s) not due`);

  const ctx: PollRunContext = {
    client,
    tokensByAccount,
    teams,
    userMap,
    cursors,
    config,
    now,
  };
  const deadline = now() + config.runBudgetSeconds * 1000;
  const results = await Promise.allSettled(
    [...plan.byAccount.values()].map((ids) =>
      pollAccount(ids, channels, ctx, deadline),
    ),
  );
  // A store failure (CursorStoreError) aborts the run.
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;

  let totalWritten = 0;
  const notReached: string[] = [];
  for (const r of results)
    if (r.status === 'fulfilled') {
      totalWritten += r.value.written;
      notReached.push(...r.value.notReached);
    }
  if (notReached.length > 0)
    console.log(
      `run budget spent: ${String(notReached.length)} channel(s) not reached: ${notReached.join(', ')}`,
    );

  // Persist the channel cache (accounts, workspaces, members and status).
  saveChannelCache(channels);

  if (totalWritten > 0) {
    console.log(`Total: ${String(totalWritten)} new messages`);
  }
}

/** What {@link pollSlack} reads and calls (Slack itself is reached over `fetch`). */
export interface SlackPollDeps {
  /** `SLACK_DOMAIN_DIR`; the job skips when it does not exist. */
  slackDir: string;
  /** Bot tokens by account. */
  tokens: () => Record<string, string>;
  /** Runner state (read positions). */
  runner: () => RunnerClient;
  /** The `slack` config keys slack-poll reads. */
  config: () => SlackPollConfig;
  /** The clock (epoch ms). */
  now: () => number;
}

/** The live collaborators, from config. */
export const slackPollDeps = (): SlackPollDeps => ({
  slackDir: constants().SLACK_DOMAIN_DIR,
  tokens: getTokens,
  runner: () => getRunnerClient(),
  config: () => loadConfig().slack,
  now: Date.now,
});

/** Poll every readable channel of every account. */
export async function pollSlack(deps: SlackPollDeps): Promise<void> {
  if (!fs.existsSync(deps.slackDir)) {
    console.log('[skip] Slack domain directory not configured');
    return;
  }

  // Throws if the runner state store is not configured (JR_DB_PATH).
  const client = deps.runner();
  try {
    await pollAll(client, deps.tokens(), deps.config(), deps.now);
  } finally {
    client.close();
  }
}

export default defineRunnable({
  id: 'slack-poll',
  domain: 'slack',
  flags: {},
  name: 'slack/poll',
  run: () => pollSlack(slackPollDeps()),
});
