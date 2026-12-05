/**
 * Tests for who a GitHub job acts as: the transient-error rule, the
 * identity check (#59) with its retries and outage error (#90), and
 * `actAs`, which acts through a login's own token without touching the
 * shared active account (#90).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  actAs,
  GhAccountMismatchError,
  GhUnavailableError,
  IDENTITY_ATTEMPTS,
  IDENTITY_BACKOFF_MS,
  isTransientGhError,
  verifyActingAccount,
} from './gh-identity.js';
import { type GitHubWorld, githubWorld } from './github-deps.test-helper.js';

let w: GitHubWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
  vi.restoreAllMocks();
});

const LOGIN_CALL = ['api', 'user', '--jq', '.login'];
const OUTAGE =
  'gh api user --jq .login failed: gh: No server is currently available to service your request. (HTTP 503)';

describe('isTransientGhError', () => {
  it.each([
    'gh: Server Error (HTTP 502)',
    OUTAGE,
    'HTTP 504: Gateway Timeout',
    'read: connection reset by peer',
    // What gh (a Go program) really prints when it can't reach GitHub.
    'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com',
    'Get "https://api.github.com/user": dial tcp 140.82.112.6:443: connect: connection refused',
    'Get "https://api.github.com/user": dial tcp: lookup api.github.com: no such host',
    'Get "https://api.github.com/user": context deadline exceeded (Client.Timeout exceeded while awaiting headers)',
    'Get "https://api.github.com/user": net/http: request canceled (Client.Timeout exceeded while reading body)',
    'net/http: TLS handshake timeout',
    'socket hang up',
  ])('treats %j as transient', (message) => {
    expect(isTransientGhError(new Error(message))).toBe(true);
  });

  it.each([
    'gh: Bad credentials (HTTP 401)',
    'gh: Resource not accessible by integration (HTTP 403)',
    'gh: Not Found (HTTP 404)',
    'no oauth token found for acme',
    'HTTP 5000 widgets',
  ])('treats %j as a real answer', (message) => {
    expect(isTransientGhError(new Error(message))).toBe(false);
  });
});

describe('verifyActingAccount (#59, #90)', () => {
  it.each(['acme', 'ACME'])('passes when gh acts as %s', (login) => {
    w = githubWorld();
    w.pinLogin(login);
    expect(() => {
      verifyActingAccount(w!.deps, 'acme');
    }).not.toThrow();
    expect(w.ghCalls).toEqual([LOGIN_CALL]);
  });

  it('throws on another login', () => {
    w = githubWorld();
    w.pinLogin('jane');
    expect(() => {
      verifyActingAccount(w!.deps, 'acme');
    }).toThrow(
      new GhAccountMismatchError('acting gh login is "jane", expected "acme"'),
    );
  });

  it('throws a mismatch, without retrying, when the login cannot be read', () => {
    w = githubWorld();
    w.pinLogin(new Error('gh: Bad credentials (HTTP 401)'));
    expect(() => {
      verifyActingAccount(w!.deps, 'acme');
    }).toThrow(/acting gh login unknown, expected "acme": gh: Bad credentials/);
    expect(w.ghCalls).toEqual([LOGIN_CALL]);
  });

  it('reports a lasting DNS failure, as gh words it, as unavailable', () => {
    w = githubWorld();
    w.pinLogin(
      new Error(
        'gh api user --jq .login failed: error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com',
      ),
    );
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(() => {
      verifyActingAccount(w!.deps, 'acme');
    }).toThrow(GhUnavailableError);
  });

  it('retries a GitHub outage and passes once GitHub answers', () => {
    w = githubWorld();
    const waits: number[] = [];
    w.deps.pause = (ms) => {
      waits.push(ms);
      if (waits.length === 2) w!.pinLogin('acme');
    };
    w.pinLogin(new Error(OUTAGE));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    verifyActingAccount(w.deps, 'acme');
    expect(waits).toEqual([IDENTITY_BACKOFF_MS, 2 * IDENTITY_BACKOFF_MS]);
    expect(w.ghCalls).toHaveLength(3);
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining(
        `checking the login for "acme" failed (try 1 of ${String(IDENTITY_ATTEMPTS)})`,
      ),
    );
  });

  it('reports a lasting outage as GhUnavailableError, not a mismatch', () => {
    w = githubWorld();
    w.pinLogin(new Error(OUTAGE));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    let thrown: unknown;
    try {
      verifyActingAccount(w.deps, 'acme');
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(GhUnavailableError);
    expect(thrown).not.toBeInstanceOf(GhAccountMismatchError);
    expect((thrown as Error).message).toBe(
      `GitHub unavailable while checking the gh login for "acme" (${String(IDENTITY_ATTEMPTS)} tries): ${OUTAGE}`,
    );
    expect(w.ghCalls).toHaveLength(IDENTITY_ATTEMPTS);
  });
});

describe('actAs (#90)', () => {
  it("acts through the login's own token and never switches the active account", () => {
    w = githubWorld();
    w.setActiveLogin('someone-else');
    actAs(w.deps, 'acme');
    expect(w.deps.env.GH_TOKEN).toBe('tok-acme');
    expect(w.ghCalls).toEqual([
      ['auth', 'token', '--user', 'acme'],
      LOGIN_CALL,
    ]);
    expect(w.ghCalls.some((c) => c[1] === 'switch')).toBe(false);
  });

  it("looks a token up without an earlier login's token, then replaces it", () => {
    w = githubWorld();
    actAs(w.deps, 'acme');
    const lookupEnv: (string | undefined)[] = [];
    const gh = w.deps.gh;
    w.deps.gh = (args, options) => {
      if (args[1] === 'token') lookupEnv.push(w!.deps.env.GH_TOKEN);
      return gh(args, options);
    };
    actAs(w.deps, 'acme-bot');
    expect(lookupEnv).toEqual([undefined]);
    expect(w.deps.env.GH_TOKEN).toBe('tok-acme-bot');
  });

  it('fails as a mismatch when gh holds no login for the account', () => {
    w = githubWorld();
    w.forgetLogin('acme');
    expect(() => {
      actAs(w!.deps, 'acme');
    }).toThrow(
      new GhAccountMismatchError(
        'no stored gh login for "acme": no oauth token found for acme',
      ),
    );
    expect(w.deps.env.GH_TOKEN).toBeUndefined();
    expect(w.ghCalls).toEqual([['auth', 'token', '--user', 'acme']]);
  });

  it('fails as a mismatch when gh prints an empty token', () => {
    w = githubWorld();
    const gh = w.deps.gh;
    w.deps.gh = (args, options) =>
      args[1] === 'token'
        ? { ok: true, status: 0, out: '  ', err: '' }
        : gh(args, options);
    expect(() => {
      actAs(w!.deps, 'acme');
    }).toThrow(/no stored gh login for "acme": gh auth token printed nothing/);
  });

  it('fails when the token acts as another login', () => {
    w = githubWorld();
    w.pinLogin('jane');
    expect(() => {
      actAs(w!.deps, 'acme');
    }).toThrow(
      new GhAccountMismatchError('acting gh login is "jane", expected "acme"'),
    );
  });
});

describe('actAs makes git authenticate through gh (#90)', () => {
  const KEY = 'credential.https://github.com.helper';
  const gitConfig = (env: NodeJS.ProcessEnv) =>
    Array.from({ length: Number(env.GIT_CONFIG_COUNT ?? '0') }, (_, i) => [
      env[`GIT_CONFIG_KEY_${String(i)}`],
      env[`GIT_CONFIG_VALUE_${String(i)}`],
    ]);

  it('clears any other github.com credential helper, then sets gh as the only one', () => {
    w = githubWorld();
    actAs(w.deps, 'acme');
    expect(gitConfig(w.deps.env)).toEqual([
      [KEY, ''],
      [KEY, '!"gh" auth git-credential'],
    ]);
  });

  it('adds the entries once, whatever logins the job acts as', () => {
    w = githubWorld();
    actAs(w.deps, 'acme');
    actAs(w.deps, 'acme-bot');
    expect(gitConfig(w.deps.env)).toHaveLength(2);
    expect(w.deps.env.GH_TOKEN).toBe('tok-acme-bot');
  });

  it('treats an unreadable GIT_CONFIG_COUNT as none', () => {
    const env: NodeJS.ProcessEnv = { GIT_CONFIG_COUNT: 'junk' };
    w = githubWorld(undefined, { env });
    actAs(w.deps, 'acme');
    expect(env.GIT_CONFIG_COUNT).toBe('2');
    expect(env.GIT_CONFIG_KEY_0).toBe(KEY);
  });

  it('keeps config entries the environment already had', () => {
    const env: NodeJS.ProcessEnv = {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.longpaths',
      GIT_CONFIG_VALUE_0: 'true',
    };
    w = githubWorld(undefined, { env });
    actAs(w.deps, 'acme');
    expect(gitConfig(env)).toEqual([
      ['core.longpaths', 'true'],
      [KEY, ''],
      [KEY, '!"gh" auth git-credential'],
    ]);
  });

  it('quotes a gh path with spaces and backslashes for the shell git runs it in', () => {
    w = githubWorld(undefined, {
      bin: 'C:\\Program Files\\GitHub CLI\\gh.exe',
    });
    actAs(w.deps, 'acme');
    expect(w.deps.env.GIT_CONFIG_VALUE_1).toBe(
      '!"C:\\\\Program Files\\\\GitHub CLI\\\\gh.exe" auth git-credential',
    );
  });
});
