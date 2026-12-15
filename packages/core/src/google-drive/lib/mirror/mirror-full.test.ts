/**
 * The mirror's full walk: first run, exports, dry run, collisions, an
 * incomplete listing, the root check, the start token and the guard.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  FakeDrive,
  FakeState,
  runOnce,
  tempRoot,
  tree,
} from './fake-mirror.test-helper.js';

const DOC = 'application/vnd.google-apps.document';

/** A Drive with two folders and three files. */
const sample = () =>
  new FakeDrive()
    .folder('A', 'Alpha', 'ROOT')
    .folder('B', 'Beta', 'A')
    .file('F1', 'one.txt', 'ROOT')
    .file('F2', 'two.txt', 'A')
    .file('G1', 'Plan', 'B', 'doc', DOC);

describe('runMirror: full walk', () => {
  it('mirrors everything on the first run, exporting Google files, and saves the state', async () => {
    const drive = sample();
    const state = new FakeState();
    const root = tempRoot();
    const { summary, lines } = await runOnce(drive, state, root);
    expect(lines).toContain('MODE full (no-token)');
    expect(lines).toContain('WALK 3 files, 3 folders');
    expect(tree(root)).toEqual([
      'Alpha/Beta/Plan.pdf',
      'Alpha/two.txt',
      'one.txt',
    ]);
    expect(
      fs.readFileSync(path.join(root, 'Alpha/Beta/Plan.pdf'), 'utf8'),
    ).toBe('doc');
    expect(summary).toMatchObject({
      mode: 'full',
      new: 3,
      deleted: 0,
      pending: 0,
    });
    expect(state.json('mirror:job:changes')).toMatchObject({
      pageToken: String(drive.log.length),
      fullWalkDue: false,
      incrementalUnavailable: null,
      pending: {},
    });
    expect(state.json('mirror:job:tree')).toMatchObject({
      rootFolderId: 'ROOT',
      folders: {
        ROOT: { parent: null, path: '' },
        B: { parent: 'A', path: 'Alpha/Beta' },
      },
    });
    expect(
      state.getState('google-drive', 'mirror:job:lastSync'),
    ).not.toBeNull();
    // The start token is asked for before anything is listed.
    expect(drive.calls.indexOf('start-token')).toBeLessThan(
      drive.calls.findIndex((c) => c.startsWith('children:')),
    );
  });

  it('sweeps staged move sources a killed run left, on a full walk only', async () => {
    const drive = sample();
    const state = new FakeState();
    const root = tempRoot();
    await runOnce(drive, state, root);
    fs.writeFileSync(path.join(root, '.x.txt.F9.0123abcd.move'), 'x');
    expect((await runOnce(drive, state, root)).lines).not.toContain(
      'SWEPT .x.txt.F9.0123abcd.move',
    );
    const { lines } = await runOnce(drive, state, root, { full: true });
    expect(lines).toContain('SWEPT .x.txt.F9.0123abcd.move');
    expect(fs.existsSync(path.join(root, '.x.txt.F9.0123abcd.move'))).toBe(
      false,
    );
  });

  it('never sweeps a mirrored file, pending download or held path named like a staged copy', async () => {
    const name = '.notes.v2.0123abcd.move';
    const drive = sample()
      .file('S1', name, 'ROOT')
      .file('S2', name, 'A')
      .file('S3', name.toUpperCase(), 'A')
      .file('S4', `.p.${name}`, 'ROOT')
      .file('S5', '.q.v.0123abcd.move', 'A');
    drive.failing.add('S4');
    const state = new FakeState();
    const root = tempRoot();
    await runOnce(drive, state, root);
    fs.writeFileSync(path.join(root, `.p.${name}`), 'stale');
    fs.writeFileSync(path.join(root, 'Alpha', name), 'held');
    for (let i = 0; i < 2; i++) {
      const { lines } = await runOnce(drive, state, root, { full: true });
      expect(lines.filter((l) => l.startsWith('SWEPT'))).toEqual([]);
    }
    expect(tree(root)).toEqual(
      expect.arrayContaining([name, `.p.${name}`, `Alpha/${name}`]),
    );
    // A folder whose case differs on disk (a case-insensitive rename).
    fs.renameSync(path.join(root, 'Alpha'), path.join(root, 'alpha'));
    const { lines } = await runOnce(drive, state, root, { full: true });
    expect(lines.filter((l) => l.startsWith('SWEPT'))).toEqual([]);
  });

  it('batches the walk by level: one listing per level, not per folder', async () => {
    const drive = sample().folder('C', 'Gamma', 'ROOT');
    await runOnce(drive, new FakeState(), tempRoot());
    expect(drive.calls.filter((c) => c.startsWith('children:'))).toEqual([
      'children:ROOT',
      'children:A,C',
      'children:B',
    ]);
  });

  it('dry run: WOULD lines, nothing written to disk or state', async () => {
    const state = new FakeState();
    const root = tempRoot();
    const { summary, lines } = await runOnce(sample(), state, root, {
      live: false,
    });
    expect(lines).toContain('WOULD NEW one.txt');
    expect(tree(root)).toEqual([]);
    expect(state.data.size).toBe(0);
    expect(summary).toMatchObject({ live: false, new: 3 });
  });

  it('holds colliding siblings: refused, and their local copies kept', async () => {
    const drive = sample();
    const state = new FakeState();
    const root = tempRoot();
    await runOnce(drive, state, root);
    drive.file('F3', 'ONE.txt', 'ROOT');
    const { summary, lines } = await runOnce(drive, state, root, {
      full: true,
    });
    expect(
      lines.some((l) => l.startsWith('REFUSED Drive file "one.txt"')),
    ).toBe(true);
    expect(tree(root)).toContain('one.txt');
    expect(summary).toMatchObject({ deleted: 0, refused: 2 });
  });

  it('fails before writing anything when a listing is incomplete', async () => {
    const drive = sample();
    drive.listError =
      'gog drive ls did not end after 2 pages; the listing is incomplete';
    const state = new FakeState();
    const root = tempRoot();
    await expect(runOnce(drive, state, root)).rejects.toThrow(/incomplete/);
    expect(state.data.size).toBe(0);
    expect(tree(root)).toEqual([]);
  });

  it('fails when the root is trashed or not a folder, and never deletes the mirror', async () => {
    const drive = sample();
    const state = new FakeState();
    const root = tempRoot();
    await runOnce(drive, state, root);
    drive.update('ROOT', { trashed: true });
    await expect(runOnce(drive, state, root, { full: true })).rejects.toThrow(
      /ROOT-GONE.*trashed/,
    );
    drive.update('ROOT', { trashed: false, mimeType: 'text/plain' });
    await expect(runOnce(drive, state, root, { full: true })).rejects.toThrow(
      /not a folder/,
    );
    expect(tree(root)).toHaveLength(3);
  });

  it('carries on without a start token, and goes back to incremental once one is granted', async () => {
    const drive = sample();
    drive.startTokenError =
      'gog drive changes start-token failed (exit 6): googleapi: Error 403: forbidden';
    const state = new FakeState();
    const root = tempRoot();
    const first = await runOnce(drive, state, root);
    expect(
      first.lines.some((l) =>
        l.startsWith('INCREMENTAL-UNAVAILABLE gog drive changes'),
      ),
    ).toBe(true);
    expect(state.json('mirror:job:changes')).toMatchObject({ pageToken: null });
    expect((await runOnce(drive, state, root)).lines).toContain(
      'MODE full (incremental-unavailable)',
    );
    drive.startTokenError = undefined;
    await runOnce(drive, state, root);
    expect(state.json('mirror:job:changes')).toMatchObject({
      incrementalUnavailable: null,
    });
    expect((await runOnce(drive, state, root)).lines).toContain(
      'MODE incremental',
    );
  });

  it('does a scheduled full walk after fullWalkEveryDays, and one for --full and incremental: false', async () => {
    const drive = sample();
    const state = new FakeState();
    const root = tempRoot();
    await runOnce(drive, state, root, {
      now: new Date('2026-12-01T00:00:00Z'),
    });
    const at = async (d: string, o = {}) =>
      (await runOnce(drive, state, root, { now: new Date(d), ...o })).lines;
    expect(await at('2026-12-07T23:59:59Z')).toContain('MODE incremental');
    expect(await at('2026-12-08T00:00:00Z')).toContain('MODE full (scheduled)');
    expect(await at('2026-12-08T00:00:01Z', { full: true })).toContain(
      'MODE full (flag)',
    );
    expect(
      await at('2026-12-08T00:00:02Z', { settings: { incremental: false } }),
    ).toContain('MODE full (incremental-off)');
    expect(
      await at('2026-12-08T00:00:03Z', { settings: { rootFolderId: 'A' } }),
    ).toContain('MODE full (root-changed)');
  });

  it('the guard blocks mass deletions, sets fullWalkDue, and --allow-mass-delete applies them', async () => {
    const drive = sample();
    const state = new FakeState();
    const root = tempRoot();
    await runOnce(drive, state, root);
    drive.update('A', { parent: 'ELSEWHERE' });
    const blocked = await runOnce(drive, state, root, { full: true });
    expect([...blocked.summary.blockedDeletes].sort()).toEqual([
      'Alpha/Beta/Plan.pdf',
      'Alpha/two.txt',
    ]);
    expect(tree(root)).toHaveLength(3);
    expect(state.json('mirror:job:changes')).toMatchObject({
      fullWalkDue: true,
    });
    expect(
      (await runOnce(drive, state, root, { live: false })).lines,
    ).toContain('MODE full (due)');
    const allowed = await runOnce(drive, state, root, {
      allowMassDelete: true,
    });
    expect(allowed.summary).toMatchObject({ deleted: 2, blockedDeletes: [] });
    expect(tree(root)).toEqual(['one.txt']);
    expect(state.json('mirror:job:changes')).toMatchObject({
      fullWalkDue: false,
    });
  });

  it('turns a guard test off with null, and trips on maxDeleteCount', async () => {
    const drive = sample();
    const state = new FakeState();
    const root = tempRoot();
    await runOnce(drive, state, root);
    drive.update('A', { parent: 'ELSEWHERE' });
    const off = { maxDeleteShare: null, maxDeleteCount: 1 };
    expect(
      (
        await runOnce(drive, state, root, {
          full: true,
          live: false,
          settings: off,
        })
      ).summary.blockedDeletes,
    ).toHaveLength(2);
    const loose = { maxDeleteShare: null, maxDeleteCount: 2 };
    expect(
      (await runOnce(drive, state, root, { full: true, settings: loose }))
        .summary.deleted,
    ).toBe(2);
  });
});
