import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { pruneRuns } from './run-dirs.js';

let root = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-dirs-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('runId and pruneRuns', () => {
  it(
    'keeps the newest runs and ignores other entries',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The clean-up deletes the newest reports, or files that are not reports.',
      },
    },
    () => {
      for (const n of [
        '20261018-000000',
        '20261019-000000',
        '20261020-000000',
        'keep-me',
        'notes-2026',
        '20261017',
      ])
        fs.mkdirSync(path.join(root, n));
      expect(pruneRuns(root, 2)).toEqual(['20261018-000000']);
      expect(fs.readdirSync(root).sort()).toEqual([
        '20261017',
        '20261019-000000',
        '20261020-000000',
        'keep-me',
        'notes-2026',
      ]);
    },
  );
});
