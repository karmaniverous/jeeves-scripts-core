/**
 * Staged moves: a swap or chain replayed after a kill, the journal, byte
 * comparison, and the full-walk sweep of staged copies a killed run left.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { applyLocal } from './apply.js';
import {
  FakeDrive,
  FakeState,
  runOnce,
  tempRoot,
  tree,
} from './fake-mirror.test-helper.js';
import { sameBytes, stagedPath, sweepStaged } from './staged-moves.js';
import type { Manifest } from './state.js';

const write = (root: string, rel: string, text = rel): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};

const entry = (p: string) => ({ path: p, modifiedTime: 't', mime: 'm' });
const read = (root: string, rel: string): string =>
  fs.readFileSync(path.join(root, rel), 'utf8');
/** Apply `moves` to `root` from `manifest`, as a run (or its rerun) does. */
const apply = (
  root: string,
  manifest: Manifest,
  moves: { id: string; from: string; to: string }[],
  log: (l: string) => void = () => undefined,
): void => {
  applyLocal(
    { root, live: true, log },
    { dirMoves: [], deletes: [], moves },
    structuredClone(manifest),
  );
};

/** Write the journal a killed run leaves, listing `moves` as staged. */
const journal = (
  root: string,
  manifestJson: string,
  moves: { id: string; from: string; to: string }[],
): void => {
  fs.writeFileSync(
    path.join(root, '.mirror-moves.json'),
    JSON.stringify({
      manifest: createHash('sha256').update(manifestJson).digest('hex'),
      staged: moves.map(
        (m) => `${m.id}\n${path.join(root, m.from)}\n${path.join(root, m.to)}`,
      ),
    }),
  );
};
const SWAP = [
  { id: 'A', from: 'a', to: 'b' },
  { id: 'B', from: 'b', to: 'a' },
];

describe('staged moves', () => {
  it('replays a finished swap and chain as no-ops when killed before the save', () => {
    const root = tempRoot();
    write(root, 'a', 'A');
    write(root, 'b', 'B');
    const manifest = { A: entry('a'), B: entry('b') };
    apply(root, manifest, SWAP);
    apply(root, manifest, SWAP);
    expect([read(root, 'a'), read(root, 'b')]).toEqual(['B', 'A']);

    const chainRoot = tempRoot();
    write(chainRoot, 'a', 'A');
    write(chainRoot, 'b', 'B');
    const chain = [
      { id: 'A', from: 'a', to: 'b' },
      { id: 'B', from: 'b', to: 'c' },
    ];
    apply(chainRoot, manifest, chain);
    apply(chainRoot, manifest, chain);
    expect(tree(chainRoot)).toEqual(['.mirror-moves.json', 'b', 'c']);
    expect([read(chainRoot, 'b'), read(chainRoot, 'c')]).toEqual(['A', 'B']);
  });

  it('ignores a journal written for another manifest', () => {
    const root = tempRoot();
    write(root, 'a', 'A');
    write(root, 'b', 'B');
    apply(root, { A: entry('a'), B: entry('b') }, SWAP);
    // A later run (state saved, journal left) swaps them back.
    const back = [
      { id: 'A', from: 'b', to: 'a' },
      { id: 'B', from: 'a', to: 'b' },
    ];
    apply(root, { A: entry('b'), B: entry('a') }, back);
    expect([read(root, 'a'), read(root, 'b')]).toEqual(['A', 'B']);
  });

  it('ignores a journal for another manifest even when it lists the same moves', () => {
    const root = tempRoot();
    write(root, 'a', 'A');
    write(root, 'b', 'B');
    journal(root, 'another manifest', SWAP);
    apply(root, { A: entry('a'), B: entry('b') }, SWAP);
    expect([read(root, 'a'), read(root, 'b')]).toEqual(['B', 'A']);
  });

  it('makes a journalled move whose staged copy is still there', () => {
    const root = tempRoot();
    const manifest = { A: entry('a'), B: entry('b') };
    // Killed after staging both sources, before either move.
    write(root, stagedPath('a', 'A', 't'), 'A');
    write(root, stagedPath('b', 'B', 't'), 'B');
    journal(root, JSON.stringify(manifest), SWAP);
    apply(root, manifest, SWAP);
    expect(tree(root)).toEqual(['.mirror-moves.json', 'a', 'b']);
    expect([read(root, 'a'), read(root, 'b')]).toEqual(['B', 'A']);
  });

  it('keeps, and says so, a different file at the source of a staged copy', () => {
    const root = tempRoot();
    write(root, 'f', 'other');
    write(root, '.f.X.e3b98a4d.move', 'X');
    const lines: string[] = [];
    apply(root, { X: entry('f') }, [{ id: 'X', from: 'f', to: 'g' }], (l) =>
      lines.push(l),
    );
    expect(lines).toContain("KEPT f: not this item's recorded copy");
    expect(read(root, 'g')).toBe('X');
  });

  it('clears the journal once the run has saved, after a swap in Drive', async () => {
    const drive = new FakeDrive()
      .file('A', 'a.txt', 'ROOT')
      .file('B', 'b.txt', 'ROOT');
    const state = new FakeState();
    const root = tempRoot();
    await runOnce(drive, state, root);
    drive.update('A', { name: 'b.txt' }).update('B', { name: 'a.txt' });
    await runOnce(drive, state, root, { full: true });
    expect(tree(root)).toEqual(['a.txt', 'b.txt']);
    expect([read(root, 'a.txt'), read(root, 'b.txt')]).toEqual(['B', 'A']);
  });

  it('compares bytes in chunks, whatever the size', () => {
    const root = tempRoot();
    const big = Buffer.alloc(200_000, 1);
    fs.writeFileSync(path.join(root, 'x'), big);
    fs.writeFileSync(path.join(root, 'y'), big);
    const z = Buffer.from(big);
    z[150_000] = 2;
    fs.writeFileSync(path.join(root, 'z'), z);
    write(root, 'short', 'a');
    const at = (n: string): string => path.join(root, n);
    expect(sameBytes(at('x'), at('y'))).toBe(true);
    expect(sameBytes(at('x'), at('z'))).toBe(false);
    expect(sameBytes(at('x'), at('short'))).toBe(false);
  });
});

describe('sweepStaged', () => {
  it('removes staged move sources left anywhere under the root, and nothing else', () => {
    const root = tempRoot();
    write(root, 'd/.x.txt.ID_1-a.0123abcd.move');
    write(root, 'd/x.txt');
    write(root, '.notes.move');
    write(root, 'e/.Mine.v.0123abcd.move');
    const lines: string[] = [];
    const owned = (rel: string): boolean => rel === 'e/.Mine.v.0123abcd.move';
    sweepStaged(root, owned, (l) => lines.push(l));
    expect(tree(root)).toEqual([
      '.notes.move',
      'd/x.txt',
      'e/.Mine.v.0123abcd.move',
    ]);
    expect(lines).toEqual(['SWEPT d/.x.txt.ID_1-a.0123abcd.move']);
    sweepStaged(path.join(root, 'missing'), owned, (l) => lines.push(l));
    expect(lines).toHaveLength(1);
  });
});
