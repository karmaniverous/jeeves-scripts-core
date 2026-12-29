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
  it(
    'falls back to a full walk on a rejected token, a collision, or bulk deletions',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Many deletions in the change feed bypass the check on mass deletions.',
      },
    },
    async () => {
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
    },
  );

  it(
    'saves the new token only once the local changes are made',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'A run is stopped before it made its changes, and they are never made.',
      },
    },
    async () => {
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
    },
  );

  it(
    'fails with ROOT-GONE when the root is removed, changing nothing',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Access to the Drive folder ends, and the whole mirror is deleted.',
      },
    },
    async () => {
      const m = await mirrored();
      m.drive.remove('ROOT');
      await expect(m.again()).rejects.toThrow(/ROOT-GONE/);
      expect(tree(m.root)).toHaveLength(3);
    },
  );
});
