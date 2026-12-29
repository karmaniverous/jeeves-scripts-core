import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_AGE_MS, sweepDir } from './sweep-tmp.js';

let root: string;
const now = Date.now();

/** Write `rel` under `root` with an mtime `ageMs` before `now`. */
const touch = (rel: string, ageMs: number): string => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
  const t = new Date(now - ageMs);
  fs.utimesSync(file, t, t);
  return file;
};

describe('sweep-tmp', () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-sweep-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it(
    'removes old .tmp files recursively and keeps the rest',
    {
      meta: {
        harm: 'data-loss',
        catches: 'The clean-up deletes files that are not old temporary ones.',
      },
    },
    () => {
      const oldTop = touch('a.json.tmp', MAX_AGE_MS + 60_000);
      const oldDot = touch('.b.tmp', MAX_AGE_MS + 60_000);
      const oldDeep = touch('x/y/c.tmp', MAX_AGE_MS + 60_000);
      const fresh = touch('d.tmp', 60_000);
      const other = touch('e.json', MAX_AGE_MS + 60_000);

      expect(sweepDir(root, now)).toBe(3);
      for (const f of [oldTop, oldDot, oldDeep])
        expect(fs.existsSync(f)).toBe(false);
      for (const f of [fresh, other]) expect(fs.existsSync(f)).toBe(true);
    },
  );
});
