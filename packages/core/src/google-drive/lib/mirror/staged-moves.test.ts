/** Staged move names, and the full-walk sweep of staged copies left behind. */

import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { tempRoot, tree } from './fake-mirror.test-helper.js';
import { stagedPath, sweepStaged } from './staged-moves.js';

const write = (root: string, rel: string, text = rel): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};

describe('stagedPath', () => {
  it('names a staged copy beside its source by item and recorded version', () => {
    expect(stagedPath('d/x.txt', 'ID', 't')).toBe('d/.x.txt.ID.e3b98a4d.move');
    expect(stagedPath('x.txt', 'ID', 't2')).not.toBe(
      stagedPath('x.txt', 'ID', 't'),
    );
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
