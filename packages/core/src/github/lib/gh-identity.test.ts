import { afterEach, describe, expect, it, vi } from 'vitest';

import { actAs } from './gh-identity.js';
import { type GitHubWorld, githubWorld } from './github-deps.test-helper.js';

let w: GitHubWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
  vi.restoreAllMocks();
});

describe('actAs makes git authenticate through gh (#90)', () => {
  const KEY = 'credential.https://github.com.helper';
  const gitConfig = (env: NodeJS.ProcessEnv) =>
    Array.from({ length: Number(env.GIT_CONFIG_COUNT ?? '0') }, (_, i) => [
      env[`GIT_CONFIG_KEY_${String(i)}`],
      env[`GIT_CONFIG_VALUE_${String(i)}`],
    ]);

  it(
    'clears any other github.com credential helper, then sets gh as the only one',
    {
      meta: {
        harm: 'access',
        catches: "Git signs in with another account's stored login.",
      },
    },
    () => {
      w = githubWorld();
      actAs(w.deps, 'acme');
      expect(gitConfig(w.deps.env)).toEqual([
        [KEY, ''],
        [KEY, '!"gh" auth git-credential'],
      ]);
    },
  );
});
