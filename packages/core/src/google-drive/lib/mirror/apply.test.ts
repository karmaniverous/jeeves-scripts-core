import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  downloadOne,
  finishLocal,
  type LocalChanges,
  type LocalTarget,
  planLocal,
} from './apply.js';
import { tempRoot, tree } from './fake-mirror.test-helper.js';
import { EMPTY_CHANGES, type Manifest } from './state.js';

const write = (root: string, rel: string, text = rel): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const entry = (p: string) => ({ path: p, modifiedTime: 't', mime: 'm' });

/** Plan local changes and, when live, make them, as a run does. */
function applyLocal(t: LocalTarget, c: LocalChanges, manifest: Manifest) {
  const { steps, counts } = planLocal(t, c, manifest);
  if (t.live)
    finishLocal(
      t.root,
      {
        phase: 'apply',
        ...steps,
        state: { manifest, tree: TREE, changes: EMPTY_CHANGES },
      },
      () => undefined,
    );
  return counts;
}
const TREE = {
  rootFolderId: 'R',
  driveId: null,
  walkedAt: 't',
  folders: {},
  held: [],
};

describe('applyLocal', () => {
  it(
    'swaps two files and follows a chain of renames without overwriting one',
    {
      meta: {
        harm: 'data-loss',
        catches: 'Two files swap names in Drive, and one overwrites the other.',
      },
    },
    () => {
      const root = tempRoot();
      write(root, 'a.txt', 'A');
      write(root, 'b.txt', 'B');
      write(root, 'p.txt', 'P');
      write(root, 'q.txt', 'Q');
      const manifest = {
        A: entry('a.txt'),
        B: entry('b.txt'),
        P: entry('p.txt'),
        Q: entry('q.txt'),
      };
      applyLocal(
        { root, live: true, log: () => undefined },
        {
          dirMoves: [],
          deletes: [],
          moves: [
            { id: 'A', from: 'a.txt', to: 'b.txt' },
            { id: 'B', from: 'b.txt', to: 'a.txt' },
            { id: 'P', from: 'p.txt', to: 'q.txt' },
            { id: 'Q', from: 'q.txt', to: 'r.txt' },
          ],
        },
        manifest,
      );
      const read = (rel: string): string =>
        fs.readFileSync(path.join(root, rel), 'utf8');
      expect(tree(root)).toEqual(['a.txt', 'b.txt', 'q.txt', 'r.txt']);
      expect([
        read('a.txt'),
        read('b.txt'),
        read('q.txt'),
        read('r.txt'),
      ]).toEqual(['B', 'A', 'P', 'Q']);
    },
  );

  it(
    'refuses paths outside the root, and touches nothing in a dry run',
    {
      meta: {
        harm: 'data-loss',
        catches:
          "A Drive file's path leads out of the mirror, or a dry run changes files.",
      },
    },
    () => {
      const root = tempRoot();
      write(root, 'x.txt');
      const lines: string[] = [];
      const counts = applyLocal(
        { root, live: false, log: (l) => lines.push(l) },
        {
          dirMoves: [{ id: 'O', from: '../out', to: 'in' }],
          deletes: [
            { id: 'X', path: 'x.txt' },
            { id: 'E', path: '../../etc/passwd' },
          ],
          moves: [{ id: 'X', from: 'x.txt', to: '..' }],
        },
        {},
      );
      expect(tree(root)).toEqual(['x.txt']);
      expect(counts.refused).toBe(3);
      expect(lines).toContain('WOULD DELETE x.txt');
      expect(lines).toContain(
        'REFUSED delete ../../etc/passwd: outside the mirror root',
      );
    },
  );
});

describe('downloadOne', () => {
  const client = (fail = false) => ({
    downloadTo: (_id: string, out: string) => {
      if (fail) throw new Error('boom');
      fs.writeFileSync(out, 'blob');
      return out;
    },
    exportTo: (_id: string, _f: string, out: string) => {
      // gog swaps the extension for the format's.
      const written = out.replace(/\.[^.]+$/, '.pdf');
      fs.writeFileSync(written, 'pdf');
      return written;
    },
  });

  it(
    'keeps the previous copy and no temp file when the download fails, and refuses an escaping path',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A download fails halfway, and the good copy is gone.',
      },
    },
    () => {
      const root = tempRoot();
      write(root, 'a.bin', 'old');
      expect(() => {
        downloadOne(client(true), root, {
          id: 'A',
          path: 'a.bin',
          modifiedTime: 't',
          mime: 'x',
        });
      }).toThrow('boom');
      expect(tree(root)).toEqual(['a.bin']);
      expect(() => {
        downloadOne(client(), root, {
          id: 'A',
          path: '../x',
          modifiedTime: 't',
          mime: 'x',
        });
      }).toThrow(/outside the mirror root/);
    },
  );
});
