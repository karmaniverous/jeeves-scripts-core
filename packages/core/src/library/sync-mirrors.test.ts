import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { run } from '@karmaniverous/jeeves';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { useTempConfig } from '../lib/temp-config.test-helper.js';
import { coreJobs, loadJob } from '../runnables/registry.js';
import { makeRepo } from './lib/library.test-helper.js';
import { listFiles } from './lib/stage.js';
import { libraryDeps, runMirrors } from './sync-mirrors.js';

const upstream = fs.mkdtempSync(path.join(os.tmpdir(), 'library-job-up-'));
const url = makeRepo(upstream, { 'docs/a.md': '# A', 'docs/b.md': '# B' });
const mirror = {
  id: 'docs',
  repo: 'acme/docs',
  subdir: 'docs',
  dest: 'library/docs',
};

const baseDir = useTempConfig({ library: { mirrors: [mirror] } });
const deps = () => ({ ...libraryDeps(), run, cloneUrl: () => url });

let logged: string[];
beforeEach(() => {
  logged = [];
  vi.spyOn(console, 'log').mockImplementation((l: string) => {
    logged.push(l);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(path.join(baseDir(), 'state'), { recursive: true, force: true });
  fs.rmSync(path.join(baseDir(), 'content'), { recursive: true, force: true });
});
afterAll(() => {
  fs.rmSync(upstream, { recursive: true, force: true });
});

/** The registered `library-sync-mirrors` runnable. */
const loadLibraryJob = async () => {
  const entry = coreJobs.find((e) => e.id === 'library-sync-mirrors');
  if (!entry) throw new Error('library-sync-mirrors is not registered');
  return { entry, job: await loadJob(entry) };
};

describe('library-sync-mirrors runnable', () => {
  it(
    'fails a configured run, not skips it, when the tools are not on PATH',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'A tool is missing on the machine, and the library is never updated without an error.',
      },
    },
    async () => {
      const { job } = await loadLibraryJob();
      vi.stubEnv('PATH', '');
      // The launcher runs the body (exit 1 on its throw); doctor reports it.
      expect(await job.prerequisite?.({ args: [] })).toBe(true);
      expect(await job.doctorCheck?.({ args: [] })).toMatch(
        /^git and rsync not found on PATH/,
      );
      expect(() => job.run({ args: [] })).toThrow(
        /^git and rsync not found on PATH/,
      );
    },
  );

  it(
    'dry run by default: reads the config, mirrors into the stage only',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'The job changes the library without having been told to with --live.',
      },
    },
    () => {
      runMirrors({}, deps());
      const root = path.join(baseDir(), 'state', 'library', 'docs');
      expect(listFiles(path.join(root, 'stage')).sort()).toEqual([
        'a.md',
        'b.md',
      ]);
      expect(fs.existsSync(path.join(baseDir(), 'content'))).toBe(false);
      expect(logged).toContain(
        '[library-sync-mirrors] DRY RUN: pass --live to write',
      );
    },
  );
});
