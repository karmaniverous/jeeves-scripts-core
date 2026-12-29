import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { jobDeltaSchema } from '../config/jobs-schema.js';
import { useTempConfig } from '../lib/temp-config.test-helper.js';
import { readCoreManifests } from '../runnables/manifest.js';
import {
  ACCOUNT,
  CONTENT,
  ORG,
  SOURCE,
  TARGET,
  useSyncFilesWorld,
} from './lib/file-sync-gh.test-helper.js';
import { syncFiles } from './sync-files.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-files-job-'));
fs.mkdirSync(path.join(root, 'github'));
fs.writeFileSync(path.join(root, SOURCE), CONTENT);

const delta = {
  files: [{ source: SOURCE, target: TARGET }],
  owners: [{ owner: ORG, type: 'org' as const }],
  account: ACCOUNT,
};

useTempConfig({
  paths: { scriptsDir: root },
  jobs: { 'github-sync-files': delta },
});

const world = useSyncFilesWorld();
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('github-sync-files job', () => {
  it(
    'ships disabled',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'An update switches the job on, and it starts writing to GitHub repos.',
      },
    },
    () => {
      const entry = readCoreManifests().find(
        (m) => m.id === 'github-sync-files',
      );
      expect(entry?.enabled).toBe(false);
    },
  );

  it(
    'reads the delta from the config and the sources from paths.scriptsDir; dry unless --live',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          'The job writes to GitHub repos without having been told to with --live.',
      },
    },
    () => {
      const w = world();
      syncFiles({}, undefined, () => w.deps);
      expect(w.writes()).toEqual([]);
      expect(console.log).toHaveBeenCalledWith(
        '[github-sync-files] DRY RUN: pass --live to write',
      );
      syncFiles({ live: true }, undefined, () => w.deps);
      expect(w.writes()).toEqual([
        expect.stringMatching(new RegExp(`^api /repos/${ORG}/stale/contents/`)),
      ]);
    },
  );
});

describe('the github-sync-files delta fields', () => {
  it.each([
    ['/etc/passwd', /source must be a relative path/],
    ['\\\\host\\share\\key', /source must be a relative path/],
    ['C:/Users/x/.config/gh/hosts.yml', /source must be a relative path/],
    ['c:key', /source must be a relative path/],
    ['../../.ssh/id_rsa', /source must not contain a \.\. segment/],
    ['github/../../x', /source must not contain a \.\. segment/],
    ['./', /source must name a file/],
  ])(
    'rejects files[].source %s',
    {
      meta: {
        harm: 'secrets',
        catches:
          'A file from outside the instance, such as a stored login, is copied into GitHub repos.',
      },
    },
    (source, message) => {
      const r = jobDeltaSchema.safeParse({ files: [{ source, target: 'a' }] });
      expect(r.error?.issues.map((i) => i.message).join('; ')).toMatch(message);
    },
  );
});
