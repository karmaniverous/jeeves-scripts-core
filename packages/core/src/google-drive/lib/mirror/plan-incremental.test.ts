/** The incremental planner's edges, on hand-built trees. */

import { describe, expect, it } from 'vitest';

import { FOLDER_MIME } from '../types.js';
import type { ChangedItem } from './changes.js';
import {
  type IncrementalInput,
  planIncremental,
  RootGoneError,
} from './plan-incremental.js';
import type { Tree } from './state.js';

const tree = (over: Partial<Tree> = {}): Tree => ({
  rootFolderId: 'R',
  driveId: null,
  walkedAt: 't',
  folders: { R: { parent: null, path: '' }, A: { parent: 'R', path: 'A' } },
  held: [],
  ...over,
});
type Present = Extract<ChangedItem, { gone: false }>;
const entry = (path: string) => ({
  path,
  modifiedTime: 't',
  mime: 'text/plain',
});
const pend = (path: string) => ({
  ...entry(path),
  attempts: 1,
  lastError: null,
  parked: false,
});
/** A walk that finds `files` (name and id) in the folder it walks. */
const walkWith =
  (files: [string, string][]): IncrementalInput['walk'] =>
  (id, path, parent) => ({
    ...noWalk(id, path, parent),
    files: files.map(([fid, name]) => ({
      id: fid,
      mime: 'text/plain',
      modifiedTime: 't',
      path: `${path}/${name}`,
    })),
  });
const folder = (id: string, name: string, parent: string): Present => ({
  id,
  gone: false,
  trashed: false,
  name,
  mimeType: FOLDER_MIME,
  parent,
});
const file = (
  id: string,
  name: string,
  parent: string,
  mimeType = 'text/plain',
): Present => ({
  id,
  gone: false,
  trashed: false,
  name,
  mimeType,
  modifiedTime: 't',
  parent,
});
const noWalk: IncrementalInput['walk'] = (id, path, parent) => ({
  files: [],
  folders: { [id]: { parent, path } },
  held: [],
  refused: [],
});
const plan = (items: ChangedItem[], over: Partial<IncrementalInput> = {}) =>
  planIncremental({
    items,
    tree: tree(),
    manifest: { F: entry('A/f.txt') },
    pending: {},
    exists: () => true,
    walk: noWalk,
    ...over,
  });

