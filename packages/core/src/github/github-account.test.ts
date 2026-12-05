import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildRegistry } from './build-registry.js';
import { drainCollabs } from './drain-collabs.js';
import {
  GhAccountMismatchError,
  GhUnavailableError,
} from './lib/gh-identity.js';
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

  it('github-drain-collabs fails the item it was on, queues it again and leaves the rest pending', () => {
    w = githubWorld(() => []);
    w.pinLogin('jane');
    for (const name of ['a', 'b', 'c'])
      w.runner.client.enqueue('gh-collabs', {
        kind: 'repo',
        full_name: `acme/${name}`,
      });
    expect(() => {
      drainCollabs({}, w!.deps);
    }).toThrow(GhAccountMismatchError);
    const queue = w.runner.queues.get('gh-collabs') ?? [];
    const mismatch = 'acting gh login is "jane", expected "acme"';
    expect(
      queue.map((i) => [
        i.status,
        i.error,
        (i.payload as { full_name: string }).full_name,
      ]),
    ).toEqual([
      ['failed', mismatch, 'acme/a'],
      ['pending', undefined, 'acme/b'],
      ['pending', undefined, 'acme/c'],
      ['pending', undefined, 'acme/a'],
    ]);
  });

  it('github-drain-collabs also stops and queues the item again when GitHub stays unavailable (#90)', () => {
    w = githubWorld(() => []);
    w.pinLogin(new Error('gh: Server Error (HTTP 502)'));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    for (const name of ['a', 'b'])
      w.runner.client.enqueue('gh-collabs', {
        kind: 'repo',
        full_name: `acme/${name}`,
      });
    expect(() => {
      drainCollabs({}, w!.deps);
    }).toThrow(GhUnavailableError);
    const queue = w.runner.queues.get('gh-collabs') ?? [];
    expect(
      queue.map((i) => [
        i.status,
        (i.payload as { full_name: string }).full_name,
      ]),
    ).toEqual([
      ['failed', 'acme/a'],
      ['pending', 'acme/b'],
      ['pending', 'acme/a'],
    ]);
  });

  /** gh acts correctly as every login but the bot, which reports 'jane'. */
  const wrongBot = (world: GitHubWorld) => {
    const gh = world.deps.gh;
    let acting = '';
    world.deps.gh = (args, options) => {
      if (args[0] === 'auth') acting = args[3] ?? '';
      if (args.join(' ') === LOGIN_CALL.join(' ') && acting.endsWith('bot'))
        return { ok: true, status: 0, out: 'jane', err: '' };
      return gh(args, options);
    };
  };

  it.each([
    [
      'github-poll-collabs',
      (d: GitHubJobDeps) => {
        pollCollabs({}, d);
      },
    ],
    [
      'github-drain-collabs (invite)',
      (d: GitHubJobDeps) => {
        drainCollabs({}, d);
      },
    ],
  ])('%s checks the account after switching to the bot', (_id, job) => {
    w = githubWorld(() => []);
    w.runner.client.enqueue('gh-collabs', { kind: 'invite', id: 7 });
    wrongBot(w);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(() => {
      job(w!.deps);
    }).toThrow(/acting gh login is "jane", expected ".*bot"/);
    expect(w.ghCalls.some((c) => c.includes('PATCH'))).toBe(false);
  });
});
