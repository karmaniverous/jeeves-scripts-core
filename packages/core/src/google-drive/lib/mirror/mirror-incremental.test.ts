/**
 * The mirror's incremental runs: renames and moves of files and folders
 * without downloads, folders entering and leaving the tree, removals,
 * changes outside the tree, and every fall-back to a full walk.
 */

import { describe, expect, it } from 'vitest';

import {
  FakeDrive,
  FakeState,
  runOnce,
  type RunOptions,
  tempRoot,
  tree,
} from './fake-mirror.test-helper.js';

/** A mirrored sample: the drive, its state and root after one full run. */
async function mirrored() {
  const drive = new FakeDrive()
    .folder('A', 'Alpha', 'ROOT')
    .folder('B', 'Beta', 'A')
    .file('F1', 'one.txt', 'ROOT')
    .file('F2', 'two.txt', 'A')
    .file('F3', 'three.txt', 'B')
    .folder('OUT', 'Outside', null)
    .folder('X', 'Xeno', 'OUT')
    .file('X1', 'x.txt', 'X');
  const state = new FakeState();
  const root = tempRoot();
  await runOnce(drive, state, root);
  drive.calls.length = 0;
  // A guard this small sample won't trip, but for the bulk-deletion test.
  const again = (o: RunOptions = {}) =>
    runOnce(drive, state, root, {
      ...o,
      settings: { maxDeleteShare: null, ...o.settings },
    });
  const downloads = () => drive.calls.filter((c) => c.startsWith('download:'));
  return { drive, state, root, again, downloads };
}

