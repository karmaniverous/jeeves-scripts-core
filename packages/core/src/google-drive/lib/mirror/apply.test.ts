import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { applyLocal, downloadOne } from './apply.js';
import { tempRoot, tree } from './fake-mirror.test-helper.js';

const write = (root: string, rel: string, text = rel): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const entry = (p: string) => ({ path: p, modifiedTime: 't', mime: 'm' });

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
        dirMoves: [{ from: 'a', to: 'e' }],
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
    // The journal stays until the run saves its state.
    expect(tree(root)).toEqual([
      '.mirror-moves.json',
      'a.txt',
      'b.txt',
      'q.txt',
      'r.txt',
    ]);
    expect([
      read('a.txt'),
      read('b.txt'),
      read('q.txt'),
      read('r.txt'),
    ]).toEqual(['B', 'A', 'P', 'Q']);
  });

  it('finishes a swap a killed run left half done, from the staged copy', () => {
    const root = tempRoot();
    // Killed after staging B and moving A onto b.txt.
    write(root, 'b.txt', 'A');
    write(root, '.b.txt.B.e3b98a4d.move', 'B'); // tag of modifiedTime 't'
    const manifest = { A: entry('a.txt'), B: entry('b.txt') };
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
      manifest,
    );
    expect(tree(root)).toEqual(['.mirror-moves.json', 'a.txt', 'b.txt']);
    expect(fs.readFileSync(path.join(root, 'a.txt'), 'utf8')).toBe('B');
    expect(fs.readFileSync(path.join(root, 'b.txt'), 'utf8')).toBe('A');
  });

  it('takes a staged copy over a file at its source that a killed run moved there, keeping both', () => {
    const root = tempRoot();
    // X staged, Z moved onto f, killed; Z then left the tree in Drive.
    write(root, 'f', 'Z-bytes');
    write(root, '.f.X.e3b98a4d.move', 'X-bytes');
    applyLocal(
      { root, live: true, log: () => undefined },
      {
        dirMoves: [],
        deletes: [{ id: 'Z', path: 'h' }],
        moves: [{ id: 'X', from: 'f', to: 'g' }],
      },
      { X: entry('f'), Z: entry('h') },
    );
    expect(tree(root)).toEqual(['f', 'g']);
    expect(fs.readFileSync(path.join(root, 'g'), 'utf8')).toBe('X-bytes');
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
    expect(tree(root)).toEqual(['.mirror-moves.json', 'a.txt', 'b.txt']);
  });

  it('takes a staged copy whose source is gone and no move targets', () => {
    const root = tempRoot();
    write(root, '.f.X.e3b98a4d.move', 'X-bytes');
    applyLocal(
      { root, live: true, log: () => undefined },
      { dirMoves: [], deletes: [], moves: [{ id: 'X', from: 'f', to: 'g' }] },
      { X: entry('f') },
    );
    expect(tree(root)).toEqual(['g']);
    expect(fs.readFileSync(path.join(root, 'g'), 'utf8')).toBe('X-bytes');
  });

  it('drops a same-version leftover at the source when a staged copy is taken', () => {
    const root = tempRoot();
    write(root, 'x/f.txt', 'current');
    write(root, 'x/.f.txt.A.e3b98a4d.move', 'current');
    applyLocal(
      { root, live: true, log: () => undefined },
      {
        dirMoves: [],
        deletes: [],
        moves: [{ id: 'A', from: 'x/f.txt', to: 'z/f.txt' }],
      },
      { A: entry('x/f.txt') },
    );
    expect(tree(root)).toEqual(['z/f.txt']);
    expect(fs.readFileSync(path.join(root, 'z/f.txt'), 'utf8')).toBe('current');
  });

  it('never takes back a staged copy of an older version', () => {
    const root = tempRoot();
    write(root, 'a.txt', 'A-v2');
    write(root, '.a.txt.A.e3b98a4d.move', 'A-v1'); // tag of modifiedTime 't'
    applyLocal(
      { root, live: true, log: () => undefined },
      {
        dirMoves: [],
        deletes: [],
        moves: [{ id: 'A', from: 'a.txt', to: 'c.txt' }],
      },
      { A: { ...entry('a.txt'), modifiedTime: 't2' } },
    );
    expect(fs.readFileSync(path.join(root, 'c.txt'), 'utf8')).toBe('A-v2');
    // Left for the full-walk sweep.
    expect(tree(root)).toEqual(['.a.txt.A.e3b98a4d.move', 'c.txt']);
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
        dirMoves: [{ from: '../out', to: 'in' }],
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
