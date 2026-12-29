import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LAUNCHER, runLauncher } from './hand-off.js';

let tmp: string;
let repo: string;

const makeRepo = (dir: string, launcher = true) => {
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'jeeves-scripts.json'), '{}');
  if (launcher)
    fs.writeFileSync(
      path.join(dir, LAUNCHER),
      'process.exitCode = Number(process.argv[2] ?? 0);\n',
    );
};

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-hand-')));
  repo = path.join(tmp, 'repo');
  makeRepo(repo);
  fs.mkdirSync(path.join(repo, 'src', 'deep'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'elsewhere'));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('runLauncher', () => {
  it(
    'runs the launcher with node and resolves to its exit code',
    {
      meta: {
        harm: 'silent-failure',
        catches: 'A failed command ends with exit code 0.',
      },
    },
    async () => {
      expect(await runLauncher(path.join(repo, LAUNCHER), ['4'])).toBe(4);
      expect(await runLauncher(path.join(repo, LAUNCHER), [])).toBe(0);
    },
  );
});
