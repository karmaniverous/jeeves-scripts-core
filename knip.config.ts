/**
 * knip config: the shared preset from `@karmaniverous/repo-tools`, plus
 * core's command, presets and hand-run scripts, and the template workspace.
 *
 * @module
 */
import { createKnipConfig } from '@karmaniverous/repo-tools/knip';

export default await createKnipConfig({
  root: import.meta.dirname,
  overrides: {
    'packages/core': {
      entry: [
        'src/cli/bin.ts',
        'src/presets/*.ts',
        // Loaded by jeeves-watcher from the installed package (guides/slack.md).
        'src/slack/lib/map-helpers.ts',
        'scripts/*.ts',
      ],
      project: ['test/**/*.ts'],
    },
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
});
