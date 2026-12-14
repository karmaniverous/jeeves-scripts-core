/**
 * The write-ahead record of a run's local changes: a run killed at any
 * point is finished by the next, whatever changed in Drive meanwhile.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { existsAfter, finishLocal } from './apply.js';
import {
  FakeDrive,
  FakeState,
  runOnce,
  tempRoot,
  tree,
} from './fake-mirror.test-helper.js';
import { stagedPath } from './staged-moves.js';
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
  it('makes the changes, recording the move phase between the two', () => {
    const root = before();
    const persisted: Applying[] = [];
    finishLocal(root, RECORD, (a) => persisted.push(a));
    expectAfter(root);
    expect(persisted).toEqual([{ ...RECORD, phase: 'move' }]);
    // Run again in the move phase, as after a kill before the save: no change.
    finishLocal(root, persisted[0] ?? RECORD, () => undefined);
    expectAfter(root);
  });

  it('runs the first phase again after a kill before the move phase was recorded', () => {
    const root = before();
    expect(() => {
      finishLocal(root, RECORD, () => {
        throw new Error(KILLED);
      });
    }).toThrow(KILLED);
    finishLocal(root, RECORD, () => undefined);
    expectAfter(root);
  });

  it('finishes the moves after a kill partway through them', () => {
    const root = before();
    let moving: Applying | undefined;
    // Stop at the recorded move phase, then make the first two moves by hand.
    expect(() => {
      finishLocal(root, RECORD, (a) => {
        moving = a;
        throw new Error(KILLED);
      });
    }).toThrow(KILLED);
    fs.renameSync(path.join(root, '.a.A.0000000a.move'), path.join(root, 'b'));
    fs.renameSync(path.join(root, '.b.B.0000000b.move'), path.join(root, 'a'));
    finishLocal(root, moving ?? RECORD, () => undefined);
    expectAfter(root);
  });
});

/**
 * A state that, once `kill` is set, dies when the move phase is recorded
 * (`at: 'move'`: staged, nothing moved) or at the manifest write after it
 * (`at: 'save'`: every move made).
 */
class KillState extends FakeState {
  kill = false;
  private armed = false;
  constructor(private readonly at: 'move' | 'save') {
    super();
  }
  override setState(ns: string, key: string, value: string): void {
    const moving =
      key.endsWith(':applying') && value.includes('"phase":"move"');
    if (this.kill && (moving ? this.at === 'move' : this.armed)) {
      if (moving || key.endsWith(':manifest')) {
        this.kill = this.armed = false;
        throw new Error(KILLED);
      }
    }
    if (moving) this.armed = this.kill;
    super.setState(ns, key, value);
  }
}

/** A swap of a.txt and b.txt in Drive, killed at `at`. */
async function killedSwap(at: 'move' | 'save' = 'save') {
  const drive = new FakeDrive()
    .folder('F', 'Folder', 'ROOT')
    .file('X', 'a.txt', 'F')
    .file('Y', 'b.txt', 'F');
  const state = new KillState(at);
  const root = tempRoot();
  await runOnce(drive, state, root);
  state.kill = true;
  drive.update('X', { name: 'b.txt' }).update('Y', { name: 'a.txt' });
  await expect(runOnce(drive, state, root)).rejects.toThrow(KILLED);
  return { drive, state, root };
}

describe('a run killed after its moves, before its save', () => {
  it('is finished by the next run when an item is renamed again meanwhile', async () => {
    const { drive, state, root } = await killedSwap();
    expect(read(root, 'Folder/a.txt')).toBe('Y');
    drive.update('X', { name: 'c.txt' });
    const { lines } = await runOnce(drive, state, root);
    expect(lines).toContain('RECOVER the local changes of a killed run');
    expect(tree(root)).toEqual(['Folder/a.txt', 'Folder/c.txt']);
    expect(read(root, 'Folder/a.txt')).toBe('Y');
    expect(read(root, 'Folder/c.txt')).toBe('X');
    expect(state.json('mirror:job:applying')).toBeNull();
  });

  it('is finished by the next run when a folder is renamed meanwhile', async () => {
    const { drive, state, root } = await killedSwap();
    drive.update('F', { name: 'Renamed' });
    await runOnce(drive, state, root);
    expect(tree(root)).toEqual(['Renamed/a.txt', 'Renamed/b.txt']);
    expect(read(root, 'Renamed/a.txt')).toBe('Y');
    expect(read(root, 'Renamed/b.txt')).toBe('X');
  });
});

