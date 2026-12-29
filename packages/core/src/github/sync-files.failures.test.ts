import { describe, expect, it } from 'vitest';

import {
  ACCOUNT,
  fail,
  ORG,
  type SyncFilesWorld,
  TARGET,
  useSyncFilesWorld,
} from './lib/file-sync-gh.test-helper.js';
import { GhAccountMismatchError } from './lib/gh-identity.js';
import { syncAll } from './sync-files.js';

const world = useSyncFilesWorld();

const LOGIN = 'api user --jq .login';

/** Acted as the account once through its token, never switched, client closed. */
const expectActedAsAccount = (x: SyncFilesWorld) => {
  expect(x.calls().filter((c) => c.startsWith('auth '))).toEqual([
    `auth token --user ${ACCOUNT}`,
  ]);
  expect(x.runner.closed()).toBe(true);
};

/** The run failed after trying everything, and left last-run and auth right. */
const expectFailedRun = (x: SyncFilesWorld, message: string | RegExp) => {
  expect(() => {
    syncAll(x.settings(), x.deps);
  }).toThrow(message);
  expect(x.runner.state.has('github-sync-files|last-run')).toBe(false);
  expectActedAsAccount(x);
};

describe('github-sync-files failures', () => {
  it(
    'counts failed writes, attempts every repo, then fails',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'Files were not written to some repos, but the job is recorded as ok.',
      },
    },
    () => {
      const x = world((c) =>
        c.includes(' -X PUT ') ? fail('HTTP 409') : undefined,
      );
      expectFailedRun(
        x,
        `github-sync-files: 2 failure(s); last-run not recorded: ${ACCOUNT}/new: ${TARGET} write failed; ${ORG}/stale: ${TARGET} write failed`,
      );
      expect(console.log).toHaveBeenCalledWith(
        expect.stringMatching(
          /files created=0 updated=0 skipped=1 protected=0 failed=2$/,
        ),
      );
      expect(console.log).toHaveBeenCalledWith(
        `  [file] failed for ${TARGET} in ${ORG}/stale: HTTP 409`,
      );
    },
  );

  it(
    'fails before any listing or write when the token acts as another login',
    {
      meta: {
        harm: 'access',
        catches: 'Files are written to repos under the wrong GitHub account.',
      },
    },
    () => {
      const x = world();
      x.pinLogin('example-intruder');
      expect(() => {
        syncAll(x.settings(), x.deps);
      }).toThrow(
        new GhAccountMismatchError(
          `github-sync-files: acting gh login is "example-intruder", expected "${ACCOUNT}"; not writing to any repo`,
        ),
      );
      expect(x.calls()).toEqual([`auth token --user ${ACCOUNT}`, LOGIN]);
      expect(x.runner.state.size).toBe(0);
      expect(x.runner.closed()).toBe(true);
    },
  );
});
