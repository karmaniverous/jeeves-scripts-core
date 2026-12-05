/**
 * @module github/lib/github-deps
 *
 * What the GitHub runnables read and call: the gh settings (config dir,
 * binary, account, bot user), the archive paths, `gh` and command runners,
 * the runner client and the clock; the live values are resolved from
 * the instance config when a runnable runs (never at import), which is
 * also when `GH_CONFIG_DIR` is set for the `gh` child processes. Which
 * login a job acts as is in `gh-identity`. Also the round-robin batch over
 * a registry kept in runner state items, shared by the repo and issue
 * syncs, which drops items that left the registry (#81).
 */

import fs from 'node:fs';

import {
  argOptional,
  nowIso,
  type ParsedArgs,
  run,
  sleepAsync,
  sleepMs,
} from '@karmaniverous/jeeves';
import {
  getRunnerClient,
  type RunnerClient,
} from '@karmaniverous/jeeves-runner';

import { getBasePathForGitHubOrg } from '../../config/index.js';
import { constants } from '../../lib/constants.js';
import { gh, type GhResult, setupGhConfig } from '../../lib/gh.js';

/** A runner client as the GitHub jobs use it. */
export type GitHubRunner = Pick<
  RunnerClient,
  | 'getState'
  | 'setState'
  | 'countItems'
  | 'setItem'
  | 'getItem'
  | 'deleteItem'
  | 'listItemKeys'
  | 'enqueue'
  | 'dequeue'
  | 'done'
  | 'fail'
  | 'close'
>;

/** The GitHub runnables' collaborators. */
export interface GitHubJobDeps {
  /** `GH_CONFIG_DIR`; the jobs skip when it does not exist. */
  configDir: string;
  /** The `gh` binary. */
  bin: string;
  /** `integrations.gh.account`. */
  account: string;
  /** `integrations.gh.botUser`. */
  botUser: string;
  /** `{contentDir}/github`. */
  githubDir: string;
  /** The repo registry file. */
  registryPath: string;
  /** The silo base path of an owner. */
  orgBase: (owner: string) => string;
  /** Run `gh` with structured output. */
  gh: (args: string[], options?: { allowFail?: boolean }) => GhResult;
  /** Run a command (git); throws on failure. */
  run: (cmd: string, args: string[]) => string;
  /**
   * The environment `gh` and `run` children inherit (`process.env`);
   * `actAs` sets `GH_TOKEN` in it (#90).
   */
  env: NodeJS.ProcessEnv;
  /** Synchronous wait (identity-check retries). */
  pause: (ms: number) => void;
  /** Runner state, items and queues. */
  runner: () => GitHubRunner;
  /** ISO timestamp. */
  now: () => string;
  /** Delay between rate-limited calls. */
  sleep: (ms: number) => Promise<void>;
}

/** The live collaborators, from config; sets `GH_CONFIG_DIR`. */
export const githubJobDeps = (): GitHubJobDeps => {
  setupGhConfig();
  const c = constants();
  return {
    configDir: c.GH_CONFIG_DIR,
    bin: c.GH_BIN,
    account: c.GH_ACCOUNT,
    botUser: c.GH_BOT_USER,
    githubDir: c.GITHUB_DIR,
    registryPath: c.GITHUB_REGISTRY_PATH,
    orgBase: getBasePathForGitHubOrg,
    gh,
    run: (cmd, args) => run(cmd, args),
    env: process.env,
    pause: sleepMs,
    runner: () => getRunnerClient(),
    now: nowIso,
    sleep: sleepAsync,
  };
};

/**
 * Whether the gh config directory exists; logs the skip line every GitHub
 * job prints when it does not.
 */
export function ghReady(deps: Pick<GitHubJobDeps, 'configDir'>): boolean {
  if (fs.existsSync(deps.configDir)) return true;
  console.log('[skip] GitHub CLI config not configured');
  return false;
}

/** The collaborator jobs' flags. */
export const collabFlags = {
  owner: argOptional('--owner', {
    description: 'Repository owner (default: the gh account)',
  }),
  botUser: argOptional('--botUser', {
    description: 'Bot user to invite (default: the configured bot user)',
  }),
};

