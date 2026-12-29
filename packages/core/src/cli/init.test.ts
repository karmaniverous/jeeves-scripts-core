import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { initRepo } from './init.js';

let tmp: string;
let root: string;
let fixture: string;
let cfg: string;

const write = (dir: string, rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};

beforeEach(() => {
  // The target folder's name is init's default package name, so give it a
  // valid one (mkdtemp suffixes are mixed case).
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-init-'));
  root = path.join(tmp, 'instance');
  fs.mkdirSync(root);
  cfg = path.join(tmp, 'config');
  fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-tpl-'));
  write(
    fixture,
    'package.json',
    JSON.stringify({
      name: 'jeeves-scripts-template',
      private: true,
      dependencies: { '@karmaniverous/jeeves-scripts-core': '*' },
    }),
  );
  write(fixture, 'gitignore', 'node_modules/\n');
  write(fixture, 'npmrc', 'save-exact=true\n');
  write(fixture, 'src/example/gitignore', 'nested, not renamed\n');
  write(fixture, 'README.md', '# Instance\n');
  write(
    fixture,
    'config.sample.json',
    JSON.stringify({
      $schema: 'x',
      instance: { name: 'example', baseDir: '/base' },
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(fixture, { recursive: true, force: true });
});

const readPkg = () =>
  JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    name: string;
    private: boolean;
    dependencies: Record<string, string>;
  };

describe('initRepo', () => {
  it(
    'never overwrites a file that exists',
    {
      meta: {
        harm: 'data-loss',
        catches: 'Setting up an instance a second time overwrites its files.',
      },
    },
    () => {
      write(root, 'README.md', 'mine\n');
      write(root, 'package.json', '{"name":"mine"}');

      const result = initRepo(root, {
        core: '0.1.0',
        templateDir: fixture,
        configDir: cfg,
      });

      expect(result.skipped.sort()).toEqual(['README.md', 'package.json']);
      expect(fs.readFileSync(path.join(root, 'README.md'), 'utf8')).toBe(
        'mine\n',
      );
      expect(readPkg().name).toBe('mine');
      expect(
        initRepo(root, { core: '0.1.0', templateDir: fixture, configDir: cfg }),
      ).toEqual({
        created: [],
        skipped: expect.arrayContaining(['.gitignore']) as string[],
      });
    },
  );

  it(
    'never overwrites the config or the pointer',
    {
      meta: {
        harm: 'data-loss',
        catches:
          'Setting up an instance a second time replaces its config with the sample.',
      },
    },
    () => {
      write(cfg, 'config.json', 'mine');
      write(root, 'jeeves-scripts.json', 'pointer');
      const result = initRepo(root, {
        core: '0.1.0',
        templateDir: fixture,
        configDir: cfg,
      });
      expect(result.skipped).toEqual(
        expect.arrayContaining([
          path.join(cfg, 'config.json'),
          'jeeves-scripts.json',
        ]),
      );
      expect(fs.readFileSync(path.join(cfg, 'config.json'), 'utf8')).toBe(
        'mine',
      );
      expect(
        fs.readFileSync(path.join(root, 'jeeves-scripts.json'), 'utf8'),
      ).toBe('pointer');
    },
  );
});
