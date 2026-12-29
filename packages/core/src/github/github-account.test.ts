import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildRegistry } from './build-registry.js';
import { drainCollabs } from './drain-collabs.js';
import { GhAccountMismatchError } from './lib/gh-identity.js';
import type { GitHubJobDeps } from './lib/github-deps.js';
import {
  type GitHubWorld,
  githubWorld,
} from './lib/github-deps.test-helper.js';
import { pollCollabs } from './poll-collabs.js';
import { syncIssues } from './sync-issues.js';
import { syncRepos } from './sync-repos.js';
import { watchNotifications } from './watch.js';

let w: GitHubWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
  vi.restoreAllMocks();
});

const LOGIN_CALL = ['api', 'user', '--jq', '.login'];

/** Each job, run against a world; resolves or rejects as the job does. */
const jobs: [string, (deps: GitHubJobDeps) => unknown][] = [
  [
    'github-watch',
    (d) => {
      watchNotifications(d);
    },
  ],
  [
    'github-poll-collabs',
    (d) => {
      pollCollabs({}, d);
    },
  ],
  [
    'github-drain-collabs',
    (d) => {
      drainCollabs({}, d);
    },
  ],
  ['github-sync-issues', (d) => syncIssues(d)],
  [
    'github-build-registry',
    (d) => {
      buildRegistry(d);
    },
  ],
  [
    'github-sync-repos',
    (d) => {
      syncRepos(d);
    },
  ],
];

describe('GitHub jobs act through their own token (#90)', () => {
  it.each(jobs)(
    '%s never switches the shared gh account, whoever is active',
    {
      meta: {
        harm: 'access',
        catches:
          'A job leaves the machine signed in to GitHub as another account.',
      },
    },
    async (_id, job) => {
      w = githubWorld(() => []);
      // Another job (or a person) left a different login active.
      w.setActiveLogin('someone-else');
      w.runner.client.enqueue('gh-collabs', {
        kind: 'repo',
        full_name: 'acme/a',
      });
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      await job(w.deps);
      const all = [...w.ghCalls, ...w.runCalls.map((c) => c.slice(1))];
      expect(all.some((c) => c[0] === 'auth' && c[1] === 'switch')).toBe(false);
      expect(w.ghCalls).toContainEqual(['auth', 'token', '--user', 'acme']);
    },
  );
});

describe('GitHub jobs stop when gh acts as the wrong account (#59)', () => {
  it.each(jobs)(
    '%s fails after the switch and makes no further gh call',
    {
      meta: {
        harm: 'access',
        catches: 'A job goes on under the wrong GitHub account.',
      },
    },
    async (_id, job) => {
      w = githubWorld(() => []);
      w.pinLogin('jane');
      w.runner.client.enqueue('gh-collabs', {
        kind: 'repo',
        full_name: 'acme/a',
      });
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      await expect(
        (async () => {
          await job(w.deps);
        })(),
      ).rejects.toThrow(GhAccountMismatchError);
      expect(w.ghCalls.filter((c) => c[0] !== 'auth')).toEqual([LOGIN_CALL]);
    },
  );
});