describe('runMirror: incremental', () => {
  it('reads nothing but the feed when nothing changed', async () => {
    const m = await mirrored();
    const { lines, summary } = await m.again();
    expect(lines).toContain('MODE incremental');
    expect(lines).toContain('CHANGES 0 (0 lookups)');
    expect(m.drive.calls.filter((c) => c.startsWith('children:'))).toEqual([]);
    expect(summary).toMatchObject({ mode: 'incremental', new: 0, deleted: 0 });
  });

  it('renames and moves a file locally, without a download', async () => {
    const m = await mirrored();
    m.drive.update('F1', { name: 'uno.txt' }).update('F2', { parent: 'B' });
    const { summary } = await m.again();
    expect(tree(m.root)).toEqual([
      'Alpha/Beta/three.txt',
      'Alpha/Beta/two.txt',
      'uno.txt',
    ]);
    expect(m.downloads()).toEqual([]);
    expect(summary).toMatchObject({ moved: 2, new: 0, updated: 0 });
    expect(m.state.json('mirror:job:manifest')).toMatchObject({
      F2: { path: 'Alpha/Beta/two.txt' },
    });
  });

  it('downloads a changed file again', async () => {
    const m = await mirrored();
    m.drive.update('F3', { content: 'v2' });
    expect((await m.again()).summary).toMatchObject({ updated: 1 });
    expect(m.downloads()).toEqual(['download:F3']);
  });

  it('renames a folder as one directory rename, rewriting the paths under it', async () => {
    const m = await mirrored();
    m.drive.update('A', { name: 'Aleph' });
    const { lines } = await m.again();
    expect(lines).toContain('MOVE Alpha/ -> Aleph/');
    expect(tree(m.root)).toEqual([
      'Aleph/Beta/three.txt',
      'Aleph/two.txt',
      'one.txt',
    ]);
    expect(m.downloads()).toEqual([]);
    expect(m.state.json('mirror:job:tree')).toMatchObject({
      folders: { B: { path: 'Aleph/Beta' } },
    });
  });

  it('walks a folder moved in from outside, and deletes the files of one moved out', async () => {
    const m = await mirrored();
    m.drive.update('X', { parent: 'ROOT' });
    await m.again();
    expect(tree(m.root)).toContain('Xeno/x.txt');
    expect(m.drive.calls).toContain('children:X');
    m.drive.update('B', { parent: 'OUT' });
    const { summary } = await m.again();
    expect(summary.deleted).toBe(1);
    expect(tree(m.root)).not.toContain('Alpha/Beta/three.txt');
    expect(Object.keys(m.state.json('mirror:job:tree') as object)).toBeTruthy();
    expect(m.state.json('mirror:job:tree')).not.toMatchObject({
      folders: { B: {} },
    });
  });

  it('deletes trashed and removed files, and ignores changes outside the tree', async () => {
    const m = await mirrored();
    m.drive
      .update('F1', { trashed: true })
      .remove('F2')
      .update('X1', { content: 'v2' });
    const { summary } = await m.again();
    expect(summary).toMatchObject({ deleted: 2, updated: 0, new: 0 });
    expect(tree(m.root)).toEqual(['Alpha/Beta/three.txt']);
  });

  it('looks up items gog gives without parents, and treats a missing one as removed', async () => {
    const m = await mirrored();
    m.drive.file('F4', 'four.txt', 'A');
    m.drive.update('F3', { content: 'v2' }).remove('F3');
    const { lines } = await m.again();
    expect(lines).toContain('CHANGES 2 (1 lookups)');
    expect(m.drive.calls).toContain('get:F4');
    expect(tree(m.root)).toContain('Alpha/four.txt');
  });

  it('walks in full when a folder is renamed onto the path of one that left', async () => {
    const m = await mirrored();
    m.drive.folder('G', 'Gamma', 'ROOT').file('G1', 'g.txt', 'G');
    await m.again();
    m.drive.update('A', { trashed: true }).update('G', { name: 'Alpha' });
    const { lines } = await m.again();
    expect(lines).toContain('MODE full (collision)');
    expect(tree(m.root)).toEqual(['Alpha/g.txt', 'one.txt']);
  });

  it("walks in full when the left folder's parent is renamed before the rename onto its path", async () => {
    const m = await mirrored();
    m.drive.folder('G', 'Gamma', 'ROOT').file('G1', 'g.txt', 'G');
    await m.again();
    m.drive
      .update('B', { trashed: true })
      .update('A', { name: 'Q' })
      .update('G', { name: 'Beta', parent: 'A' });
    const { lines } = await m.again();
    expect(lines).toContain('MODE full (collision)');
    expect(tree(m.root)).toEqual(['Q/Beta/g.txt', 'Q/two.txt', 'one.txt']);
  });

  it('falls back to a full walk on a rejected token, a collision, or bulk deletions', async () => {
    const m = await mirrored();
    m.state.setState(
      'google-drive',
      'mirror:job:changes',
      JSON.stringify({
        ...(m.state.json('mirror:job:changes') as object),
        pageToken: '999',
      }),
    );
    expect((await m.again()).lines).toContain('MODE full (token-invalid)');
    m.drive.file('F5', 'ONE.TXT', 'ROOT');
    expect((await m.again()).lines).toContain('MODE full (collision)');
    m.drive.remove('F5');
    await m.again();
    for (let i = 0; i < 30; i++)
      m.drive.file(`N${String(i)}`, `n${String(i)}.txt`, 'A');
    await m.again();
    for (let i = 0; i < 26; i++) m.drive.remove(`N${String(i)}`);
    const { lines, summary } = await m.again({
      settings: { maxDeleteShare: 0.2 },
    });
    expect(lines).toContain('MODE full (bulk-delete)');
    expect(summary.blockedDeletes).toHaveLength(26);
  });

  it('falls back to a full walk on more than 25 deletions, guard or no guard', async () => {
    const m = await mirrored();
    for (let i = 0; i < 30; i++)
      m.drive.file(`N${String(i)}`, `n${String(i)}.txt`, 'A');
    await m.again();
    for (let i = 0; i < 26; i++) m.drive.remove(`N${String(i)}`);
    const { lines, summary } = await m.again();
    expect(lines).toContain('MODE full (bulk-delete)');
    expect(summary.deleted).toBe(26);
  });

  it('saves the new token only once the local changes are made', async () => {
    const m = await mirrored();
    m.drive.update('F1', { name: 'uno.txt' });
    const seen: string[][] = [];
    const set = m.state.setState.bind(m.state);
    m.state.setState = (ns, key, value) => {
      if (key === 'mirror:job:changes') seen.push(tree(m.root));
      set(ns, key, value);
    };
    await m.again();
    expect(seen[0]).toContain('uno.txt');
    expect(seen[0]).not.toContain('one.txt');
  });

  it('falls back to a full walk when more than 1,000 items need a lookup', async () => {
    const m = await mirrored();
    for (let i = 0; i < 1001; i++)
      m.drive.file(`L${String(i)}`, `l${String(i)}.txt`, 'ROOT');
    expect((await m.again({ live: false })).lines).toContain(
      'MODE full (lookups)',
    );
    expect(m.drive.calls.filter((c) => c.startsWith('get:L'))).toEqual([]);
  });

  it('replays cleanly when killed after the local changes and before the save', async () => {
    const m = await mirrored();
    const saved = new Map(m.state.data);
    m.drive
      .update('F1', { name: 'uno.txt' })
      .update('A', { name: 'Aleph' })
      .remove('F3');
    await m.again();
    const after = tree(m.root);
    // Roll the state back: the disk keeps this run's changes.
    m.state.data.clear();
    for (const [k, v] of saved) m.state.data.set(k, v);
    const { summary } = await m.again();
    expect(tree(m.root)).toEqual(after);
    expect(m.downloads()).toEqual([]);
    expect(summary).toMatchObject({ failed: 0 });
    expect(m.state.json('mirror:job:manifest')).toMatchObject({
      F1: { path: 'uno.txt' },
      F2: { path: 'Aleph/two.txt' },
    });
  });

  it('fails with ROOT-GONE when the root is removed, changing nothing', async () => {
    const m = await mirrored();
    m.drive.remove('ROOT');
    await expect(m.again()).rejects.toThrow(/ROOT-GONE/);
    expect(tree(m.root)).toHaveLength(3);
  });

  it('fails on a feed error that is not a rejected token', async () => {
    const m = await mirrored();
    m.drive.listChanges = () => {
      throw new Error('gog drive changes list failed (exit 8): busy');
    };
    await expect(m.again()).rejects.toThrow(/busy/);
  });

  it('drops pending downloads of items that left, and moves those of a renamed folder', async () => {
    const m = await mirrored();
    m.drive
      .file('P1', 'p1.txt', 'ROOT')
      .file('P2', 'p2.txt', 'B')
      .file('P3', 'p3.txt', 'A');
    await m.again({ budget: { exhausted: () => true } });
    expect(
      (await m.again({ live: false, budget: { exhausted: () => true } }))
        .summary.pending,
    ).toBe(3);
    m.drive
      .remove('P1')
      .update('B', { parent: 'OUT' })
      .update('A', { name: 'Aleph' });
    const { summary } = await m.again({ budget: { exhausted: () => true } });
    expect(summary.pending).toBe(1);
    expect(m.state.json('mirror:job:changes')).toMatchObject({
      pending: { P3: { path: 'Aleph/p3.txt' } },
    });
  });
});
