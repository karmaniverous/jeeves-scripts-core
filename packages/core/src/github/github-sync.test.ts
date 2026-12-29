import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type GitHubWorld,
  githubWorld,
} from './lib/github-deps.test-helper.js';
import { syncIssues } from './sync-issues.js';
import { syncRepos } from './sync-repos.js';

let w: GitHubWorld;
let logs: string[];

const writeRegistry = (repos: Record<string, unknown>) => {
  fs.writeFileSync(w.deps.registryPath, JSON.stringify({ repos }));
};
const item = (ns: string, key: string, k: string) =>
  JSON.parse(w.runner.items.get(`${ns}|${key}`)?.get(k) ?? '{}') as Record<
    string,
    unknown
  >;

beforeEach(() => {
  w = githubWorld();
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
    logs.push(a.map(String).join(' '));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  w.cleanup();
});

describe('syncRepos', () => {
  it(
    'adds repos new to the registry, records a failed sync and fails the run (#48)',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'A repo can no longer be fetched, and the job is recorded as ok.',
      },
    },
    () => {
      writeRegistry({ 'acme/one': {} });
      syncRepos(w.deps);
      writeRegistry({ 'acme/one': {}, 'acme/new': {} });
      const failing = githubWorld();
      w.deps.run = (cmd, args) => {
        if (
          args[0] === 'clone' &&
          args.includes('https://github.com/acme/new.git')
        )
          throw new Error('auth failed');
        return failing.deps.run(cmd, args);
      };
      expect(() => {
        syncRepos(w.deps);
      }).toThrow('[repo-sync] 1 of 2 repos failed to sync');
      failing.cleanup();
      expect(logs).toContain('[repo-sync] adding new repo: acme/new');
      expect(item('github', 'repos-sync', 'acme/one')).not.toHaveProperty(
        'lastError',
      );
      expect(item('github', 'repos-sync', 'acme/new')).toMatchObject({
        lastError: 'auth failed',
      });
    },
  );
});

describe('syncIssues', () => {
  const issue = (n: number, title = `t${String(n)}`) => ({
    number: n,
    title,
    state: 'OPEN',
    labels: [{ name: 'bug' }, 'p1'],
    assignees: [{ login: 'jane' }],
    createdAt: '2026-01-01',
    updatedAt: '2026-01-02',
    url: `https://github.com/acme/one/issues/${String(n)}`,
  });

  it(
    'searches from the last sync and keeps the earlier version of an issue',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'The search starts after the last sync, so changes since then are missing.',
      },
    },
    async () => {
      let title = 'first';
      w = githubWorld(() => [issue(1, title)]);
      writeRegistry({ 'acme/one': {} });
      await syncIssues(w.deps);
      title = 'second';
      await syncIssues(w.deps);
      expect(w.ghCalls.at(-1)).toContain('>=2026-04-01');
      const file = path.join(w.dir, 'content/github/acme/one/issues/1.json');
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({
        current: { title: 'second' },
        history: [{ patch: [{ path: '/title', value: 'first' }] }],
      });
    },
  );
});
