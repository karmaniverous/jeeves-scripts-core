import { describe, expect, it } from 'vitest';

import type { MirrorSummary } from './mirror.js';
import { mirrorExitCode } from './summary.js';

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
  it.each<[Partial<MirrorSummary>, number]>([
    [{}, 0],
    [{ deferred: 2, parked: 1 }, 0],
    [{ failed: 1 }, 1],
    [{ failed: 1, blockedDeletes: ['a'] }, 2],
  ])(
    'exit code for %j is %d',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'Files failed or deletions were held back, but the job is recorded as ok.',
      },
    },
    (over, code) => {
      expect(mirrorExitCode({ ...base, ...over })).toBe(code);
    },
  );
});
