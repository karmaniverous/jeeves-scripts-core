import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  FakeDrive,
  FakeState,
  runOnce,
  tempRoot,
  tree,
} from './fake-mirror.test-helper.js';

const DOC = 'application/vnd.google-apps.document';

/** A Drive with two folders and three files. */
const sample = () =>
  new FakeDrive()
    .folder('A', 'Alpha', 'ROOT')
    .folder('B', 'Beta', 'A')
    .file('F1', 'one.txt', 'ROOT')
    .file('F2', 'two.txt', 'A')
    .file('G1', 'Plan', 'B', 'doc', DOC);

describe('runMirror: full walk', () => {
  it(
    'never sweeps a mirrored file, pending download or held path named like a staged copy',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The clean-up deletes a mirrored file because its name looks like a temporary one.',
      },
    },
    async () => {
      const name = '.notes.v2.0123abcd.move';
      const drive = sample()
        .file('S1', name, 'ROOT')
        .file('S2', name, 'A')
        .file('S3', name.toUpperCase(), 'A')
        .file('S4', `.p.${name}`, 'ROOT')
        .file('S5', '.q.v.0123abcd.move', 'A');
      drive.failing.add('S4');
      const state = new FakeState();
      const root = tempRoot();
      await runOnce(drive, state, root);
      fs.writeFileSync(path.join(root, `.p.${name}`), 'stale');
      fs.writeFileSync(path.join(root, 'Alpha', name), 'held');
      for (let i = 0; i < 2; i++) {
        const { lines } = await runOnce(drive, state, root, { full: true });
        expect(lines.filter((l) => l.startsWith('SWEPT'))).toEqual([]);
      }
      expect(tree(root)).toEqual(
        expect.arrayContaining([name, `.p.${name}`, `Alpha/${name}`]),
      );
      // A folder whose case differs on disk (a case-insensitive rename).
      fs.renameSync(path.join(root, 'Alpha'), path.join(root, 'alpha'));
      const { lines } = await runOnce(drive, state, root, { full: true });
      expect(lines.filter((l) => l.startsWith('SWEPT'))).toEqual([]);
    },
  );

  it(
    'dry run: WOULD lines, nothing written to disk or state',
    {
      meta: { harm: 'unwanted-run', catches: 'A dry run changes the mirror.' },
    },
    async () => {
      const state = new FakeState();
      const root = tempRoot();
      const { summary, lines } = await runOnce(sample(), state, root, {
        live: false,
      });
      expect(lines).toContain('WOULD NEW one.txt');
      expect(tree(root)).toEqual([]);
      expect(state.data.size).toBe(0);
      expect(summary).toMatchObject({ live: false, new: 3 });
    },
  );

  it(
    'holds colliding siblings: refused, and their local copies kept',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Two Drive files have the same name, and one overwrites the other.',
      },
    },
    async () => {
      const drive = sample();
      const state = new FakeState();
      const root = tempRoot();
      await runOnce(drive, state, root);
      drive.file('F3', 'ONE.txt', 'ROOT');
      const { summary, lines } = await runOnce(drive, state, root, {
        full: true,
      });
      expect(
        lines.some((l) => l.startsWith('REFUSED Drive file "one.txt"')),
      ).toBe(true);
      expect(tree(root)).toContain('one.txt');
      expect(summary).toMatchObject({ deleted: 0, refused: 2 });
    },
  );

  it(
    'fails before writing anything when a listing is incomplete',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Half a listing counts as complete, and the rest of the mirror is deleted.',
      },
    },
    async () => {
      const drive = sample();
      drive.listError =
        'gog drive ls did not end after 2 pages; the listing is incomplete';
      const state = new FakeState();
      const root = tempRoot();
      await expect(runOnce(drive, state, root)).rejects.toThrow(/incomplete/);
      expect(state.data.size).toBe(0);
      expect(tree(root)).toEqual([]);
    },
  );

  it(
    'fails when the root is trashed or not a folder, and never deletes the mirror',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'The Drive folder is moved to the trash, and the whole mirror is deleted.',
      },
    },
    async () => {
      const drive = sample();
      const state = new FakeState();
      const root = tempRoot();
      await runOnce(drive, state, root);
      drive.update('ROOT', { trashed: true });
      await expect(runOnce(drive, state, root, { full: true })).rejects.toThrow(
        /ROOT-GONE.*trashed/,
      );
      drive.update('ROOT', { trashed: false, mimeType: 'text/plain' });
      await expect(runOnce(drive, state, root, { full: true })).rejects.toThrow(
        /not a folder/,
      );
      expect(tree(root)).toHaveLength(3);
    },
  );

  it(
    'the guard blocks mass deletions, sets fullWalkDue, and --allow-mass-delete applies them',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A mistake in Drive deletes most of the mirror at once.',
      },
    },
    async () => {
      const drive = sample();
      const state = new FakeState();
      const root = tempRoot();
      await runOnce(drive, state, root);
      drive.update('A', { parent: 'ELSEWHERE' });
      const blocked = await runOnce(drive, state, root, { full: true });
      expect([...blocked.summary.blockedDeletes].sort()).toEqual([
        'Alpha/Beta/Plan.pdf',
        'Alpha/two.txt',
      ]);
      expect(tree(root)).toHaveLength(3);
      expect(state.json('mirror:job:changes')).toMatchObject({
        fullWalkDue: true,
      });
      expect(
        (await runOnce(drive, state, root, { live: false })).lines,
      ).toContain('MODE full (due)');
      const allowed = await runOnce(drive, state, root, {
        allowMassDelete: true,
      });
      expect(allowed.summary).toMatchObject({ deleted: 2, blockedDeletes: [] });
      expect(tree(root)).toEqual(['one.txt']);
      expect(state.json('mirror:job:changes')).toMatchObject({
        fullWalkDue: false,
      });
    },
  );
});
