import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeOpenclaw } from './fake-openclaw.test-helper.js';
import type { RunCommand } from './openclaw.js';
import { runSkills } from './skills.js';

const root = path.resolve('/repo');
const SKILLS = ['jeeves-email', 'jeeves-x'];

let lines: string[];
const log = (line: string) => lines.push(line);

beforeEach(() => {
  lines = [];
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe('runSkills', () => {
  it(
    'applies nothing when the answer is no, and prints the command',
    {
      meta: {
        harm: 'unwanted-run',
        catches: 'The OpenClaw config is changed although the answer was no.',
      },
    },
    async () => {
      const fake = fakeOpenclaw();

      const code = await runSkills('install', {
        root,
        skills: SKILLS,
        run: fake.run,
        confirm: () => Promise.resolve(false),
        log,
      });

      expect(code).toBe(0);
      expect(fake.config).toEqual({});
      expect(lines.at(-1)).toBe(
        'Not applied. To apply: node bin/jeeves-scripts.js skills install --yes',
      );
    },
  );

  it(
    'exits 1 when openclaw config set fails',
    {
      meta: {
        harm: 'silent-failure',
        catches:
          'The skills were not installed, but the command ends with exit code 0.',
      },
    },
    async () => {
      const fake = fakeOpenclaw();
      const run: RunCommand = (command, args) =>
        args[1] === 'set'
          ? Promise.resolve({ code: 1, stdout: '', stderr: 'invalid config' })
          : fake.run(command, args);

      const code = await runSkills('install', {
        root,
        skills: SKILLS,
        run,
        yes: true,
        log,
        error: (line) => lines.push(`stderr: ${line}`),
      });

      expect(code).toBe(1);
      expect(lines.at(-1)).toMatch(/^stderr: /);
      expect(lines.at(-1)?.slice('stderr: '.length)).toMatch(
        /^skills install: FAILED: openclaw config set failed \(exit 1\): invalid config$/,
      );

      const status = { root, skills: SKILLS, run: fake.run, log, error: log };
      expect(await runSkills('status', { ...status, check: true })).toBe(1);
    },
  );
});