describe('planIncremental', () => {
  it('throws RootGoneError for a trashed root', () => {
    expect(() =>
      plan([{ ...folder('R', 'Root', 'X'), trashed: true }]),
    ).toThrow(RootGoneError);
  });

  it('falls back on an unsafe name, a missing modifiedTime, or a walked path already taken', () => {
    expect(plan([file('N', '..', 'A')])).toMatchObject({
      fallback: 'collision',
    });
    expect(
      plan([{ ...file('N', 'n', 'A'), modifiedTime: undefined }]),
    ).toMatchObject({
      fallback: 'collision',
    });
    const walk: IncrementalInput['walk'] = (id, path, parent) => ({
      ...noWalk(id, path, parent),
      files: [
        {
          id: 'W',
          mime: 'text/plain',
          modifiedTime: 't',
          path: `${path}/x.txt`,
        },
      ],
    });
    const r = plan([folder('D', 'Dup', 'R')], {
      manifest: { H: entry('Dup/x.txt') },
      walk,
    });
    expect(r).toMatchObject({
      fallback: 'collision',
      detail: '"Dup/x.txt" is taken by H',
    });
  });

  it('removes a removed folder with its files and held paths, and ignores unknown folders outside', () => {
    const r = plan(
      [{ id: 'A', gone: true }, folder('O', 'Other', 'ELSEWHERE')],
      {
        manifest: { F: entry('A/f.txt'), H: entry('A/held/h.txt') },
        pending: { F: pend('A/f.txt'), U: pend('A/s/u.txt'), K: pend('k.txt') },
        tree: tree({ held: ['A/held', 'Ab/held'] }),
      },
    );
    expect(r).toMatchObject({
      deletes: [
        { id: 'F', path: 'A/f.txt' },
        { id: 'H', path: 'A/held/h.txt' },
      ],
      pending: { K: pend('k.txt') },
    });
    expect('fallback' in r || r.tree.held).toEqual(['Ab/held']);
    expect('fallback' in r || Object.keys(r.pending)).toEqual(['K']);
    expect('fallback' in r || Object.keys(r.tree.folders)).toEqual(['R']);
  });

  it('leaves an unchanged folder alone and rebases held paths when a folder moves', () => {
    expect(plan([folder('A', 'A', 'R')])).toMatchObject({
      dirMoves: [],
      moves: [],
      downloads: [],
    });
    const r = plan([folder('A', 'B', 'R')], {
      tree: tree({ held: ['A/h', 'Z'] }),
    });
    expect(r).toMatchObject({
      dirMoves: [{ id: 'A', from: 'A', to: 'B' }],
      tree: { held: ['B/h', 'Z'] },
    });
  });

  it('places a folder after the new folder it moved into, whatever their order', () => {
    const walked: string[] = [];
    const walk: IncrementalInput['walk'] = (id, path, parent) => {
      walked.push(id);
      return noWalk(id, path, parent);
    };
    const r = plan([folder('C', 'Child', 'P'), folder('P', 'Parent', 'A')], {
      walk,
    });
    expect(walked).toEqual(['P', 'C']);
    expect('fallback' in r || r.tree.folders.C).toEqual({
      parent: 'P',
      path: 'A/Parent/Child',
    });
  });

  it('treats folders that only reach each other as outside', () => {
    const r = plan([folder('X', 'x', 'Y'), folder('Y', 'y', 'X')]);
    expect('fallback' in r || Object.keys(r.tree.folders)).toEqual(['R', 'A']);
  });

  it('skips content-less types and forgets a pending-only item that left', () => {
    const r = plan(
      [
        file('S', 'link', 'A', 'application/vnd.google-apps.shortcut'),
        { id: 'P', gone: true },
      ],
      { pending: { P: pend('p.txt') } },
    );
    expect(r).toMatchObject({ downloads: [], deletes: [] });
    expect('fallback' in r || r.pending).toEqual({});
  });

  it('rethrows anything but a collision', () => {
    const walk = () => {
      throw new Error('listing incomplete');
    };
    expect(() => plan([folder('N', 'New', 'R')], { walk })).toThrow(
      'listing incomplete',
    );
  });

  it('drops the pending update of a removed file', () => {
    const r = plan([{ id: 'F', gone: true }], {
      pending: { F: pend('A/f.txt') },
    });
    expect(r).toMatchObject({ deletes: [{ id: 'F' }] });
    expect('fallback' in r || r.pending).toEqual({});
  });

  it('rebases planned moves, downloads and pending paths when a folder is renamed after', () => {
    const r = plan([folder('W', 'w', 'A'), folder('A', 'A2', 'R')], {
      pending: { P: pend('A/p.txt') },
      walk: walkWith([
        ['F', 'f.txt'],
        ['N', 'n.txt'],
      ]),
    });
    expect(r).toMatchObject({
      dirMoves: [{ id: 'A', from: 'A', to: 'A2' }],
      moves: [{ id: 'F', from: 'A2/f.txt', to: 'A2/w/f.txt' }],
      downloads: [{ id: 'N', path: 'A2/w/n.txt' }],
      pending: { P: { path: 'A2/p.txt' } },
    });
  });

  it('drops the moves and downloads planned into a folder that then leaves, deleting the moved file', () => {
    const r = plan([folder('W', 'w', 'A'), folder('A', 'Alpha', 'ELSEWHERE')], {
      manifest: { F: entry('k.txt') },
      walk: walkWith([
        ['F', 'f.txt'],
        ['N', 'n.txt'],
      ]),
    });
    expect(r).toMatchObject({
      downloads: [],
      moves: [],
      deletes: [{ id: 'F', path: 'k.txt' }],
    });
  });

  it.each<[string, ChangedItem[], Partial<IncrementalInput>, string]>([
    [
      'a held path',
      [file('N', 'HELD.txt', 'A')],
      { tree: tree({ held: ['A/held.txt'] }) },
      '"A/HELD.txt" is taken by a held path',
    ],
    [
      'a pending download',
      [file('N', 'New.txt', 'A')],
      { pending: { P: pend('A/new.txt') } },
      '"A/New.txt" is taken by P',
    ],
    [
      'a file just walked in',
      [folder('W', 'w', 'A'), file('N', 'X.txt', 'W')],
      { walk: walkWith([['W1', 'x.txt']]) },
      '"A/w/X.txt" is taken by W1',
    ],
  ])('refuses a name that collides with %s', (_name, items, over, detail) => {
    expect(plan(items, over)).toEqual({ fallback: 'collision', detail });
  });
});
