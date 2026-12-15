import { describe, expect, it } from 'vitest';

import type { MirrorSummary } from './mirror.js';
import { mirrorExitCode, mirrorGuardLines, mirrorMeta } from './summary.js';

const base: MirrorSummary = {
  jobId: 'google-drive-mirror-x',
  live: true,
  mode: 'incremental',
  new: 3,
  updated: 1,
  moved: 0,
  deleted: 0,
  deferred: 0,
  failed: 0,
  parked: 0,
  pending: 0,
  refused: 0,
  blockedDeletes: [],
  firstErr: null,
};

describe('mirror summary', () => {
  it('writes the JR_RESULT meta, with GUARD and firstErr when there are any', () => {
    expect(mirrorMeta(base)).toBe(
      'google-drive-mirror-x live mode=incremental new=3 updated=1 moved=0 deleted=0 deferred=0 failed=0 parked=0 pending=0 refused=0',
    );
    const bad = {
      ...base,
      live: false,
      blockedDeletes: ['a/x', 'b/'],
      firstErr: `say "${'e'.repeat(200)}`,
    };
    const meta = mirrorMeta(bad);
    expect(meta).toMatch(/^google-drive-mirror-x dry /);
    expect(meta).toContain(' GUARD=mass-deletion:2 firstErr="say \'eee');
    expect(meta.slice(meta.indexOf('firstErr="') + 10, -1)).toHaveLength(160);
  });

  it('prints GUARD lines only when the guard tripped', () => {
    expect(mirrorGuardLines(base)).toEqual([]);
    expect(
      mirrorGuardLines({ ...base, blockedDeletes: ['a/x', 'a/y', 'b/'] }),
    ).toEqual([
      '[google-drive-mirror-x] GUARD mass-deletion blocked=3: a/ files=2 dirs=0',
      '[google-drive-mirror-x] GUARD mass-deletion blocked=3: b/ files=0 dirs=1',
    ]);
  });

  it.each<[Partial<MirrorSummary>, number]>([
    [{}, 0],
    [{ deferred: 2, parked: 1 }, 0],
    [{ failed: 1 }, 1],
    [{ failed: 1, blockedDeletes: ['a'] }, 2],
  ])('exit code for %j is %d', (over, code) => {
    expect(mirrorExitCode({ ...base, ...over })).toBe(code);
  });
});
