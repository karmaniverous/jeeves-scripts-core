/**
 * Failure tests for `github-sync-files` over a fake `gh`: a branch that
 * requires a pull request counts `protected`, not failed; a failed write,
 * a refused ruleset, a repo whose calls throw and a failed or malformed
 * listing are logged and counted, every other repo is still attempted,
 * and the run then fails naming every failure, without `last-run`. The
 * acting-account check (a missing token, another login, a lasting GitHub
 * outage) stops the run before any listing or write. The run acts
 * through the account's own token and never changes the active `gh`
 * login; on every exit path the runner client is closed.
 */

import { describe, expect, it } from 'vitest';

import {
  ACCOUNT,
  fail,
  ORG,
  type SyncFilesWorld,
  TARGET,
  useSyncFilesWorld,
} from './lib/file-sync-gh.test-helper.js';
import {
  GhAccountMismatchError,
  GhUnavailableError,
} from './lib/gh-identity.js';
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
  it('counts a branch that requires a pull request as protected, not a failure', () => {
    const x = world((c) =>
      c.includes(`${ORG}/stale/contents/`) && c.includes(' -X PUT ')
        ? fail('gh: Changes must be made through a pull request. (HTTP 409)')
        : undefined,
    );
    syncAll(x.settings(), x.deps);
    expect(x.runner.state.has('github-sync-files|last-run')).toBe(true);
    expect(console.log).toHaveBeenCalledWith(
      `  [file] skip ${TARGET} in ${ORG}/stale: main requires a pull request (HTTP 409)`,
    );
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(
        /files created=1 updated=0 skipped=1 protected=1 failed=0$/,
      ),
    );
    expectActedAsAccount(x);
  });

  it('counts failed writes, attempts every repo, then fails', () => {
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
  });

  it('counts a refused ruleset create and still syncs the file', () => {
    const x = world((c) =>
      c.startsWith(`api /repos/${ACCOUNT}/new/rulesets -X POST`)
        ? fail('Validation Failed')
        : undefined,
    );
    expectFailedRun(x, `${ACCOUNT}/new: ruleset create failed`);
    expect(console.log).toHaveBeenCalledWith(
      `  [ruleset] failed for ${ACCOUNT}/new: Validation Failed`,
    );
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/done: rulesets created=0 failed=1 /),
    );
    expect(x.writes()).toHaveLength(3);
  });

  it('records a repo whose calls throw and goes on to the next', () => {
    const x = world((c) => {
      if (c.includes(`${ORG}/same/contents`)) throw new Error('gh: 500');
      return undefined;
    });
    expectFailedRun(x, `${ORG}/same: gh: 500`);
    expect(console.log).toHaveBeenCalledWith(
      `  [repo] failed for ${ORG}/same: gh: 500`,
    );
    expect(
      x
        .calls()
        .some((c) => c.includes(`${ORG}/stale/contents/`) && c.includes('PUT')),
    ).toBe(true);
  });

  it('records a failed repo listing and still syncs the other owner', () => {
    const x = world((c) =>
      c.includes(`/orgs/${ORG}/repos`) ? fail('gh: 502') : undefined,
    );
    expectFailedRun(x, `${ORG} repo listing: gh: 502`);
    expect(console.log).toHaveBeenCalledWith(
      `[github-sync-files] ${ORG}: listing failed: gh: 502`,
    );
    expect(x.writes()).toHaveLength(2);
  });

  it('records a repo listing that is not an array of repos', () => {
    const x = world((c) =>
      c.includes('/user/repos') ? { message: 'Bad credentials' } : undefined,
    );
    expectFailedRun(x, new RegExp(`${ACCOUNT} repo listing: `));
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(
        new RegExp(`^\\[github-sync-files\\] ${ACCOUNT}: listing failed: `),
      ),
    );
  });

  it("records a 'user' owner that is not the acting account, without listing it", () => {
    const x = world();
    expect(() => {
      syncAll(
        x.settings({ owners: [{ owner: 'someone-else', type: 'user' }] }),
        x.deps,
      );
    }).toThrow(
      `someone-else repo listing: a 'user' owner must be the acting account (${ACCOUNT}): GitHub lists only the authenticated user's own repos (/user/repos)`,
    );
    expect(x.calls().some((c) => c.includes('/user/repos'))).toBe(false);
    expectActedAsAccount(x);
  });

  it('fails before any listing or write when the token acts as another login', () => {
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
  });

  it('fails as a mismatch when the acting login cannot be read', () => {
    const x = world();
    x.pinLogin(new Error('gh: Bad credentials (HTTP 401)'));
    expect(() => {
      syncAll(x.settings(), x.deps);
    }).toThrow(GhAccountMismatchError);
    expect(x.calls()).toEqual([`auth token --user ${ACCOUNT}`, LOGIN]);
  });

  it('fails before any gh API call when gh holds no login for the account', () => {
    const x = world();
    x.forgetLogin(ACCOUNT);
    expect(() => {
      syncAll(x.settings(), x.deps);
    }).toThrow(
      new GhAccountMismatchError(
        `github-sync-files: no stored gh login for "${ACCOUNT}": no oauth token found for ${ACCOUNT}; not writing to any repo`,
      ),
    );
    expect(x.calls()).toEqual([`auth token --user ${ACCOUNT}`]);
    expect(x.runner.closed()).toBe(true);
  });

  it('reports a lasting GitHub outage as unavailable, not a mismatch, writing nothing', () => {
    const x = world();
    x.pinLogin(new Error('gh: Server Error (HTTP 502)'));
    let thrown: unknown;
    try {
      syncAll(x.settings(), x.deps);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(GhUnavailableError);
    expect((thrown as Error).message).toMatch(
      /^github-sync-files: GitHub unavailable while checking the gh login for "example-user" \(3 tries\): .*; not writing to any repo$/,
    );
    expect(x.writes()).toEqual([]);
    expect(x.runner.state.size).toBe(0);
  });

  it('refuses to run with no account and no bot user, before any gh call', () => {
    const x = world();
    x.deps.botUser = '';
    expect(() => {
      syncAll(x.settings({ account: undefined }), x.deps);
    }).toThrow(
      "github-sync-files: no account to act as; set jobs['github-sync-files'].account or integrations.gh.botUser",
    );
    expect(x.calls()).toEqual([]);
  });

  it('refuses to run when a source file is missing, before any gh call', () => {
    const x = world();
    expect(() => {
      syncAll(
        x.settings({ files: [{ source: 'nope.md', target: 'nope.md' }] }),
        x.deps,
      );
    }).toThrow(/github-sync-files: cannot read files\[\]\.source .*nope\.md/);
    expect(x.calls()).toEqual([]);
  });
});
