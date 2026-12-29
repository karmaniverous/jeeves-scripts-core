import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { finishLocal } from './apply.js';
import { tempRoot, tree } from './fake-mirror.test-helper.js';
import { type Applying, EMPTY_CHANGES } from './state.js';

const write = (root: string, rel: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const read = (root: string, rel: string): string =>
  fs.readFileSync(path.join(root, rel), 'utf8');
const KILLED = 'killed';

/** A swap of a and b, a chain p, q, r, a directory rename, and a delete then a move onto its path. */
const RECORD: Applying = {
  phase: 'apply',
  dirMoves: [{ from: 'd', to: 'e' }],
  deletes: ['x'],
  moves: [
    { from: 'a', to: 'b', staged: '.a.A.0000000a.move' },
    { from: 'b', to: 'a', staged: '.b.B.0000000b.move' },
    { from: 'p', to: 'q', staged: null },
    { from: 'q', to: 'r', staged: '.q.Q.0000000c.move' },
    { from: 'y', to: 'x', staged: null },
  ],
  state: {
    manifest: {},
    tree: {
      rootFolderId: 'R',
      driveId: null,
      walkedAt: 't',
      folders: {},
      held: [],
    },
    changes: EMPTY_CHANGES,
  },
};
function before(): string {
  const root = tempRoot();
  for (const f of ['a', 'b', 'p', 'q', 'x', 'y', 'd/f']) write(root, f, f);
  return root;
}
const AFTER = { a: 'b', b: 'a', q: 'p', r: 'q', x: 'y', 'e/f': 'd/f' };
function expectAfter(root: string): void {
  expect(tree(root)).toEqual(Object.keys(AFTER).sort());
  for (const [rel, text] of Object.entries(AFTER))
    expect(read(root, rel)).toBe(text);
}

describe('finishLocal', () => {
  it(
    'finishes the moves after a kill partway through them',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'A run stopped halfway through renaming leaves files under the wrong names, and one replaces the other.',
      },
    },
    () => {
      const root = before();
      let moving: Applying | undefined;
      // Stop at the recorded move phase, then make the first two moves by hand.
      expect(() => {
        finishLocal(root, RECORD, (a) => {
          moving = a;
          throw new Error(KILLED);
        });
      }).toThrow(KILLED);
      fs.renameSync(
        path.join(root, '.a.A.0000000a.move'),
        path.join(root, 'b'),
      );
      fs.renameSync(
        path.join(root, '.b.B.0000000b.move'),
        path.join(root, 'a'),
      );
      finishLocal(root, moving ?? RECORD, () => undefined);
      expectAfter(root);
    },
  );
});
