/**
 * @module github/lib/gh-identity
 *
 * Who a GitHub job acts as. {@link actAs} reads the stored token of one
 * login (`gh auth token --user`), puts it in `GH_TOKEN` for the job's own
 * `gh` and `git` child processes and checks the identity, so a job never
 * changes the shared active `gh` account and concurrent jobs acting as
 * different logins can't switch it out from under each other (#90). The
 * identity check retries GitHub outages (5xx, network errors) and reports
 * a lasting one as {@link GhUnavailableError}, never as a mismatch.
 */

import {
  exponentialBackoff,
  getErrorMessage,
  retrySync,
} from '@karmaniverous/jeeves';

import type { GhResult } from '../../lib/gh.js';

/** What the identity helpers call. */
export interface GhIdentityDeps {
  /** The `gh` binary (git's credential helper runs it). */
  bin: string;
  /** Run `gh` (inherits {@link GhIdentityDeps.env}). */
  gh: (args: string[], options?: { allowFail?: boolean }) => GhResult;
  /** The environment the job's child processes inherit (`process.env`). */
  env: NodeJS.ProcessEnv;
  /** Synchronous wait between retries. */
  pause: (ms: number) => void;
}

/** The acting `gh` login is not the one a job means to act as (#59). */
export class GhAccountMismatchError extends Error {
  override name = 'GhAccountMismatchError';
}

/** GitHub could not be reached to check the acting login, even after retries (#90). */
export class GhUnavailableError extends Error {
  override name = 'GhUnavailableError';
}

/** Tries of the identity check when GitHub is unavailable. */
export const IDENTITY_ATTEMPTS = 3;

/** First wait between identity tries (doubles each time). */
export const IDENTITY_BACKOFF_MS = 5_000;

/**
 * Outage wording. gh is a Go program, so most entries are Go network
 * errors as gh prints them: `error connecting to`, `connection refused`,
 * `no such host`, `Client.Timeout exceeded`. The Node codes cover the
 * same failures as other tools report them.
 */
const TRANSIENT = new RegExp(
  [
    '\\bHTTP 5\\d\\d\\b',
    'No server is currently available',
    'error connecting to ',
    'connection refused',
    'connection reset',
    'no such host',
    'Client\\.Timeout exceeded',
    'context deadline exceeded',
    'TLS handshake timeout',
    'i\\/o timeout',
    'socket hang up',
    '\\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND)\\b',
  ].join('|'),
  'i',
);

/**
 * Whether a failed `gh` call looks like a GitHub outage or network blip
 * (an HTTP 5xx, a refused, reset or timed-out connection, a DNS failure)
 * rather than a real answer. Auth failures (401, 403) are not transient.
 */
export const isTransientGhError = (e: unknown): boolean =>
  TRANSIENT.test(getErrorMessage(e));

/**
 * The login `gh` acts as now (`gh api user --jq .login`, trimmed; `''`
 * when `gh` prints none).
 *
 * @throws When the `gh` call fails.
 */
export const actingLogin = (deps: Pick<GhIdentityDeps, 'gh'>): string =>
  deps.gh(['api', 'user', '--jq', '.login']).out.trim();

/**
 * Check that `gh` acts as `expected` ({@link actingLogin}, compared
 * case-insensitively, as GitHub logins are). A transient failure is tried
 * {@link IDENTITY_ATTEMPTS} times in all.
 *
 * @throws GhUnavailableError when GitHub stays unavailable.
 * @throws GhAccountMismatchError when the login differs or can't be read.
 */
