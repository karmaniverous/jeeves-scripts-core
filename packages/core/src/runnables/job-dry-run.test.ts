import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  harvest:
    vi.fn<(config: unknown, flags: { live: boolean }) => Promise<void>>(),
  status: vi.fn<(config: unknown, flags: { live: boolean }) => Promise<void>>(),
}));
vi.mock('../punch-list/harvest/run.js', () => ({ runHarvest: mocks.harvest }));
vi.mock('../punch-list/status/run.js', () => ({ runStatus: mocks.status }));
vi.mock('../punch-list/config.js', () => ({
  punchListConfig: () => ({
    slack: { account: 'default', channel: 'C000EXAMPLE1' },
  }),
}));

import {
  FakeDrive,
  FakeState,
} from '../google-drive/lib/mirror/fake-mirror.test-helper.js';
import {
  mirrorFolder,
  mirrorFolderDeps,
} from '../google-drive/mirror-folder.js';
import {
  googleDriveSync,
  type GoogleDriveSyncDeps,
  googleDriveSyncDeps,
} from '../google-drive/sync.js';
import { jiraBackfill } from '../jira/backfill.js';
import {
  jiraTempDir,
  jiraTestDeps,
} from '../jira/lib/jira-deps.test-helper.js';
import { fakeFetch } from '../lib/fake-fetch.test-helper.js';
import { fakeRunnerClient } from '../lib/fake-runner-client.test-helper.js';
import { linearBackfill } from '../linear/backfill.js';
import { fetchNotes } from '../meetings/fetch-notes.js';
import harvestJob from '../punch-list/harvest/job.js';
import statusJob from '../punch-list/status/job.js';

const ACCOUNT = 'jane@example.com';
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dry-run-'));
  process.exitCode = undefined;
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

async function* one(
  entity: Record<string, unknown>,
): AsyncGenerator<Record<string, unknown>> {
  await Promise.resolve();
  yield entity;
}

/** One dry run of each job; each resolves to whether it did real work. */
const DRY: [id: string, run: () => Promise<boolean>][] = [
  [
    'google-drive-sync',
    async () => {
      const runSyncs = vi.fn<GoogleDriveSyncDeps['runSyncs']>(() =>
        Promise.resolve([]),
      );
      await googleDriveSync(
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
          runSyncs,
        },
      );
      return runSyncs.mock.calls[0]?.[2].live ?? true;
    },
  ],
  [
    'google-drive-mirror-folder',
    async () => {
      const state = new FakeState();
      await mirrorFolder(
        { live: false, full: false, allowMassDelete: false },
        'mirror-x',
        { rootFolderId: 'ROOT', account: ACCOUNT, localRoot: dir },
        {
          ...mirrorFolderDeps(),
          client: () => new FakeDrive().file('F1', 'one.txt', 'ROOT'),
          runner: () => Object.assign(state, { close: () => undefined }),
          onSigterm: () => undefined,
        },
      );
      return state.data.size > 0 || fs.readdirSync(dir).length > 0;
    },
  ],
  [
    'punch-list-harvest',
    async () => {
      await harvestJob.run({ args: [] });
      return mocks.harvest.mock.calls[0]?.[1].live ?? true;
    },
  ],
  [
    'punch-list-refresh-status',
    async () => {
      await statusJob.run({ args: [] });
      return mocks.status.mock.calls[0]?.[1].live ?? true;
    },
  ],
  [
    'jira-backfill',
    async () => {
      const deps = jiraTestDeps(
        jiraTempDir(),
        fakeFetch(() => ({
          body: {
            issues: [{ id: '1', key: 'ACME-1', fields: {} }],
            isLast: true,
          },
        })),
      );
      await jiraBackfill({ project: 'ACME', type: 'issue', live: false }, deps);
      return fs.existsSync(deps.domainDir);
    },
  ],
  [
    'linear-backfill',
    async () => {
      const domainDir = path.join(dir, 'linear');
      await linearBackfill(
        { team: 'ACME', type: 'issue', live: false },
        {
          configPath: path.join(dir, 'linear.json'),
          loadConfig: () => ({ apiKey: 'k', apiUrl: 'https://linear.test' }),
          paginate: {
            issue: () => one({ identifier: 'ACME-1' }),
            comment: () => one({}),
          },
          domainDir,
          maxHistory: 1,
          now: () => '2026-01-01T00:00:00.000Z',
          sleep: () => Promise.resolve(),
          runner: () => fakeRunnerClient().client,
        },
      );
      return fs.existsSync(domainDir);
    },
  ],
  [
    'meetings-fetch-notes',
    async () => {
      const meeting = path.join(dir, 'm1');
      fs.mkdirSync(meeting);
      fs.writeFileSync(path.join(meeting, 'gemini_link.txt'), '');
      const docFetch = vi.fn(() => Promise.resolve());
      await fetchNotes(
        { dryRun: true },
        {
          meetingsDirs: () => [dir],
          shareCandidates: () => [],
          docFetch,
          fathomExtract: () => undefined,
          shareFetch: () => Promise.resolve({ fetched: 0, errors: 0 }),
          now: () => '2026-01-01T00:00:00.000Z',
        },
      );
      return docFetch.mock.calls.length > 0;
    },
  ],
];

describe('a dry run', () => {
  it.each(DRY)(
    'does nothing: %s',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'A dry run writes files, posts or fetches for real.',
      },
    },
    async (_id, run) => {
      expect(await run()).toBe(false);
    },
  );
});
