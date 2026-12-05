/**
 * Tests for the round-robin registry tracking shared by the repo and issue
 * syncs (`seedRoundRobin`): seeding, additions, pruning of items that left
 * the registry (#81) and the empty-registry guard; and the repo sync
 * dropping stale items before it picks its batch.
 */

import fs from 'node:fs';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeRunnerClient } from '../../lib/fake-runner-client.test-helper.js';
import { syncRepos } from '../sync-repos.js';
import { type RoundRobinLog, seedRoundRobin } from './github-deps.js';
import { type GitHubWorld, githubWorld } from './github-deps.test-helper.js';

const NS = 'github';
const KEY = 'repos-sync';

const LOG: RoundRobinLog = {
  seeding: (n) => `seeding ${String(n)}`,
  adding: (key) => `adding ${key}`,
  dropping: (key) => `dropping ${key}`,
  keeping: (key, owner) => `keeping ${key} (${owner})`,
  emptyRegistry: () => 'empty registry',
};

let logs: string[];
beforeEach(() => {
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
    logs.push(a.map(String).join(' '));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A runner already tracking `keys`, and the seed function over it. */
const tracking = (...keys: string[]) => {
  const runner = fakeRunnerClient();
  for (const k of keys)
    runner.client.setItem(NS, KEY, k, '{"lastSyncedAt":null}');
  const seed = (
    repos: Record<string, { isArchived?: boolean }>,
    failedScopes?: string[],
  ) => {
    seedRoundRobin(
      runner.client,
      NS,
      KEY,
      { repos, ...(failedScopes ? { failedScopes } : {}) },
      () => ({ n: 1 }),
      LOG,
    );
  };
  const keysNow = () => [...(runner.items.get(`${NS}|${KEY}`)?.keys() ?? [])];
  return { seed, keysNow };
};

describe('seedRoundRobin', () => {
  it('seeds every unarchived repo when nothing is tracked', () => {
    const t = tracking();
    t.seed({ 'acme/a': {}, 'acme/b': {}, 'acme/old': { isArchived: true } });
    expect(t.keysNow().sort()).toEqual(['acme/a', 'acme/b']);
    expect(logs).toEqual(['seeding 2']);
  });

  it('adds new repos and drops items that left the registry (#81)', () => {
    const t = tracking('acme/a', 'acme/gone', 'other/revoked');
    t.seed({ 'acme/a': {}, 'acme/new': {} });
    expect(t.keysNow().sort()).toEqual(['acme/a', 'acme/new']);
    expect(logs).toEqual([
      'adding acme/new',
      'dropping acme/gone',
      'dropping other/revoked',
    ]);
  });

  it('keeps the items of an owner build-registry could not list this time (#81)', () => {
    const t = tracking('acme/a', 'partner/x', 'Partner/y', 'acme/gone');
    t.seed({ 'acme/a': {} }, ['partner']);
    expect(t.keysNow().sort()).toEqual(['Partner/y', 'acme/a', 'partner/x']);
    expect(logs).toEqual([
      'keeping Partner/y (Partner)',
      'dropping acme/gone',
      'keeping partner/x (partner)',
    ]);
  });

  it('drops an item whose repo is now archived', () => {
    const t = tracking('acme/a', 'acme/old');
    t.seed({ 'acme/a': {}, 'acme/old': { isArchived: true } });
    expect(t.keysNow()).toEqual(['acme/a']);
    expect(logs).toEqual(['dropping acme/old']);
  });

  it.each([
    ['an empty registry', {}],
    ['a registry of archived repos only', { 'acme/a': { isArchived: true } }],
  ])('prunes nothing from %s', (_name, repos) => {
    const t = tracking('acme/a', 'acme/b');
    t.seed(repos);
    expect(t.keysNow()).toEqual(['acme/a', 'acme/b']);
    expect(logs).toEqual(['empty registry']);
  });

  it('logs nothing for an empty registry when nothing is tracked', () => {
    const t = tracking();
    t.seed({});
    expect(t.keysNow()).toEqual([]);
    expect(logs).toEqual(['seeding 0']);
  });
});

describe('syncRepos pruning', () => {
  let w: GitHubWorld;
  beforeEach(() => {
    w = githubWorld();
  });
  afterEach(() => {
    w.cleanup();
  });

  const writeRegistry = (repos: Record<string, unknown>) => {
    fs.writeFileSync(w.deps.registryPath, JSON.stringify({ repos }));
  };
  const cloned = (repo: string) =>
    w.runCalls.some(
      (c) => c[1] === 'clone' && c.includes(`https://github.com/${repo}.git`),
    );

  it('drops stale items before the batch, so they are never synced again', () => {
    w.runner.client.setItem(
      'github',
      'repos-sync',
      'acme/deleted',
      JSON.stringify({ lastSyncedAt: null, defaultBranch: 'main' }),
    );
    writeRegistry({ 'acme/live': {} });
    syncRepos(w.deps);
    expect(logs).toContain(
      '[repo-sync] dropping acme/deleted (no longer in the registry)',
    );
    expect(cloned('acme/deleted')).toBe(false);
    expect(cloned('acme/live')).toBe(true);
    expect([
      ...(w.runner.items.get('github|repos-sync')?.keys() ?? []),
    ]).toEqual(['acme/live']);
  });

  it("keeps a failed scope's items and still syncs them", () => {
    w.runner.client.setItem(
      'github',
      'repos-sync',
      'partner/x',
      JSON.stringify({ lastSyncedAt: null, defaultBranch: 'main' }),
    );
    fs.writeFileSync(
      w.deps.registryPath,
      JSON.stringify({ repos: { 'acme/live': {} }, failedScopes: ['partner'] }),
    );
    syncRepos(w.deps);
    expect(logs).toContain(
      '[repo-sync] keeping partner/x: partner could not be listed this time',
    );
    expect(cloned('partner/x')).toBe(true);
  });

  it('keeps every item and syncs as before when the registry is missing', () => {
    w.runner.client.setItem(
      'github',
      'repos-sync',
      'acme/kept',
      JSON.stringify({ lastSyncedAt: null, defaultBranch: 'main' }),
    );
    syncRepos(w.deps);
    expect(logs).toContain('[repo-sync] registry lists no repos; not pruning');
    expect(cloned('acme/kept')).toBe(true);
  });
});