export function verifyActingAccount(
  deps: GhIdentityDeps,
  expected: string,
): void {
  let got: string;
  try {
    got = retrySync(() => actingLogin(deps), {
      attempts: IDENTITY_ATTEMPTS,
      delayMs: exponentialBackoff(IDENTITY_BACKOFF_MS),
      isRetryable: isTransientGhError,
      onRetry: (e, attempt, ms) => {
        console.log(
          `[gh] checking the login for "${expected}" failed (try ${String(attempt)} of ${String(IDENTITY_ATTEMPTS)}), retrying in ${String(ms)}ms: ${getErrorMessage(e)}`,
        );
      },
      sleep: deps.pause,
    });
  } catch (e) {
    if (isTransientGhError(e))
      throw new GhUnavailableError(
        `GitHub unavailable while checking the gh login for "${expected}" (${String(IDENTITY_ATTEMPTS)} tries): ${getErrorMessage(e)}`,
        { cause: e },
      );
    throw new GhAccountMismatchError(
      `acting gh login unknown, expected "${expected}": ${getErrorMessage(e)}`,
      { cause: e },
    );
  }
  if (got.toLowerCase() !== expected.toLowerCase())
    throw new GhAccountMismatchError(
      `acting gh login is "${got}", expected "${expected}"`,
    );
}

/** The git config key of the credential helper for github.com. */
const GIT_HELPER_KEY = 'credential.https://github.com.helper';

/** `bin` double-quoted for the shell git runs a `!` helper in. */
const shellQuote = (bin: string): string =>
  `"${bin.replace(/["\\$`]/g, '\\$&')}"`;

/**
 * Make the job's git children authenticate to github.com through gh, and
 * so with `GH_TOKEN`, whatever the host's git config says: git's
 * environment config (`GIT_CONFIG_COUNT`/`KEY_n`/`VALUE_n`, git 2.31+)
 * gets an empty helper, which clears any configured one, then
 * `!<gh> auth git-credential`. Entries already in the environment are
 * kept; ours are added once per process.
 */
function routeGitThroughGh(deps: Pick<GhIdentityDeps, 'bin' | 'env'>): void {
  const env = deps.env;
  const helper = `!${shellQuote(deps.bin)} auth git-credential`;
  const count = Number.parseInt(env.GIT_CONFIG_COUNT ?? '0', 10) || 0;
  for (let i = 0; i < count; i++)
    if (
      env[`GIT_CONFIG_KEY_${String(i)}`] === GIT_HELPER_KEY &&
      env[`GIT_CONFIG_VALUE_${String(i)}`] === helper
    )
      return;
  env[`GIT_CONFIG_KEY_${String(count)}`] = GIT_HELPER_KEY;
  env[`GIT_CONFIG_VALUE_${String(count)}`] = '';
  env[`GIT_CONFIG_KEY_${String(count + 1)}`] = GIT_HELPER_KEY;
  env[`GIT_CONFIG_VALUE_${String(count + 1)}`] = helper;
  env.GIT_CONFIG_COUNT = String(count + 2);
}

/**
 * Act as `login` from now on in this process: read its stored token
 * (`gh auth token --user <login>`, which never changes the active
 * account), set `GH_TOKEN` to it for every later `gh` and `git` child
 * process, point git's github.com credential helper at gh so git uses that
 * token too (`routeGitThroughGh`), then
 * {@link verifyActingAccount}. Call it wherever a job used to run
 * `gh auth switch`.
 *
 * @throws GhAccountMismatchError when `gh` holds no token for `login` or
 *   the token acts as another login.
 * @throws GhUnavailableError when GitHub stays unavailable.
 */
export function actAs(deps: GhIdentityDeps, login: string): void {
  // The lookup must not see a token set for an earlier login.
  delete deps.env.GH_TOKEN;
  let token: string;
  try {
    token = deps.gh(['auth', 'token', '--user', login]).out.trim();
  } catch (e) {
    throw new GhAccountMismatchError(
      `no stored gh login for "${login}": ${getErrorMessage(e)}`,
      { cause: e },
    );
  }
  if (!token)
    throw new GhAccountMismatchError(
      `no stored gh login for "${login}": gh auth token printed nothing`,
    );
  deps.env.GH_TOKEN = token;
  routeGitThroughGh(deps);
  verifyActingAccount(deps, login);
}
