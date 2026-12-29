import { describe, expect, it } from 'vitest';

import { row } from './session-refresh.fixtures.js';
import {
  busyOf,
  type RefreshSettings,
  scopeOf,
} from './session-refresh-select.js';

const settings: RefreshSettings = {
  contextThreshold: 1000,
  idleMinutes: 60,
  excludedKeys: new Set(['agent:main:slack:channel:c0000000077']),
};

describe('scopeOf', () => {
  it.each([
    ['a subagent key', row({ key: 'agent:main:subagent:abc' }), 'subagent'],
    ['a cron key', row({ key: 'agent:ops:cron:job-1' }), 'cron'],
    ['spawnedBy', row({ spawnedBy: 'agent:main:main' }), 'spawned'],
    ['parentSessionKey', row({ parentSessionKey: 'agent:main:x' }), 'spawned'],
    ['spawnDepth > 0', row({ spawnDepth: 1 }), 'spawned'],
    ['the raw unknown sentinel', row({ key: 'unknown' }), 'unknown'],
    [
      'an agent unknown sentinel',
      row({ key: 'agent:main:unknown' }),
      'unknown',
    ],
    ['raw global', row({ key: 'global' }), 'global'],
    ['an archived row', row({ archived: true }), 'archived'],
    [
      'an excluded key',
      row({ key: 'agent:main:slack:channel:c0000000077' }),
      'excluded',
    ],
    ['agent:main:main', row({ key: 'agent:main:main' }), 'in'],
    ["another agent's main", row({ key: 'agent:ops:main' }), 'in'],
    ['a Slack channel', row(), 'in'],
    ['a Slack DM', row({ key: 'agent:main:slack:direct:u0000000001' }), 'in'],
    ['a non-Slack DM', row({ key: 'agent:main:telegram:direct:42' }), 'in'],
    [
      'spawnDepth 0 and null lineage',
      row({ spawnDepth: 0, spawnedBy: null }),
      'in',
    ],
  ])(
    '%s',
    {
      meta: {
        harm: 'unwanted-run',
        catches:
          "A chat that the config excludes, or a worker's own session, is reset.",
      },
    },
    (_name, r, scope) => {
      expect(scopeOf(r, settings)).toBe(scope);
    },
  );
});

describe('busyOf', () => {
  it.each([
    ['hasActiveRun', row({ hasActiveRun: true }), 'busy (active run)', false],
    [
      'non-empty activeRunIds',
      row({ hasActiveRun: false, activeRunIds: ['r1'] }),
      'busy (active run)',
      false,
    ],
    [
      'active runs with hasActiveRun absent',
      row({ hasActiveRun: undefined, activeRunIds: ['r1'] }),
      'busy (active run)',
      false,
    ],
    [
      'a non-local placement',
      row({ placement: { state: 'draining' } }),
      'busy (placement draining)',
      false,
    ],
    [
      'activeRunIds [] (proves idle)',
      row({ hasActiveRun: undefined, activeRunIds: [] }),
      undefined,
      false,
    ],
    ['idle', row(), undefined, false],
    [
      'neither activity field',
      row({ hasActiveRun: undefined, activeRunIds: undefined }),
      undefined,
      true,
    ],
    [
      'null activity fields',
      row({ hasActiveRun: null, activeRunIds: null }),
      undefined,
      true,
    ],
    ['no or null placement', row({ placement: null }), undefined, false],
  ])(
    '%s',
    {
      meta: {
        harm: 'data-loss',
        catches: 'A chat that is still working counts as idle and is reset.',
      },
    },
    (_name, r, busy, ownershipUnknown) => {
      expect(busyOf(r)).toEqual(
        busy ? { busy, ownershipUnknown } : { ownershipUnknown },
      );
    },
  );
});
