/**
 * The `google-drive-mirror-folder` runnable: an empty config skips, a
 * partial one fails registration naming the job, every gog call is
 * read-only, and the run ends with JR_RESULT and its exit code.
 */

import fs from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseJobConfig } from '../runnables/job-config.js';
import { createDriveClient } from './lib/drive-client.js';
import { mirrorFolderConfigSchema } from './lib/mirror/config.js';
import {
  FakeState,
  tempRoot,
  tree,
} from './lib/mirror/fake-mirror.test-helper.js';
import { FOLDER_MIME } from './lib/types.js';
import mirrorFolderRunnable, {
  mirrorFolder,
  type MirrorFolderDeps,
  mirrorFolderDeps,
} from './mirror-folder.js';

const flags = { live: true, full: false, allowMassDelete: false };

/** A gog that answers the mirror's calls for a root with `names` as files. */
const fakeGog =
  (calls: string[][], names = ['a.txt']) =>
  (args: string[]): string => {
    calls.push(args);
    const cmd = args.slice(4, 6).join(' ');
    if (cmd === 'drive raw')
      return JSON.stringify({
        id: 'ROOT',
        name: 'Root',
        mimeType: FOLDER_MIME,
      });
    if (cmd === 'drive changes') return JSON.stringify({ startPageToken: '7' });
    if (cmd === 'drive ls')
      return JSON.stringify({
        files: names.map((name, i) => ({
          id: `F${String(i + 1)}`,
          name,
          mimeType: 'text/plain',
          parents: ['ROOT'],
          modifiedTime: 't',
        })),
      });
    const out = args[args.indexOf('--out') + 1] ?? '';
    fs.writeFileSync(out, 'x');
    return JSON.stringify({ path: out });
  };

const deps = (
  state: FakeState,
  lines: string[],
  calls: string[][],
): MirrorFolderDeps => ({
  client: (account) => createDriveClient(account, fakeGog(calls)),
  runner: () => Object.assign(state, { close: () => undefined }),
  onSigterm: () => undefined,
  startedAt: () => 0,
  now: () => new Date('2026-12-14T00:00:00Z'),
  clock: () => 0,
  log: (l) => lines.push(l),
});

afterEach(() => {
  process.exitCode = undefined;
});

describe('google-drive-mirror-folder', () => {
  it('is declared with its config schema', () => {
    expect(mirrorFolderRunnable.id).toBe('google-drive-mirror-folder');
    expect(mirrorFolderRunnable.configSchema).toBe(mirrorFolderConfigSchema);
  });

  it('skips with one line when the mirror is not configured', async () => {
    const lines: string[] = [];
    const state = new FakeState();
    await mirrorFolder(
      flags,
      'google-drive-mirror-x',
      {},
      deps(state, lines, []),
    );
    expect(lines).toEqual([
      '[skip] google-drive-mirror-x: no mirror configured (jobs.google-drive-mirror-x.config)',
    ]);
    expect(state.data.size).toBe(0);
  });

  it('fails registration naming the job when the config is partial', () => {
    const r = parseJobConfig({
      jobId: 'google-drive-mirror-x',
      runnableId: 'google-drive-mirror-folder',
      schema: mirrorFolderConfigSchema,
      deltas: { 'google-drive-mirror-x': { config: { rootFolderId: '1AbC' } } },
    });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.problem).toMatch(
      /job "google-drive-mirror-x".*localRoot/s,
    );
    expect(
      parseJobConfig({
        jobId: 'google-drive-mirror-folder',
        runnableId: 'google-drive-mirror-folder',
        schema: mirrorFolderConfigSchema,
        deltas: {},
      }),
    ).toEqual({ ok: true, config: {} });
  });

  it('runs read-only gog calls and ends with JR_RESULT', async () => {
    const lines: string[] = [];
    const calls: string[][] = [];
    const state = new FakeState();
    const root = tempRoot();
    await mirrorFolder(
      flags,
      'google-drive-mirror-x',
      {
        rootFolderId: 'ROOT',
        account: 'a@x.com',
        localRoot: root,
        budgetMs: 1000,
      },
      deps(state, lines, calls),
    );
    expect(tree(root)).toEqual(['a.txt']);
    expect(calls.length).toBeGreaterThan(3);
    for (const c of calls)
      expect(c.slice(0, 4)).toEqual([
        '--readonly',
        '--no-input',
        '--account',
        'a@x.com',
      ]);
    expect(lines[0]).toBe('google-drive-mirror-x');
    expect(lines.at(-1)).toBe(
      'JR_RESULT:{"meta":"google-drive-mirror-x live mode=full new=1 updated=0 moved=0 deleted=0 deferred=0 failed=0 parked=0 pending=0 refused=0"}',
    );
    expect(process.exitCode).toBe(0);
  });

  it('takes a SIGTERM that arrives mid-download before the next one, deferring the rest', async () => {
    const lines: string[] = [];
    const root = tempRoot();
    let onTerm = (): void => undefined;
    // The signal is delivered as a macrotask while gog blocks the thread.
    const gog = fakeGog([], ['a.txt', 'b.txt', 'c.txt']);
    await mirrorFolder(
      flags,
      'google-drive-mirror-x',
      { rootFolderId: 'ROOT', account: 'a@x.com', localRoot: root },
      {
        ...deps(new FakeState(), lines, []),
        client: (account) =>
          createDriveClient(account, (args) => {
            if (args.includes('--out')) setImmediate(onTerm);
            return gog(args);
          }),
        onSigterm: (handler) => {
          onTerm = handler;
        },
      },
    );
    expect(lines).toContain(
      'SIGTERM: finishing the current download, then stopping',
    );
    expect(lines).toContain('NEW a.txt');
    expect(lines).toContain('DEFERRED b.txt');
    expect(lines).toContain('DEFERRED c.txt');
    expect(tree(root)).toEqual(['a.txt']);
  });
});

describe('live wiring', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds a Drive client, clocks, a SIGTERM hook and a console log', () => {
    const deps = mirrorFolderDeps();
    expect(typeof deps.client('a@example.com').listChildren).toBe('function');
    const handler = (): void => undefined;
    deps.onSigterm(handler);
    expect(process.listeners('SIGTERM')).toContain(handler);
    process.removeListener('SIGTERM', handler);
    expect(deps.startedAt()).toBeLessThanOrEqual(deps.clock());
    expect(deps.now()).toBeInstanceOf(Date);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    deps.log('hello');
    expect(log).toHaveBeenCalledWith('hello');
  });

  it('the runnable skips a job with no mirror configured', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await mirrorFolderRunnable.run({ args: [], jobId: 'mirror-x', config: {} });
    expect(log).toHaveBeenCalledWith(
      '[skip] mirror-x: no mirror configured (jobs.mirror-x.config)',
    );
  });
});
