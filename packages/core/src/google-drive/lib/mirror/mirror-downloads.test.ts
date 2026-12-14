/**
 * The mirror's downloads: failures keep the previous copy and stay
 * pending, parking after maxAttempts, the budget and SIGTERM defer, and
 * pending downloads survive runs.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { mergePending, runDownloads } from './downloads.js';
import {
  FakeDrive,
  FakeState,
  runOnce,
  tempRoot,
  tree,
} from './fake-mirror.test-helper.js';

const setup = () => {
  const drive = new FakeDrive()
    .file('F1', 'one.txt', 'ROOT', 'v1')
    .file('F2', 'two.txt', 'ROOT');
  const state = new FakeState();
  const root = tempRoot();
  return { drive, state, root };
};

describe('runMirror: downloads', () => {
  it('keeps the previous copy on a failed download, retries it, and parks it after maxAttempts', async () => {
    const { drive, state, root } = setup();
    await runOnce(drive, state, root);
    drive.update('F1', { content: 'v2' });
    drive.failing.add('F1');
    const settings = { maxAttempts: 2 };
    const first = await runOnce(drive, state, root, { settings });
    expect(first.summary).toMatchObject({ failed: 1, parked: 0, pending: 1 });
    expect(first.summary.firstErr).toBe('gog drive download (exit 1): boom');
    expect(fs.readFileSync(path.join(root, 'one.txt'), 'utf8')).toBe('v1');
    expect(fs.readdirSync(root).filter((f) => f.startsWith('.'))).toEqual([]);
    expect(first.lines).toContain(
      'FAILED one.txt: gog drive download (exit 1): boom',
    );
    const lastSync = state.getState('google-drive', 'mirror:job:lastSync');
    const second = await runOnce(drive, state, root, { settings });
    expect(second.summary).toMatchObject({ failed: 0, parked: 1, pending: 1 });
    expect(second.lines.some((l) => l.startsWith('PARKED one.txt'))).toBe(true);
    // Parked: not tried again until it changes.
    drive.calls.length = 0;
    await runOnce(drive, state, root, { settings, full: true });
    expect(drive.calls).not.toContain('download:F1');
    drive.failing.delete('F1');
    drive.update('F1', { content: 'v3' });
    expect(
      (await runOnce(drive, state, root, { settings })).summary,
    ).toMatchObject({
      updated: 1,
      pending: 0,
    });
    expect(fs.readFileSync(path.join(root, 'one.txt'), 'utf8')).toBe('v3');
    expect(lastSync).not.toBeNull();
  });

  it('does not advance lastSync after a failed download', async () => {
    const { drive, state, root } = setup();
    drive.failing.add('F2');
    await runOnce(drive, state, root);
    expect(state.getState('google-drive', 'mirror:job:lastSync')).toBeNull();
  });

  it('defers downloads once the budget is spent or SIGTERM arrived, and keeps them pending', async () => {
    const { drive, state, root } = setup();
    const spent = { exhausted: () => true };
    const { summary, lines } = await runOnce(drive, state, root, {
      budget: spent,
    });
    expect(summary).toMatchObject({ deferred: 2, pending: 2, new: 0 });
    expect(lines).toContain('DEFERRED one.txt');
    expect(tree(root)).toEqual([]);
    const stopped = await runOnce(drive, state, root, {
      shouldStop: () => true,
    });
    expect(stopped.summary).toMatchObject({ deferred: 2, pending: 2 });
    expect((await runOnce(drive, state, root)).summary).toMatchObject({
      new: 2,
      pending: 0,
    });
  });

  it('downloads a file whose local copy went missing', async () => {
    const { drive, state, root } = setup();
    await runOnce(drive, state, root);
    fs.rmSync(path.join(root, 'two.txt'));
    expect(
      (await runOnce(drive, state, root, { full: true })).summary,
    ).toMatchObject({
      updated: 1,
    });
    expect(tree(root)).toEqual(['one.txt', 'two.txt']);
  });
});

describe('mergePending', () => {
  it('keeps attempts at the same modifiedTime and starts afresh at a new one', () => {
    const old = {
      a: {
        path: 'a',
        modifiedTime: 't1',
        mime: 'm',
        attempts: 3,
        lastError: 'x',
        parked: true,
      },
    };
    expect(
      mergePending(old, [
        { id: 'a', path: 'b', modifiedTime: 't1', mime: 'm' },
      ]),
    ).toEqual({
      a: { ...old.a, path: 'b' },
    });
    expect(
      mergePending(old, [
        { id: 'a', path: 'a', modifiedTime: 't2', mime: 'm' },
      ]),
    ).toEqual({
      a: {
        path: 'a',
        modifiedTime: 't2',
        mime: 'm',
        attempts: 0,
        lastError: null,
        parked: false,
      },
    });
  });
});

describe('runDownloads', () => {
  it('checkpoints the manifest and pending downloads at most once a minute', async () => {
    const drive = new FakeDrive()
      .file('F1', 'one.txt', 'ROOT')
      .file('F2', 'two.txt', 'ROOT')
      .file('F3', 'three.txt', 'ROOT');
    const root = tempRoot();
    let now = 0;
    const saves: [string[], string[]][] = [];
    const pending = mergePending(
      {},
      ['F1', 'F2', 'F3'].map((id) => ({
        id,
        path: `${id}.txt`,
        modifiedTime: 't',
        mime: 'text/plain',
      })),
    );
    await runDownloads(
      {
        client: {
          downloadTo: (id, out) => {
            now += 40_000;
            return drive.downloadTo(id, out);
          },
          exportTo: (id, f, out) => drive.exportTo(id, f, out),
        },
        root,
        live: true,
        log: () => undefined,
        maxAttempts: 5,
        budget: undefined,
        shouldStop: () => false,
        checkpoint: (m, p) => saves.push([Object.keys(m), Object.keys(p)]),
        clock: () => now,
      },
      {},
      pending,
    );
    expect(saves).toEqual([[['F1', 'F2'], ['F3']]]);
  });
});