describe('a run with no local changes', () => {
  it('records nothing', async () => {
    const drive = new FakeDrive().file('X', 'a.txt', 'ROOT');
    const state = new FakeState();
    const root = tempRoot();
    await runOnce(drive, state, root);
    expect(state.json('mirror:job:applying')).toBeNull();
    const writes: string[] = [];
    const setState = state.setState.bind(state);
    state.setState = (ns, key, value) => {
      writes.push(key);
      setState(ns, key, value);
    };
    await runOnce(drive, state, root);
    expect(writes.filter((k) => k.endsWith(':applying'))).toEqual([
      'mirror:job:applying',
    ]);
    expect(state.json('mirror:job:applying')).toBeNull();
  });
});

describe('a run killed after staging, before its moves', () => {
  it('is finished by the next run', async () => {
    const { drive, state, root } = await killedSwap('move');
    expect(tree(root)).toHaveLength(2);
    expect(tree(root).every((f) => f.endsWith('.move'))).toBe(true);
    drive.update('X', { name: 'c.txt' });
    await runOnce(drive, state, root);
    expect(tree(root)).toEqual(['Folder/a.txt', 'Folder/c.txt']);
    expect(read(root, 'Folder/a.txt')).toBe('Y');
    expect(read(root, 'Folder/c.txt')).toBe('X');
  });

  it('is only planned from, in a dry run', async () => {
    const { drive, state, root } = await killedSwap('move');
    const saved = new Map(state.data);
    const files = tree(root);
    const { lines, summary } = await runOnce(drive, state, root, {
      live: false,
      full: true,
    });
    expect(lines).toContain('WOULD RECOVER the local changes of a killed run');
    expect(lines.filter((l) => l.includes('MOVE'))).toEqual([]);
    // Planned as if finished: the staged copies are not downloads.
    expect(summary).toMatchObject({ new: 0, updated: 0 });
    expect(state.data).toEqual(saved);
    expect(tree(root)).toEqual(files);
  });
});

describe('existsAfter', () => {
  it("sees a recorded move's target when its source is there", () => {
    const on = new Set(['.a.A.0000000a.move', 'p']);
    const exists = existsAfter((rel) => on.has(rel), {
      phase: 'move',
      dirMoves: [],
      deletes: [],
      moves: [
        { from: 'a', to: 'B', staged: '.a.A.0000000a.move' },
        { from: 'p', to: 'q', staged: null },
        { from: 'x', to: 'y', staged: null },
      ],
      state: { manifest: {}, tree: RECORD.state.tree, changes: EMPTY_CHANGES },
    });
    expect(['b', 'q', 'y', 'p', 'z'].map(exists)).toEqual([
      true,
      true,
      false,
      true,
      false,
    ]);
    // Killed in phase apply: renames and staging not yet made.
    const before = new Set(['Folder/a', 'b']);
    const apply = existsAfter((rel) => before.has(rel), {
      ...RECORD,
      dirMoves: [{ from: 'Folder', to: 'Renamed' }],
      moves: [{ from: 'b', to: 'c', staged: '.b.B.0000000b.move' }],
    });
    expect(['Renamed/a', 'c', 'd'].map(apply)).toEqual([true, true, false]);
    // In phase move a staged source is its staged copy only.
    const moving = existsAfter((rel) => before.has(rel), {
      ...RECORD,
      phase: 'move',
      moves: [{ from: 'b', to: 'c', staged: '.b.B.0000000b.move' }],
    });
    expect(moving('c')).toBe(false);
    // Killed between two directory renames: any prefix of them made.
    const nested = (dirMoves: Applying['dirMoves'], disk: string) =>
      existsAfter((rel) => rel === disk, { ...RECORD, dirMoves, moves: [] });
    const PQ = { from: 'P', to: 'Q' };
    expect(nested([PQ, { from: 'Q/A', to: 'Q/B' }], 'Q/A/f')('Q/B/f')).toBe(
      true,
    );
    expect(nested([{ from: 'P/A', to: 'P/B' }, PQ], 'P/B/f')('Q/B/f')).toBe(
      true,
    );
    // The two steps of a case-only rename, after each prefix.
    const temp = stagedPath('Docs', 'D', 'docs');
    const caseOnly = [
      { from: 'Docs', to: temp },
      { from: temp, to: 'docs' },
    ];
    for (const disk of ['Docs/f', `${temp}/f`, 'docs/f'])
      expect(nested(caseOnly, disk)('docs/f')).toBe(true);
    // In phase move an old path a later rename reused is not looked at.
    const reused = existsAfter((rel) => rel === 'A/z', {
      ...RECORD,
      phase: 'move',
      dirMoves: [
        { from: 'A', to: 'B' },
        { from: 'G', to: 'A' },
      ],
      moves: [],
    });
    expect(reused('B/z')).toBe(false);
    const plain = (): boolean => false;
    expect(existsAfter(plain, null)).toBe(plain);
  });
});
