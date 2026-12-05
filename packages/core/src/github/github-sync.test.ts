/**
 * Tests for the GitHub repo and issue syncs with injected collaborators:
 * a scripted `gh`, a recording command runner, the in-memory runner and a
 * temp archive.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildRegistry } from './build-registry.js';
import { drainCollabs } from './drain-collabs.js';
import { githubJobDeps } from './lib/github-deps.js';
import {
  GH_NOW,
  type GitHubWorld,
  githubWorld,
} from './lib/github-deps.test-helper.js';
import { pollCollabs } from './poll-collabs.js';
import { BATCH_SIZE as ISSUE_BATCH, syncIssues } from './sync-issues.js';
import { BATCH_SIZE, syncRepos } from './sync-repos.js';
import { watchNotifications } from './watch.js';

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

describe('every GitHub job', () => {
  it('skips when the gh config directory is missing', async () => {
    fs.rmSync(w.deps.configDir, { recursive: true });
    syncRepos(w.deps);
    await syncIssues(w.deps);
    buildRegistry(w.deps);
    pollCollabs({}, w.deps);
    drainCollabs({}, w.deps);
    watchNotifications(w.deps);
    expect(
      logs.filter((l) => l === '[skip] GitHub CLI config not configured'),
    ).toHaveLength(6);
    expect(w.ghCalls).toEqual([]);
  });
});

describe('syncRepos', () => {
  it('seeds unarchived repos, clones new ones and pulls existing clones', () => {
    writeRegistry({
      'acme/one': { defaultBranch: 'dev' },
      'acme/two': {},
      'acme/old': { isArchived: true },
    });
    fs.mkdirSync(path.join(w.dir, 'content', 'github', 'acme', 'two', 'repo'), {
      recursive: true,
    });
    syncRepos(w.deps);
    expect(logs).toContain('[repo-sync] seeding 2 repos');
    expect(w.ghCalls[0]).toEqual(['auth', 'token', '--user', 'acme']);
    expect(w.deps.env.GH_TOKEN).toBe('tok-acme');
    const clone = w.runCalls.find((c) => c[1] === 'clone');
    expect(clone).toContain('dev');
    expect(w.runCalls.some((c) => c.includes('reset'))).toBe(true);
    expect(item('github', 'repos-sync', 'acme/one')).toEqual({
      lastSyncedAt: GH_NOW,
      defaultBranch: 'dev',
    });
    expect(logs).toContain(
      '[repo-sync] end ' + GH_NOW + ' - batch 2/2, 0 errors',
    );
  });

  it('adds repos new to the registry, records a failed sync and fails the run (#48)', () => {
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
    expect(BATCH_SIZE).toBe(15);
  });
});

describe('syncRepos empty repositories (#90)', () => {
  /** `git ls-remote --heads` reports no branch for these repos. */
  const emptyRepos = (...repos: string[]) => {
    const run = w.deps.run;
    w.deps.run = (cmd, args) => {
      const out = run(cmd, args);
      const empty =
        args[0] === 'ls-remote' &&
        repos.some((r) => args.includes(`https://github.com/${r}.git`));
      return empty ? '' : out;
    };
  };

  it('skips a repo with no branch without failing the run, and clones the rest', () => {
    writeRegistry({ 'acme/empty': {}, 'acme/full': {} });
    emptyRepos('acme/empty');
    syncRepos(w.deps);
    expect(logs).toContain('[repo-sync] skip acme/empty: empty repository');
    const clones = w.runCalls.filter((c) => c[1] === 'clone');
    expect(clones).toHaveLength(1);
    expect(clones[0]).toContain('https://github.com/acme/full.git');
    expect(item('github', 'repos-sync', 'acme/empty')).toEqual({
      lastSyncedAt: GH_NOW,
      defaultBranch: 'main',
      skipped: 'empty repository',
    });
    expect(logs).toContain(
      '[repo-sync] end ' + GH_NOW + ' - batch 2/2, 0 errors',
    );
  });

  it('clones the repo once it has a branch, clearing the skip', () => {
    writeRegistry({ 'acme/empty': {} });
    emptyRepos('acme/empty');
    syncRepos(w.deps);
    w.deps.run = githubWorld().deps.run;
    syncRepos(w.deps);
    expect(item('github', 'repos-sync', 'acme/empty')).toEqual({
      lastSyncedAt: GH_NOW,
      defaultBranch: 'main',
    });
  });

  it('checks for branches only before a first clone, never for an existing mirror', () => {
    writeRegistry({ 'acme/two': {} });
    fs.mkdirSync(path.join(w.dir, 'content', 'github', 'acme', 'two', 'repo'), {
      recursive: true,
    });
    syncRepos(w.deps);
    expect(w.runCalls.some((c) => c[1] === 'ls-remote')).toBe(false);
  });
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

  it('stores issues with history, searches from the last sync and records errors', async () => {
    writeRegistry({ 'acme/one': {}, 'acme/bad': {} });
    let title = 'first';
    w = githubWorld((args) => {
      if (args.includes('acme/bad')) return new Error('search failed');
      return [issue(1, title)];
    });
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
      logs.push(a.map(String).join(' '));
    });
    fs.writeFileSync(
      w.deps.registryPath,
      JSON.stringify({ repos: { 'acme/one': {}, 'acme/bad': {} } }),
    );
    await syncIssues(w.deps);
    const file = path.join(
      w.dir,
      'content',
      'github',
      'acme',
      'one',
      'issues',
      '1.json',
    );
    const first = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      current: Record<string, unknown>;
      meta: { version: number };
    };
    expect(first.current).toMatchObject({
      title: 'first',
      labels: ['bug', 'p1'],
      assignees: ['jane'],
      body: '',
      comments: 0,
    });
    expect(item('github', 'issues-sync', 'acme/bad')).toMatchObject({
      lastError: 'search failed',
    });

    title = 'second';
    await syncIssues(w.deps);
    const second = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      current: { title: string };
      history: unknown[];
      meta: { version: number };
    };
    expect(second.current.title).toBe('second');
    expect(second.history).toHaveLength(1);
    expect(second.meta.version).toBe(2);
    const search = w.ghCalls.filter((c) => c.includes('acme/one')).at(-1);
    expect(search).toContain('>=2026-04-01');
    expect(ISSUE_BATCH).toBe(10);
  });

  it('drops issue-sync items that left the registry, unless it lists no repos (#81)', async () => {
    w.runner.client.setItem(
      'github',
      'issues-sync',
      'acme/gone',
      JSON.stringify({ lastSyncedAt: null, issueCount: 0 }),
    );
    await syncIssues(w.deps);
    expect(logs).toContain(
      '[issues-sync] registry lists no repos; not pruning',
    );
    expect(w.runner.items.get('github|issues-sync')?.has('acme/gone')).toBe(
      true,
    );
    writeRegistry({ 'acme/one': {} });
    await syncIssues(w.deps);
    expect(logs).toContain(
      '[issues-sync] dropping acme/gone (no longer in the registry)',
    );
    expect(w.runner.items.get('github|issues-sync')?.has('acme/gone')).toBe(
      false,
    );
    w.runner.client.setItem('github', 'issues-sync', 'partner/x', '{}');
    fs.writeFileSync(
      w.deps.registryPath,
      JSON.stringify({ repos: { 'acme/one': {} }, failedScopes: ['partner'] }),
    );
    await syncIssues(w.deps);
    expect(logs).toContain(
      '[issues-sync] keeping partner/x: partner could not be listed this time',
    );
  });

  it('fails, storing nothing, when gh holds no login for the account (#59, #90)', async () => {
    writeRegistry({ 'acme/one': {} });
    w.forgetLogin('acme');
    await expect(syncIssues(w.deps)).rejects.toThrow(
      'no stored gh login for "acme"',
    );
    expect(w.ghCalls).toEqual([['auth', 'token', '--user', 'acme']]);
    expect(w.runner.items.get('github|issues-sync')).toBeUndefined();
  });

  it('treats an empty result as no issues', async () => {
    writeRegistry({ 'acme/one': {} });
    w.deps.gh = (args) => ({
      ok: true,
      status: 0,
      out: args[1] === 'user' ? 'acme' : '[]',
      err: '',
    });
    await syncIssues(w.deps);
    expect(item('github', 'issues-sync', 'acme/one')).toEqual({
      lastSyncedAt: GH_NOW,
      issueCount: 0,
    });
  });
});

describe('githubJobDeps', () => {
  it('resolves the gh settings from config and sets GH_CONFIG_DIR', () => {
    const live = githubJobDeps();
    expect(process.env.GH_CONFIG_DIR).toBe(live.configDir);
    expect(path.basename(live.registryPath)).toMatch(/registry/);
    expect(live.now()).toMatch(/^\d{4}-/);
  });
});
