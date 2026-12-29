import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeRunnerClient } from '../../lib/fake-runner-client.test-helper.js';
import { type RoundRobinLog, seedRoundRobin } from './github-deps.js';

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
  it(
    'keeps the items of an owner build-registry could not list this time (#81)',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          "An owner's repos are no longer synced after GitHub was down once.",
      },
    },
    () => {
      const t = tracking('acme/a', 'partner/x', 'Partner/y', 'acme/gone');
      t.seed({ 'acme/a': {} }, ['partner']);
      expect(t.keysNow().sort()).toEqual(['Partner/y', 'acme/a', 'partner/x']);
      expect(logs).toEqual([
        'keeping Partner/y (Partner)',
        'dropping acme/gone',
        'keeping partner/x (partner)',
      ]);
    },
  );

  it.each([
    ['an empty registry', {}],
    ['a registry of archived repos only', { 'acme/a': { isArchived: true } }],
  ])(
    'prunes nothing from %s',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'An empty list of repos ends the sync of all of them.',
      },
    },
    (_name, repos) => {
      const t = tracking('acme/a', 'acme/b');
      t.seed(repos);
      expect(t.keysNow()).toEqual(['acme/a', 'acme/b']);
      expect(logs).toEqual(['empty registry']);
    },
  );
});
