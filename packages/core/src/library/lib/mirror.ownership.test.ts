import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { mirrorFixture, snapshot, writeTree } from './library.test-helper.js';
import { type MirrorOptions, mirrorTree } from './mirror.js';
import { writePublishRecord } from './publish-record.js';
import { listFiles } from './stage.js';

const UPSTREAM = { 'a.md': '# A', 'b/c.md': '# C' };
const FOREIGN = {
  'notes/1.md': 'hand-authored',
  'notes/2.md': 'hand-authored',
  'notes/3.md': 'hand-authored',
};

describe('mirrorTree ownership of the destination', () => {
  let root: string;
  let opts: MirrorOptions;

  beforeEach(() => {
    ({ root, opts } = mirrorFixture('library-owner-', UPSTREAM, {
      dest: 'docs',
      // The foreign tree outnumbers the stage: keep the shrink guard out of the way.
      minRatio: 0.1,
    }));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it(
    'refuses a live run into an existing dest it did not write, writing nothing',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A mirror is pointed at a folder with other files and deletes them.',
      },
    },
    () => {
      writeTree(opts.paths.dest, FOREIGN);
      const before = snapshot(opts.paths.dest);
      expect(() => mirrorTree(opts)).toThrow(
        `refusing to publish: ${opts.paths.dest} exists and was not written by this mirror; set adopt: true on the mirror to take it over`,
      );
      expect(snapshot(opts.paths.dest)).toEqual(before);
      expect(fs.existsSync(opts.paths.record)).toBe(false);
    },
  );

  it(
    'a record for another dest (dest changed in config) does not count',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The destination is changed in the config to a folder with other files, and they are deleted.',
      },
    },
    () => {
      writePublishRecord(opts.paths.record, {
        dest: path.join(root, 'content', 'library', 'old'),
        head: 'abc1234',
        publishedAt: new Date().toISOString(),
      });
      writeTree(opts.paths.dest, FOREIGN);
      expect(() => mirrorTree(opts)).toThrow(/refusing to publish/);
      expect(listFiles(opts.paths.dest).sort()).toEqual(Object.keys(FOREIGN));
    },
  );
});
