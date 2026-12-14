import { describe, expect, it } from 'vitest';

import { FakeState } from './fake-mirror.test-helper.js';
import { createMirrorStore, EMPTY_CHANGES } from './state.js';

const tree = {
  rootFolderId: 'R',
  driveId: null,
  walkedAt: 't',
  folders: { R: { parent: null, path: '' } },
  held: [],
};

describe('createMirrorStore', () => {
  it('loads defaults from empty state', () => {
    expect(createMirrorStore(new FakeState(), 'j', true).load()).toEqual({
      manifest: {},
      lastSync: null,
      tree: null,
      changes: EMPTY_CHANGES,
      applying: null,
    });
  });

  it('saves the given parts under mirror:<jobId>:<part> in order, and reads them back', () => {
    const state = new FakeState();
    const store = createMirrorStore(state, 'j', true);
    const manifest = { F: { path: 'a', modifiedTime: 't', mime: 'm' } };
    const applying = {
      phase: 'move' as const,
      dirMoves: [{ from: 'x', to: 'y' }],
      deletes: ['d'],
      moves: [{ from: 'a', to: 'b', staged: null }],
      state: { manifest, tree, changes: EMPTY_CHANGES },
    };
    store.save({
      manifest,
      tree,
      changes: EMPTY_CHANGES,
      applying,
      lastSync: 'now',
    });
    expect([...state.data.keys()]).toEqual([
      'google-drive/mirror:j:manifest',
      'google-drive/mirror:j:tree',
      'google-drive/mirror:j:changes',
      'google-drive/mirror:j:applying',
      'google-drive/mirror:j:lastSync',
    ]);
    expect(store.load()).toEqual({
      manifest,
      tree,
      changes: EMPTY_CHANGES,
      applying,
      lastSync: 'now',
    });
    store.save({ manifest: {}, applying: null });
    expect(state.json('mirror:j:manifest')).toEqual({});
    expect(store.load().applying).toBeNull();
  });

  it('never writes in a dry run, and rejects malformed state', () => {
    const state = new FakeState();
    createMirrorStore(state, 'j', false).save({ manifest: {}, lastSync: 'x' });
    expect(state.data.size).toBe(0);
    state.setState('google-drive', 'mirror:j:tree', '{"folders":1}');
    expect(() => createMirrorStore(state, 'j', true).load()).toThrow();
  });
});
