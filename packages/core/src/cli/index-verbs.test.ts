import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  runJob: vi.fn(),
  listRunnables: vi.fn(),
  initRepo: vi.fn(),
  runSkills: vi.fn(),
  openclawPresent: vi.fn(),
  instanceConfigCheck: vi.fn(),
  configEditMany: vi.fn(),
}));
vi.mock('./config-check.js', () => ({
  instanceConfigCheck: mocks.instanceConfigCheck,
}));
vi.mock('./config-edit.js', () => ({
  configEditMany: mocks.configEditMany,
}));
vi.mock('./run.js', () => ({ runJob: mocks.runJob }));
vi.mock('./list.js', () => ({
  listRunnables: mocks.listRunnables,
  formatList: () => ['line'],
}));
vi.mock('./init.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  initRepo: mocks.initRepo,
  formatInit: () => ['written'],
}));
vi.mock('./skills.js', () => ({ runSkills: mocks.runSkills }));
vi.mock('./openclaw.js', () => ({ openclawPresent: mocks.openclawPresent }));
vi.mock('./package-info.js', () => ({ coreVersion: () => '9.9.9' }));

import { main } from './index.js';

const root = '/instance';
const cli = (...args: string[]) =>
  main({ root, argv: ['node', 'jeeves-scripts', ...args] });

let errors: string[];
let logs: string[];
beforeEach(() => {
  process.exitCode = undefined;
  errors = [];
  logs = [];
  vi.spyOn(console, 'error').mockImplementation((m: string) => {
    errors.push(m);
  });
  vi.spyOn(console, 'log').mockImplementation((m: string) => {
    logs.push(m);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  process.exitCode = undefined;
});

describe('CLI verb failures and exit codes', () => {
  it(
    'run: passes a non-zero exit code through and reports a throw',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A failed job ends with exit code 0, so nobody is alerted.',
      },
    },
    async () => {
      mocks.runJob.mockResolvedValueOnce(3);
      await expect(cli('run', 'x-post', 'example')).resolves.toBe(3);
      expect(mocks.runJob).toHaveBeenCalledWith(expect.any(String), 'x-post', [
        'example',
      ]);
      process.exitCode = undefined;
      mocks.runJob.mockRejectedValueOnce(
        new Error('Unknown runnable id: nope'),
      );
      await expect(cli('run', 'nope')).resolves.toBe(1);
      expect(errors).toContain('run: FAILED: Unknown runnable id: nope');
    },
  );

  it(
    'config set / unset: pass the edits through as one write, print its lines and exit 1 when invalid (#57, #93)',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'A config change is refused, but the command ends with exit code 0.',
      },
    },
    async () => {
      mocks.configEditMany.mockResolvedValueOnce({
        ok: true,
        lines: ['+ a.b: 3'],
        errors: [],
      });
      await expect(
        cli('config', 'set', 'a.b', '3', 'c.d', 'e.f', '--live'),
      ).resolves.toBe(0);
      expect(mocks.configEditMany).toHaveBeenCalledWith(expect.any(String), {
        edits: [
          { path: 'a.b', edit: { set: 3 } },
          // A value that looks like a path is still a value.
          { path: 'c.d', edit: { set: 'e.f' } },
        ],
        live: true,
        configPath: undefined,
      });
      expect(logs).toContain('+ a.b: 3');

      mocks.configEditMany.mockResolvedValueOnce({
        ok: false,
        lines: [],
        errors: ['bad'],
      });
      await expect(
        cli('config', 'unset', 'a', 'b.c', '--config', 'f.json'),
      ).resolves.toBe(1);
      expect(mocks.configEditMany).toHaveBeenLastCalledWith(
        expect.any(String),
        {
          edits: [
            { path: 'a', edit: { unset: true } },
            { path: 'b.c', edit: { unset: true } },
          ],
          live: false,
          configPath: 'f.json',
        },
      );
      expect(errors).toContain('bad');
    },
  );
});
