/**
 * Vitest config: the shared preset from `@karmaniverous/repo-tools`, without
 * `template/`, the bundled build output: a copy of `packages/template`, whose
 * tests run in that workspace.
 *
 * @module
 */
import { createVitestConfig } from '@karmaniverous/repo-tools/vitest';

export default createVitestConfig({
  root: import.meta.dirname,
  test: {
    setupFiles: ['./test/setup.ts'],
    exclude: ['**/template/**'],
    testTimeout: 60_000,
    // Show console output only from tests that fail.
    silent: 'passed-only',
  },
});
