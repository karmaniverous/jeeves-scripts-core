import { describe, expect, it } from 'vitest';

import { fullWalkReason } from './mode.js';
import { EMPTY_CHANGES, type MirrorState } from './state.js';

const now = new Date('2026-12-14T00:00:00Z');
const settings = { rootFolderId: 'R', incremental: true, fullWalkEveryDays: 7 };
const state = (
  changes: Partial<MirrorState['changes']> = {},
  rootFolderId = 'R',
): MirrorState => ({
  manifest: {},
  lastSync: null,
  applying: null,
  tree: { rootFolderId, driveId: null, walkedAt: 't', folders: {}, held: [] },
  changes: {
    ...EMPTY_CHANGES,
    pageToken: '1',
    lastFullWalkAt: '2026-12-13T00:00:00Z',
    ...changes,
  },
});

describe('fullWalkReason', () => {
  it.each<[string, MirrorState, object, boolean, string | undefined]>([
    ['incremental', state(), settings, false, undefined],
    ['--full', state(), settings, true, 'flag'],
    [
      'incremental off',
      state(),
      { ...settings, incremental: false },
      false,
      'incremental-off',
    ],
    [
      'unavailable',
      state({ incrementalUnavailable: '403', pageToken: null }),
      settings,
      false,
      'incremental-unavailable',
    ],
    ['no token', state({ pageToken: null }), settings, false, 'no-token'],
    ['no tree', { ...state(), tree: null }, settings, false, 'no-token'],
    ['root changed', state({}, 'OTHER'), settings, false, 'root-changed'],
    ['due', state({ fullWalkDue: true }), settings, false, 'due'],
    [
      'never walked',
      state({ lastFullWalkAt: null }),
      settings,
      false,
      'scheduled',
    ],
    [
      '7 days',
      state({ lastFullWalkAt: '2026-12-07T00:00:00Z' }),
      settings,
      false,
      'scheduled',
    ],
  ])('%s', (_name, s, cfg, full, reason) => {
    expect(fullWalkReason(s, cfg as typeof settings, full, now)).toBe(reason);
  });
});
