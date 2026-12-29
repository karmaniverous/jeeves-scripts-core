import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { collect, collectDeps } from '../admin/collect-token-metrics.js';
import { regenDeps, regenerate } from '../admin/regenerate-token-metrics.js';
import {
  FakeDrive,
  FakeState,
} from '../google-drive/lib/mirror/fake-mirror.test-helper.js';
import { emptySummary } from '../google-drive/lib/summary.js';
import {
  mirrorFolder,
  mirrorFolderDeps,
} from '../google-drive/mirror-folder.js';
import { googleDriveSync, googleDriveSyncDeps } from '../google-drive/sync.js';
import {
  jiraTempDir,
  jiraTestDeps,
} from '../jira/lib/jira-deps.test-helper.js';
import { sortJiraBacklog } from '../jira/sort-backlog.js';
import { fakeFetch } from '../lib/fake-fetch.test-helper.js';
import { fakeRunnerClient } from '../lib/fake-runner-client.test-helper.js';
import fetchVideo from '../transcripts/fetch-video.js';

const ACCOUNT = 'jane@example.com';
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exit-code-'));
  process.exitCode = undefined;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

/** One failing run of each job whose own function sets the exit code. */
const FAILING: [id: string, run: () => Promise<void>][] = [
  [
    'admin-collect-token-metrics',
    () => collect(collectDeps(), () => Promise.resolve(2)),
  ],
  [
    'admin-regenerate-token-metrics without --from',
    () =>
      regenerate(
        {
          from: '',
          to: '',
          out: '',
          dryRun: true,
          allowPreUpgrade: false,
        },
        regenDeps(),
      ),
  ],
  [
    'jira-sort-backlog without a board',
    () =>
      sortJiraBacklog(
        { live: true },
        jiraTestDeps(
          jiraTempDir(),
          fakeFetch(() => ({ body: {} })),
          {
            boardId: undefined,
          },
        ),
      ),
  ],
  [
    'transcripts-fetch-video without a video',
    async () => {
      await fetchVideo.run({ args: [] });
    },
  ],
  [
    'google-drive-sync with an account that cannot be listed',
    () =>
      googleDriveSync(
        {
          live: false,
          account: ACCOUNT,
          domains: 'example.com',
          allowMassDelete: false,
          resetState: false,
          reconvert: false,
        },
        {
          ...googleDriveSyncDeps(),
          config: () => null,
          runner: () => fakeRunnerClient().client,
          onSigterm: () => undefined,
          runSyncs: () =>
            Promise.resolve([
              { ...emptySummary(ACCOUNT, false), enumerationErrors: ['down'] },
            ]),
        },
      ),
  ],
  [
    'google-drive-mirror-folder with a failed download',
    () => {
      const drive = new FakeDrive().file('F1', 'one.txt', 'ROOT');
      drive.failing.add('F1');
      return mirrorFolder(
        { live: true, full: false, allowMassDelete: false },
        'mirror-x',
        { rootFolderId: 'ROOT', account: ACCOUNT, localRoot: dir },
        {
          ...mirrorFolderDeps(),
          client: () => drive,
          runner: () =>
            Object.assign(new FakeState(), { close: () => undefined }),
          onSigterm: () => undefined,
        },
      );
    },
  ],
];

describe('a failed run', () => {
  it.each(FAILING)(
    'sets the exit code: %s',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'The job fails, but it is recorded as ok.',
      },
    },
    async (_id, run) => {
      await run();
      expect(process.exitCode).toBeGreaterThan(0);
    },
  );
});
