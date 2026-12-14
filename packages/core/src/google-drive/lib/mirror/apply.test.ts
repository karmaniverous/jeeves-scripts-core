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
