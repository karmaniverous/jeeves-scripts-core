import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bucketPath } from './bucket-io.js';
import { backupBucketFiles, deleteBucketFiles } from './bucket-maintenance.js';

const HOUR = '2026-10-01T05';
let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buckets-'));
  file = bucketPath(HOUR, dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'usage');
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('bucket maintenance', () => {
  it(
    'keeps the content in a backup that outlives the bucket',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A rebuild deletes the stored metrics, and their backup is empty, missing or deleted with them.',
      },
    },
    () => {
      backupBucketFiles([HOUR], false, '', dir);
      deleteBucketFiles([HOUR], false, '', dir);
      const left = fs.readdirSync(path.dirname(file));
      expect(left).toEqual([expect.stringContaining(`${HOUR}.backup-`)]);
      expect(
        fs.readFileSync(path.join(path.dirname(file), left[0]!), 'utf8'),
      ).toBe('usage');
    },
  );

  it(
    'deletes nothing in a dry run',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A dry run of the rebuild deletes the stored metrics.',
      },
    },
    () => {
      deleteBucketFiles([HOUR], true, '', dir);
      expect(fs.existsSync(file)).toBe(true);
    },
  );
});
