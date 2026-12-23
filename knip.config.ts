/**
 * knip config: the shared preset from `@karmaniverous/repo-tools`, plus
 * core's command, presets and hand-run scripts, and the template workspace.
 *
 * @module
 */
import { createKnipConfig } from '@karmaniverous/repo-tools/knip';

const config = await createKnipConfig({
  root: import.meta.dirname,
  overrides: {
    'packages/core': {
      entry: ['src/cli/bin.ts', 'src/presets/*.ts', 'scripts/*.ts'],
      project: ['test/**/*.ts'],
    },
  },
});

if (!('workspaces' in config)) throw new Error('knip: expected workspaces');

export default {
  ...config,
  workspaces: {
    ...config.workspaces,
    // The preset leaves a template package out, and takes no override for one.
    'packages/template': {
      // What core's ESLint preset loads from the instance (Decision 53), and
      // the package the `basic-ftp` override pins.
      ignoreDependencies: [
        '@eslint/js',
        'basic-ftp',
        'eslint-config-prettier',
        'eslint-plugin-prettier',
        'eslint-plugin-simple-import-sort',
        'prettier',
        'typescript-eslint',
      ],
    },
  },
};
