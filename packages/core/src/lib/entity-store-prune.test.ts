/**
 * pruneUnmatched: files past retention go first, then the oldest beyond
 * the count cap; a missing directory and subdirectories are left alone.
 */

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
  it('deletes files older than retentionDays and keeps the rest', () => {
    file('old', 15);
    file('edge', 13.9);
    file('new', 0);
    expect(
      pruneUnmatched(domainDir, { retentionDays: 14, maxCount: 10 }, now),
    ).toEqual({ deleted: 1 });
    expect(left()).toEqual(['edge', 'new']);
  });

  it('then deletes the oldest down to maxCount', () => {
    for (const [name, days] of [
      ['a', 4],
      ['b', 3],
      ['c', 2],
      ['d', 1],
    ] as const)
      file(name, days);
    fs.mkdirSync(path.join(dir, 'sub'));
    expect(
      pruneUnmatched(domainDir, { retentionDays: 14, maxCount: 2 }, now),
    ).toEqual({ deleted: 2 });
    expect(left()).toEqual(['c', 'd', 'sub']);
  });

  it('deletes nothing when there is no _unmatched directory', () => {
    expect(
      pruneUnmatched(
        path.join(domainDir, 'missing'),
        { retentionDays: 1, maxCount: 1 },
        now,
      ),
    ).toEqual({ deleted: 0 });
  });

  it('skips a file another drain run deleted after the listing', () => {
    file('kept', 0);
    const list = fs.readdirSync(dir, { withFileTypes: true });
    const ghost = { ...list[0]!, name: 'ghost', isFile: () => true };
    vi.spyOn(fs, 'readdirSync').mockReturnValueOnce([...list, ghost] as never);
    expect(
      pruneUnmatched(domainDir, { retentionDays: 14, maxCount: 1 }, now),
    ).toEqual({ deleted: 0 });
    expect(left()).toEqual(['kept']);
  });
});
