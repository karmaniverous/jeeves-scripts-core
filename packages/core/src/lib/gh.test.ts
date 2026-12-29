import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({
  default: {
    spawnSync: vi.fn(),
  },
}));

import cp from 'node:child_process';

import { gh } from './gh.js';

describe('gh', () => {
  afterEach(() => {
    vi.mocked(cp.spawnSync).mockReset();
  });

  describe('gh()', () => {
    it(
      'throws on non-zero exit when allowFail is false',
      {
        meta: {
          harm: 'silent-failure',
          catches:
            'A GitHub call fails, and the job goes on as if it had worked.',
        },
      },
      () => {
        vi.mocked(cp.spawnSync).mockReturnValue({
          stdout: '',
          stderr: 'not found',
          status: 1,
          signal: null,
          pid: 1,
          output: [],
          error: undefined,
        });

        expect(() => gh(['repo', 'view', 'missing'])).toThrow(
          /failed.*not found/,
        );

        vi.mocked(cp.spawnSync).mockReturnValue({
          stdout: '',
          stderr: '',
          status: null,
          signal: null,
          pid: 0,
          output: [],
          error: new Error('spawn gh ENOENT'),
        });
        expect(() => gh(['repo', 'view', 'any'])).toThrow(/ENOENT/);
      },
    );
  });
});
