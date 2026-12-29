import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type GitHubWorld,
  githubWorld,
} from './lib/github-deps.test-helper.js';
import { syncRepos } from './sync-repos.js';

let w: GitHubWorld;
let repoDir: string;
let metaDir: string;

/**
 * A mirror of acme/app checked out on `main`; the registry now says `dev`.
 * `git` answers `rev-parse` with `main`; `fail` makes matching calls throw;
 * a clone creates its target directory with a marker file.
 */
const world = (fail: (args: string[]) => boolean = () => false) => {
  w = githubWorld();
  const base = path.join(w.dir, 'content', 'github', 'acme', 'app');
  repoDir = path.join(base, 'repo');
  metaDir = path.join(base, '.meta');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'stale.txt'), 'old');
  fs.mkdirSync(metaDir);
  fs.writeFileSync(path.join(metaDir, 'meta.json'), '{}');
  fs.writeFileSync(
    w.deps.registryPath,
    JSON.stringify({ repos: { 'acme/app': { defaultBranch: 'dev' } } }),
  );
  w.runner.client.setItem(
    'github',
    'repos-sync',
    'acme/app',
    JSON.stringify({ lastSyncedAt: null, defaultBranch: 'main' }),
  );
  const record = w.deps.run;
  w.deps.run = (cmd, args) => {
    record(cmd, args);
    if (fail(args)) throw new Error(`git ${args.join(' ')} failed`);
    if (args.includes('rev-parse')) return 'main\n';
    if (args[0] === 'clone') {
      const dir = args.at(-1) ?? '';
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'fresh.txt'), args.join(' '));
    }
    return '';
  };
};
const git = () =>
  w.runCalls.filter((c) => c[0] === 'git').map((c) => c.slice(1).join(' '));
const stored = () =>
  JSON.parse(
    w.runner.items.get('github|repos-sync')?.get('acme/app') ?? '{}',
  ) as Record<string, unknown>;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  w.cleanup();
});

describe('syncRepos when the default branch changed (#48)', () => {
  it(
    'clones afresh beside the mirror and swaps it in when the update fails, keeping .meta/',
    {
      meta: {
        harm: 'data-loss',
        catches: 'Cloning a repo again deletes the summaries stored beside it.',
      },
    },
    () => {
      world((args) => args.includes('checkout'));
      syncRepos(w.deps);
      expect(git().at(-1)).toBe(
        `clone --depth 1 --branch dev https://github.com/acme/app.git ${repoDir}.fresh`,
      );
      expect(fs.existsSync(path.join(repoDir, 'fresh.txt'))).toBe(true);
      expect(fs.existsSync(path.join(repoDir, 'stale.txt'))).toBe(false);
      expect(fs.existsSync(`${repoDir}.fresh`)).toBe(false);
      expect(fs.existsSync(`${repoDir}.old`)).toBe(false);
      expect(fs.readFileSync(path.join(metaDir, 'meta.json'), 'utf8')).toBe(
        '{}',
      );
      expect(stored()).not.toHaveProperty('lastError');
    },
  );

  it(
    'keeps the old mirror, records the error and fails the run when the fresh clone fails too',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The old copy of a repo is deleted although the new clone failed.',
      },
    },
    () => {
      world((args) => args.includes('checkout') || args[0] === 'clone');
      expect(() => {
        syncRepos(w.deps);
      }).toThrow('[repo-sync] 1 of 1 repos failed to sync');
      expect(fs.existsSync(path.join(repoDir, 'stale.txt'))).toBe(true);
      expect(fs.existsSync(`${repoDir}.fresh`)).toBe(false);
      expect(stored()).toMatchObject({
        defaultBranch: 'dev',
        lastError: expect.stringContaining('clone') as unknown,
      });
    },
  );

  it(
    'puts the old mirror back when the fresh one cannot be moved into place (#61 review)',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The new copy cannot be put in place, and the old one is gone as well.',
      },
    },
    () => {
      world((args) => args.includes('checkout'));
      const rename = fs.renameSync.bind(fs);
      vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (String(from).endsWith('.fresh')) throw new Error('EPERM: locked');
        rename(from, to);
      });
      expect(() => {
        syncRepos(w.deps);
      }).toThrow('[repo-sync] 1 of 1 repos failed to sync');
      expect(fs.existsSync(path.join(repoDir, 'stale.txt'))).toBe(true);
      expect(fs.existsSync(`${repoDir}.old`)).toBe(false);
      expect(fs.existsSync(`${repoDir}.fresh`)).toBe(false);
      expect(stored()).toMatchObject({
        lastError: expect.stringContaining('EPERM') as unknown,
      });
    },
  );
});