/** The collaborator jobs' `--owner` and `--botUser` (default: the gh account and bot user). */
export const collabArgs = (
  flags: Partial<ParsedArgs<typeof collabFlags>>,
  deps: Pick<GitHubJobDeps, 'account' | 'botUser'>,
): { owner: string; botUser: string } => ({
  owner: flags.owner ?? deps.account,
  botUser: flags.botUser ?? deps.botUser,
});

/** GET a REST endpoint through `gh api`; `null` for an empty body. */
export const ghApiVia = (
  deps: Pick<GitHubJobDeps, 'gh'>,
  endpoint: string,
): unknown => {
  const { out } = deps.gh(['api', endpoint]);
  return out ? (JSON.parse(out) as unknown) : null;
};

/** The registry file shape the syncs read. */
export interface RepoRegistry {
  repos: Record<string, { defaultBranch?: string; isArchived?: boolean }>;
  /** Owners `build-registry` failed to list this time; their repos are missing. */
  failedScopes?: string[];
}

/** The never-synced timestamp. */
export const NEVER = '1970-01-01T00:00:00Z';

/** The log lines {@link seedRoundRobin} prints. */
export interface RoundRobinLog {
  seeding: (n: number) => string;
  adding: (key: string) => string;
  dropping: (key: string) => string;
  /** Printed instead of dropping an item whose owner failed to list. */
  keeping: (key: string, owner: string) => string;
  /** Printed instead of pruning when the registry lists no repo. */
  emptyRegistry: () => string;
}

/**
 * Keep the round-robin items in step with the registry: every unarchived
 * repo not yet tracked is added with `initial(key)` (logged as seeding when
 * nothing was tracked, else as an addition), and every tracked item that is
 * no longer an unarchived registry repo (deleted, renamed, archived or out
 * of reach) is dropped, so it stops failing every pass (#81). Two guards
 * keep a bad registry from pruning what is still there: a registry with
 * no unarchived repo (missing, unreadable or built during an outage)
 * prunes nothing, and an item whose owner is in `failedScopes` (an org a
 * temporary failure kept `build-registry` from listing this time) is kept. No age
 * limit is needed: a stale registry still lists the older repos, so it
 * prunes less, not more. No per-run cap either: with those guards, what is
 * dropped is what the registry reports gone, and a cap would only keep
 * those failing for more runs. Dropping only stops the sync: the mirror or archive on disk
 * stays, and a repo that comes back is tracked again on the next run.
 */
export function seedRoundRobin(
  client: GitHubRunner,
  ns: string,
  stateKey: string,
  registry: RepoRegistry,
  initial: (key: string) => Record<string, unknown>,
  log: RoundRobinLog,
): void {
  const keys = Object.keys(registry.repos).filter(
    (k) => !registry.repos[k]?.isArchived,
  );
  const fresh = client.countItems(ns, stateKey) === 0;
  if (fresh) console.log(log.seeding(keys.length));
  const tracked = new Set(client.listItemKeys(ns, stateKey));
  for (const key of keys) {
    if (tracked.has(key)) continue;
    if (!fresh) console.log(log.adding(key));
    client.setItem(ns, stateKey, key, JSON.stringify(initial(key)));
  }
  if (keys.length === 0) {
    if (tracked.size > 0) console.log(log.emptyRegistry());
    return;
  }
  const live = new Set(keys);
  const failed = new Set(
    (registry.failedScopes ?? []).map((o) => o.toLowerCase()),
  );
  for (const key of [...tracked].sort()) {
    if (live.has(key)) continue;
    const owner = key.split('/')[0] ?? '';
    if (failed.has(owner.toLowerCase())) {
      console.log(log.keeping(key, owner));
      continue;
    }
    console.log(log.dropping(key));
    client.deleteItem(ns, stateKey, key);
  }
}

/** The `size` least recently synced items, oldest first, with their stored values. */
export function oldestBatch(
  client: GitHubRunner,
  ns: string,
  stateKey: string,
  size: number,
): { key: string; lastSyncedAt: string; value: Record<string, unknown> }[] {
  return client
    .listItemKeys(ns, stateKey)
    .map((key) => {
      const value = JSON.parse(
        client.getItem(ns, stateKey, key) ?? '{}',
      ) as Record<string, unknown>;
      const last = value.lastSyncedAt;
      return {
        key,
        lastSyncedAt: typeof last === 'string' ? last : NEVER,
        value,
      };
    })
    .sort((a, b) => a.lastSyncedAt.localeCompare(b.lastSyncedAt))
    .slice(0, size);
}
