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
      tree: tree({ held: ['Dup'] }),
      walk,
    });
    expect(r).toMatchObject({
      fallback: 'collision',
      detail: '"Dup/x.txt" is taken by H',
    });
  });

  it('removes a removed folder and its files, keeps held ones, and ignores unknown folders outside', () => {
    const r = plan(
      [{ id: 'A', gone: true }, folder('O', 'Other', 'ELSEWHERE')],
      {
        manifest: { F: entry('A/f.txt'), H: entry('A/held/h.txt') },
        tree: tree({ held: ['A/held'] }),
      },
    );
    expect(r).toMatchObject({
      deletes: [{ id: 'F', path: 'A/f.txt' }],
      gonePaths: ['A'],
      goneIds: ['F', 'H'],
    });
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
      dirMoves: [{ from: 'A', to: 'B' }],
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
    const r = plan([
      file('S', 'link', 'A', 'application/vnd.google-apps.shortcut'),
      { id: 'P', gone: true },
    ]);
    expect(r).toMatchObject({ downloads: [], deletes: [], goneIds: ['P'] });
  });

  it('rethrows anything but a collision', () => {
    const walk = () => {
      throw new Error('listing incomplete');
    };
    expect(() => plan([folder('N', 'New', 'R')], { walk })).toThrow(
      'listing incomplete',
    );
  });
});
