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
  it('renames directories, deletes, moves and prunes emptied directories', () => {
    const root = tempRoot();
    write(root, 'a/b/x.txt');
    write(root, 'c/y.txt');
    write(root, 'd/z.txt');
    const manifest = {
      X: entry('a/b/x.txt'),
      Y: entry('c/y.txt'),
      Z: entry('d/z.txt'),
    };
    const lines: string[] = [];
    const counts = applyLocal(
      { root, live: true, log: (l) => lines.push(l) },
      {
        dirMoves: [{ id: 'E', from: 'a', to: 'e' }],
        deletes: [{ id: 'Y', path: 'c/y.txt' }],
        moves: [{ id: 'Z', from: 'd/z.txt', to: 'e/z.txt' }],
      },
      manifest,
    );
    expect(tree(root)).toEqual(['e/b/x.txt', 'e/z.txt']);
    expect(fs.readdirSync(root).sort()).toEqual(['e']);
    expect(manifest).toEqual({ X: entry('a/b/x.txt'), Z: entry('e/z.txt') });
    expect(counts).toEqual({ deleted: 1, moved: 1, refused: 0 });
    expect(lines).toEqual([
      'MOVE a/ -> e/',
      'DELETE c/y.txt',
      'MOVE d/z.txt -> e/z.txt',
    ]);
  });

  it('swaps two files and follows a chain of renames without overwriting one', () => {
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
  });

  it('stages only a source another move targets, whatever its case', () => {
    const { steps } = planLocal(
      { root: tempRoot(), live: true, log: () => undefined },
      {
        dirMoves: [],
        deletes: [],
        moves: [
          { id: 'A', from: 'a.txt', to: 'B.txt' },
          { id: 'B', from: 'b.txt', to: 'c.txt' },
          { id: 'C', from: 'd/C.txt', to: 'd/c.txt' },
        ],
      },
      { A: entry('a.txt'), B: entry('b.txt'), C: entry('d/C.txt') },
    );
    expect(steps.moves.map((m) => m.staged)).toEqual([
      null,
      '.b.txt.B.e3b98a4d.move',
      'd/.C.txt.C.e3b98a4d.move',
    ]);
  });

  it('renames a directory whose name changes only in case through a temporary name', () => {
    const root = tempRoot();
    write(root, 'Docs/x.txt');
    const t = { root, live: true, log: () => undefined };
    const c = {
      dirMoves: [{ id: 'D', from: 'Docs', to: 'docs' }],
      deletes: [],
      moves: [],
    };
    expect(planLocal(t, c, {}).steps.dirMoves).toEqual([
      { from: 'Docs', to: '.Docs.D.46b42b42.move' },
      { from: '.Docs.D.46b42b42.move', to: 'docs' },
    ]);
    applyLocal(t, c, {});
    expect(tree(root)).toEqual(['docs/x.txt']);
  });

  it('swaps two files with the same bytes, keeping both', () => {
    const root = tempRoot();
    write(root, 'a.txt', 'same');
    write(root, 'b.txt', 'same');
    applyLocal(
      { root, live: true, log: () => undefined },
      {
        dirMoves: [],
        deletes: [],
        moves: [
          { id: 'A', from: 'a.txt', to: 'b.txt' },
          { id: 'B', from: 'b.txt', to: 'a.txt' },
        ],
      },
      { A: entry('a.txt'), B: entry('b.txt') },
    );
    expect(tree(root)).toEqual(['a.txt', 'b.txt']);
  });

  it('leaves a directory rename whose target exists to the file moves', () => {
    const root = tempRoot();
    write(root, 'a/x.txt');
    write(root, 'e/y.txt');
    applyLocal(
      { root, live: true, log: () => undefined },
      { dirMoves: [{ id: 'E', from: 'a', to: 'e' }], deletes: [], moves: [] },
      {},
    );
    expect(tree(root)).toEqual(['a/x.txt', 'e/y.txt']);
  });

  it('adopts a move already made and drops the entry of a missing file', () => {
    const root = tempRoot();
    write(root, 'to.txt');
    const manifest = { M: entry('from.txt'), D: entry('gone.txt') };
    applyLocal(
      { root, live: true, log: () => undefined },
      {
        dirMoves: [],
        deletes: [{ id: 'D', path: 'gone.txt' }],
        moves: [{ id: 'M', from: 'from.txt', to: 'to.txt' }],
      },
      manifest,
    );
    expect(tree(root)).toEqual(['to.txt']);
    expect(manifest).toEqual({ M: entry('to.txt') });
  });

  it('refuses paths outside the root, and touches nothing in a dry run', () => {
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
  });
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

  it('downloads through a temp file renamed over the target, exporting Google files', () => {
    const root = tempRoot();
    write(root, 'a.bin', 'old');
    downloadOne(client(), root, {
      id: 'A',
      path: 'a.bin',
      modifiedTime: 't',
      mime: 'x',
    });
    downloadOne(client(), root, {
      id: 'D',
      path: 'd/Plan.pdf',
      modifiedTime: 't',
      mime: 'application/vnd.google-apps.document',
    });
    expect(tree(root)).toEqual(['a.bin', 'd/Plan.pdf']);
    expect(fs.readFileSync(path.join(root, 'a.bin'), 'utf8')).toBe('blob');
  });

  it('keeps the previous copy and no temp file when the download fails, and refuses an escaping path', () => {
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
  });
});
