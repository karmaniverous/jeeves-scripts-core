/**
 * `mirrorTree` against the real `rsync` in temp dirs (on Windows, the
 * Cygwin build `choco install rsync` installs; paths go through
 * `rsyncPath`).
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { mirrorFixture, snapshot, writeTree } from './library.test-helper.js';
import { type MirrorOptions, mirrorTree } from './mirror.js';
import { listFiles } from './stage.js';

const UPSTREAM = {
  'author-a/author.md': '# Author A',
  'author-a/writing-style/SKILL.md': '# Writing style',
  'author-a/reporting/SKILL.md':
    'See [style](/skill/writing-style) and [ref](./references/a.md).',
  'author-a/reporting/references/a.md': 'ref',
  'author-b/cold-email/SKILL.md': '# Cold email',
  '.system/submit/SKILL.md': '# tooling',
};

describe('mirrorTree', () => {
  let root: string;
  let opts: MirrorOptions;

  beforeEach(() => {
    ({ root, opts } = mirrorFixture('library-mirror-', UPSTREAM, {
      subdir: 'sub',
      dest: 'skills',
      exclude: ['/.system/'],
      siteLinks: { pattern: '/skill/{name}', target: '{dir}/SKILL.md' },
    }));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  // Directory links as junctions, so an unprivileged Windows account can
  // create them (test/portable-tests). Windows makes every junction
  // absolute, so there the in-tree link is dropped too; elsewhere these are
  // plain symlinks and the relative ones stay relative.
  it(
    'copies only symlinks that stay inside the tree',
    {
      meta: {
        harm: 'access',
        catches:
          "A link in someone's repo makes files of this machine readable in the library.",
      },
    },
    () => {
      const outside = path.join(root, 'outside');
      writeTree(outside, { 'secret.md': 'host secret' });
      const at = (rel: string) => path.join(opts.paths.source, rel);
      fs.symlinkSync(outside, at('abs'), 'junction');
      fs.symlinkSync('../../outside', at('up'), 'junction');
      fs.symlinkSync('author-a', at('in'), 'junction');
      mirrorTree(opts);
      for (const tree of [opts.paths.stage, opts.paths.dest]) {
        const names = fs.readdirSync(tree);
        expect(names).not.toContain('abs');
        expect(names).not.toContain('up');
        expect(names.includes('in')).toBe(process.platform !== 'win32');
        expect(listFiles(tree).some((f) => f.includes('secret'))).toBe(false);
      }
    },
  );

  it(
    'refuses a source that resolves outside the clone',
    {
      meta: {
        harm: 'access',
        catches:
          "A link in someone's repo publishes a folder of this machine in the library.",
      },
    },
    () => {
      const outside = path.join(root, 'outside');
      writeTree(outside, { 'host.md': 'host file' });
      fs.rmSync(opts.paths.source, { recursive: true });
      fs.symlinkSync(outside, opts.paths.source, 'junction');
      expect(() => mirrorTree(opts)).toThrow(/resolves outside the clone/);
      expect(fs.existsSync(opts.paths.stage)).toBe(false);
      expect(fs.existsSync(opts.paths.dest)).toBe(false);
    },
  );

  it(
    'dry run leaves an existing destination untouched',
    {
      meta: { harm: 'unwanted-run', catches: 'A dry run changes the library.' },
    },
    () => {
      mirrorTree(opts);
      const before = snapshot(opts.paths.dest);
      fs.writeFileSync(
        path.join(opts.paths.source, 'author-b/cold-email/SKILL.md'),
        '# changed',
      );
      fs.rmSync(path.join(opts.paths.source, 'author-a/author.md'));
      fs.rmSync(opts.paths.tmp, { recursive: true, force: true });
      const r = mirrorTree({ ...opts, live: false });
      expect(snapshot(opts.paths.dest)).toEqual(before);
      expect(fs.existsSync(opts.paths.tmp)).toBe(false);
      expect(r).toMatchObject({ written: 1, deleted: 1, created: false });
    },
  );

  it(
    'leaves binary and non-UTF-8 files byte-exact even when they hold a link',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Pictures and other binary files are damaged when links are rewritten.',
      },
    },
    () => {
      const binary = Buffer.concat([
        Buffer.from('[x](/skill/writing-style)'),
        Buffer.from([0, 1, 2]),
      ]);
      const latin1 = Buffer.from('caf\xe9 [x](/skill/writing-style)', 'latin1');
      writeTree(opts.paths.source, { 'bin/a.dat': binary, 'bin/b.md': latin1 });
      mirrorTree(opts);
      expect(fs.readFileSync(path.join(opts.paths.dest, 'bin/a.dat'))).toEqual(
        binary,
      );
      expect(fs.readFileSync(path.join(opts.paths.dest, 'bin/b.md'))).toEqual(
        latin1,
      );
    },
  );

  it(
    'propagates upstream changes and deletions, preserving .meta/',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'An update of the library deletes the summaries stored beside it.',
      },
    },
    () => {
      mirrorTree(opts);
      writeTree(opts.paths.dest, {
        '.meta/meta.json': '{"_id":"x"}',
        'author-a/.meta/meta.json': '{"_id":"y"}',
      });
      fs.writeFileSync(
        path.join(opts.paths.source, 'author-b/cold-email/SKILL.md'),
        '# changed',
      );
      fs.rmSync(path.join(opts.paths.source, 'author-a/author.md'));
      const r = mirrorTree(opts);
      expect(r).toMatchObject({ written: 1, deleted: 1, created: false });
      const dest = (rel: string) => path.join(opts.paths.dest, rel);
      expect(
        fs.readFileSync(dest('author-b/cold-email/SKILL.md'), 'utf8'),
      ).toBe('# changed');
      expect(fs.existsSync(dest('author-a/author.md'))).toBe(false);
      expect(fs.readFileSync(dest('.meta/meta.json'), 'utf8')).toBe(
        '{"_id":"x"}',
      );
      expect(fs.existsSync(dest('author-a/.meta/meta.json'))).toBe(true);
    },
  );

  it(
    'rejects an empty source, before touching the destination',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The source folder is empty for a moment, and the whole library is deleted.',
      },
    },
    () => {
      mirrorTree(opts);
      const before = snapshot(opts.paths.dest);
      fs.rmSync(opts.paths.source, { recursive: true });
      writeTree(opts.paths.source, { '.system/only.md': 'excluded' });
      expect(() => mirrorTree(opts)).toThrow(/no files to mirror/);
      expect(snapshot(opts.paths.dest)).toEqual(before);
    },
  );

  it(
    'rejects a shrink below minRatio, ignoring .meta in the count',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Most of the source is gone by mistake, and the library is deleted with it.',
      },
    },
    () => {
      mirrorTree(opts);
      writeTree(opts.paths.dest, {
        '.meta/a.json': '{}',
        '.meta/b.json': '{}',
        '.meta/c.json': '{}',
      });
      const before = snapshot(opts.paths.dest);
      fs.rmSync(path.join(opts.paths.source, 'author-a'), { recursive: true });
      // 1 staged file vs 5 mirrored: below half.
      expect(() => mirrorTree(opts)).toThrow(/refusing to shrink/);
      expect(snapshot(opts.paths.dest)).toEqual(before);
      // 1 of 5 passes at 0.2.
      // author-a's 4 files and 4 directories.
      expect(mirrorTree({ ...opts, minRatio: 0.2 }).deleted).toBe(8);
    },
  );
});
