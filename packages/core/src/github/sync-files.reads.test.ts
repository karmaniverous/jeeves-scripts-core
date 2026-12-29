import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  ACCOUNT,
  fail,
  ORG,
  TARGET,
  useSyncFilesWorld,
} from './lib/file-sync-gh.test-helper.js';
import { syncAll } from './sync-files.js';

const world = useSyncFilesWorld();
let outside: string;

beforeEach(() => {
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-files-outside-'));
  fs.writeFileSync(path.join(outside, 'secret.md'), 'host secret');
});
afterEach(() => {
  fs.rmSync(outside, { recursive: true, force: true });
});

const LAST_RUN = 'github-sync-files|last-run';

describe('files[].source outside the instance root', () => {
  it(
    'refuses a source reached through a link that leaves the root',
    {
      meta: {
        harm: 'secrets',
        catches:
          'A link leads to a file outside the instance, and it is copied into GitHub repos.',
      },
    },
    () => {
      const x = world();
      fs.symlinkSync(outside, path.join(x.root, 'linked'), 'junction');
      expect(() => {
        syncAll(
          x.settings({
            files: [{ source: 'linked/secret.md', target: 'a.md' }],
          }),
          x.deps,
        );
      }).toThrow(
        'github-sync-files: files[].source linked/secret.md resolves outside the instance root',
      );
      expect(x.calls()).toEqual([]);
    },
  );
});

describe('reading the current file', () => {
  it.each([
    ['a 403', 'gh: Resource not accessible by integration (HTTP 403)'],
    ['a rate limit', 'gh: API rate limit exceeded (HTTP 403)'],
    ['a 5xx', 'gh: Server Error (HTTP 502)'],
  ])(
    'fails the repo on %s, never writing it blind',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The current file could not be read, and is overwritten without a look.',
      },
    },
    (_what, error) => {
      const x = world((c) =>
        c.includes(`${ORG}/stale/contents/${TARGET}?ref=main`)
          ? fail(error)
          : undefined,
      );
      expect(() => {
        syncAll(x.settings(), x.deps);
      }).toThrow(
        `${ORG}/stale: cannot read ${TARGET} in ${ORG}/stale: ${error}`,
      );
      expect(x.writes().some((c) => c.includes(`${ORG}/stale/`))).toBe(false);
      // The other repos still ran.
      expect(
        x.writes().some((c) => c.includes(`${ACCOUNT}/new/contents`)),
      ).toBe(true);
      expect(x.runner.state.has(LAST_RUN)).toBe(false);
      expect(console.log).toHaveBeenCalledWith(
        `  [repo] failed for ${ORG}/stale: cannot read ${TARGET} in ${ORG}/stale: ${error}`,
      );
    },
  );
});
