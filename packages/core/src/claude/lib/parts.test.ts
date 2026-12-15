/**
 * Staged parts: assembled out of order once every part is there, removed
 * after filing, and incomplete sets past 7 days dropped with one line.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { lineHash } from './names.js';
import {
  dropStaleParts,
  partsDir,
  removeParts,
  stagePart,
  STALE_PARTS_MS,
  threadPartsDir,
} from './parts.js';

let thread: string;
const now = Date.parse('2026-12-14T00:00:00Z');

beforeEach(() => {
  thread = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-parts-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(thread, { recursive: true, force: true });
});

/** Set every file under `dir` to `ms`. */
const age = (dir: string, ms: number): void => {
  for (const f of fs.readdirSync(dir))
    fs.utimesSync(path.join(dir, f), ms / 1000, ms / 1000);
};

describe('parts', () => {
  it("keys a thread's parts by root, participant and thread, each sanitised", () => {
    const a = threadPartsDir('/state/parts', '/r/one', 'ann@x', '../t');
    expect(a).toBe(
      path.join('/state/parts', lineHash('/r/one'), 'ann@x', '.._t'),
    );
    expect(threadPartsDir('/state/parts', '/r/two', 'ann@x', '../t')).not.toBe(
      a,
    );
  });

  it('assembles a line from parts staged out of order', () => {
    const dir = partsDir(thread, 'main', 4096);
    expect(dir).toBe(path.join(thread, 'main', '4096'));
    expect(stagePart(dir, 2, 3, 'c')).toBeUndefined();
    expect(stagePart(dir, 0, 3, 'a')).toBeUndefined();
    expect(stagePart(dir, 1, 3, 'b')).toBe('abc');
    expect(stagePart(dir, 1, 3, 'b')).toBe('abc');
    removeParts(dir);
    removeParts(dir);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('drops an incomplete set older than 7 days and keeps a fresh one', () => {
    const old = partsDir(thread, 'agent-1', 0);
    const fresh = partsDir(thread, 'main', 10);
    stagePart(old, 1, 3, 'b');
    fs.writeFileSync(path.join(old, '2.123.abcd.tmp'), 'x');
    stagePart(fresh, 0, 2, 'a');
    age(old, now - STALE_PARTS_MS - 1);
    age(fresh, now - STALE_PARTS_MS);
    fs.mkdirSync(partsDir(thread, 'main', 20));
    expect(dropStaleParts(thread, now)).toEqual([
      '[claude-drain] dropped stale parts of line agent-1/0 (1 of 3): never assembled, or resent after the line was filed',
    ]);
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
  });

  it('drops nothing when the thread has no parts', () => {
    expect(dropStaleParts(thread, now)).toEqual([]);
  });

  it('reports an unreadable part as ? parts, and skips a set another run removed', () => {
    const bad = partsDir(thread, 'main', 0);
    fs.mkdirSync(bad, { recursive: true });
    fs.writeFileSync(path.join(bad, '0'), 'not json');
    age(bad, 0);
    const gone = partsDir(thread, 'main', 5);
    stagePart(gone, 0, 2, 'a');
    const real = fs.existsSync;
    vi.spyOn(fs, 'existsSync').mockImplementation((p) =>
      p === gone ? false : real(p),
    );
    expect(dropStaleParts(thread, now)).toEqual([
      '[claude-drain] dropped stale parts of line main/0 (1 of ?): never assembled, or resent after the line was filed',
    ]);
  });

  it('counts a part removed between the listing and its stat as oldest', () => {
    const dir = partsDir(thread, 'main', 0);
    stagePart(dir, 0, 2, 'a');
    vi.spyOn(fs, 'statSync').mockReturnValue(undefined);
    expect(dropStaleParts(thread, now)).toHaveLength(1);
  });
});
