import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CONFIG_PATH_ENV,
  LEGACY_CONFIG_WARNING,
  resetConfig,
  resolveConfig,
} from './loader.js';

const VALID_CONFIG = JSON.stringify({
  instance: { name: 'test', baseDir: '/base' },
});

let tmp: string;
const put = (rel: string, value: unknown): string => {
  const file = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
  return file;
};

describe('resolveConfig (#57)', () => {
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'loader-'));
    Reflect.deleteProperty(process.env, CONFIG_PATH_ENV);
    resetConfig();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    Reflect.deleteProperty(process.env, CONFIG_PATH_ENV);
    vi.restoreAllMocks();
    resetConfig();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const full = JSON.parse(VALID_CONFIG) as unknown;

  it(
    'uses a full config still in the repo, warning once per process',
    {
      meta: {
        harm: 'broken-upgrade',
        catches:
          'After an update an instance whose config is still in its repo no longer starts.',
      },
    },
    () => {
      put('repo/jeeves-scripts.json', full);
      const root = path.join(tmp, 'repo');
      expect(resolveConfig({ root }).source).toBe('legacy');
      resolveConfig({ root });
      expect(console.warn).toHaveBeenCalledTimes(1);
      expect(console.warn).toHaveBeenCalledWith(LEGACY_CONFIG_WARNING);
    },
  );
});
