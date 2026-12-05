/**
 * Which failed external scopes `github-build-registry` records in
 * `failedScopes` (#81): a temporary failure (an outage, a rate limit)
 * protects the scope's repos from pruning; a real answer (a deleted org's
 * 404, an SSO block's 403) does not.
 */

import fs from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildRegistry } from './build-registry.js';
import {
  type GitHubWorld,
  githubWorld,
} from './lib/github-deps.test-helper.js';

let w: GitHubWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
  vi.restoreAllMocks();
});

/** The registry build-registry writes when scope `org` fails with `error`. */
const registryAfter = (error: string): { failedScopes: string[] } => {
  w = githubWorld((args) =>
    (args[1] ?? '').startsWith('/orgs/org') ? new Error(error) : [],
  );
  fs.writeFileSync(
    w.deps.registryPath,
    JSON.stringify({ scopes: { org: { external: true } } }),
  );
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  buildRegistry(w.deps);
  return JSON.parse(fs.readFileSync(w.deps.registryPath, 'utf8')) as {
    failedScopes: string[];
  };
};

describe('build-registry failedScopes (#81)', () => {
  it.each([
    ['an outage', 'gh: Server Error (HTTP 502)'],
    ['a network failure', 'error connecting to api.github.com'],
    [
      'a primary rate limit',
      'gh: API rate limit exceeded for user ID 1. (HTTP 403)',
    ],
    [
      'a secondary rate limit',
      'gh: You have exceeded a secondary rate limit. (HTTP 403)',
    ],
    ['a 429', 'gh: Too Many Requests (HTTP 429)'],
  ])('records a scope that failed through %s', (_name, error) => {
    expect(registryAfter(error).failedScopes).toEqual(['org']);
  });

  it.each([
    ['a deleted org', 'gh: Not Found (HTTP 404)'],
    [
      'an SSO block',
      'gh: Resource protected by organization SAML enforcement. (HTTP 403)',
    ],
    ['bad credentials', 'gh: Bad credentials (HTTP 401)'],
  ])(
    'does not record a scope that failed with %s, so its repos are pruned',
    (_name, error) => {
      expect(registryAfter(error).failedScopes).toEqual([]);
    },
  );
});
