/**
 * @module github/lib/github-deps.test-helper
 *
 * GitHub runnable collaborators for tests: a temp directory holding the gh
 * config dir and the archive, a scripted `gh` (answers by matching the
 * joined arguments), a recording command runner, the in-memory runner and
 * a fixed clock. `gh auth token --user <login>` answers `tok-<login>` (or
 * fails for a login `forgetLogin` removed), and `gh api user --jq .login`
 * reports the login whose token is in the world's `env.GH_TOKEN`;
 * `pinLogin` makes it report a fixed login (or fail) whatever the token.
 * `git ls-remote --heads` reports one branch. Test support only.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { fakeRunnerClient } from '../../lib/fake-runner-client.test-helper.js';
import type { GhResult } from '../../lib/gh.js';
import type { GitHubJobDeps } from './github-deps.js';

/** The fixed clock. */
export const GH_NOW = '2026-04-01T12:00:00.000Z';

/** A scripted answer: JSON body (stringified), or a failure. */
export type GhAnswer = unknown;

/** A test GitHub world. */
export interface GitHubWorld {
  dir: string;
  deps: GitHubJobDeps;
  runner: ReturnType<typeof fakeRunnerClient>;
  ghCalls: string[][];
  runCalls: string[][];
  /** Report this login (or fail with this error) from now on, whatever the token. */
  pinLogin: (login: string | Error) => void;
  /** `gh` holds no token for this login from now on. */
  forgetLogin: (login: string) => void;
  /** Make `login` the shared active `gh` account (what acts without a token). */
  setActiveLogin: (login: string) => void;
  cleanup: () => void;
}

/**
 * Build a world. `answer(args)` returns the body for a `gh` call
 * (`undefined`: empty output; an `Error`: a failed call).
 */
export function githubWorld(
  answer: (args: string[]) => GhAnswer = () => undefined,
  over: Partial<GitHubJobDeps> = {},
): GitHubWorld {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-'));
  const configDir = path.join(dir, 'gh-config');
  fs.mkdirSync(configDir);
  const githubDir = path.join(dir, 'content', 'github');
  fs.mkdirSync(githubDir, { recursive: true });
  const runner = fakeRunnerClient();
  const ghCalls: string[][] = [];
  const runCalls: string[][] = [];
  const env: NodeJS.ProcessEnv = over.env ?? {};
  const forgotten = new Set<string>();
  let pinned: string | Error | undefined;
  let active = over.account ?? 'acme';
  /** The login whose token is in `env`; the active login without one. */
  const acting = () =>
    env.GH_TOKEN?.startsWith('tok-') ? env.GH_TOKEN.slice(4) : active;
  const builtIn = (args: string[]): GhAnswer => {
    const call = args.join(' ');
    if (call === 'api user --jq .login') return pinned ?? acting();
    if (args[0] === 'auth' && args[1] === 'token') {
      const login = args[args.indexOf('--user') + 1] ?? '';
      return forgotten.has(login)
        ? new Error(`no oauth token found for ${login}`)
        : `tok-${login}`;
    }
    return answer(args);
  };
  const gh = (
    args: string[],
    options: { allowFail?: boolean } = {},
  ): GhResult => {
    ghCalls.push(args);
    const body = builtIn(args);
    if (body instanceof Error) {
      if (options.allowFail)
        return { ok: false, status: 1, out: '', err: body.message };
      throw body;
    }
    const out =
      body === undefined
        ? ''
        : typeof body === 'string'
          ? body
          : JSON.stringify(body);
    return { ok: true, status: 0, out, err: '' };
  };
  const deps: GitHubJobDeps = {
    configDir,
    bin: 'gh',
    account: 'acme',
    botUser: 'acme-bot',
    githubDir,
    registryPath: path.join(githubDir, 'registry.json'),
    orgBase: () => path.join(dir, 'content'),
    gh,
    run: (cmd, args) => {
      runCalls.push([cmd, ...args]);
      return args[0] === 'ls-remote' ? 'abc123\trefs/heads/main' : '';
    },
    env,
    pause: () => undefined,
    runner: () => runner.client,
    now: () => GH_NOW,
    sleep: () => Promise.resolve(),
    ...over,
  };
  return {
    dir,
    deps,
    runner,
    ghCalls,
    runCalls,
    pinLogin: (login) => {
      pinned = login;
    },
    forgetLogin: (login) => {
      forgotten.add(login);
    },
    setActiveLogin: (login) => {
      active = login;
    },
    cleanup: () => {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
