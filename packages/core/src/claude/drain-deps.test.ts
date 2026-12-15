/**
 * claude-drain's live dependencies: `claude.root` from the loaded config
 * (and `config check` refusing a relative one), the result line on stdout
 * and notes on stderr.
 */

import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { configCheck } from '../config/check.js';
import { useConfigFile } from '../config/config-file.test-helper.js';
import { claudeDrainDeps } from './drain.js';

describe('claudeDrainDeps', () => {
  const write = useConfigFile();

  it('reads claude.root from the config, and nothing when it is absent', () => {
    write({ claude: { root: '/base/claude' } });
    expect(claudeDrainDeps().configuredRoot()).toBe('/base/claude');
    write({});
    expect(claudeDrainDeps().configuredRoot()).toBeUndefined();
  });

  it('stages parts under the state directory', () => {
    write({ paths: { stateDir: '/base/state' } });
    expect(claudeDrainDeps().partsRoot()).toBe(
      path.join('/base/state', 'claude', 'parts'),
    );
  });

  it('fails config check on a relative claude.root', () => {
    const { configPath } = write({ claude: { root: 'claude' } });
    const report = configCheck({ configPath });
    expect(JSON.stringify(report)).toContain('root must be an absolute path');
  });

  it('logs the result on stdout and notes on stderr', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const deps = claudeDrainDeps();
    deps.log('a');
    deps.warn('b');
    expect(out).toHaveBeenCalledWith('a');
    expect(err).toHaveBeenCalledWith('b');
    vi.restoreAllMocks();
  });
});
