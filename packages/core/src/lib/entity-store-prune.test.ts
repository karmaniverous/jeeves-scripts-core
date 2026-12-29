import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pruneUnmatched } from './entity-store.js';

const DAY = 86_400_000;
const now = new Date('2026-12-14T00:00:00Z');
let domainDir: string;
let dir: string;

/** Write `name` with an mtime `days` before `now`. */
const file = (name: string, days: number): void => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, name);
  const t = new Date(now.getTime() - days * DAY);
  fs.utimesSync(p, t, t);
};
const left = (): string[] => fs.readdirSync(dir).sort();

beforeEach(() => {
  domainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-unmatched-'));
  dir = path.join(domainDir, '_unmatched');
  fs.mkdirSync(dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(domainDir, { recursive: true, force: true });
});

describe('pruneUnmatched', () => {
  it(
    'deletes files older than retentionDays and keeps the rest',
    {
      meta: {
        harm: 'data-loss',
        catches: 'The clean-up deletes events that are not old.',
      },
    },
    () => {
      file('old', 15);
      file('edge', 13.9);
      file('new', 0);
      expect(
        pruneUnmatched(domainDir, { retentionDays: 14, maxCount: 10 }, now),
      ).toEqual({ deleted: 1 });
      expect(left()).toEqual(['edge', 'new']);

      // Over the count limit the oldest go first.
      pruneUnmatched(domainDir, { retentionDays: 14, maxCount: 1 }, now);
      expect(left()).toEqual(['new']);
    },
  );
});
