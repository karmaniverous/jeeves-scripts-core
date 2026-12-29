import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { assertNoSymlinks, pruneDirs, safeJoin, writeAtomic } from './apply.js';

let root: string;
const put = (rel: string, body = 'x'): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), body);
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'gdrive-apply-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('apply', () => {
  it(
    'refuses paths that escape the target dir, lexically or through a symlink',
    {
      meta: {
        harm: 'data-loss',
        catches:
          "A Drive file's path leads out of the mirror and overwrites a file elsewhere.",
      },
    },
    () => {
      expect(() => safeJoin(root, '../x')).toThrow(/escapes/);
      expect(() => safeJoin(root, '')).toThrow(/escapes/);
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'gdrive-outside-'));
      fs.writeFileSync(path.join(outside, 'sentinel'), 'keep');
      // 'junction' needs no symlink privilege on Windows; ignored elsewhere.
      fs.symlinkSync(outside, path.join(root, 'link'), 'junction');
      expect(() => safeJoin(root, 'link/sentinel')).toThrow(/symlink/);
      expect(() => {
        writeAtomic(root, 'link/new.md', 'x', path.join(root, 'tmp'));
      }).toThrow(/symlink/);
      expect(() => {
        assertNoSymlinks(root, path.join(root, 'link'));
      }).toThrow(/symlink/);
      expect(fs.readdirSync(outside)).toEqual(['sentinel']);
      fs.rmSync(outside, { recursive: true, force: true });
    },
  );

  it(
    'prunes empty dirs and approved meta-only dirs, never live ones',
    {
      meta: {
        harm: 'data-loss',
        catches: 'The clean-up deletes folders that still hold files.',
      },
    },
    () => {
      put('keep/f.md');
      put('unlisted/f.md');
      put('gone/.meta/meta.json');
      put('kept-meta/.meta/meta.json');
      fs.mkdirSync(path.join(root, 'empty/deeper'), { recursive: true });
      const res = pruneDirs(root, new Set(['keep']), ['gone'], 30);
      expect(res.removedDirs.sort()).toEqual(['empty', 'empty/deeper', 'gone']);
      expect(fs.existsSync(path.join(root, 'unlisted/f.md'))).toBe(true);
      expect(fs.existsSync(path.join(root, 'kept-meta/.meta'))).toBe(true);
    },
  );

  it(
    'leaves an approved folder whose summary is being written',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A folder is deleted while jeeves-meta is writing its summary there.',
      },
    },
    () => {
      put('locked/.meta/.lock');
      const minuteAgo = Date.now() / 1000 - 60;
      fs.utimesSync(
        path.join(root, 'locked/.meta/.lock'),
        minuteAgo,
        minuteAgo,
      );
      expect(pruneDirs(root, new Set(), ['locked'], 30)).toEqual({
        removedDirs: [],
        heldLocks: ['locked'],
      });
      expect(fs.existsSync(path.join(root, 'locked/.meta/.lock'))).toBe(true);
    },
  );
});
