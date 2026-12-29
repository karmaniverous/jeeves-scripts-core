import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CONFIG_PATH_ENV, resetConfig } from '../config/loader.js';
import { main } from './index.js';
import type * as PackageInfo from './package-info.js';

// These tests stub fs.readFileSync, which the --version option would read.
vi.mock('./package-info.js', async (importOriginal) => ({
  ...(await importOriginal<typeof PackageInfo>()),
  coreVersion: () => '9.9.9',
}));

describe('jeeves-scripts CLI', () => {
  // test/setup.ts points JEEVES_SCRIPTS_CONFIG at a shared test config;
  // these tests exercise root/--config resolution, so unset it here.
  const savedEnv = process.env[CONFIG_PATH_ENV];

  beforeEach(() => {
    Reflect.deleteProperty(process.env, CONFIG_PATH_ENV);
    resetConfig();
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env[CONFIG_PATH_ENV] = savedEnv;
    resetConfig();
    process.exitCode = undefined;
  });

  describe('handled failures resolve to 1 with one stderr line', () => {
    let dir: string;

    const write = (file: string, value: unknown) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), JSON.stringify(value), 'utf8');
    };

    const runMain = async (...args: string[]) => {
      const errors: string[] = [];
      vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
        errors.push(String(line));
      });
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const code = await main({
        root: dir,
        argv: ['node', 'jeeves-scripts', ...args],
      });
      return { code, errors };
    };

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-main-'));
      write('jeeves-scripts.json', {
        instance: { name: 'test', baseDir: '/base' },
      });
    });

    afterEach(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it(
      'run rejects an undeclared option through the real parser before the body runs',
      {
        meta: {
          harm: 'unwanted-run',
          catches:
            'A mistyped --dry-run is ignored, and the job runs for real.',
        },
      },
      async () => {
        const { code, errors } = await runMain(
          'run',
          'email-respond',
          '--live',
        );
        expect(code).toBe(1);
        expect(errors).toEqual([
          'Unknown option --live for email-respond (see run email-respond --help)',
        ]);
      },
    );
  });
});
