import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { EntityFile } from './entity-store.js';
import { backfillEntity, upsertEntity } from './entity-store.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'entity-store-test-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function readEntity(filePath: string): EntityFile {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as EntityFile;
}

describe('upsertEntity', () => {
  it(
    'updates existing entity and appends reverse-diff patch to history',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'An update overwrites the earlier state of an issue without keeping it.',
      },
    },
    () => {
      const t1 = '2026-01-01T00:00:00Z';
      const t2 = '2026-01-02T00:00:00Z';
      const v1 = { name: 'Alice', score: 42 };
      const v2 = { name: 'Alice', score: 99 };

      const filePath = upsertEntity(tmpDir, 'users', 'u1', v1, t1, 10);
      upsertEntity(tmpDir, 'users', 'u1', v2, t2, 10);

      const entity = readEntity(filePath);
      expect(entity.current).toEqual(v2);
      expect(entity.history).toHaveLength(1);
      expect(entity.history[0]!.ts).toBe(t1);
      expect(entity.history[0]!.patch.length).toBeGreaterThan(0);

      // A later update keeps the history; only the oldest beyond the limit goes.
      const t3 = '2026-01-03T00:00:00Z';
      upsertEntity(tmpDir, 'users', 'u1', { score: 1 }, t3, 2);
      expect(readEntity(filePath).history.map((h) => h.ts)).toEqual([t1, t2]);
      upsertEntity(tmpDir, 'users', 'u1', { score: 2 }, t3, 2);
      expect(readEntity(filePath).history.map((h) => h.ts)).toEqual([t2, t3]);
    },
  );
});

describe('backfillEntity', () => {
  it(
    'returns null and does NOT overwrite when file already exists',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Fetching old issues again overwrites the stored ones and their history.',
      },
    },
    () => {
      const original = { status: 'open' };
      const filePath = upsertEntity(
        tmpDir,
        'tickets',
        't1',
        original,
        '2026-01-01T00:00:00Z',
        10,
      );

      const result = backfillEntity(
        tmpDir,
        'tickets',
        't1',
        { status: 'closed' },
        '2026-02-01T00:00:00Z',
      );
      expect(result).toBeNull();

      // Original data preserved
      const entity = readEntity(filePath);
      expect(entity.current).toEqual(original);
    },
  );
});
