/**
 * @module slack/lib/channel-token
 *
 * Which gateway Slack account's bot token reads a channel, for slack/poll:
 * the account tagged on the channel, else a workspace in its
 * `sharedTeams`, else the account of the channel's workspace
 * (channel-workspace, looked up with the first token), else that first
 * token. Tags the resolved account on the channel entry (`_account`) so
 * later runs skip the lookup. A read that fails with a permanent error is
 * retried with every other token; the first that reads it re-tags the
 * channel (#87).
 */

import { slackBotTokens } from '../../lib/openclaw-config.js';
import { SlackApiError } from '../../lib/slack-client.js';
import { teamToAccount as invert } from './account-teams.js';
import type { ChannelInfo } from './channel-info.js';
import { permanentHistoryErrorCode } from './channel-status.js';
import { channelTeamId } from './channel-workspace.js';
import { RATE_LIMIT_MS, sleep } from './slack-api.js';

/** Bot tokens by gateway Slack account: `SLACK_BOT_TOKEN` as `default`, else the OpenClaw config. */
export function getTokens(): Record<string, string> {
  if (process.env.SLACK_BOT_TOKEN)
    return { default: process.env.SLACK_BOT_TOKEN };
  return slackBotTokens();
}

/**
 * The bot token to read `channelId` with (resolution order in the module
 * doc). Sets `channelInfo._account` when it resolves an account.
 *
 * @throws When no token exists at all.
 */
export async function resolveChannelToken(
  channelId: string,
  channelInfo: ChannelInfo,
  tokensByAccount: Record<string, string>,
  teams: Record<string, string>,
): Promise<string> {
  const teamToAccount = invert(teams);
  // 1. Explicit account tag from prior discovery or resolution
  const tagged = channelInfo._account
    ? tokensByAccount[channelInfo._account]
    : undefined;
  if (tagged) return tagged;

  // 2. Check sharedTeams metadata against known workspaces
  if (channelInfo.sharedTeams) {
    for (const teamId of channelInfo.sharedTeams) {
      const account = teamToAccount[teamId];
      if (account && tokensByAccount[account]) {
        channelInfo._account = account;
        return tokensByAccount[account];
      }
    }
  }

  // 3. The account of the channel's workspace, looked up with the first
  // token. The lookup never fails (an unreadable channel belongs to the
  // reading account's workspace), so this is the last step whenever a
  // token exists.
  const first = Object.entries(tokensByAccount)[0];
  if (first === undefined)
    throw new Error(`No Slack token available for channel ${channelId}.`);
  const [account, token] = first;
  if (!channelInfo.teamId) await sleep(RATE_LIMIT_MS);
  const teamId = await channelTeamId(
    channelId,
    channelInfo,
    token,
    teams,
    account,
  );
  const resolvedAccount = teamToAccount[teamId] ?? account;
  channelInfo._account = resolvedAccount;
  return tokensByAccount[resolvedAccount] ?? token;
}

/**
 * Slack error codes that are about the token itself, whatever the method:
 * that token reads nothing, so a fallback moves past it.
 */
export const TOKEN_ERROR_CODES = [
  'invalid_auth',
  'not_authed',
  'account_inactive',
  'token_revoked',
  'token_expired',
  'missing_scope',
  'not_allowed_token_type',
  'team_access_not_granted',
  'no_permission',
] as const;

const TOKEN_ERRORS: ReadonlySet<string> = new Set(TOKEN_ERROR_CODES);

/** Whether a Slack error code is about the token rather than what it reads. */
export const isTokenErrorCode = (code: string): boolean =>
  TOKEN_ERRORS.has(code);

/** Whether `err` is a Slack error about the token rather than the channel. */
const isTokenError = (err: unknown): err is SlackApiError =>
  err instanceof SlackApiError && isTokenErrorCode(err.code);

/**
 * Runs `read` with the channel's resolved token; on a permanent error, tries
 * every other configured token in turn, with the channel tagged to that
 * account and its `teamId` cleared (so the workspace is looked up with the
 * token that reads it). The first to succeed keeps the new tag and its
 * result is returned; an attempt that fails before its first page puts the
 * old tag and `teamId` back and logs `FALLBACK`.
 *
 * `read` calls `started` once its first history page has come back, before
 * it writes anything. Only an access error before that moves on to the next
 * token: a permanent one (the channel) or a token-level one
 * ({@link TOKEN_ERROR_CODES}), so a retry can't duplicate, skip or split a
 * message across silos. An error after it ends the read with that error (a
 * fallback token that got that far keeps the new tag, since it can read the
 * channel). Any other error (transient, a store failure, backfill's own)
 * ends the read with it, so a channel isn't counted toward `unreachable` on
 * a transient error. When no token reads it, the first (tagged-account)
 * error is re-thrown.
 */
export async function readWithTokenFallback<T>(
  channelId: string,
  channelInfo: ChannelInfo,
  tokensByAccount: Record<string, string>,
  teams: Record<string, string>,
  read: (token: string, started: () => void) => Promise<T>,
): Promise<T> {
  const token = await resolveChannelToken(
    channelId,
    channelInfo,
    tokensByAccount,
    teams,
  );
  // Set by `read` (through `start`) once its first page has come back; read
  // through a function, as `read` changes it behind the type checker's back.
  let startedFlag = false;
  const start = (): void => {
    startedFlag = true;
  };
  const started = (): boolean => startedFlag;
  try {
    return await read(token, start);
  } catch (first) {
    const code = permanentHistoryErrorCode(first);
    if (code === undefined || started()) throw first;
    const old = { account: channelInfo._account, teamId: channelInfo.teamId };
    const retag = (account: string): void => {
      console.log(
        `RETAG ${channelId} (${channelInfo.name}): ${String(old.account)} -> ${account} (fallback after ${code})`,
      );
    };
    for (const [account, other] of Object.entries(tokensByAccount)) {
      if (account === old.account) continue;
      channelInfo._account = account;
      delete channelInfo.teamId;
      try {
        const result = await read(other, start);
        retag(account);
        return result;
      } catch (err) {
        if (started()) {
          retag(account);
          throw err;
        }
        channelInfo._account = old.account;
        if (old.teamId === undefined) delete channelInfo.teamId;
        else channelInfo.teamId = old.teamId;
        const access =
          permanentHistoryErrorCode(err) ??
          (isTokenError(err) ? err.code : undefined);
        console.warn(
          `FALLBACK ${channelId} (${channelInfo.name}): ${account} failed with ${access ?? String(err)} after ${String(old.account)} failed with ${code}`,
        );
        if (access === undefined) throw err;
      }
    }
    throw first;
  }
}
